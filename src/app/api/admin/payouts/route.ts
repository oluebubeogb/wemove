import { z } from "zod";
import { api, badRequest, clientIp, readJson } from "@/lib/api";
import { audit, requireRole } from "@/lib/auth";
import { many, query, withTransaction } from "@/lib/db";
import { Accounts, getBalanceByCode, postTransaction } from "@/lib/ledger";
import { randomUUID } from "node:crypto";

export const GET = api(async () => {
  await requireRole("admin");
  const payouts = await many(
    `SELECT p.id, p.user_id, u.full_name, u.username, p.amount_minor, p.status, p.provider_ref, p.created_at
     FROM payments p JOIN users u ON u.id = p.user_id WHERE p.purpose = 'payout' ORDER BY p.created_at DESC LIMIT 50`
  );
  const payables = await many(
    `SELECT la.owner_id AS user_id, u.full_name, u.username,
            (COALESCE(SUM(CASE WHEN le.direction='credit' THEN le.amount_minor ELSE -le.amount_minor END),0)) AS payable_minor
     FROM ledger_accounts la JOIN ledger_entries le ON le.account_id = la.id JOIN users u ON u.id::text = la.owner_id
     WHERE la.code LIKE 'driver_payable:%' GROUP BY la.owner_id, la.id, u.full_name, u.username ORDER BY payable_minor DESC`
  );
  return { payouts, payables: payables.map((p) => ({ ...p, payable_minor: Number(p.payable_minor) })) };
});

const schema = z.object({ driverUserId: z.string().uuid(), amountMinor: z.number().int().min(100).max(100_000_000) });

/** POST /api/admin/payouts - pay a driver their cleared payable balance. */
export const POST = api(async (req) => {
  const admin = await requireRole("admin");
  const input = schema.parse(await readJson(req));
  const reference = `PAYOUT-${Date.now()}-${randomUUID().slice(0, 6)}`;
  const payable = await getBalanceByCode({ query }, `driver_payable:${input.driverUserId}`);
  if (payable.balanceMinor < input.amountMinor) throw badRequest(`Driver payable balance is only ${payable.balanceMinor} minor units`);
  await withTransaction(async (tx) => {
    await postTransaction(tx, {
      idempotencyKey: `driver-payout:${reference}`,
      externalRef: reference,
      memo: "Driver payout",
      entries: [
        { account: Accounts.driverPayable(input.driverUserId), direction: "debit", amountMinor: input.amountMinor, beneficiary: "driver", memo: "Driver payout" },
        { account: Accounts.providerClearing(), direction: "credit", amountMinor: input.amountMinor, beneficiary: "driver", memo: `Bank transfer ${reference}` },
      ],
    });
    await tx.query(
      "INSERT INTO payments (user_id, provider, provider_ref, method, purpose, amount_minor, status, idempotency_key) VALUES ($1,'mock',$2,'transfer','payout',$3,'captured',$4)",
      [input.driverUserId, reference, input.amountMinor, `payout:${reference}`]
    );
  });
  await audit(admin.id, "payout.driver", "user", input.driverUserId, { amountMinor: input.amountMinor, reference }, clientIp(req));
  return { reference, message: "Driver payout recorded" };
});

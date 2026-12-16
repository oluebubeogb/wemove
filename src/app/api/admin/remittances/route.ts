import { z } from "zod";
import { api, badRequest, clientIp, forbidden, readJson } from "@/lib/api";
import { audit, requireRole } from "@/lib/auth";
import { many, one, query, withTransaction } from "@/lib/db";
import { Accounts, getBalanceByCode, postTransaction } from "@/lib/ledger";

export const GET = api(async () => {
  await requireRole("admin");
  const remittances = await many(
    `SELECT r.*, cu.username AS created_by_username, au.username AS approved_by_username
     FROM govt_remittances r LEFT JOIN users cu ON cu.id = r.created_by LEFT JOIN users au ON au.id = r.approved_by
     ORDER BY r.created_at DESC LIMIT 50`
  );
  const liabilities = await many(
    `SELECT la.jurisdiction, (COALESCE(SUM(CASE WHEN le.direction='credit' THEN le.amount_minor ELSE -le.amount_minor END),0)) AS balance
     FROM ledger_accounts la LEFT JOIN ledger_entries le ON le.account_id = la.id WHERE la.code LIKE 'govt_tax:%' GROUP BY la.jurisdiction, la.id`
  );
  return { remittances, liabilities };
});

const schema = z.object({
  jurisdiction: z.string().min(2).max(40),
  periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amountMinor: z.number().int().min(1000),
});

/** POST /api/admin/remittances - maker: prepare a remittance against tax liabilities. */
export const POST = api(async (req) => {
  const admin = await requireRole("admin");
  const input = schema.parse(await readJson(req));
  if (input.periodEnd < input.periodStart) throw badRequest("Period end must be after period start");
  const bal = await getBalanceByCode({ query }, `govt_tax:${input.jurisdiction}`);
  if (input.amountMinor > bal.balanceMinor) throw badRequest(`Remittance exceeds the outstanding ${input.jurisdiction} tax liability (${bal.balanceMinor} minor units)`);
  const res = await query(
    "INSERT INTO govt_remittances (jurisdiction, period_start, period_end, amount_minor, status, created_by) VALUES ($1,$2,$3,$4,'pending',$5) RETURNING *",
    [input.jurisdiction, input.periodStart, input.periodEnd, input.amountMinor, admin.id]
  );
  await audit(admin.id, "remittance.created", "govt_remittance", res.rows[0].id, { jurisdiction: input.jurisdiction, amountMinor: input.amountMinor }, clientIp(req));
  return { remittance: res.rows[0], message: "Remittance prepared. A second admin must approve it (maker-checker)." };
});

const patchSchema = z.object({
  id: z.string().uuid(),
  action: z.enum(["approve", "reject", "mark_paid"]),
  bankRef: z.string().max(80).optional(),
});

/** PATCH /api/admin/remittances - checker approval, rejection, and bank-confirmed payment posting. */
export const PATCH = api(async (req) => {
  const admin = await requireRole("admin");
  const input = patchSchema.parse(await readJson(req));
  const r = await one<{ id: string; jurisdiction: string; amount_minor: string; status: string; created_by: string }>("SELECT * FROM govt_remittances WHERE id = $1", [input.id]);
  if (!r) throw badRequest("Remittance not found");

  if (input.action === "reject") {
    if (r.status !== "pending") throw badRequest("Only pending remittances can be rejected");
    await query("DELETE FROM govt_remittances WHERE id = $1", [r.id]);
    await audit(admin.id, "remittance.rejected", "govt_remittance", r.id, {}, clientIp(req));
    return { ok: true, message: "Pending remittance rejected and removed" };
  }

  if (input.action === "approve") {
    if (r.status !== "pending") throw badRequest("Remittance is not pending");
    if (r.created_by === admin.id) throw forbidden("Maker-checker: the admin who prepared the remittance cannot approve it");
    await query("UPDATE govt_remittances SET status = 'approved', approved_by = $2, approved_at = now() WHERE id = $1", [r.id, admin.id]);
    await audit(admin.id, "remittance.approved", "govt_remittance", r.id, {}, clientIp(req));
    return { remittance: await one("SELECT * FROM govt_remittances WHERE id = $1", [r.id]), message: "Remittance approved. Mark as paid after bank confirmation." };
  }

  // mark_paid
  if (r.status !== "approved") throw badRequest("Remittance must be approved before it is marked paid");
  if (!input.bankRef) throw badRequest("Enter the bank confirmation reference");
  await withTransaction(async (tx) => {
    await postTransaction(tx, {
      idempotencyKey: `remittance:${r.id}`,
      externalRef: input.bankRef,
      jurisdiction: r.jurisdiction,
      memo: `Government remittance ${r.jurisdiction} (${input.bankRef})`,
      entries: [
        { account: Accounts.govtTax(r.jurisdiction), direction: "debit", amountMinor: Number(r.amount_minor), beneficiary: r.jurisdiction, memo: `Remittance to ${r.jurisdiction} government` },
        { account: Accounts.providerClearing(), direction: "credit", amountMinor: Number(r.amount_minor), beneficiary: r.jurisdiction, memo: `Bank payment ref ${input.bankRef}` },
      ],
    });
    await tx.query("UPDATE govt_remittances SET status = 'paid', bank_ref = $2 WHERE id = $1", [r.id, input.bankRef]);
  });
  await audit(admin.id, "remittance.paid", "govt_remittance", r.id, { bankRef: input.bankRef }, clientIp(req));
  return { remittance: await one("SELECT * FROM govt_remittances WHERE id = $1", [r.id]), message: "Remittance posted and marked paid" };
});

import { z } from "zod";
import { api, badRequest, clientIp, forbidden, notFound, readJson } from "@/lib/api";
import { audit, requireUser } from "@/lib/auth";
import { one, withTransaction } from "@/lib/db";
import { Accounts, postTransaction } from "@/lib/ledger";
import { randomUUID } from "node:crypto";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({ amountMinor: z.number().int().min(10000).max(500_000_000), method: z.enum(["card", "transfer", "ussd", "contactless"]).default("transfer") });

/** POST /api/groups/:id/budget - fund an employer / community budget (sandbox capture). */
export const POST = api<Ctx>(async (req, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const g = await one<{ id: string; name: string; type: string; owner_id: string }>("SELECT * FROM groups WHERE id = $1", [id]);
  if (!g) throw notFound("Group not found");
  const member = await one<{ role: string }>("SELECT role FROM group_members WHERE group_id = $1 AND user_id = $2 AND status = 'active'", [id, user.id]);
  const isAdmin = user.roles.includes("admin");
  if (g.owner_id !== user.id && member?.role !== "admin" && !isAdmin) throw forbidden("Only group admins can fund the budget");
  if (g.type === "private_circle") throw badRequest("Private circles do not hold a shared budget");
  const input = schema.parse(await readJson(req));
  const reference = `WM-GRP-${Date.now()}-${randomUUID().slice(0, 6)}`;
  const result = await withTransaction(async (tx) => {
    const locked = await tx.query<{ budget_minor: string; balance_minor: string }>("SELECT budget_minor, balance_minor FROM groups WHERE id = $1 FOR UPDATE", [id]);
    await postTransaction(tx, {
      idempotencyKey: `group-topup:${reference}`,
      externalRef: reference,
      memo: `Group budget funding - ${g.name}`,
      entries: [
        { account: Accounts.providerClearing(), direction: "debit", amountMinor: input.amountMinor, beneficiary: "employer", memo: `${input.method} collection` },
        { account: Accounts.employerBudget(g.id, g.name), direction: "credit", amountMinor: input.amountMinor, beneficiary: "employer", memo: "Group budget top-up" },
      ],
    });
    const upd = await tx.query(
      "UPDATE groups SET budget_minor = budget_minor + $2, balance_minor = balance_minor + $2 WHERE id = $1 RETURNING budget_minor, balance_minor",
      [id, input.amountMinor]
    );
    await tx.query(
      "INSERT INTO payments (user_id, provider, provider_ref, method, purpose, amount_minor, status, idempotency_key, metadata) VALUES ($1,'mock',$2,$3,'wallet_topup',$4,'captured',$5,$6)",
      [user.id, reference, input.method, input.amountMinor, `group-topup:${reference}`, JSON.stringify({ groupId: id })]
    );
    return { budgetMinor: Number(upd.rows[0].budget_minor), balanceMinor: Number(upd.rows[0].balance_minor) };
  });
  await audit(user.id, "group.budget_funded", "group", id, { amountMinor: input.amountMinor, reference }, clientIp(req));
  return { ...result, reference, message: "Group budget funded (sandbox payment captured)." };
});

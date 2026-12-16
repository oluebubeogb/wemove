import { z } from "zod";
import { api, badRequest, clientIp, readJson } from "@/lib/api";
import { audit, requireRole } from "@/lib/auth";
import { many, query, withTransaction } from "@/lib/db";
import { getBalanceByCode } from "@/lib/ledger";

export const GET = api(async () => {
  await requireRole("admin");
  const rules = await many("SELECT * FROM carbon_rules ORDER BY version DESC");
  const balances = await many(
    "SELECT cb.user_id, u.username, u.full_name, cb.balance_minor FROM carbon_balances cb JOIN users u ON u.id = cb.user_id ORDER BY cb.balance_minor DESC LIMIT 50"
  );
  const pool = await getBalanceByCode({ query }, "carbon_credit_liability");
  return { rules, balances, poolBalanceMinor: pool.balanceMinor };
});

const schema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("rule"),
    percentBps: z.number().int().min(0).max(5000),
    maxPerRideMinor: z.number().int().min(0).max(100_000_000),
    maxPerUserDailyMinor: z.number().int().min(0).max(100_000_000),
    eligibleCategories: z.array(z.enum(["Go", "Share", "Commute", "Circle", "Plus", "Access", "Business", "Reserve"])).min(1),
    eligibleCorridors: z.array(z.string().max(40)).default([]),
  }),
  z.object({
    type: z.literal("grant"),
    userId: z.string().uuid(),
    amountMinor: z.number().int().min(100).max(10_000_000),
    reason: z.string().min(3).max(200).default("Goodwill grant"),
  }),
]);

/** POST /api/admin/carbon - publish Carbon Credit rules or grant restricted credits. */
export const POST = api(async (req) => {
  const admin = await requireRole("admin");
  const input = schema.parse(await readJson(req));

  if (input.type === "rule") {
    const rule = await withTransaction(async (tx) => {
      const max = await tx.query<{ v: number }>("SELECT COALESCE(MAX(version), 0) AS v FROM carbon_rules");
      const version = Number(max.rows[0].v) + 1;
      await tx.query("UPDATE carbon_rules SET active = FALSE WHERE active = TRUE");
      const res = await tx.query(
        `INSERT INTO carbon_rules (version, active, percent_bps, max_per_ride_minor, max_per_user_daily_minor, eligible_categories, eligible_corridors)
         VALUES ($1,TRUE,$2,$3,$4,$5,$6) RETURNING *`,
        [version, input.percentBps, input.maxPerRideMinor, input.maxPerUserDailyMinor, input.eligibleCategories, input.eligibleCorridors]
      );
      return res.rows[0];
    });
    await audit(admin.id, "admin.carbon_rule_published", "carbon_rule", rule.id, { version: rule.version }, clientIp(req));
    return { rule, message: `Carbon Credit rule v${rule.version} is now active` };
  }

  const result = await withTransaction(async (tx) => {
    const pool = await getBalanceByCode(tx, "carbon_credit_liability");
    if (pool.balanceMinor < input.amountMinor) {
      throw badRequest(`The restricted Carbon Credit pool only has ${pool.balanceMinor} minor units available to back this grant`);
    }
    await tx.query(
      "INSERT INTO carbon_balances (user_id, balance_minor) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET balance_minor = carbon_balances.balance_minor + $2, updated_at = now()",
      [input.userId, input.amountMinor]
    );
    await tx.query("INSERT INTO carbon_ledger (user_id, delta_minor, reason) VALUES ($1,$2,'grant')", [input.userId, input.amountMinor]);
    return true;
  });
  void result;
  await audit(admin.id, "admin.carbon_granted", "user", input.userId, { amountMinor: input.amountMinor, reason: input.reason }, clientIp(req));
  return { ok: true, message: "Carbon Credits granted (restricted, non-withdrawable)" };
});

import { z } from "zod";
import { api, badRequest, clientIp, readJson } from "@/lib/api";
import { audit, requireRole } from "@/lib/auth";
import { many, one, withTransaction } from "@/lib/db";

export const GET = api(async () => {
  await requireRole("admin");
  const policies = await many("SELECT * FROM fare_policies ORDER BY version DESC");
  return { policies };
});

const schema = z.object({
  name: z.string().min(3).max(80),
  jurisdiction: z.string().min(2).max(40).default("Lagos"),
  baseFareMinor: z.number().int().min(0).max(100_000_000),
  perKmMinor: z.number().int().min(0).max(10_000_000),
  perMinMinor: z.number().int().min(0).max(10_000_000),
  reservationFeeMinor: z.number().int().min(0).max(10_000_000).default(0),
  waitingPerMinMinor: z.number().int().min(0).max(10_000_000).default(0),
  demandAdjustmentBps: z.number().int().min(-5000).max(5000).default(0),
  fuelAdjustmentBps: z.number().int().min(-5000).max(5000).default(0),
  adjustmentCapBps: z.number().int().min(0).max(10000).default(2500),
  platformShareBps: z.number().int().min(0).max(5000).default(1500),
  sharedDiscountBps: z.number().int().min(0).max(8000).default(2000),
  minDriverPayoutMinor: z.number().int().min(0).max(100_000_000).default(0),
  categoryMultipliers: z.record(z.string(), z.number().min(0.1).max(5)).default({ Go: 1, Share: 1, Commute: 0.95 }),
});

/** POST /api/admin/fare-policies - publish a new versioned fare policy (old versions are kept for audit). */
export const POST = api(async (req) => {
  const admin = await requireRole("admin");
  const input = schema.parse(await readJson(req));
  const policy = await withTransaction(async (tx) => {
    const max = await tx.query<{ v: number }>("SELECT COALESCE(MAX(version), 0) AS v FROM fare_policies");
    const version = Number(max.rows[0].v) + 1;
    await tx.query("UPDATE fare_policies SET active = FALSE WHERE jurisdiction = $1 AND active = TRUE", [input.jurisdiction]);
    const res = await tx.query(
      `INSERT INTO fare_policies (version, name, jurisdiction, currency, base_fare_minor, per_km_minor, per_min_minor, reservation_fee_minor,
         waiting_per_min_minor, demand_adjustment_bps, fuel_adjustment_bps, adjustment_cap_bps, category_multipliers, platform_share_bps,
         min_driver_payout_minor, shared_discount_bps, active)
       VALUES ($1,$2,$3,'NGN',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,TRUE) RETURNING *`,
      [version, input.name, input.jurisdiction, input.baseFareMinor, input.perKmMinor, input.perMinMinor, input.reservationFeeMinor,
        input.waitingPerMinMinor, input.demandAdjustmentBps, input.fuelAdjustmentBps, input.adjustmentCapBps, JSON.stringify(input.categoryMultipliers),
        input.platformShareBps, input.minDriverPayoutMinor, input.sharedDiscountBps]
    );
    return res.rows[0];
  });
  await audit(admin.id, "admin.fare_policy_published", "fare_policy", policy.id, { version: policy.version, jurisdiction: input.jurisdiction }, clientIp(req));
  return { policy, message: `Fare policy v${policy.version} is now active for ${input.jurisdiction}` };
});

const patchSchema = z.object({ id: z.string().uuid(), active: z.boolean() });

export const PATCH = api(async (req) => {
  const admin = await requireRole("admin");
  const input = patchSchema.parse(await readJson(req));
  const policy = await one<{ id: string; jurisdiction: string; active: boolean }>("SELECT * FROM fare_policies WHERE id = $1", [input.id]);
  if (!policy) throw badRequest("Policy not found");
  if (input.active) {
    await withTransaction(async (tx) => {
      await tx.query("UPDATE fare_policies SET active = FALSE WHERE jurisdiction = $1 AND active = TRUE", [policy.jurisdiction]);
      await tx.query("UPDATE fare_policies SET active = TRUE WHERE id = $1", [input.id]);
    });
  } else {
    await withTransaction(async (tx) => {
      await tx.query("UPDATE fare_policies SET active = FALSE WHERE id = $1", [input.id]);
    });
    const remaining = await one<{ n: string }>("SELECT COUNT(*) AS n FROM fare_policies WHERE jurisdiction = $1 AND active = TRUE", [policy.jurisdiction]);
    if (Number(remaining?.n || 0) === 0) throw badRequest("At least one active fare policy is required per jurisdiction");
  }
  await audit(admin.id, "admin.fare_policy_toggled", "fare_policy", input.id, { active: input.active }, clientIp(req));
  return { ok: true, message: input.active ? "Policy activated" : "Policy deactivated" };
});

import { z } from "zod";
import { api, badRequest, clientIp, readJson } from "@/lib/api";
import { audit, requireRole } from "@/lib/auth";
import { many, query } from "@/lib/db";

export const GET = api(async () => {
  await requireRole("admin");
  const bonuses = await many("SELECT * FROM driver_bonuses ORDER BY created_at DESC");
  const claims = await many(
    "SELECT bc.*, u.full_name AS driver_name, db.title FROM bonus_claims bc JOIN users u ON u.id = bc.driver_id JOIN driver_bonuses db ON db.id = bc.bonus_id ORDER BY bc.created_at DESC LIMIT 50"
  );
  return { bonuses, claims };
});

const schema = z.object({
  title: z.string().min(3).max(100),
  description: z.string().min(5).max(500),
  eligibleArea: z.string().max(60).optional(),
  startsAt: z.string(),
  endsAt: z.string(),
  rideCount: z.number().int().min(1).max(100),
  valueMinor: z.number().int().min(100).max(10_000_000),
  capMinor: z.number().int().min(100).max(1_000_000_000),
  fundingSource: z.string().min(2).max(80),
  verificationRule: z.string().min(3).max(200),
});

/** POST /api/admin/bonuses - publish a funded driver bonus before opt-in. */
export const POST = api(async (req) => {
  const admin = await requireRole("admin");
  const input = schema.parse(await readJson(req));
  if (input.capMinor < input.valueMinor) throw badRequest("Cap must be at least the bonus value");
  const starts = new Date(input.startsAt);
  const ends = new Date(input.endsAt);
  if (Number.isNaN(starts.getTime()) || Number.isNaN(ends.getTime()) || ends <= starts) throw badRequest("Bonus end must be after start");
  const res = await query(
    `INSERT INTO driver_bonuses (title, description, eligible_area, starts_at, ends_at, ride_count, value_minor, cap_minor, funding_source, verification_rule, active)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE) RETURNING *`,
    [input.title, input.description, input.eligibleArea || null, starts.toISOString(), ends.toISOString(), input.rideCount, input.valueMinor, input.capMinor, input.fundingSource, input.verificationRule]
  );
  await audit(admin.id, "admin.bonus_published", "driver_bonus", res.rows[0].id, { title: input.title, valueMinor: input.valueMinor }, clientIp(req));
  return { bonus: res.rows[0], message: "Driver bonus published" };
});

const patchSchema = z.object({ id: z.string().uuid(), active: z.boolean() });

export const PATCH = api(async (req) => {
  const admin = await requireRole("admin");
  const input = patchSchema.parse(await readJson(req));
  const res = await query("UPDATE driver_bonuses SET active = $2 WHERE id = $1 RETURNING *", [input.id, input.active]);
  if (!res.rows[0]) throw badRequest("Bonus not found");
  await audit(admin.id, "admin.bonus_toggled", "driver_bonus", input.id, { active: input.active }, clientIp(req));
  return { bonus: res.rows[0], message: input.active ? "Bonus activated" : "Bonus paused" };
});

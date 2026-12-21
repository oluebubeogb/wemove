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

const patchSchema = z.object({
  id: z.string().uuid(),
  active: z.boolean().optional(),
  title: z.string().min(3).max(100).optional(),
  description: z.string().min(5).max(500).optional(),
  eligibleArea: z.string().max(60).nullable().optional(),
  startsAt: z.string().optional(),
  endsAt: z.string().optional(),
  rideCount: z.number().int().min(1).max(100).optional(),
  valueMinor: z.number().int().min(100).max(10_000_000).optional(),
  capMinor: z.number().int().min(100).max(1_000_000_000).optional(),
  fundingSource: z.string().min(2).max(80).optional(),
  verificationRule: z.string().min(3).max(200).optional(),
});

export const PATCH = api(async (req) => {
  const admin = await requireRole("admin");
  const input = patchSchema.parse(await readJson(req));
  const rows = await many<{
    id: string; title: string; description: string; eligible_area: string | null; starts_at: string; ends_at: string;
    ride_count: number; value_minor: string; cap_minor: string; funding_source: string; verification_rule: string; active: boolean;
  }>("SELECT * FROM driver_bonuses WHERE id = $1", [input.id]);
  const b = rows[0];
  if (!b) throw badRequest("Bonus not found");
  const starts = input.startsAt ? new Date(input.startsAt) : new Date(b.starts_at);
  const ends = input.endsAt ? new Date(input.endsAt) : new Date(b.ends_at);
  if (Number.isNaN(starts.getTime()) || Number.isNaN(ends.getTime()) || ends <= starts) throw badRequest("Bonus end must be after start");
  const valueMinor = input.valueMinor ?? Number(b.value_minor);
  const capMinor = input.capMinor ?? Number(b.cap_minor);
  if (capMinor < valueMinor) throw badRequest("Cap must be at least the bonus value");
  const active = input.active ?? b.active;
  const res = await query(
    `UPDATE driver_bonuses SET title = $2, description = $3, eligible_area = $4, starts_at = $5, ends_at = $6, ride_count = $7,
       value_minor = $8, cap_minor = $9, funding_source = $10, verification_rule = $11, active = $12
     WHERE id = $1 RETURNING *`,
    [
      input.id,
      input.title ?? b.title,
      input.description ?? b.description,
      input.eligibleArea !== undefined ? input.eligibleArea : b.eligible_area,
      starts.toISOString(),
      ends.toISOString(),
      input.rideCount ?? b.ride_count,
      valueMinor,
      capMinor,
      input.fundingSource ?? b.funding_source,
      input.verificationRule ?? b.verification_rule,
      active,
    ]
  );
  const edited = input.title !== undefined || input.description !== undefined || input.valueMinor !== undefined || input.capMinor !== undefined || input.rideCount !== undefined || input.startsAt !== undefined || input.endsAt !== undefined || input.eligibleArea !== undefined || input.fundingSource !== undefined || input.verificationRule !== undefined;
  await audit(admin.id, edited ? "admin.bonus_updated" : "admin.bonus_toggled", "driver_bonus", input.id, { active, edited }, clientIp(req));
  return { bonus: res.rows[0], message: edited ? "Bonus updated" : active ? "Bonus activated" : "Bonus paused" };
});

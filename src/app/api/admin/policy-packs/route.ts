import { z } from "zod";
import { api, clientIp, readJson } from "@/lib/api";
import { audit, requireRole } from "@/lib/auth";
import { many, withTransaction } from "@/lib/db";

export const GET = api(async () => {
  await requireRole("admin");
  return { packs: await many("SELECT * FROM state_policy_packs ORDER BY state, version DESC") };
});

const schema = z.object({
  state: z.string().min(2).max(40),
  evOnly: z.boolean().default(true),
  licenceRequirements: z.record(z.string(), z.unknown()).default({}),
  permittedGeofenceNames: z.array(z.string().max(120)).default([]),
  notes: z.string().max(2000).optional(),
});

/** POST /api/admin/policy-packs - publish a new state policy pack version (no code changes). */
export const POST = api(async (req) => {
  const admin = await requireRole("admin");
  const input = schema.parse(await readJson(req));
  const pack = await withTransaction(async (tx) => {
    const max = await tx.query<{ v: number }>("SELECT COALESCE(MAX(version), 0) AS v FROM state_policy_packs WHERE state = $1", [input.state]);
    const version = Number(max.rows[0].v) + 1;
    await tx.query("UPDATE state_policy_packs SET active = FALSE, effective_to = now() WHERE state = $1 AND active = TRUE", [input.state]);
    const res = await tx.query(
      `INSERT INTO state_policy_packs (state, version, active, ev_only, licence_requirements, permitted_geofence_names, notes)
       VALUES ($1,$2,TRUE,$3,$4,$5,$6) RETURNING *`,
      [input.state, version, input.evOnly, JSON.stringify(input.licenceRequirements), JSON.stringify(input.permittedGeofenceNames), input.notes ?? null]
    );
    return res.rows[0];
  });
  await audit(admin.id, "admin.policy_pack_published", "state_policy_pack", pack.id, { state: input.state, version: pack.version }, clientIp(req));
  return { pack, message: `Policy pack v${pack.version} active for ${input.state}` };
});

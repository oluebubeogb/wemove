import { z } from "zod";
import { api, badRequest, clientIp, readJson } from "@/lib/api";
import { audit, requireRole } from "@/lib/auth";
import { many, query } from "@/lib/db";

export const GET = api(async () => {
  await requireRole("admin");
  return { geofences: await many("SELECT * FROM geofences ORDER BY class, name") };
});

const schema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().min(3).max(100),
  class: z.enum(["state", "service_area", "pickup_zone", "dropoff_zone", "restricted", "safety_sensitive", "incentive", "availability"]),
  jurisdiction: z.string().min(2).max(40).default("Lagos"),
  polygon: z.array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])).min(3, "A polygon needs at least 3 points"),
  rules: z.record(z.string(), z.unknown()).default({}),
});

/** POST /api/admin/geofences - create or update a geofence. Updates increment the boundary version. */
export const POST = api(async (req) => {
  const admin = await requireRole("admin");
  const input = schema.parse(await readJson(req));
  let fence;
  if (input.id) {
    const cur = await many<{ version: number }>("SELECT version FROM geofences WHERE id = $1", [input.id]);
    if (cur.length === 0) throw badRequest("Geofence not found");
    const res = await query(
      `UPDATE geofences SET name = $2, class = $3, jurisdiction = $4, polygon = $5, rules = $6, version = version + 1, effective_from = now()
       WHERE id = $1 RETURNING *`,
      [input.id, input.name, input.class, input.jurisdiction, JSON.stringify(input.polygon), JSON.stringify(input.rules)]
    );
    fence = res.rows[0];
  } else {
    const res = await query(
      "INSERT INTO geofences (name, class, jurisdiction, polygon, version, rules) VALUES ($1,$2,$3,$4,1,$5) RETURNING *",
      [input.name, input.class, input.jurisdiction, JSON.stringify(input.polygon), JSON.stringify(input.rules)]
    );
    fence = res.rows[0];
  }
  await audit(admin.id, "admin.geofence_saved", "geofence", fence.id, { name: input.name, class: input.class, version: fence.version }, clientIp(req));
  return { geofence: fence, message: `Geofence saved (version ${fence.version})` };
});

const patchSchema = z.object({ id: z.string().uuid(), active: z.boolean() });

export const PATCH = api(async (req) => {
  const admin = await requireRole("admin");
  const input = patchSchema.parse(await readJson(req));
  const res = await query("UPDATE geofences SET active = $2, version = version + 1 WHERE id = $1 RETURNING *", [input.id, input.active]);
  if (!res.rows[0]) throw badRequest("Geofence not found");
  await audit(admin.id, "admin.geofence_toggled", "geofence", input.id, { active: input.active }, clientIp(req));
  return { geofence: res.rows[0], message: input.active ? "Geofence activated" : "Geofence deactivated" };
});

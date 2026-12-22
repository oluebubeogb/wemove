import { z } from "zod";
import { api, badRequest, clientIp, readJson } from "@/lib/api";
import { audit, requireRole } from "@/lib/auth";
import { many, query } from "@/lib/db";

export const GET = api(async () => {
  await requireRole("admin");
  return { corridors: await many("SELECT * FROM corridors ORDER BY name") };
});

const schema = z.object({
  id: z.string().uuid().optional(),
  code: z.string().min(2).max(40).transform((s) => s.trim().toUpperCase()),
  name: z.string().min(3).max(100),
  state: z.string().min(2).max(40),
  description: z.string().max(300).nullable().optional(),
  path: z.array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])).min(2, "A corridor needs at least 2 points"),
  active: z.boolean().default(true),
});

/** POST /api/admin/corridors - create or update a corridor path. */
export const POST = api(async (req) => {
  const admin = await requireRole("admin");
  const input = schema.parse(await readJson(req));
  const clash = await many<{ id: string }>("SELECT id FROM corridors WHERE code = $1", [input.code]);
  if (clash.some((c) => c.id !== input.id)) throw badRequest(`Corridor code ${input.code} already exists`);
  let corridor;
  if (input.id) {
    const cur = await many<{ id: string }>("SELECT id FROM corridors WHERE id = $1", [input.id]);
    if (cur.length === 0) throw badRequest("Corridor not found");
    const res = await query(
      `UPDATE corridors SET code = $2, name = $3, state = $4, description = $5, path = $6, active = $7 WHERE id = $1 RETURNING *`,
      [input.id, input.code, input.name, input.state, input.description ?? null, JSON.stringify(input.path), input.active]
    );
    corridor = res.rows[0];
  } else {
    const res = await query(
      `INSERT INTO corridors (code, name, state, description, path, active) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [input.code, input.name, input.state, input.description ?? null, JSON.stringify(input.path), input.active]
    );
    corridor = res.rows[0];
  }
  await audit(admin.id, input.id ? "admin.corridor_updated" : "admin.corridor_created", "corridor", corridor.id, { code: input.code, name: input.name, points: input.path.length }, clientIp(req));
  return { corridor, message: input.id ? "Corridor updated" : "Corridor created" };
});

const patchSchema = z.object({ id: z.string().uuid(), active: z.boolean() });

export const PATCH = api(async (req) => {
  const admin = await requireRole("admin");
  const input = patchSchema.parse(await readJson(req));
  const res = await query("UPDATE corridors SET active = $2 WHERE id = $1 RETURNING *", [input.id, input.active]);
  if (!res.rows[0]) throw badRequest("Corridor not found");
  await audit(admin.id, "admin.corridor_toggled", "corridor", input.id, { active: input.active }, clientIp(req));
  return { corridor: res.rows[0], message: input.active ? "Corridor activated" : "Corridor deactivated" };
});

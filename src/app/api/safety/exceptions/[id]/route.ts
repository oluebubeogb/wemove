import { z } from "zod";
import { api, notFound, readJson } from "@/lib/api";
import { audit, requirePermission } from "@/lib/auth";
import { one, query } from "@/lib/db";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({ status: z.enum(["open", "reviewing", "resolved", "dismissed"]), note: z.string().max(1000).optional() });

/** PATCH /api/safety/exceptions/:id - safety desk reviews a route/safety exception. */
export const PATCH = api<Ctx>(async (req, ctx) => {
  const user = await requirePermission("safety");
  const { id } = await ctx.params;
  const input = schema.parse(await readJson(req));
  const ex = await one<{ id: string; details: Record<string, unknown> }>("SELECT id, details FROM route_exceptions WHERE id = $1", [id]);
  if (!ex) throw notFound("Exception not found");
  const details = { ...(ex.details || {}), reviewNote: input.note || null, reviewedBy: user.id, reviewedAt: new Date().toISOString() };
  const res = await query(
    `UPDATE route_exceptions SET status = $2, details = $3,
       resolved_at = CASE WHEN $2 IN ('resolved','dismissed') THEN now() ELSE resolved_at END,
       resolved_by = CASE WHEN $2 IN ('resolved','dismissed') THEN $4 ELSE resolved_by END
     WHERE id = $1 RETURNING *`,
    [id, input.status, JSON.stringify(details), user.id]
  );
  await audit(user.id, "exception.reviewed", "route_exception", id, { status: input.status, note: input.note ?? null });
  return { exception: res.rows[0] };
});

import { z } from "zod";
import { api, notFound, readJson } from "@/lib/api";
import { audit, requireUser, userHasPermission } from "@/lib/auth";
import { forbidden } from "@/lib/api";
import { query, one } from "@/lib/db";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({ status: z.enum(["open", "in_review", "resolved", "closed"]), resolution: z.string().max(2000).optional() });

export const PATCH = api<Ctx>(async (req, ctx) => {
  const user = await requireUser();
  const canSupport = await userHasPermission(user, "support");
  if (!canSupport) throw forbidden();
  const { id } = await ctx.params;
  const input = schema.parse(await readJson(req));
  const res = await query("UPDATE support_cases SET status = $2, resolution = COALESCE($3, resolution) WHERE id = $1 RETURNING *", [
    id, input.status, input.resolution ?? null,
  ]);
  if (!res.rows[0]) throw notFound("Case not found");
  await audit(user.id, "support.case_updated", "support_case", id, { status: input.status });
  return { case: res.rows[0] };
});

export const GET = api<Ctx>(async (_req, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const c = await one<{ user_id: string }>("SELECT * FROM support_cases WHERE id = $1", [id]);
  if (!c) throw notFound("Case not found");
  const canSupport = await userHasPermission(user, "support");
  if (c.user_id !== user.id && !canSupport) throw forbidden();
  return { case: c };
});

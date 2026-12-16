import { api, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { endSos } from "@/lib/safety";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/safety/sos/:id/end - idempotent end of SOS from either side. */
export const POST = api<Ctx>(async (req, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const body = await readJson(req);
  const reason = typeof body.reason === "string" ? body.reason.slice(0, 300) : undefined;
  return endSos(id, { id: user.id, roles: user.roles }, user.roles.includes("safety_desk") || user.roles.includes("admin") ? "safety_desk" : "user", reason);
});

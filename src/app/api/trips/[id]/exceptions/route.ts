import { api, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { recordRouteException } from "@/lib/trips";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/trips/:id/exceptions - in-trip report (without confronting the other party). */
export const POST = api<Ctx>(async (req, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const body = await readJson(req);
  const exception = await recordRouteException(user, id, {
    type: String(body.type || "other"),
    severity: (body.severity as "low" | "medium" | "high") || "medium",
    details: { note: typeof body.note === "string" ? body.note.slice(0, 1000) : "" },
  });
  return { exception, message: "Report sent to the safety desk" };
});

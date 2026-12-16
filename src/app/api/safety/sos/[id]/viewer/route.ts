import { api, ApiError, clientIp } from "@/lib/api";
import { audit, requirePermission } from "@/lib/auth";
import { getViewerToken } from "@/lib/safety";

type Ctx = { params: Promise<{ id: string }> };

const RATE = new Map<string, number[]>();

/** POST /api/safety/sos/:id/viewer - safety desk mints a LiveKit viewer token. Staff only. */
export const POST = api<Ctx>(async (req, ctx) => {
  const user = await requirePermission("safety");
  const { id } = await ctx.params;
  const now = Date.now();
  const key = `${user.id}:${id}`;
  const stamps = (RATE.get(key) || []).filter((t) => now - t < 60_000);
  if (stamps.length >= 20) throw new ApiError(429, "Too many viewer token requests");
  stamps.push(now);
  RATE.set(key, stamps);
  const token = await getViewerToken(id, user.id);
  await audit(user.id, "sos.viewer_token", "safety_incident", id, { unavailable: token.unavailable }, clientIp(req));
  return token;
});

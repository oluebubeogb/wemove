import { api } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { renewSosUploadToken } from "@/lib/safety";

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST /api/safety/sos/:id/upload-token
 * Mint a fresh short-lived Smart SOS upload token for the caller's active incident.
 * The browser uses it as X-Session-Token to send complete audio clips straight to Smart SOS.
 */
export const POST = api<Ctx>(async (_req, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  return renewSosUploadToken(id, user);
});

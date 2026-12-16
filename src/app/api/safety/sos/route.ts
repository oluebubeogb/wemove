import { z } from "zod";
import { api, clientIp, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { startSos } from "@/lib/safety";

const schema = z.object({
  tripId: z.string().uuid(),
  bookingId: z.string().uuid().optional(),
  deviceId: z.string().max(120).optional(),
});

/** POST /api/safety/sos - start (or resume) a Smart SOS session for an active trip. */
export const POST = api(async (req) => {
  const user = await requireUser();
  const input = schema.parse(await readJson(req));
  const result = await startSos(user, { ...input, deviceId: input.deviceId || req.headers.get("user-agent")?.slice(0, 100) || "wemove-web" });
  void clientIp(req);
  return result;
});

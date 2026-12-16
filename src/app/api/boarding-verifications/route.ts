import { z } from "zod";
import { api, clientIp, readJson } from "@/lib/api";
import { audit, requireUser } from "@/lib/auth";
import { verifyBoarding } from "@/lib/trips";

const schema = z.object({
  tripId: z.string().uuid(),
  bookingId: z.string().uuid().optional(),
  pin: z.string().max(10).optional(),
  qr: z.string().max(64).optional(),
  method: z.enum(["pin", "qr", "manual"]).optional(),
});

/** POST /api/boarding-verifications - driver verifies PIN / rotating QR before boarding. */
export const POST = api(async (req) => {
  const user = await requireUser();
  const input = schema.parse(await readJson(req));
  try {
    const result = await verifyBoarding(user, input);
    await audit(user.id, "boarding.verified", "trip", input.tripId, { bookingId: result.bookingId, method: input.method || (input.qr ? "qr" : "pin") }, clientIp(req));
    return result;
  } catch (err) {
    await audit(user.id, "boarding.failed", "trip", input.tripId, { bookingId: input.bookingId ?? null }, clientIp(req));
    throw err;
  }
});

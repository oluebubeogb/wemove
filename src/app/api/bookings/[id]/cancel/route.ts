import { api, clientIp, readJson } from "@/lib/api";
import { audit, requireUser } from "@/lib/auth";
import { cancelBooking } from "@/lib/bookings";

type Ctx = { params: Promise<{ id: string }> };

export const POST = api<Ctx>(async (req, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const body = await readJson(req);
  const reason = typeof body.reason === "string" ? body.reason.slice(0, 300) : undefined;
  const booking = await cancelBooking(id, user, reason);
  await audit(user.id, "booking.cancelled", "booking", id, { reason }, clientIp(req));
  return {
    booking,
    message: "Booking cancelled. Authorised payment, Carbon Credits and programme benefit were released.",
  };
});

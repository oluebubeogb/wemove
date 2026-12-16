import { api, clientIp } from "@/lib/api";
import { audit, requireRole } from "@/lib/auth";
import { acceptTrip } from "@/lib/bookings";

type Ctx = { params: Promise<{ id: string }> };

export const POST = api<Ctx>(async (req, ctx) => {
  const driver = await requireRole("driver");
  const { id } = await ctx.params;
  const trip = await acceptTrip(driver, id);
  await audit(driver.id, "driver.accepted_trip", "trip", id, {}, clientIp(req));
  return { trip, message: "Request accepted. Head to the pickup point." };
});

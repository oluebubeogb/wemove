import { api, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getBookingRow, loadBookingForUser } from "@/lib/bookings";
import { one, query } from "@/lib/db";
import { badRequest, forbidden, notFound } from "@/lib/api";

type Ctx = { params: Promise<{ id: string }> };

export const GET = api<Ctx>(async (_req, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const data = await loadBookingForUser(id, user);
  return data;
});

/** PATCH booking notes or guest photo confirmation (sponsor/traveller only). */
export const PATCH = api<Ctx>(async (req, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const b = await getBookingRow(id);
  if (!b) throw notFound("Booking not found");
  if (b.sponsor_user_id !== user.id && b.traveller_user_id !== user.id) throw forbidden();
  const body = await readJson(req);
  if (typeof body.notes === "string") {
    if (body.notes.length > 500) throw badRequest("Notes are too long");
    await query("UPDATE bookings SET notes = $2 WHERE id = $1", [id, body.notes]);
  }
  if (typeof body.guestPhotoUrl === "string" && b.is_guest) {
    await query("UPDATE bookings SET guest_photo_url = $2 WHERE id = $1", [id, body.guestPhotoUrl.slice(0, 500)]);
  }
  return { booking: await one("SELECT * FROM bookings WHERE id = $1", [id]) };
});

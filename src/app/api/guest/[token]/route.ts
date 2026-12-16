import { z } from "zod";
import { api, badRequest, conflict, notFound, readJson } from "@/lib/api";
import { one, query } from "@/lib/db";
import { rotatingQrCode } from "@/lib/ids";
import type { BookingRow, TripRow } from "@/lib/types";

type Ctx = { params: Promise<{ token: string }> };

/** Public (token-protected) view for a guest traveller. No sponsor or driver personal data. */
export const GET = api<Ctx>(async (_req, ctx) => {
  const { token } = await ctx.params;
  const b = await one<BookingRow>("SELECT * FROM bookings WHERE guest_access_token = $1 AND is_guest = TRUE", [token]);
  if (!b) throw notFound("This guest link is not valid");
  const trip = b.trip_id ? await one<TripRow>("SELECT * FROM trips WHERE id = $1", [b.trip_id]) : null;
  const verified = !!b.guest_verified_at;
  return {
    guest: {
      ref: b.ref,
      guestName: b.guest_name,
      category: b.category,
      status: b.is_guest ? b.status : b.status,
      origin: { label: b.origin?.label, address: b.origin?.address, lat: b.origin?.lat, lng: b.origin?.lng },
      destination: { label: b.destination?.label, address: b.destination?.address, lat: b.destination?.lat, lng: b.destination?.lng },
      departureAt: b.departure_at,
      verified,
      verifiedAt: b.guest_verified_at,
      boardingPin: verified ? b.boarding_pin : null,
      qrCode: verified ? rotatingQrCode(b.boarding_qr_secret) : null,
      tripStatus: trip?.status || null,
      vehicle: trip?.vehicle_id ? null : null,
    },
    message: verified ? "Show this PIN or QR code to the driver at boarding." : "Confirm your identity to receive your boarding PIN.",
  };
});

const schema = z.object({
  method: z.enum(["photo", "accessible"]),
  photoUrl: z.string().max(600).optional(),
});

/** Guest confirms identity with a time-limited photo or an accessible alternative. */
export const POST = api<Ctx>(async (req, ctx) => {
  const { token } = await ctx.params;
  const b = await one<BookingRow>("SELECT * FROM bookings WHERE guest_access_token = $1 AND is_guest = TRUE", [token]);
  if (!b) throw notFound("This guest link is not valid");
  const input = schema.parse(await readJson(req));
  if (b.status === "cancelled") throw conflict("This booking was cancelled");
  if (!b.guest_verified_at) {
    if (input.method === "photo" && !input.photoUrl) {
      throw badRequest("A photo is required for photo verification");
    }
    await query("UPDATE bookings SET guest_verified_at = now(), guest_photo_url = $2 WHERE id = $1", [b.id, input.method === "photo" ? input.photoUrl : null]);
    await query("INSERT INTO trip_events (trip_id, booking_id, type, actor_role, payload) VALUES ($1,$2,'guest_verified','guest',$3)", [
      b.trip_id, b.id, JSON.stringify({ method: input.method }),
    ]);
  }
  const fresh = await one<BookingRow>("SELECT * FROM bookings WHERE id = $1", [b.id]);
  return {
    verified: true,
    boardingPin: fresh!.boarding_pin,
    qrCode: rotatingQrCode(fresh!.boarding_qr_secret),
    message: "Identity confirmed. Show the PIN or QR code to the driver at boarding.",
  };
});

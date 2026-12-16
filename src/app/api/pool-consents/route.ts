import { z } from "zod";
import { api, badRequest, conflict, forbidden, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { one, query } from "@/lib/db";
import { DEFAULT_POOL_CONSTRAINTS } from "@/lib/corridor";
import type { BookingRow, TripRow } from "@/lib/types";

const schema = z.object({
  bookingId: z.string().uuid(),
  accepted: z.boolean(),
  maxExtraStops: z.number().int().min(0).max(2).optional(),
  maxAddedMinutes: z.number().int().min(0).max(10).optional(),
});

/** POST /api/pool-consents - explicit consent for pooled insertion (incl. in-motion pools). */
export const POST = api(async (req) => {
  const user = await requireUser();
  const input = schema.parse(await readJson(req));
  const b = await one<BookingRow>("SELECT * FROM bookings WHERE id = $1", [input.bookingId]);
  if (!b) throw badRequest("Booking not found");
  if (b.sponsor_user_id !== user.id && b.traveller_user_id !== user.id) throw forbidden();
  if (["cancelled", "completed", "settled", "in_progress"].includes(b.status)) throw conflict("Consent can no longer be changed for this booking");
  const consent = {
    accepted: input.accepted,
    maxExtraStops: Math.min(input.maxExtraStops ?? DEFAULT_POOL_CONSTRAINTS.maxExtraStops, DEFAULT_POOL_CONSTRAINTS.maxExtraStops),
    maxAddedMinutes: Math.min(input.maxAddedMinutes ?? DEFAULT_POOL_CONSTRAINTS.maxAddedMinutes, DEFAULT_POOL_CONSTRAINTS.maxAddedMinutes),
    acceptedAt: new Date().toISOString(),
  };
  await query("UPDATE bookings SET pool_consent = $2 WHERE id = $1", [b.id, JSON.stringify(consent)]);
  if (b.trip_id) {
    await query("INSERT INTO trip_events (trip_id, booking_id, type, actor_id, actor_role, payload) VALUES ($1,$2,$3,$4,'passenger',$5)", [
      b.trip_id, b.id, input.accepted ? "pool_consent_granted" : "pool_consent_withdrawn", user.id, JSON.stringify(consent),
    ]);
    if (!input.accepted) {
      const trip = await one<TripRow>("SELECT * FROM trips WHERE id = $1", [b.trip_id]);
      if (trip && trip.manifest.filter((s) => s.bookingId !== b.id).length > 0) {
        throw conflict("You share this vehicle with other parties. Cancelling the booking will release your seat and refund your payment.");
      }
    }
  }
  return { consent, message: input.accepted ? "Pooling consent recorded" : "Pooling consent withdrawn" };
});

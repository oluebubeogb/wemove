import { z } from "zod";
import { api, badRequest, forbidden, readJson, notFound } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { one, query } from "@/lib/db";
import type { BookingRow, TripRow } from "@/lib/types";

const schema = z.object({
  bookingId: z.string().uuid(),
  rating: z.number().int().min(1).max(5),
  tags: z.array(z.string().max(40)).max(12).optional(),
  comment: z.string().max(5000).optional(),
});

/**
 * POST /api/reviews - two-sided review after a completed trip.
 * Comments support at least 2,000 characters, structured tags and evidence via support cases.
 */
export const POST = api(async (req) => {
  const user = await requireUser();
  const input = schema.parse(await readJson(req));
  const b = await one<BookingRow>("SELECT * FROM bookings WHERE id = $1", [input.bookingId]);
  if (!b) throw notFound("Booking not found");
  if (!b.trip_id) throw badRequest("Trip not found for booking");
  if (!["completed", "settled"].includes(b.status)) throw badRequest("Reviews open after trip completion");
  const trip = await one<TripRow>("SELECT * FROM trips WHERE id = $1", [b.trip_id]);
  if (!trip) throw notFound("Trip not found");
  const isDriver = trip.driver_user_id === user.id;
  const isParty = b.sponsor_user_id === user.id || b.traveller_user_id === user.id;
  if (!isDriver && !isParty) throw forbidden();
  const toUser = isDriver ? b.sponsor_user_id : trip.driver_user_id;
  if (!toUser) throw badRequest("No review target");

  const existing = await one("SELECT 1 FROM reviews WHERE booking_id = $1 AND from_user = $2", [b.id, user.id]);
  if (existing) throw badRequest("You already reviewed this trip");

  const res = await query(
    "INSERT INTO reviews (trip_id, booking_id, from_user, to_user, rating, tags, comment) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *",
    [trip.id, b.id, user.id, toUser, input.rating, input.tags || [], input.comment ?? null]
  );
  if (!isDriver && trip.driver_user_id) {
    await query(
      `UPDATE driver_profiles SET rating = COALESCE((SELECT ROUND(AVG(r.rating)::numeric, 2) FROM reviews r WHERE r.to_user = $1), rating) WHERE user_id = $1`,
      [trip.driver_user_id]
    );
  }
  return { review: res.rows[0], message: "Thank you for your feedback" };
});

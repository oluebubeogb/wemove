import { z } from "zod";
import { api, clientIp, readJson } from "@/lib/api";
import { audit, requireUser } from "@/lib/auth";
import { createBooking, type BookingInput } from "@/lib/bookings";
import { many } from "@/lib/db";

const place = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  label: z.string().max(200).optional(),
  address: z.string().max(400).optional(),
});

const schema = z.object({
  origin: place,
  destination: place,
  category: z.enum(["Go", "Share", "Commute"]),
  partySize: z.number().int().min(1).max(6).default(1),
  departureAt: z.string().optional(),
  paymentMethod: z.enum(["wallet", "card", "transfer", "ussd", "contactless", "employer"]),
  womenConnect: z.boolean().optional(),
  pooled: z.boolean().optional(),
  poolConsent: z.object({ accepted: z.boolean(), maxExtraStops: z.number().optional(), maxAddedMinutes: z.number().optional() }).optional(),
  useCarbon: z.boolean().optional(),
  benefitProgrammeId: z.string().uuid().optional().nullable(),
  groupId: z.string().uuid().optional().nullable(),
  notes: z.string().max(500).optional(),
  guest: z.object({ name: z.string().min(2).max(80), phone: z.string().min(7).max(20) }).optional().nullable(),
});

export const POST = api(async (req) => {
  const user = await requireUser();
  const input = schema.parse(await readJson(req)) as BookingInput;
  const result = await createBooking(user, input);
  await audit(user.id, "booking.created", "booking", result.booking.id, {
    category: input.category,
    payableMinor: result.booking.payable_minor,
    carbonAppliedMinor: result.booking.carbon_applied_minor,
    joinedPool: result.dispatch?.joinedPool,
    driverAssigned: result.dispatch?.driverAssigned,
  }, clientIp(req));
  return {
    booking: result.booking,
    dispatch: result.dispatch,
    paymentUrl: result.paymentUrl ?? null,
    message: result.dispatch?.message || "Booking confirmed",
  };
});

export const GET = api(async () => {
  const user = await requireUser();
  const bookings = await many(
    `SELECT b.id, b.ref, b.category, b.status, b.seats, b.origin, b.destination, b.departure_at, b.payment_method,
            b.total_minor, b.carbon_applied_minor, b.payable_minor, b.women_connect, b.is_guest, b.guest_name,
            b.guest_access_token, b.boarding_pin, b.created_at, b.trip_id, b.sponsor_user_id, b.traveller_user_id,
            b.fare_breakdown, b.notes, b.cancelled_reason,
            t.status AS trip_status, t.ref AS trip_ref, t.driver_user_id, t.manifest, t.route_path,
            u.full_name AS driver_name, v.make AS vehicle_make, v.model AS vehicle_model, v.colour AS vehicle_colour,
            v.plate AS vehicle_plate, v.public_identifier AS vehicle_identifier,
            (SELECT COUNT(DISTINCT b2.id) FROM bookings b2 WHERE b2.trip_id = b.trip_id AND b2.status NOT IN ('cancelled','payment_failed','expired')) AS parties
     FROM bookings b
     LEFT JOIN trips t ON t.id = b.trip_id
     LEFT JOIN users u ON u.id = t.driver_user_id
     LEFT JOIN vehicles v ON v.id = t.vehicle_id
     WHERE b.sponsor_user_id = $1 OR b.traveller_user_id = $1
     ORDER BY b.created_at DESC LIMIT 60`,
    [user.id]
  );
  return { bookings };
});

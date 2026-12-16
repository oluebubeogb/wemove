import { api } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { many } from "@/lib/db";

export const GET = api(async () => {
  const user = await requireUser();
  const asDriver = user.roles.includes("driver");
  const trips = await many(
    `SELECT t.id, t.ref, t.category, t.status, t.corridor_code, t.seats_used, t.seats_total, t.scheduled_departure_at,
            t.started_at, t.completed_at, t.created_at, t.driver_user_id, t.manifest, t.distance_km, t.duration_min,
            u.full_name AS driver_name, v.make AS vehicle_make, v.model AS vehicle_model, v.plate AS vehicle_plate,
            (SELECT COUNT(*) FROM bookings b WHERE b.trip_id = t.id AND b.status NOT IN ('cancelled','payment_failed','expired')) AS parties
     FROM trips t
     LEFT JOIN users u ON u.id = t.driver_user_id
     LEFT JOIN vehicles v ON v.id = t.vehicle_id
     WHERE ($1::boolean AND t.driver_user_id = $2)
        OR EXISTS (SELECT 1 FROM bookings b WHERE b.trip_id = t.id AND (b.sponsor_user_id = $2 OR b.traveller_user_id = $2))
     ORDER BY t.created_at DESC LIMIT 40`,
    [asDriver, user.id]
  );
  return { trips };
});

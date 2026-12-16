import { api } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { many, one } from "@/lib/db";

/** GET /api/driver/requests - open trip requests the driver is eligible to accept. */
export const GET = api(async () => {
  const driver = await requireRole("driver");
  const profile = await one<{ status: string }>("SELECT status FROM driver_profiles WHERE user_id = $1", [driver.id]);
  const vehicle = await one<{ capacity: number; plate: string }>(
    `SELECT v.capacity, v.plate FROM fleet_assignments fa JOIN vehicles v ON v.id = fa.vehicle_id
     WHERE fa.driver_user_id = $1 AND fa.active AND (fa.to_date IS NULL OR fa.to_date >= CURRENT_DATE)
       AND v.is_ev = TRUE AND v.status = 'active' AND v.inspection_expires_at IS NOT NULL AND v.inspection_expires_at > now()
     ORDER BY fa.from_date DESC LIMIT 1`,
    [driver.id]
  );
  const eligible = profile?.status === "approved" && !!vehicle;
  if (!eligible) {
    return { eligible: false, reason: !profile ? "Complete driver onboarding" : profile.status !== "approved" ? `Driver profile is ${profile.status}` : "No active EV vehicle with a valid inspection is assigned to you", requests: [] };
  }
  const gender = await one<{ gender: string | null }>("SELECT gender FROM users WHERE id = $1", [driver.id]);
  const requests = await many(
    `SELECT t.id, t.ref, t.category, t.status, t.corridor_code, t.seats_used, t.seats_total, t.distance_km, t.duration_min,
            t.scheduled_departure_at, t.created_at,
            c.name AS corridor_name,
            b.origin->>'label' AS origin_label, b.origin->>'address' AS origin_address,
            b.destination->>'label' AS destination_label, b.destination->>'address' AS destination_address,
            b.women_connect, b.fare_breakdown->'settlement'->>'driverGrossMinor' AS driver_gross_minor, b.seats AS seats
     FROM trips t
     JOIN LATERAL (SELECT * FROM bookings bb WHERE bb.trip_id = t.id AND bb.status NOT IN ('cancelled','payment_failed','expired') ORDER BY bb.created_at LIMIT 1) b ON TRUE
     LEFT JOIN corridors c ON c.id = t.corridor_id
     WHERE t.status = 'searching' AND t.driver_user_id IS NULL AND t.seats_used <= $1
       AND ($2::boolean = FALSE OR EXISTS (SELECT 1 FROM bookings bb WHERE bb.trip_id = t.id AND bb.women_connect = TRUE) = FALSE)
       AND NOT EXISTS (
         SELECT 1 FROM pairing_blocks pb WHERE pb.blocked_user_id = $3 AND pb.user_id IN (b.sponsor_user_id, b.traveller_user_id)
       )
     ORDER BY t.scheduled_departure_at ASC NULLS LAST, t.created_at ASC LIMIT 20`,
    [vehicle.capacity, gender?.gender !== "female", driver.id]
  );
  return { eligible: true, vehicle: { plate: vehicle.plate, capacity: vehicle.capacity }, requests, gender: gender?.gender === "female" ? "female" : "other" };
});

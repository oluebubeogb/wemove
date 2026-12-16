import { redirect } from "next/navigation";
import { getAuthUser } from "@/lib/auth";
import { many, one, query } from "@/lib/db";
import { getBalanceByCode } from "@/lib/ledger";
import { listCorridors } from "@/lib/policy";
import DriverClient from "@/components/DriverClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Driver" };

export default async function DriverPage() {
  const user = await getAuthUser();
  if (!user) redirect("/login");

  const [profile, availability, vehicles, corridors, activeTrip] = await Promise.all([
    one<{ user_id: string; licence_number: string | null; licence_expiry: string | null; status: string; guarantor_name: string | null; guarantor_phone: string | null; guarantor_consented: boolean; orientation_completed: boolean; rating: string; completed_trips: number }>(
      "SELECT * FROM driver_profiles WHERE user_id = $1", [user.id]
    ),
    one<{ available: boolean; corridor_id: string | null; radius_km: string; lat: number | null; lng: number | null }>(
      "SELECT available, corridor_id, radius_km, lat, lng FROM driver_availability WHERE driver_user_id = $1", [user.id]
    ),
    many<{ id: string; plate: string; make: string; model: string; colour: string; capacity: number; inspection_expires_at: string | null; status: string; public_identifier: string; owner_name: string }>(
      `SELECT v.id, v.plate, v.make, v.model, v.colour, v.capacity, v.inspection_expires_at, v.status, v.public_identifier, u.full_name AS owner_name
       FROM fleet_assignments fa JOIN vehicles v ON v.id = fa.vehicle_id JOIN users u ON u.id = v.owner_user_id
       WHERE fa.driver_user_id = $1 AND fa.active AND (fa.to_date IS NULL OR fa.to_date >= CURRENT_DATE)
       ORDER BY fa.from_date DESC`,
      [user.id]
    ),
    listCorridors(),
    one<{ id: string }>("SELECT id FROM trips WHERE driver_user_id = $1 AND status IN ('assigned','driver_arriving','arrived','boarding_verified','in_progress') ORDER BY created_at DESC LIMIT 1", [user.id]),
  ]);

  const vehicle = vehicles.find((v) => v.inspection_expires_at && new Date(v.inspection_expires_at).getTime() > Date.now() && v.status === "active" && v.capacity) || null;
  const staleVehicle = vehicles[0] && !vehicle ? vehicles[0] : null;
  const genderRow = await one<{ gender: string | null }>("SELECT gender FROM users WHERE id = $1", [user.id]);
  const isFemale = genderRow?.gender === "female";
  const approved = profile?.status === "approved";
  const eligible = approved && !!vehicle && !activeTrip;

  const requests = eligible
    ? await many<{ id: string; ref: string; category: string; corridor_code: string | null; corridor_name: string | null; seats_used: number; distance_km: string; duration_min: number; scheduled_departure_at: string | null; origin_label: string | null; origin_address: string | null; destination_label: string | null; destination_address: string | null; women_connect: boolean; driver_gross_minor: string | null }>(
        `SELECT t.id, t.ref, t.category, t.corridor_code, t.seats_used, t.distance_km, t.duration_min, t.scheduled_departure_at,
                c.name AS corridor_name, b.origin->>'label' AS origin_label, b.origin->>'address' AS origin_address,
                b.destination->>'label' AS destination_label, b.destination->>'address' AS destination_address, b.women_connect,
                b.fare_breakdown->'settlement'->>'driverGrossMinor' AS driver_gross_minor
         FROM trips t
         JOIN LATERAL (SELECT * FROM bookings bb WHERE bb.trip_id = t.id AND bb.status NOT IN ('cancelled','payment_failed','expired') ORDER BY bb.created_at LIMIT 1) b ON TRUE
         LEFT JOIN corridors c ON c.id = t.corridor_id
         WHERE t.status = 'searching' AND t.driver_user_id IS NULL AND t.seats_used <= $1
           AND ($2::boolean OR NOT EXISTS (SELECT 1 FROM bookings bb WHERE bb.trip_id = t.id AND bb.women_connect = TRUE))
           AND NOT EXISTS (SELECT 1 FROM pairing_blocks pb WHERE pb.blocked_user_id = $3 AND pb.user_id IN (b.sponsor_user_id, b.traveller_user_id))
         ORDER BY t.scheduled_departure_at ASC NULLS LAST, t.created_at ASC LIMIT 20`,
        [vehicle?.capacity ?? 4, isFemale, user.id]
      )
    : [];

  const [payable, trips, bonuses, claims] = await Promise.all([
    getBalanceByCode({ query }, `driver_payable:${user.id}`),
    many<{ id: string; ref: string; category: string; completed_at: string; corridor_code: string | null; fare_breakdown: Record<string, unknown>; booking_ref: string }>(
      `SELECT t.id, t.ref, t.category, t.completed_at, t.corridor_code, b.fare_breakdown, b.ref AS booking_ref
       FROM trips t JOIN bookings b ON b.trip_id = t.id
       WHERE t.driver_user_id = $1 AND t.status IN ('completed','settled') AND b.status IN ('completed','settled')
       ORDER BY t.completed_at DESC NULLS LAST LIMIT 15`,
      [user.id]
    ),
    many<{ id: string; title: string; description: string; eligible_area: string | null; starts_at: string; ends_at: string; ride_count: number; value_minor: string; cap_minor: string; funding_source: string; verification_rule: string; active: boolean }>(
      "SELECT * FROM driver_bonuses WHERE active = TRUE AND ends_at > now() ORDER BY created_at DESC LIMIT 8"
    ),
    many<{ bonus_id: string; status: string; amount_minor: string }>("SELECT bonus_id, status, amount_minor FROM bonus_claims WHERE driver_id = $1", [user.id]),
  ]);

  const earnings = trips.map((t) => {
    const b = t.fare_breakdown as { settlement?: { driverGrossMinor: number; platformRevenueMinor: number; taxesMinor: number } };
    const s = b?.settlement || { driverGrossMinor: 0, platformRevenueMinor: 0, taxesMinor: 0 };
    return { tripId: t.id, ref: t.ref, bookingRef: t.booking_ref, category: t.category, completedAt: t.completed_at, corridor: t.corridor_code, grossMinor: s.driverGrossMinor, platformFeeMinor: s.platformRevenueMinor, taxesMinor: s.taxesMinor, netMinor: s.driverGrossMinor };
  });

  return (
    <DriverClient
      profile={profile}
      availability={availability}
      vehicle={vehicle}
      staleVehicle={staleVehicle ? { plate: staleVehicle.plate, inspection_expires_at: staleVehicle.inspection_expires_at, status: staleVehicle.status } : null}
      corridors={corridors.map((c) => ({ id: c.id, code: c.code, name: c.name, lat: c.path && c.path.length > 0 ? c.path[Math.floor(c.path.length / 2)][1] : 6.52, lng: c.path && c.path.length > 0 ? c.path[Math.floor(c.path.length / 2)][0] : 3.38 }))}
      requests={requests}
      activeTripId={activeTrip?.id || null}
      eligible={eligible}
      approved={approved}
      isFemale={isFemale}
      earnings={{ payableMinor: payable.balanceMinor, completedTrips: profile?.completed_trips ?? 0, rating: profile?.rating ?? "5.00", trips: earnings }}
      bonuses={bonuses.map((b) => ({ ...b, value_minor: Number(b.value_minor), cap_minor: Number(b.cap_minor), claimed: claims.some((c) => c.bonus_id === b.id && ["approved", "paid"].includes(c.status)) }))}
      payouts={await many<{ id: string; amount_minor: string; created_at: string; provider_ref: string | null }>("SELECT id, amount_minor, created_at, provider_ref FROM payments WHERE user_id = $1 AND purpose = 'payout' ORDER BY created_at DESC LIMIT 5", [user.id])}
    />
  );
}

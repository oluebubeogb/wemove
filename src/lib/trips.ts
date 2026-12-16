import type { Queryable, Tx } from "./db";
import { many, one, query, withTransaction } from "./db";
import { ApiError, badRequest, conflict, forbidden, notFound } from "./api";
import type { AuthUser } from "./auth";
import { rotatingQrCode, verifyRotatingQr } from "./ids";
import { Accounts, postTransaction, settleTripLedger } from "./ledger";
import { releaseBookingAuthorisation } from "./payments";
import { projectOntoPath, type LatLng } from "./geo";
import type { BookingRow, SafetyIncidentRow, TripRow, TripStop } from "./types";
import { assertTransition, canTransition } from "./trip-state";

function event(
  tx: Queryable,
  tripId: string,
  type: string,
  actorId: string | null,
  actorRole: string,
  payload: Record<string, unknown> = {},
  bookingId?: string | null
) {
  return tx.query(
    "INSERT INTO trip_events (trip_id, booking_id, type, actor_id, actor_role, payload) VALUES ($1,$2,$3,$4,$5,$6)",
    [tripId, bookingId ?? null, type, actorId, actorRole, JSON.stringify(payload)]
  );
}

export async function getTripForUser(tripId: string, user: AuthUser) {
  const trip = await one<TripRow>("SELECT * FROM trips WHERE id = $1", [tripId]);
  if (!trip) throw notFound("Trip not found");
  const isDriver = trip.driver_user_id === user.id;
  const isParty = await one("SELECT 1 FROM bookings WHERE trip_id = $1 AND (sponsor_user_id = $2 OR traveller_user_id = $2) LIMIT 1", [tripId, user.id]);
  if (!isDriver && !isParty && !user.roles.includes("admin") && !user.roles.includes("safety_desk")) throw forbidden();
  const bookings = await many<BookingRow>("SELECT * FROM bookings WHERE trip_id = $1 ORDER BY created_at", [tripId]);
  const events = await many("SELECT * FROM trip_events WHERE trip_id = $1 ORDER BY id DESC LIMIT 60", [tripId]);
  const driver = trip.driver_user_id
    ? await one("SELECT u.id, u.full_name, u.phone, u.gender, dp.rating, dp.completed_trips FROM users u LEFT JOIN driver_profiles dp ON dp.user_id = u.id WHERE u.id = $1", [trip.driver_user_id])
    : null;
  const vehicle = trip.vehicle_id ? await one("SELECT id, make, model, colour, plate, public_identifier, capacity, is_ev, ownership_type, inspection_expires_at FROM vehicles WHERE id = $1", [trip.vehicle_id]) : null;
  const latest = await one("SELECT lat, lng, speed_kmh, accuracy_m, recorded_at FROM trip_telemetry WHERE trip_id = $1 ORDER BY recorded_at DESC LIMIT 1", [tripId]);
  const exceptions = await many("SELECT * FROM route_exceptions WHERE trip_id = $1 ORDER BY created_at DESC LIMIT 20", [tripId]);
  const activeSos = await one<SafetyIncidentRow>("SELECT * FROM safety_incidents WHERE trip_id = $1 AND status IN ('active','active_local') ORDER BY started_at DESC LIMIT 1", [tripId]);

  // Hide boarding credentials from the driver; give parties a rotating QR credential (never the secret).
  const safeBookings = bookings.map((b) => {
    const { boarding_qr_secret, ...rest } = b;
    if (isDriver) {
      const { boarding_pin: _pin, ...withoutPin } = rest;
      return withoutPin;
    }
    return { ...rest, qrCode: rotatingQrCode(boarding_qr_secret), qrSeconds: 30 - (Math.floor(Date.now() / 1000) % 30) };
  });

  return {
    trip,
    bookings: safeBookings,
    events,
    driver,
    vehicle,
    latestLocation: latest,
    exceptions,
    activeSos: activeSos || null,
    isDriver,
    viewer: { id: user.id, roles: user.roles },
  };
}

type DriverAction = "arriving" | "arrived" | "start" | "complete" | "driver_cancel" | "vehicle_failure";

export async function driverTripAction(driver: AuthUser, tripId: string, action: DriverAction, payload: Record<string, unknown> = {}) {
  const trip = await one<TripRow>("SELECT * FROM trips WHERE id = $1", [tripId]);
  if (!trip) throw notFound("Trip not found");
  if (trip.driver_user_id !== driver.id && !driver.roles.includes("admin")) throw forbidden("Only the assigned driver can update this trip");

  if (action === "arriving" || action === "arrived") {
    const next = action === "arriving" ? "driver_arriving" : "arrived";
    if (trip.status === next) return { trip, message: "Already updated" };
    return withTransaction(async (tx) => {
      const locked = await tx.query<TripRow>("SELECT * FROM trips WHERE id = $1 FOR UPDATE", [tripId]);
      assertTransition(locked.rows[0].status, next);
      await tx.query("UPDATE trips SET status = $2 WHERE id = $1", [tripId, next]);
      await tx.query("UPDATE bookings SET status = $2 WHERE trip_id = $1 AND status IN ('assigned','driver_arriving','arrived')", [tripId, next]);
      await event(tx, tripId, next === "arrived" ? "driver_arrived" : "driver_arriving", driver.id, "driver", payload);
      return { trip: (await tx.query<TripRow>("SELECT * FROM trips WHERE id = $1", [tripId])).rows[0], message: next === "arrived" ? "Marked as arrived" : "Passenger notified that you are on the way" };
    });
  }

  if (action === "start") {
    return withTransaction(async (tx) => {
      const locked = await tx.query<TripRow>("SELECT * FROM trips WHERE id = $1 FOR UPDATE", [tripId]);
      const t = locked.rows[0];
      const activeBookings = await tx.query<BookingRow>("SELECT * FROM bookings WHERE trip_id = $1 AND status NOT IN ('cancelled','payment_failed','expired')", [tripId]);
      if (activeBookings.rows.length === 0) throw conflict("No active bookings on this trip");
      const unverified = activeBookings.rows.filter((b) => b.status !== "boarding_verified");
      if (unverified.length > 0) throw badRequest("Verify boarding for every passenger before starting the trip");
      if (!canTransition(t.status, "in_progress") && t.status !== "in_progress") throw badRequest(`Cannot start trip from ${t.status}`);
      await tx.query("UPDATE trips SET status = 'in_progress', started_at = COALESCE(started_at, now()) WHERE id = $1", [tripId]);
      await tx.query("UPDATE bookings SET status = 'in_progress' WHERE trip_id = $1 AND status = 'boarding_verified'", [tripId]);
      await event(tx, tripId, "trip_started", driver.id, "driver", payload);
      return { trip: (await tx.query<TripRow>("SELECT * FROM trips WHERE id = $1", [tripId])).rows[0], message: "Trip started" };
    });
  }

  if (action === "complete") {
    return withTransaction(async (tx) => {
      const locked = await tx.query<TripRow>("SELECT * FROM trips WHERE id = $1 FOR UPDATE", [tripId]);
      const t = locked.rows[0];
      if (t.status === "settled") return { trip: t, message: "Trip already settled" };
      assertTransition(t.status, "completed");
      const started = t.started_at ? new Date(t.started_at).getTime() : Date.now();
      const actualDuration = Math.max(1, Math.round((Date.now() - started) / 60000));
      const telemetry = await tx.query<{ n: string }>("SELECT COUNT(*) AS n FROM trip_telemetry WHERE trip_id = $1", [tripId]);
      const actualDistance = Number(t.distance_km) || Number(t.duration_min) / 60 * 24;
      await tx.query(
        "UPDATE trips SET status = 'completed', completed_at = now(), actual_distance_km = $2, actual_duration_min = $3 WHERE id = $1",
        [tripId, Number(actualDistance.toFixed(2)), actualDuration]
      );
      await tx.query("UPDATE bookings SET status = 'completed' WHERE trip_id = $1 AND status IN ('in_progress','boarding_verified')", [tripId]);
      await event(tx, tripId, "trip_completed", driver.id, "driver", { ...payload, telemetryPoints: Number(telemetry.rows[0].n) });

      const bookings = await tx.query<BookingRow>("SELECT * FROM bookings WHERE trip_id = $1 ORDER BY created_at", [tripId]);
      for (const b of bookings.rows) {
        if (b.status === "completed") await settleBookingTx(tx, t, b, t.driver_user_id as string);
      }
      const alreadyCounted = await tx.query("SELECT 1 FROM trip_events WHERE trip_id = $1 AND type = 'driver_trip_counted' LIMIT 1", [tripId]);
      if (alreadyCounted.rows.length === 0) {
        await tx.query("UPDATE driver_profiles SET completed_trips = completed_trips + 1 WHERE user_id = $1", [t.driver_user_id]);
        await event(tx, tripId, "driver_trip_counted", null, "system", {});
      }
      await tx.query("UPDATE driver_availability SET available = TRUE, updated_at = now() WHERE driver_user_id = $1", [t.driver_user_id]);
      const finalTrip = (await tx.query<TripRow>("SELECT * FROM trips WHERE id = $1", [tripId])).rows[0];
      return { trip: finalTrip, message: "Trip completed and settled" };
    });
  }

  if (action === "driver_cancel" || action === "vehicle_failure") {
    const next = action === "vehicle_failure" ? "vehicle_failure" : "driver_cancelled";
    return withTransaction(async (tx) => {
      const locked = await tx.query<TripRow>("SELECT * FROM trips WHERE id = $1 FOR UPDATE", [tripId]);
      const t = locked.rows[0];
      if (!["assigned", "driver_arriving", "arrived"].includes(t.status)) throw conflict("This trip can no longer be cancelled by the driver");
      await tx.query("UPDATE trips SET status = $2 WHERE id = $1", [tripId, next]);
      const bookings = await tx.query<BookingRow>("SELECT * FROM bookings WHERE trip_id = $1 AND status NOT IN ('cancelled','settled','payment_failed','expired')", [tripId]);
      for (const b of bookings.rows) {
        await releaseBookingSideEffects(tx, b, `Driver reported ${next.replace("_", " ")}`);
        await tx.query("UPDATE bookings SET status = 'cancelled', cancelled_reason = $2 WHERE id = $1", [b.id, `Driver: ${next.replace("_", " ")}`]);
      }
      await tx.query("UPDATE seat_reservations SET status = 'released', released_at = now() WHERE trip_id = $1 AND status = 'reserved'", [tripId]);
      await tx.query("UPDATE trips SET seats_used = 0 WHERE id = $1", [tripId]);
      await tx.query("UPDATE driver_availability SET available = TRUE, updated_at = now() WHERE driver_user_id = $1", [t.driver_user_id]);
      await tx.query(
        "INSERT INTO support_cases (user_id, trip_id, kind, subject, description) VALUES ($1,$2,$3,$4,$5)",
        [
          driver.id,
          tripId,
          next === "vehicle_failure" ? "vehicle_failure" : "driver_cancelled",
          next === "vehicle_failure" ? "Vehicle failure reported - passengers released and refunded" : "Driver cancelled trip",
          `Driver reported ${next.replace("_", " ")} on trip ${t.ref}. Passengers were released and refunds processed. Reassignment and fare review may apply. ${JSON.stringify(payload)}`,
        ]
      );
      await event(tx, tripId, next, driver.id, "driver", payload);
      return { trip: (await tx.query<TripRow>("SELECT * FROM trips WHERE id = $1", [tripId])).rows[0], message: next === "vehicle_failure" ? "Vehicle failure recorded. Passengers were notified and refunded." : "Trip cancelled. Passengers were notified and refunded." };
    });
  }

  throw badRequest("Unknown action");
}

async function releaseBookingSideEffects(tx: Queryable, b: BookingRow, reason: string) {
  await releaseBookingAuthorisation(tx, {
    bookingId: b.id,
    sponsorUserId: b.sponsor_user_id,
    amountMinor: Number(b.fare_breakdown?.payableMinor ?? b.payable_minor),
    method: b.payment_method,
    groupId: b.group_id,
    reason,
  });
  const br = await tx.query<{ id: string; programme_id: string; amount_minor: string }>(
    "SELECT id, programme_id, amount_minor FROM budget_reservations WHERE booking_id = $1 AND status = 'reserved' FOR UPDATE",
    [b.id]
  );
  for (const r of br.rows) {
    await tx.query("UPDATE programmes SET reserved_minor = GREATEST(0, reserved_minor - $2) WHERE id = $1", [r.programme_id, Number(r.amount_minor)]);
    await tx.query("UPDATE budget_reservations SET status = 'released', updated_at = now() WHERE id = $1", [r.id]);
  }
  const carbon = Number(b.fare_breakdown?.carbonAppliedMinor || 0);
  if (carbon > 0) {
    const already = await tx.query("SELECT 1 FROM carbon_ledger WHERE reference = $1 AND reason = 'refund' LIMIT 1", [b.id]);
    if (already.rows.length === 0) {
      await tx.query(
        "INSERT INTO carbon_balances (user_id, balance_minor) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET balance_minor = carbon_balances.balance_minor + $2, updated_at = now()",
        [b.sponsor_user_id, carbon]
      );
      await tx.query("INSERT INTO carbon_ledger (user_id, delta_minor, reason, reference) VALUES ($1,$2,'refund',$3)", [b.sponsor_user_id, carbon, b.id]);
    }
  }
  await tx.query("UPDATE seat_reservations SET status = 'released', released_at = now() WHERE booking_id = $1 AND status = 'reserved'", [b.id]);
}

export async function verifyBoarding(
  actor: AuthUser,
  input: { tripId: string; bookingId?: string; pin?: string; qr?: string; method?: "pin" | "qr" | "manual" }
) {
  const trip = await one<TripRow>("SELECT * FROM trips WHERE id = $1", [input.tripId]);
  if (!trip) throw notFound("Trip not found");
  const isDriver = trip.driver_user_id === actor.id;
  const isAdmin = actor.roles.includes("admin") || actor.roles.includes("safety_desk");
  if (!isDriver && !isAdmin) throw forbidden("Only the assigned driver can verify boarding");
  if (trip.status !== "arrived") throw conflict("Boarding can only be verified after the driver marks arrival");
  if (!trip.vehicle_id) throw conflict("Trip has no verified EV vehicle");

  const booking = input.bookingId
    ? await one<BookingRow>("SELECT * FROM bookings WHERE id = $1 AND trip_id = $2", [input.bookingId, input.tripId])
    : await one<BookingRow>("SELECT * FROM bookings WHERE trip_id = $1 AND status = 'arrived' ORDER BY created_at LIMIT 1", [input.tripId]);
  if (!booking) throw notFound("No booking is waiting to board on this trip");
  if (booking.status !== "arrived") throw conflict(`Booking is ${booking.status}, not waiting for boarding`);

  // Verify vehicle identifier: the driver's active assignment must match the trip vehicle.
  const vehicleOk = await one(
    `SELECT 1 FROM fleet_assignments WHERE driver_user_id = $1 AND vehicle_id = $2 AND active = TRUE AND (to_date IS NULL OR to_date >= CURRENT_DATE) LIMIT 1`,
    [trip.driver_user_id, trip.vehicle_id]
  );
  if (!vehicleOk && !isAdmin) throw forbidden("Vehicle is not assigned to this driver");

  let verified = false;
  const method = input.method || (input.qr ? "qr" : "pin");
  if (method === "pin" && input.pin) verified = String(input.pin).trim() === booking.boarding_pin;
  else if (method === "qr" && input.qr) verified = verifyRotatingQr(booking.boarding_qr_secret, String(input.qr).trim());
  else if (method === "manual" && isAdmin) verified = true;

  await query("INSERT INTO boarding_events (trip_id, booking_id, method, verified, actor_id) VALUES ($1,$2,$3,$4,$5)", [
    input.tripId, booking.id, method, verified, actor.id,
  ]);

  if (!verified) {
    await event({ query }, input.tripId, "boarding_failed", actor.id, isDriver ? "driver" : "admin", { bookingId: booking.id, method }, booking.id);
    throw badRequest("Boarding credential is not valid. Do not start the trip. Ask the passenger for the current PIN or QR code, or contact support.");
  }

  return withTransaction(async (tx) => {
    const b = await tx.query<BookingRow>("SELECT * FROM bookings WHERE id = $1 FOR UPDATE", [booking.id]);
    if (b.rows[0].status !== "arrived") throw conflict("Booking was already processed");
    await tx.query("UPDATE bookings SET status = 'boarding_verified' WHERE id = $1", [booking.id]);
    await event(tx, input.tripId, "boarding_verified", actor.id, isDriver ? "driver" : "admin", { bookingId: booking.id, method, vehicleId: trip.vehicle_id, driverId: trip.driver_user_id }, booking.id);
    const pending = await tx.query<{ n: string }>("SELECT COUNT(*) AS n FROM bookings WHERE trip_id = $1 AND status NOT IN ('boarding_verified','cancelled','payment_failed','expired')", [input.tripId]);
    if (Number(pending.rows[0].n) === 0) {
      const t = await tx.query<TripRow>("SELECT * FROM trips WHERE id = $1 FOR UPDATE", [input.tripId]);
      if (t.rows[0].status === "arrived") {
        await tx.query("UPDATE trips SET status = 'boarding_verified' WHERE id = $1", [input.tripId]);
      }
    }
    return {
      verified: true,
      bookingId: booking.id,
      tripStatus: (await tx.query<TripRow>("SELECT status FROM trips WHERE id = $1", [input.tripId])).rows[0].status,
      message: "Boarding verified. The driver can start the trip.",
    };
  });
}

/** Complete settlement for a booking (inside the trip completion transaction). */
export async function settleBookingTx(tx: Tx, trip: TripRow, booking: BookingRow, driverUserId: string) {
  const existing = await tx.query<{ status: string }>("SELECT status FROM bookings WHERE id = $1 FOR UPDATE", [booking.id]);
  if (existing.rows[0]?.status === "settled") return;
  const breakdown = booking.fare_breakdown;

  // Capture reserved programme budget atomically.
  let benefit: { programmeId: string; programmeName: string; amountMinor: number } | null = null;
  const br = await tx.query<{ id: string; programme_id: string; amount_minor: string; status: string }>(
    "SELECT id, programme_id, amount_minor, status FROM budget_reservations WHERE booking_id = $1 FOR UPDATE",
    [booking.id]
  );
  if (br.rows[0] && br.rows[0].status === "reserved") {
    const prog = await tx.query<{ id: string; name: string; reserved_minor: string; spent_minor: string }>(
      "SELECT id, name, reserved_minor, spent_minor FROM programmes WHERE id = $1 FOR UPDATE",
      [br.rows[0].programme_id]
    );
    const p = prog.rows[0];
    if (p) {
      const amt = Number(br.rows[0].amount_minor);
      await tx.query("UPDATE programmes SET reserved_minor = GREATEST(0, reserved_minor - $2), spent_minor = spent_minor + $2 WHERE id = $1", [p.id, amt]);
      await tx.query("UPDATE budget_reservations SET status = 'captured', updated_at = now() WHERE id = $1", [br.rows[0].id]);
      benefit = { programmeId: p.id, programmeName: p.name, amountMinor: amt };
    }
  }

  await settleTripLedger(tx, {
    tripId: trip.id,
    bookingId: booking.id,
    sponsorUserId: booking.sponsor_user_id,
    driverUserId,
    jurisdiction: trip.jurisdiction,
    farePolicyVersion: trip.fare_policy_version,
    taxPolicyVersion: trip.tax_policy_version,
    paymentMethod: booking.payment_method,
    breakdown,
    benefit,
  });

  await tx.query("UPDATE bookings SET status = 'settled' WHERE id = $1", [booking.id]);
  await tx.query("UPDATE seat_reservations SET status = 'completed' WHERE trip_id = $1 AND booking_id = $2", [trip.id, booking.id]);
  await event(tx, trip.id, "booking_settled", null, "system", { bookingId: booking.id, totalMinor: breakdown.totalMinor, payableMinor: breakdown.payableMinor }, booking.id);

  // Loyalty reward for the passenger.
  if (booking.sponsor_user_id) {
    await tx.query(
      "INSERT INTO rewards (user_id, type, points, description, status, metadata) VALUES ($1,'loyalty',50,'Completed ride','granted',$2)",
      [booking.sponsor_user_id, JSON.stringify({ bookingId: booking.id })]
    );
  }

  // Referral qualifies after the referee's first settled ride.
  const ref = await tx.query<{ id: string; referrer_id: string; reward_minor: string }>(
    "SELECT id, referrer_id, reward_minor FROM referrals WHERE referee_id = $1 AND status = 'pending' FOR UPDATE",
    [booking.sponsor_user_id]
  );
  if (ref.rows[0]) {
    const r = ref.rows[0];
    await tx.query("UPDATE referrals SET status = 'rewarded', qualified_at = now() WHERE id = $1", [r.id]);
    if (Number(r.reward_minor) > 0) {
      await postTransaction(tx, {
        idempotencyKey: `referral-reward:${r.id}`,
        externalRef: r.id,
        memo: "Referral reward",
        entries: [
          { account: Accounts.promoLiability(), direction: "debit", amountMinor: Number(r.reward_minor), beneficiary: "passenger", memo: "Referral reward funded" },
          { account: Accounts.wallet(r.referrer_id), direction: "credit", amountMinor: Number(r.reward_minor), beneficiary: "passenger", memo: "Referral reward" },
        ],
      });
      await tx.query(
        "INSERT INTO rewards (user_id, type, amount_minor, description, status, metadata) VALUES ($1,'referral',$2,'Referral reward - friend completed first ride','granted',$3)",
        [r.referrer_id, Number(r.reward_minor), JSON.stringify({ refereeId: booking.sponsor_user_id, bookingId: booking.id })]
      );
    }
  }

  // Driver bonuses: published before opt-in, verified by completed trips in window.
  const driver = await tx.query<{ n: string }>("SELECT COUNT(*) AS n FROM trips WHERE driver_user_id = $1 AND status IN ('completed','settled') AND completed_at IS NOT NULL AND completed_at >= $2 AND completed_at <= $3", [
    driverUserId,
    new Date(0).toISOString(),
    new Date().toISOString(),
  ]);
  void driver;
  const bonuses = await tx.query<{
    id: string; title: string; eligible_area: string | null; starts_at: string; ends_at: string; ride_count: number; value_minor: string; cap_minor: string; funding_source: string;
  }>("SELECT * FROM driver_bonuses WHERE active = TRUE AND now() BETWEEN starts_at AND ends_at");
  for (const bonus of bonuses.rows) {
    if (bonus.eligible_area && trip.corridor_code && bonus.eligible_area !== trip.corridor_code) continue;
    const countRes = await tx.query<{ n: string }>(
      "SELECT COUNT(*) AS n FROM trips WHERE driver_user_id = $1 AND status IN ('completed','settled') AND completed_at >= $2 AND completed_at <= $3",
      [driverUserId, bonus.starts_at, bonus.ends_at]
    );
    if (Number(countRes.rows[0].n) < bonus.ride_count) continue;
    const claimed = await tx.query<{ total: string }>("SELECT COALESCE(SUM(amount_minor),0) AS total FROM bonus_claims WHERE bonus_id = $1 AND status IN ('approved','paid')", [bonus.id]);
    const remaining = Number(bonus.cap_minor) - Number(claimed.rows[0].total);
    if (remaining <= 0) continue;
    const existingClaim = await tx.query("SELECT 1 FROM bonus_claims WHERE bonus_id = $1 AND driver_id = $2 AND status IN ('approved','paid') LIMIT 1", [bonus.id, driverUserId]);
    if (existingClaim.rows.length > 0) continue;
    const amount = Math.min(Number(bonus.value_minor), remaining);
    const claim = await tx.query<{ id: string }>(
      "INSERT INTO bonus_claims (bonus_id, driver_id, trip_id, amount_minor, status) VALUES ($1,$2,$3,$4,'approved') RETURNING id",
      [bonus.id, driverUserId, trip.id, amount]
    );
    await postTransaction(tx, {
      idempotencyKey: `bonus-claim:${claim.rows[0].id}`,
      tripId: trip.id,
      externalRef: bonus.id,
      memo: `Driver bonus: ${bonus.title}`,
      entries: [
        { account: Accounts.promoLiability(), direction: "debit", amountMinor: amount, beneficiary: "driver", memo: `Bonus funded (${bonus.funding_source})` },
        { account: Accounts.driverPayable(driverUserId), direction: "credit", amountMinor: amount, beneficiary: "driver", memo: `Driver bonus: ${bonus.title}` },
      ],
    });
  }

  // Referral for driver? none.
  // Mark trip settled when all bookings are settled.
  const open = await tx.query<{ n: string }>("SELECT COUNT(*) AS n FROM bookings WHERE trip_id = $1 AND status NOT IN ('settled','cancelled','payment_failed','expired')", [trip.id]);
  if (Number(open.rows[0].n) === 0) {
    await tx.query("UPDATE trips SET status = 'settled', settled_at = now() WHERE id = $1 AND status = 'completed'", [trip.id]);
    await event(tx, trip.id, "trip_settled", null, "system", {});
  }
}

export type TelemetryPoint = { lat: number; lng: number; speedKmh?: number; accuracyM?: number; recordedAt?: string };

/** Store telemetry and run credibility-aware safety exception checks. */
export async function recordTelemetry(actor: AuthUser, tripId: string, point: TelemetryPoint) {
  const trip = await one<TripRow>("SELECT * FROM trips WHERE id = $1", [tripId]);
  if (!trip) throw notFound("Trip not found");
  const isDriver = trip.driver_user_id === actor.id;
  const isParty = await one("SELECT 1 FROM bookings WHERE trip_id = $1 AND (sponsor_user_id = $2 OR traveller_user_id = $2) LIMIT 1", [tripId, actor.id]);
  if (!isDriver && !isParty && !actor.roles.includes("admin")) throw forbidden();
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) throw badRequest("Invalid coordinates");
  if (!["assigned", "driver_arriving", "arrived", "boarding_verified", "in_progress"].includes(trip.status)) {
    return { ok: true, stored: false, exceptions: [] as string[] };
  }

  await query(
    "INSERT INTO trip_telemetry (trip_id, lat, lng, speed_kmh, accuracy_m, recorded_at) VALUES ($1,$2,$3,$4,$5,$6)",
    [tripId, point.lat, point.lng, point.speedKmh ?? null, point.accuracyM ?? null, point.recordedAt || new Date().toISOString()]
  );

  const exceptions: string[] = [];
  const accurate = (point.accuracyM ?? 0) <= 60 || point.accuracyM == null;

  // Route deviation (only while in progress, credible GPS required).
  if (trip.status === "in_progress" && accurate && trip.route_path?.length >= 2) {
    const proj = projectOntoPath({ lat: point.lat, lng: point.lng }, trip.route_path);
    if (proj.offsetKm > 1.5) {
      const recent = await one("SELECT 1 FROM route_exceptions WHERE trip_id = $1 AND type = 'route_deviation' AND created_at > now() - interval '5 minutes' LIMIT 1", [tripId]);
      if (!recent) {
        await query("INSERT INTO route_exceptions (trip_id, type, severity, details) VALUES ($1,'route_deviation',$2,$3)", [
          tripId, proj.offsetKm > 3 ? "high" : "medium", JSON.stringify({ offsetKm: Number(proj.offsetKm.toFixed(2)), lat: point.lat, lng: point.lng, accuracyM: point.accuracyM ?? null }),
        ]);
        exceptions.push("route_deviation");
      }
    }
  }

  // Sustained speeding (credibility-aware: ignore low-accuracy fixes, require 2 points).
  if (point.speedKmh != null && point.speedKmh > 100 && accurate && ["in_progress", "driver_arriving"].includes(trip.status)) {
    const recentFast = await query(
      "SELECT 1 FROM trip_telemetry WHERE trip_id = $1 AND speed_kmh > 100 AND (accuracy_m IS NULL OR accuracy_m <= 60) AND recorded_at > now() - interval '90 seconds' LIMIT 3",
      [tripId]
    );
    if (recentFast.rows.length >= 2) {
      const recent = await one("SELECT 1 FROM route_exceptions WHERE trip_id = $1 AND type = 'speeding' AND created_at > now() - interval '5 minutes' LIMIT 1", [tripId]);
      if (!recent) {
        await query("INSERT INTO route_exceptions (trip_id, type, severity, details) VALUES ($1,'speeding',$2,$3)", [
          tripId, point.speedKmh > 130 ? "high" : "medium", JSON.stringify({ speedKmh: point.speedKmh, accuracyM: point.accuracyM ?? null }),
        ]);
        exceptions.push("speeding");
      }
    }
  }

  // Unexpected stop: 3+ fixes within 25m over at least 4 minutes while in progress.
  if (trip.status === "in_progress" && (point.speedKmh == null || point.speedKmh < 2)) {
    const recentStops = await many<{ lat: number; lng: number; recorded_at: string }>(
      "SELECT lat, lng, recorded_at FROM trip_telemetry WHERE trip_id = $1 ORDER BY recorded_at DESC LIMIT 6",
      [tripId]
    );
    const near = recentStops.filter((p) => Math.hypot((p.lat - point.lat) * 111.32, (p.lng - point.lng) * 110.57) < 0.025);
    if (near.length >= 3) {
      const spanMin = (new Date(near[0].recorded_at).getTime() - new Date(near[near.length - 1].recorded_at).getTime()) / 60000;
      if (spanMin >= 4) {
        const recent = await one("SELECT 1 FROM route_exceptions WHERE trip_id = $1 AND type = 'unexpected_stop' AND created_at > now() - interval '10 minutes' LIMIT 1", [tripId]);
        if (!recent) {
          await query("INSERT INTO route_exceptions (trip_id, type, severity, details) VALUES ($1,'unexpected_stop','medium',$2)", [tripId, JSON.stringify({ stoppedMinutes: Number(spanMin.toFixed(1)), lat: point.lat, lng: point.lng })]);
          exceptions.push("unexpected_stop");
        }
      }
    }
  }

  return { ok: true, stored: true, exceptions };
}

export async function recordRouteException(
  actor: AuthUser,
  tripId: string,
  input: { type: string; severity?: "low" | "medium" | "high"; details?: Record<string, unknown>; status?: "open" | "reviewing" | "resolved" | "dismissed" }
) {
  const allowed = ["location_loss", "mismatch", "speeding", "route_deviation", "unexpected_stop", "abuse", "theft", "other"];
  if (!allowed.includes(input.type)) throw badRequest("Unknown exception type");
  const trip = await one<TripRow>("SELECT * FROM trips WHERE id = $1", [tripId]);
  if (!trip) throw notFound("Trip not found");
  const isDriver = trip.driver_user_id === actor.id;
  const isParty = await one("SELECT 1 FROM bookings WHERE trip_id = $1 AND (sponsor_user_id = $2 OR traveller_user_id = $2) LIMIT 1", [tripId, actor.id]);
  const isStaff = actor.roles.includes("admin") || actor.roles.includes("safety_desk");
  if (!isDriver && !isParty && !isStaff) throw forbidden();
  const res = await query(
    "INSERT INTO route_exceptions (trip_id, type, severity, details, status) VALUES ($1,$2,$3,$4,$5) RETURNING *",
    [tripId, input.type, input.severity || "medium", JSON.stringify({ ...input.details, reportedBy: actor.id, reportedRole: isDriver ? "driver" : isParty ? "passenger" : "staff" }), input.status || "open"]
  );
  return res.rows[0];
}

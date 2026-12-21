import { randomUUID } from "node:crypto";
import type { Queryable, Tx } from "./db";
import { one, query, withTransaction } from "./db";
import { ApiError, badRequest, conflict, notFound } from "./api";
import type { AuthUser } from "./auth";
import {
  DEFAULT_POOL_CONSTRAINTS,
  evaluatePoolCandidate,
  manifestForNewTrip,
  rankCandidates,
  type PoolCandidate,
} from "./corridor";
import { calculateFare, type CarbonRule, type FareBreakdown, type FarePolicy, type TaxRule } from "./fare";
import {
  estimateRoadTrip,
  haversineKm,
  projectOntoPath,
  simplePath,
  type LatLng,
  type Point,
} from "./geo";
import { boardingPin, bookingRef, randomToken, rotatingQrCode, tripRef } from "./ids";
import {
  Accounts,
  postTransaction,
  settleTripLedger,
} from "./ledger";
import { formatMoney, CURRENCY } from "./money";
import {
  authoriseBookingPayment,
  releaseBookingAuthorisation,
  type PaymentMethod,
} from "./payments";
import {
  getActiveCarbonRule,
  getActiveFarePolicy,
  getPolicyPack,
  getTaxRules,
  isRestrictedPoint,
  listCorridors,
  matchCorridor,
  resolveJurisdiction,
  type CorridorRow,
} from "./policy";
import type { BookingRow, PlaceInput, ProgrammeRow, QuoteRow, TripRow, TripStop, VehicleRow } from "./types";
import { assertTransition, canTransition } from "./trip-state";

export type BookingInput = {
  origin: PlaceInput;
  destination: PlaceInput;
  category: string;
  partySize: number;
  departureAt?: string;
  paymentMethod: PaymentMethod;
  womenConnect?: boolean;
  pooled?: boolean;
  poolConsent?: { accepted: boolean; maxExtraStops?: number; maxAddedMinutes?: number };
  useCarbon?: boolean;
  benefitProgrammeId?: string | null;
  groupId?: string | null;
  notes?: string;
  guest?: { name: string; phone: string; travellerUserId?: string } | null;
};

export const LAUNCH_CATEGORIES = ["Go", "Share", "Commute"] as const;

function isLatLng(p: unknown): p is LatLng {
  const x = p as LatLng;
  return !!x && Number.isFinite(x.lat) && Number.isFinite(x.lng) && Math.abs(x.lat) <= 90 && Math.abs(x.lng) <= 180;
}

export function validateBookingInput(input: BookingInput) {
  if (!isLatLng(input.origin) || !isLatLng(input.destination)) throw badRequest("Origin and destination coordinates are required");
  if (!LAUNCH_CATEGORIES.includes(input.category as (typeof LAUNCH_CATEGORIES)[number])) {
    throw badRequest("Category must be Go, Share or Commute during the pilot");
  }
  const partySize = Number(input.partySize || 1);
  if (!Number.isInteger(partySize) || partySize < 1 || partySize > 6) throw badRequest("Party size must be 1 to 6");
  if (!["wallet", "card", "transfer", "ussd", "contactless", "employer"].includes(input.paymentMethod)) {
    throw badRequest("Unsupported payment method");
  }
  if (haversineKm(input.origin, input.destination) < 0.2) throw badRequest("Origin and destination are too close");
  if (input.category !== "Go" && input.poolConsent && input.poolConsent.accepted !== true) {
    throw badRequest("Shared rides need explicit pooling consent");
  }
}

type FareContext = {
  jurisdiction: string;
  geofenceVersion: number;
  warnings: string[];
  policy: FarePolicy;
  taxRules: TaxRule[];
  carbonRule: CarbonRule | null;
  carbonBalance: number;
  carbonUsedToday: number;
  corridor: CorridorRow | null;
  corridorMatch: { overlap: number; directionOk: boolean } | null;
  distanceKm: number;
  durationMin: number;
  routePath: Point[];
  insideServiceArea: boolean;
};

async function buildFareContext(db: Queryable, userId: string, input: BookingInput): Promise<FareContext> {
  const originRes = await resolveJurisdiction(input.origin);
  const destRes = await resolveJurisdiction(input.destination, {
    jurisdiction: originRes.jurisdiction,
    insideServiceArea: originRes.insideServiceArea,
  });
  if (!originRes.insideServiceArea) throw badRequest("Pickup is outside the WeMove service area");
  if (!destRes.insideServiceArea) throw badRequest("Drop-off is outside the WeMove service area");

  const jurisdiction = originRes.jurisdiction;
  const warnings = [...originRes.warnings];
  if (destRes.jurisdiction !== jurisdiction) {
    warnings.push(`Inter-state journey: ${jurisdiction} rules apply at pickup. Destination falls in ${destRes.jurisdiction}.`);
  }
  const pack = await getPolicyPack(jurisdiction);
  if (pack) {
    const reqs = pack.licence_requirements as { pilot_corridors_only?: boolean };
    void reqs;
  }
  const restricted = await isRestrictedPoint(input.origin, jurisdiction);
  if (restricted) throw badRequest(`Pickup is inside a restricted zone (${restricted.name})`);

  const corridors = await listCorridors();
  const cm = matchCorridor(corridors, input.origin, input.destination);
  const corridor = cm?.corridor && cm.directionOk ? cm.corridor : null;

  const routed = estimateRoadTrip(input.origin, input.destination);
  let routePath = routed.path;
  let distanceKm = routed.distanceKm;
  let durationMin = routed.durationMin;
  if (corridor) {
    // Use road-aligned corridor path geometry for shared corridor services.
    const pStart = projectOntoPath(input.origin, corridor.path);
    const pEnd = projectOntoPath(input.destination, corridor.path);
    if (pEnd.alongKm > pStart.alongKm) {
      routePath = corridor.path;
      const corridorFraction = (pEnd.alongKm - pStart.alongKm) / Math.max(0.1, pathLen(corridor.path));
      distanceKm = Number(Math.max(0.5, routed.distanceKm * Math.max(0.45, Math.min(1, corridorFraction + 0.15))).toFixed(2));
      durationMin = Math.max(5, Math.round((distanceKm / 24) * 60));
    }
  }

  const policy = await getActiveFarePolicy(jurisdiction);
  const taxRules = await getTaxRules(jurisdiction);
  const carbonRule = await getActiveCarbonRule();
  const balRes = await db.query<{ balance_minor: string }>("SELECT balance_minor FROM carbon_balances WHERE user_id = $1", [userId]);
  const carbonBalance = Number(balRes.rows[0]?.balance_minor || 0);
  const usedRes = await db.query<{ used: string }>(
    "SELECT COALESCE(SUM(-delta_minor),0) AS used FROM carbon_ledger WHERE user_id = $1 AND reason = 'applied' AND created_at >= date_trunc('day', now())",
    [userId]
  );
  const carbonUsedToday = Number(usedRes.rows[0]?.used || 0);

  return {
    jurisdiction,
    geofenceVersion: Math.max(originRes.geofenceVersion, destRes.geofenceVersion),
    warnings,
    policy,
    taxRules,
    carbonRule,
    carbonBalance,
    carbonUsedToday,
    corridor,
    corridorMatch: cm ? { overlap: cm.overlap, directionOk: cm.directionOk } : null,
    distanceKm,
    durationMin,
    routePath,
    insideServiceArea: true,
  };
}

function pathLen(path: Point[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    total += haversineKm({ lng: path[i - 1][0], lat: path[i - 1][1] }, { lng: path[i][0], lat: path[i][1] });
  }
  return total;
}

function computeFare(ctx: FareContext, input: BookingInput, benefitMinor = 0): FareBreakdown {
  const pooled = input.category !== "Go" && input.pooled !== false;
  return calculateFare(ctx.policy, ctx.taxRules, {
    category: input.category,
    distanceKm: ctx.distanceKm,
    durationMin: ctx.durationMin,
    partySize: Number(input.partySize || 1),
    pooled,
    paymentMethod: input.paymentMethod,
    corridorCode: ctx.corridor?.code ?? null,
    carbon:
      input.useCarbon === false
        ? undefined
        : { rule: ctx.carbonRule, balanceMinor: ctx.carbonBalance, usedTodayMinor: ctx.carbonUsedToday },
    benefitMinor,
  });
}

function programmePotential(p: ProgrammeRow | null, totalMinor: number, jurisdiction: string): number {
  if (!p) return 0;
  if (!p.active) return 0;
  if (p.type !== "passenger_subsidy") return 0;
  if (p.jurisdiction !== jurisdiction) return 0;
  const now = Date.now();
  if (new Date(p.starts_at).getTime() > now) return 0;
  if (p.ends_at && new Date(p.ends_at).getTime() < now) return 0;
  const available = Number(p.budget_minor) - Number(p.reserved_minor) - Number(p.spent_minor);
  const perRide = Number((p.rules as { per_ride_minor?: number }).per_ride_minor ?? 100_000);
  return Math.max(0, Math.min(available, perRide, totalMinor));
}

/** Quote preview for the booking screen. Does not reserve budget or credits. */
export async function previewQuote(user: AuthUser, input: BookingInput) {
  validateBookingInput(input);
  if (input.womenConnect && user.gender !== "female") throw badRequest("Women Connect is only available for female users.");
  const ctx = await buildFareContext({ query }, user.id, input);
  let programme: { id: string; name: string; sponsor: string; potentialMinor: number; availableMinor: number } | null = null;
  let benefitMinor = 0;
  if (input.benefitProgrammeId) {
    const pRes = await query<ProgrammeRow>("SELECT * FROM programmes WHERE id = $1", [input.benefitProgrammeId]);
    const p = pRes.rows[0] || null;
    const total = computeFare(ctx, input, 0).totalMinor;
    benefitMinor = programmePotential(p, total, ctx.jurisdiction);
    if (p) {
      programme = {
        id: p.id,
        name: p.name,
        sponsor: p.sponsor,
        potentialMinor: benefitMinor,
        availableMinor: Math.max(0, Number(p.budget_minor) - Number(p.reserved_minor) - Number(p.spent_minor)),
      };
    }
  }
  const breakdown = computeFare(ctx, input, benefitMinor);
  const insurance = {
    pooled: input.category !== "Go" && input.pooled !== false,
    womenConnect: !!input.womenConnect,
    carbonEligibleMinor: breakdown.carbonEligibleMinor,
    carbonAppliedMinor: breakdown.carbonAppliedMinor,
    benefitMinor: breakdown.benefitMinor,
    programme,
  };
  return {
    category: input.category,
    jurisdiction: ctx.jurisdiction,
    geofenceVersion: ctx.geofenceVersion,
    warnings: ctx.warnings,
    distanceKm: ctx.distanceKm,
    durationMin: ctx.durationMin,
    routePath: ctx.routePath,
    corridor: ctx.corridor ? { id: ctx.corridor.id, code: ctx.corridor.code, name: ctx.corridor.name } : null,
    corridorMatch: ctx.corridorMatch,
    arrivalEstimate: new Date(new Date(input.departureAt || Date.now()).getTime() + (ctx.durationMin + 4) * 60000).toISOString(),
    breakdown,
    ...insurance,
    policy: {
      version: ctx.policy.version,
      platform_share_bps: ctx.policy.platform_share_bps,
      shared_discount_bps: ctx.policy.shared_discount_bps,
    },
  };
}

export type CreateBookingResult = {
  booking: BookingRow;
  dispatch: DispatchResult | null;
  paymentUrl?: string | null;
};

export async function createBooking(user: AuthUser, input: BookingInput): Promise<CreateBookingResult> {
  validateBookingInput(input);
  if (input.womenConnect && user.gender !== "female") throw badRequest("Women Connect is only available for female users.");
  const pooled = input.category !== "Go" && input.pooled !== false;
  if (input.category !== "Go" && !input.poolConsent?.accepted) {
    throw badRequest("Shared rides need explicit pooling consent");
  }
  const departureAt = input.departureAt ? new Date(input.departureAt) : new Date();
  if (Number.isNaN(departureAt.getTime())) throw badRequest("Invalid departure time");

  let groupId: string | null = null;
  if (input.paymentMethod === "employer") {
    if (!input.groupId) throw badRequest("Choose an employer or group budget");
    const gm = await one<{ g: unknown }>(
      `SELECT g.id FROM groups g JOIN group_members gm ON gm.group_id = g.id
       WHERE g.id = $1 AND g.active = true AND ((gm.user_id = $2 AND gm.status = 'active') OR g.owner_id = $2)`,
      [input.groupId, user.id]
    );
    if (!gm) throw badRequest("You are not an active member of this group budget");
    groupId = input.groupId;
  }

  const bookingId = randomUUID();
  const quoteId = randomUUID();
  let readyForDispatch = true;
  let benefitForSettlement: { programmeId: string; programmeName: string; amountMinor: number } | null = null;

  const created = await withTransaction(async (tx) => {
    const ctx = await buildFareContext(tx, user.id, input);
    const prelimTotal = computeFare(ctx, input, 0).totalMinor;

    // Atomically reserve programme budget (never overspend).
    let benefitMinor = 0;
    let appliedProgramme: ProgrammeRow | null = null;
    if (input.benefitProgrammeId) {
      const pRes = await tx.query<ProgrammeRow>("SELECT * FROM programmes WHERE id = $1", [input.benefitProgrammeId]);
      const p = pRes.rows[0] || null;
      const potential = programmePotential(p, prelimTotal, ctx.jurisdiction);
      if (p && potential > 0) {
        const upd = await tx.query<ProgrammeRow>(
          `UPDATE programmes SET reserved_minor = reserved_minor + $2
           WHERE id = $1 AND active = TRUE AND budget_minor - reserved_minor - spent_minor >= $2
           RETURNING *`,
          [p.id, potential]
        );
        if (upd.rows.length > 0) {
          benefitMinor = potential;
          appliedProgramme = upd.rows[0];
          await tx.query(
            `INSERT INTO budget_reservations (programme_id, user_id, booking_id, amount_minor, status, idempotency_key)
             VALUES ($1,$2,$3,$4,'reserved',$5)`,
            [p.id, user.id, bookingId, benefitMinor, `benefit:${bookingId}`]
          );
        } else {
          ctx.warnings.push("Programme budget is fully committed; the standard fare applies.");
        }
      }
    }

    const breakdown = computeFare(ctx, input, benefitMinor);
    benefitForSettlement = appliedProgramme
      ? { programmeId: appliedProgramme.id, programmeName: appliedProgramme.name, amountMinor: benefitMinor }
      : null;

    await tx.query(
      `INSERT INTO quotes (id, user_id, category, origin, destination, distance_km, duration_min, party_size, departure_at,
         corridor_id, corridor_code, jurisdiction, geofence_version, fare_policy_version, tax_policy_version, breakdown,
         total_minor, carbon_applied_minor, payable_minor, payment_method, women_connect, pool_preference, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`,
      [
        quoteId,
        user.id,
        input.category,
        JSON.stringify(input.origin),
        JSON.stringify(input.destination),
        ctx.distanceKm,
        ctx.durationMin,
        Number(input.partySize || 1),
        departureAt.toISOString(),
        ctx.corridor?.id ?? null,
        ctx.corridor?.code ?? null,
        ctx.jurisdiction,
        ctx.geofenceVersion,
        ctx.policy.version,
        1,
        JSON.stringify(breakdown),
        breakdown.totalMinor,
        breakdown.carbonAppliedMinor,
        breakdown.payableMinor,
        input.paymentMethod,
        !!input.womenConnect,
        JSON.stringify(input.poolConsent || {}),
        new Date(Date.now() + 10 * 60_000).toISOString(),
      ]
    );

    // Deduct Carbon Credits atomically (restricted balance, consumed at booking).
    if (breakdown.carbonAppliedMinor > 0) {
      const deducted = await tx.query<{ user_id: string }>(
        "UPDATE carbon_balances SET balance_minor = balance_minor - $2, updated_at = now() WHERE user_id = $1 AND balance_minor >= $2 RETURNING user_id",
        [user.id, breakdown.carbonAppliedMinor]
      );
      if (deducted.rows.length === 0) throw conflict("Carbon Credit balance changed. Refresh and try again.");
      await tx.query(
        "INSERT INTO carbon_ledger (user_id, delta_minor, reason, reference) VALUES ($1,$2,'applied',$3)",
        [user.id, -breakdown.carbonAppliedMinor, bookingId]
      );
    }

    const pin = boardingPin();
    const qrSecret = randomToken(18);
    const travellerId = input.guest?.travellerUserId || (input.guest ? null : user.id);
    const isGuest = !!input.guest;

    await tx.query(
      `INSERT INTO bookings (id, ref, sponsor_user_id, traveller_user_id, guest_name, guest_phone, is_guest,
         guest_access_token, category, quote_id, group_id, status, seats, origin, destination, departure_at,
         payment_method, total_minor, carbon_applied_minor, payable_minor, women_connect, pool_consent,
         boarding_pin, boarding_qr_secret, fare_breakdown, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'quoted',$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)`,
      [
        bookingId,
        bookingRef(),
        user.id,
        travellerId,
        input.guest?.name ?? null,
        input.guest?.phone ?? null,
        isGuest,
        isGuest ? randomToken(24) : null,
        input.category,
        quoteId,
        groupId,
        Number(input.partySize || 1),
        JSON.stringify(input.origin),
        JSON.stringify(input.destination),
        departureAt.toISOString(),
        input.paymentMethod,
        breakdown.totalMinor,
        breakdown.carbonAppliedMinor,
        breakdown.payableMinor,
        !!input.womenConnect,
        JSON.stringify(input.poolConsent || {}),
        pin,
        qrSecret,
        JSON.stringify(breakdown),
        input.notes ?? null,
      ]
    );

    // Payment pre-authorisation (wallet is debited into refundable authorisations).
    const auth = await authoriseBookingPayment(tx, {
      bookingId,
      sponsorUserId: user.id,
      amountMinor: breakdown.payableMinor,
      method: input.paymentMethod,
      groupId,
    });
    if (!auth.ok) {
      throw new ApiError(402, auth.reason || "Payment could not be authorised");
    }

    let status = "payment_authorised";
    if (breakdown.payableMinor > 0 && !["wallet", "employer"].includes(input.paymentMethod)) {
      const { activeProvider } = await import("./payments");
      if (activeProvider() !== "mock") status = "quoted";
    }

    await tx.query("UPDATE bookings SET status = $2 WHERE id = $1", [bookingId, status]);
    await tx.query(
      "INSERT INTO trip_events (trip_id, booking_id, type, actor_id, actor_role, payload) VALUES (NULL, $1, 'booking_created', $2, 'passenger', $3)",
      [bookingId, user.id, JSON.stringify({ category: input.category, payableMinor: breakdown.payableMinor, status })]
    );
    if (status !== "payment_authorised") readyForDispatch = false;
    return { status };
  }).catch(async (err) => {
    // If payment/authorisation failed, release the reserved budget and carbon credits.
    if (err instanceof ApiError && (err.status === 402 || err.status === 409)) {
      await releaseBookingReservations(bookingId).catch(() => undefined);
    }
    throw err;
  });

  let dispatch: DispatchResult | null = null;
  if (readyForDispatch && created.status === "payment_authorised") {
    dispatch = await dispatchBooking(bookingId);
  }

  const booking = await getBookingRow(bookingId);
  if (!booking) throw new Error("Booking was not created");
  void benefitForSettlement;
  return { booking, dispatch };
}

async function releaseBookingReservations(bookingId: string) {
  await withTransaction(async (tx) => {
    const bRes = await tx.query<BookingRow>("SELECT * FROM bookings WHERE id = $1", [bookingId]);
    const b = bRes.rows[0];
    if (!b) return;
    // Benefit release
    const br = await tx.query<{ id: string; programme_id: string; amount_minor: string; status: string }>(
      "SELECT id, programme_id, amount_minor, status FROM budget_reservations WHERE booking_id = $1 AND status = 'reserved'",
      [bookingId]
    );
    for (const r of br.rows) {
      await tx.query("UPDATE programmes SET reserved_minor = GREATEST(0, reserved_minor - $2) WHERE id = $1", [r.programme_id, Number(r.amount_minor)]);
      await tx.query("UPDATE budget_reservations SET status = 'released', updated_at = now() WHERE id = $1", [r.id]);
    }
    if (Number(b.fare_breakdown?.carbonAppliedMinor || 0) > 0) {
      await tx.query(
        "INSERT INTO carbon_balances (user_id, balance_minor) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET balance_minor = carbon_balances.balance_minor + $2, updated_at = now()",
        [b.sponsor_user_id, b.fare_breakdown.carbonAppliedMinor]
      );
      await tx.query("INSERT INTO carbon_ledger (user_id, delta_minor, reason, reference) VALUES ($1,$2,'released',$3)", [b.sponsor_user_id, b.fare_breakdown.carbonAppliedMinor, bookingId]);
    }
    await tx.query("UPDATE bookings SET status = 'payment_failed' WHERE id = $1 AND status IN ('quoted','payment_authorised')", [bookingId]);
  });
}

export async function getBookingRow(bookingId: string): Promise<BookingRow | null> {
  return one<BookingRow>("SELECT * FROM bookings WHERE id = $1", [bookingId]);
}

export type DispatchResult = {
  joinedPool: boolean;
  tripId: string | null;
  driverAssigned: boolean;
  message: string;
};

/** Match a paid booking to a shared corridor trip or create a new trip and assign a driver. */
export async function dispatchBooking(bookingId: string): Promise<DispatchResult> {
  const booking = await getBookingRow(bookingId);
  if (!booking) throw notFound("Booking not found");
  if (booking.status !== "payment_authorised") {
    return { joinedPool: false, tripId: booking.trip_id, driverAssigned: false, message: `Booking is ${booking.status}` };
  }
  const pooled = booking.category !== "Go";
  const quote = booking.quote_id ? await one<QuoteRow>("SELECT * FROM quotes WHERE id = $1", [booking.quote_id]) : null;

  // Stage 1-6: corridor matching against open shared trips.
  if (pooled) {
    const joined = await tryJoinPool(booking, quote);
    if (joined) return joined;
  }

  // Create a new trip for this booking.
  const tripId = await withTransaction(async (tx) => {
    const locked = await tx.query<BookingRow>("SELECT * FROM bookings WHERE id = $1 FOR UPDATE", [bookingId]);
    if (locked.rows[0].trip_id) return locked.rows[0].trip_id as string;
    const b = locked.rows[0];
    const corridor = b.category !== "Go" && quote?.corridor_id
      ? await tx.query<CorridorRow>("SELECT * FROM corridors WHERE id = $1", [quote.corridor_id])
      : { rows: [] as CorridorRow[] };
    const corridorRow = corridor.rows[0] || null;
    let routePath: Point[];
    if (corridorRow && corridorRow.path?.length >= 2) {
      const ps = projectOntoPath(b.origin, corridorRow.path);
      const pe = projectOntoPath(b.destination, corridorRow.path);
      routePath = [ [b.origin.lng, b.origin.lat], ...corridorRow.path, [b.destination.lng, b.destination.lat] ];
      if (pe.alongKm <= ps.alongKm) routePath = simplePath(b.origin, b.destination);
    } else {
      routePath = simplePath(b.origin, b.destination);
    }
    const id = randomUUID();
    const seatsTotal = b.category === "Go" ? b.seats : Math.max(4, b.seats);
    const manifest = manifestForNewTrip(b.id, b.origin, b.destination, b.seats);
    await tx.query(
      `INSERT INTO trips (id, ref, category, status, corridor_id, corridor_code, jurisdiction, geofence_version,
         fare_policy_version, tax_policy_version, seats_total, seats_used, manifest, route_path, distance_km, duration_min, scheduled_departure_at)
       VALUES ($1,$2,$3,'searching',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [
        id,
        tripRef(),
        b.category,
        corridorRow?.id ?? null,
        corridorRow?.code ?? null,
        quote?.jurisdiction ?? "Lagos",
        quote?.geofence_version ?? 1,
        quote?.fare_policy_version ?? 1,
        quote?.tax_policy_version ?? 1,
        seatsTotal,
        b.seats,
        JSON.stringify(manifest),
        JSON.stringify(routePath),
        quote?.distance_km ?? 0,
        quote?.duration_min ?? 0,
        b.departure_at,
      ]
    );
    await tx.query("UPDATE bookings SET trip_id = $2, status = 'searching' WHERE id = $1", [b.id, id]);
    await tx.query(
      "INSERT INTO seat_reservations (trip_id, booking_id, seats, status) VALUES ($1,$2,$3,'reserved') ON CONFLICT (trip_id, booking_id) DO NOTHING",
      [id, b.id, b.seats]
    );
    await tx.query(
      "INSERT INTO trip_events (trip_id, booking_id, type, actor_role, payload) VALUES ($1,$2,'trip_created','system',$3)",
      [id, b.id, JSON.stringify({ category: b.category, seats: b.seats })]
    );
    const assigned = await autoAssignDriver(tx, id);
    return id;
  });

  const trip = await one<TripRow>("SELECT * FROM trips WHERE id = $1", [tripId]);
  const driverAssigned = !!trip?.driver_user_id;
  return {
    joinedPool: false,
    tripId,
    driverAssigned,
    message: driverAssigned ? "Driver assigned. Track your trip in the app." : "Searching for a nearby EV driver. Your request is visible to approved drivers.",
  };
}

async function tryJoinPool(booking: BookingRow, quote: QuoteRow | null): Promise<DispatchResult | null> {
  const departure = new Date(booking.departure_at);
  const windowMs = DEFAULT_POOL_CONSTRAINTS.departureWindowMin * 60_000;
  const candidatesRes = await query<TripRow & { driver_gender: string | null; driver_rating: string | null }>(
    `SELECT t.*, u.gender AS driver_gender, dp.rating AS driver_rating
     FROM trips t
     JOIN users u ON u.id = t.driver_user_id AND u.is_active
     JOIN driver_profiles dp ON dp.user_id = t.driver_user_id AND dp.status = 'approved'
     WHERE t.status IN ('assigned','driver_arriving')
       AND t.category IN ('Share','Commute')
       AND t.jurisdiction = $1
       AND t.seats_used + $2 <= t.seats_total
       AND t.scheduled_departure_at BETWEEN $3 AND $4
       AND NOT EXISTS (
         SELECT 1 FROM pairing_blocks pb
         WHERE (pb.user_id = $5 AND pb.blocked_user_id = t.driver_user_id)
            OR (pb.user_id = t.driver_user_id AND pb.blocked_user_id = $5)
       )
     LIMIT 25`,
    [
      quote?.jurisdiction ?? "Lagos",
      booking.seats,
      new Date(departure.getTime() - windowMs).toISOString(),
      new Date(departure.getTime() + windowMs).toISOString(),
      booking.sponsor_user_id,
    ]
  );

  const candidates = candidatesRes.rows.map((t) => ({
    trip: t,
    candidate: {
      tripId: t.id,
      path: [ [booking.origin.lng, booking.origin.lat], [booking.destination.lng, booking.destination.lat] ],
      corridorPath: t.route_path,
      departureAt: new Date(t.scheduled_departure_at || t.created_at),
      seatsAvailable: t.seats_total - t.seats_used,
      existingStops: (t.manifest || []).length,
      driverGender: (t.driver_gender === "female" ? "female" : t.driver_gender === "male" ? "male" : "unknown") as PoolCandidate["driverGender"],
      blocked: false,
    } satisfies PoolCandidate,
  }));

  const ranked = rankCandidates(
    {
      origin: booking.origin,
      destination: booking.destination,
      departureAt: departure,
      partySize: booking.seats,
      womenConnect: booking.women_connect,
    },
    candidates.map((c) => c.candidate),
    DEFAULT_POOL_CONSTRAINTS
  );

  for (const r of ranked) {
    const match = candidates.find((c) => c.candidate.tripId === r.candidate.tripId);
    if (!match) continue;
    const joined = await joinTripTransaction(booking, match.trip, r.evaluation.pickupProjection, r.evaluation.dropoffProjection);
    if (joined) {
      return {
        joinedPool: true,
        tripId: match.trip.id,
        driverAssigned: true,
        message: `Matched to shared trip ${match.trip.ref} on the same corridor.`,
      };
    }
  }
  return null;
}

async function joinTripTransaction(booking: BookingRow, trip: TripRow, pickupPoint: LatLng, dropoffPoint: LatLng): Promise<boolean> {
  return withTransaction(async (tx) => {
    const lockedRes = await tx.query<TripRow>("SELECT * FROM trips WHERE id = $1 FOR UPDATE", [trip.id]);
    const t = lockedRes.rows[0];
    if (!t || !["assigned", "driver_arriving"].includes(t.status)) return false;
    if (t.seats_used + booking.seats > t.seats_total) return false;

    const stops: TripStop[] = [...(t.manifest || [])];
    stops.push({ bookingId: booking.id, type: "pickup", lat: booking.origin.lat, lng: booking.origin.lng, label: booking.origin.label, partySize: booking.seats, status: "pending", seq: 0 });
    stops.push({ bookingId: booking.id, type: "dropoff", lat: booking.destination.lat, lng: booking.destination.lng, label: booking.destination.label, partySize: booking.seats, status: "pending", seq: 0 });
    for (const s of stops) {
      s.seq = projectOntoPath({ lat: s.lat, lng: s.lng }, t.route_path).alongKm;
    }
    stops.sort((a, b) => a.seq - b.seq);
    // Guarantee pickup comes before drop-off for the new party.
    const pIdx = stops.findIndex((s) => s.bookingId === booking.id && s.type === "pickup");
    const dIdx = stops.findIndex((s) => s.bookingId === booking.id && s.type === "dropoff");
    if (pIdx < 0 || dIdx < 0 || pIdx > dIdx) return false;
    stops.forEach((s, i) => (s.seq = i));

    const newStatus = t.status === "driver_arriving" ? "driver_arriving" : "assigned";
    await tx.query("UPDATE trips SET seats_used = seats_used + $2, manifest = $3 WHERE id = $1", [t.id, booking.seats, JSON.stringify(stops)]);
    await tx.query("UPDATE bookings SET trip_id = $2, status = $3 WHERE id = $1", [booking.id, t.id, newStatus]);
    await tx.query(
      "INSERT INTO seat_reservations (trip_id, booking_id, seats, status) VALUES ($1,$2,$3,'reserved') ON CONFLICT (trip_id, booking_id) DO UPDATE SET status = 'reserved'",
      [t.id, booking.id, booking.seats]
    );
    await tx.query(
      "INSERT INTO trip_events (trip_id, booking_id, type, actor_role, payload) VALUES ($1,$2,'booking_joined','system',$3)",
      [t.id, booking.id, JSON.stringify({ seats: booking.seats, pickup: pickupPoint, dropoff: dropoffPoint, addedStops: 2 })],
    );
    return true;
  });
}

async function eligibleDriverRows(tx: Queryable, trip: TripRow, requireFemale: boolean, origin: LatLng) {
  const res = await tx.query<{
    driver_user_id: string; lat: number | null; lng: number | null; radius_km: string; corridor_id: string | null;
    gender: string | null; rating: string; vehicle_id: string; capacity: number; plate: string;
  }>(
    `SELECT da.driver_user_id, da.lat, da.lng, da.radius_km, da.corridor_id, u.gender, dp.rating,
            v.id AS vehicle_id, v.capacity, v.plate
     FROM driver_availability da
     JOIN users u ON u.id = da.driver_user_id AND u.is_active
     JOIN driver_profiles dp ON dp.user_id = da.driver_user_id AND dp.status = 'approved'
     JOIN LATERAL (
       SELECT v.id, v.capacity, v.plate
       FROM fleet_assignments fa
       JOIN vehicles v ON v.id = fa.vehicle_id
       WHERE fa.driver_user_id = da.driver_user_id AND fa.active
         AND (fa.to_date IS NULL OR fa.to_date >= CURRENT_DATE)
         AND v.is_ev = TRUE AND v.status = 'active'
         AND v.inspection_expires_at IS NOT NULL AND v.inspection_expires_at > now()
         AND v.capacity >= $1
       ORDER BY fa.from_date DESC LIMIT 1
     ) v ON TRUE
     WHERE da.available = TRUE
       AND NOT EXISTS (
         SELECT 1 FROM trips t WHERE t.driver_user_id = da.driver_user_id
           AND t.status IN ('assigned','driver_arriving','arrived','boarding_verified','in_progress')
       )`,
    [trip.seats_used]
  );

  const scored: Array<{ row: (typeof res.rows)[number]; distanceKm: number; sameCorridor: boolean }> = [];
  for (const row of res.rows) {
    if (requireFemale && row.gender !== "female") continue;
    const dLat = row.lat ?? origin.lat;
    const dLng = row.lng ?? origin.lng;
    const distanceKm = haversineKm({ lat: dLat, lng: dLng }, origin);
    const sameCorridor = !!trip.corridor_id && row.corridor_id === trip.corridor_id;
    if (!sameCorridor && distanceKm > Number(row.radius_km || 15)) continue;
    scored.push({ row, distanceKm, sameCorridor });
  }
  scored.sort((a, b) => Number(b.sameCorridor) - Number(a.sameCorridor) || a.distanceKm - b.distanceKm);
  return scored;
}

async function autoAssignDriver(tx: Tx, tripId: string): Promise<boolean> {
  const tRes = await tx.query<TripRow>("SELECT * FROM trips WHERE id = $1", [tripId]);
  const trip = tRes.rows[0];
  if (!trip || trip.driver_user_id || trip.status !== "searching") return false;
  const bookingsRes = await tx.query<BookingRow>("SELECT * FROM bookings WHERE trip_id = $1 AND status IN ('searching','assigned')", [tripId]);
  const requireFemale = bookingsRes.rows.some((b) => b.women_connect);
  const origin = bookingsRes.rows[0]?.origin || { lat: 6.5244, lng: 3.3792 };
  const scored = await eligibleDriverRows(tx, trip, requireFemale, origin);

  for (const s of scored) {
    // Blocklist check against all parties on the trip.
    const parties = bookingsRes.rows.flatMap((b) => [b.sponsor_user_id, b.traveller_user_id].filter(Boolean) as string[]);
    if (parties.length > 0) {
      const blk = await tx.query(
        `SELECT 1 FROM pairing_blocks WHERE (user_id = ANY($1::uuid[]) AND blocked_user_id = $2) OR (user_id = $2 AND blocked_user_id = ANY($1::uuid[])) LIMIT 1`,
        [parties, s.row.driver_user_id]
      );
      if (blk.rows.length > 0) continue;
    }
    const locked = await tx.query<TripRow>("SELECT * FROM trips WHERE id = $1 FOR UPDATE", [tripId]);
    if (locked.rows[0].driver_user_id || locked.rows[0].status !== "searching") return false;
    const seatsTotal = trip.category === "Go" ? locked.rows[0].seats_total : Math.max(s.row.capacity, locked.rows[0].seats_used);
    await tx.query(
      "UPDATE trips SET driver_user_id = $2, vehicle_id = $3, status = 'assigned', seats_total = $4 WHERE id = $1",
      [tripId, s.row.driver_user_id, s.row.vehicle_id, seatsTotal]
    );
    await tx.query("UPDATE bookings SET status = 'assigned' WHERE trip_id = $1 AND status IN ('searching','payment_authorised')", [tripId]);
    await tx.query("UPDATE driver_availability SET available = FALSE, updated_at = now() WHERE driver_user_id = $1", [s.row.driver_user_id]);
    await tx.query(
      "INSERT INTO trip_events (trip_id, type, actor_role, payload) VALUES ($1,'driver_assigned','system',$2)",
      [tripId, JSON.stringify({ driverUserId: s.row.driver_user_id, vehicleId: s.row.vehicle_id, distanceKm: Number(s.distanceKm.toFixed(2)) })]
    );
    return true;
  }
  return false;
}

/** Driver accepts an open request from the board. */
export async function acceptTrip(driver: AuthUser, tripId: string): Promise<TripRow> {
  return withTransaction(async (tx) => {
    const prof = await tx.query<{ status: string }>("SELECT status FROM driver_profiles WHERE user_id = $1", [driver.id]);
    if (prof.rows[0]?.status !== "approved") throw new ApiError(403, "Your driver profile is not approved yet");
    const tripRes = await tx.query<TripRow>("SELECT * FROM trips WHERE id = $1 FOR UPDATE", [tripId]);
    const trip = tripRes.rows[0];
    if (!trip) throw notFound("Trip not found");
    if (trip.driver_user_id) throw conflict("This request was already accepted by another driver");
    if (trip.status !== "searching") throw conflict("This trip is no longer open");

    const veh = await tx.query<{ vehicle_id: string; capacity: number }>(
      `SELECT v.id AS vehicle_id, v.capacity
       FROM fleet_assignments fa JOIN vehicles v ON v.id = fa.vehicle_id
       WHERE fa.driver_user_id = $1 AND fa.active AND (fa.to_date IS NULL OR fa.to_date >= CURRENT_DATE)
         AND v.is_ev = TRUE AND v.status = 'active' AND v.inspection_expires_at IS NOT NULL AND v.inspection_expires_at > now()
       ORDER BY fa.from_date DESC LIMIT 1`,
      [driver.id]
    );
    if (veh.rows.length === 0) throw new ApiError(403, "No active EV vehicle with a valid inspection is assigned to you");
    const vehicleId = veh.rows[0].vehicle_id;
    if (veh.rows[0].capacity < trip.seats_used) throw new ApiError(403, "Your EV does not have enough seats for this trip");

    const bookingsRes = await tx.query<BookingRow>("SELECT * FROM bookings WHERE trip_id = $1 AND status IN ('searching','assigned')", [tripId]);
    if (bookingsRes.rows.length === 0) throw conflict("Trip has no active bookings");
    const requireFemale = bookingsRes.rows.some((b) => b.women_connect);
    if (requireFemale) {
      const g = await tx.query<{ gender: string | null }>("SELECT gender FROM users WHERE id = $1", [driver.id]);
      if (g.rows[0]?.gender !== "female") throw new ApiError(403, "This passenger requested a female driver (Women Connect)");
    }
    const active = await tx.query("SELECT 1 FROM trips WHERE driver_user_id = $1 AND status IN ('assigned','driver_arriving','arrived','boarding_verified','in_progress') LIMIT 1", [driver.id]);
    if (active.rows.length > 0) throw conflict("Finish your active trip before accepting another");

    const seatsTotal = trip.category === "Go" ? trip.seats_total : Math.max(veh.rows[0].capacity, trip.seats_used);
    await tx.query("UPDATE trips SET driver_user_id = $2, vehicle_id = $3, status = 'assigned', seats_total = $4 WHERE id = $1", [tripId, driver.id, vehicleId, seatsTotal]);
    await tx.query("UPDATE bookings SET status = 'assigned' WHERE trip_id = $1 AND status IN ('searching','assigned')", [tripId]);
    await tx.query("UPDATE driver_availability SET available = FALSE, updated_at = now() WHERE driver_user_id = $1", [driver.id]);
    await tx.query("INSERT INTO trip_events (trip_id, type, actor_id, actor_role, payload) VALUES ($1,'driver_accepted',$2,'driver',$3)", [tripId, driver.id, JSON.stringify({ vehicleId })]);
    const updated = await tx.query<TripRow>("SELECT * FROM trips WHERE id = $1", [tripId]);
    return updated.rows[0];
  });
}

export async function loadBookingForUser(bookingId: string, user: AuthUser): Promise<Record<string, unknown>> {
  const b = await getBookingRow(bookingId);
  if (!b) throw notFound("Booking not found");
  const isOwner = b.sponsor_user_id === user.id || b.traveller_user_id === user.id;
  let trip: Record<string, unknown> | null = null;
  if (b.trip_id) {
    const t = await one<TripRow>("SELECT * FROM trips WHERE id = $1", [b.trip_id]);
    if (t) {
      const driver = t.driver_user_id
        ? await one<{ id: string; full_name: string; phone: string | null; rating: string | null; gender: string | null }>(
            `SELECT u.id, u.full_name, u.phone, dp.rating, u.gender FROM users u LEFT JOIN driver_profiles dp ON dp.user_id = u.id WHERE u.id = $1`,
            [t.driver_user_id]
          )
        : null;
      const vehicle = t.vehicle_id ? await one<VehicleRow>("SELECT * FROM vehicles WHERE id = $1", [t.vehicle_id]) : null;
      const isDriver = t.driver_user_id === user.id;
      trip = {
        ...t,
        driver: isDriver || user.roles.includes("admin") || user.roles.includes("safety_desk") || isOwner || b.traveller_user_id === user.id
          ? driver
          : null,
        vehicle: vehicle
          ? {
              make: vehicle.make, model: vehicle.model, colour: vehicle.colour, plate: vehicle.plate,
              public_identifier: vehicle.public_identifier, is_ev: vehicle.is_ev, capacity: vehicle.capacity,
              ownership_type: vehicle.ownership_type,
            }
          : null,
        coRiders: isDriver || isOwner ? (t.manifest || []).length : undefined,
      };
    }
  }
  const isDriver = trip?.driver_user_id === user.id;
  if (!isOwner && !isDriver && !user.roles.includes("admin")) throw new ApiError(403, "You cannot view this booking");
  const booking: Record<string, unknown> = { ...b, fare_breakdown: b.fare_breakdown };
  if (isOwner) {
    booking.qrCode = rotatingQrCode(b.boarding_qr_secret);
    booking.qrSeconds = 30 - (Math.floor(Date.now() / 1000) % 30);
  }
  // Boarding credentials are only for the traveller/sponsor, never for the driver before verification.
  if (isDriver && !isOwner) {
    delete booking.boarding_pin;
    delete booking.boarding_qr_secret;
  }
  if (b.is_guest && !isOwner && !isDriver) {
    delete booking.boarding_pin;
  }
  return { booking, trip, isDriver };
}

/** Cancel a booking before boarding: refunds, seat and budget release exactly once. */
export async function cancelBooking(bookingId: string, user: AuthUser, reason?: string): Promise<BookingRow> {
  return withTransaction(async (tx) => {
    const res = await tx.query<BookingRow>("SELECT * FROM bookings WHERE id = $1 FOR UPDATE", [bookingId]);
    const b = res.rows[0];
    if (!b) throw notFound("Booking not found");
    const isOwner = b.sponsor_user_id === user.id || b.traveller_user_id === user.id;
    if (!isOwner && !user.roles.includes("admin")) throw new ApiError(403, "You cannot cancel this booking");
    if (["cancelled", "completed", "settled"].includes(b.status)) return b;
    if (["in_progress", "boarding_verified"].includes(b.status)) {
      throw conflict("The trip is already under way. Contact support or use SOS if you need help.");
    }

    if (b.trip_id) {
      const tRes = await tx.query<TripRow>("SELECT * FROM trips WHERE id = $1 FOR UPDATE", [b.trip_id]);
      const t = tRes.rows[0];
      if (t) {
        const manifest = (t.manifest || []).filter((s) => s.bookingId !== b.id).map((s, i) => ({ ...s, seq: i }));
        await tx.query("UPDATE trips SET seats_used = GREATEST(0, seats_used - $2), manifest = $3 WHERE id = $1", [t.id, b.seats, JSON.stringify(manifest)]);
        await tx.query("UPDATE seat_reservations SET status = 'released', released_at = now() WHERE trip_id = $1 AND booking_id = $2", [t.id, b.id]);
        const remaining = await tx.query<{ n: string }>("SELECT COUNT(*) AS n FROM bookings WHERE trip_id = $1 AND id <> $2 AND status NOT IN ('cancelled','payment_failed','expired')", [t.id, b.id]);
        if (Number(remaining.rows[0].n) === 0) {
          if (["searching", "assigned", "driver_arriving", "arrived", "boarding_verified"].includes(t.status)) {
            if (["searching", "assigned", "driver_arriving", "arrived", "boarding_verified"].includes(t.status)) {
              assertTransition(t.status, "cancelled");
              await tx.query("UPDATE trips SET status = 'cancelled' WHERE id = $1", [t.id]);
              if (t.driver_user_id) await tx.query("UPDATE driver_availability SET available = TRUE, updated_at = now() WHERE driver_user_id = $1", [t.driver_user_id]);
              await tx.query("INSERT INTO trip_events (trip_id, type, actor_id, actor_role, payload) VALUES ($1,'trip_cancelled',$2,'passenger',$3)", [t.id, user.id, JSON.stringify({ reason })]);
            }
          }
        } else if (t.status !== "searching" && canTransition(t.status, "assigned") && ["driver_arriving", "arrived"].includes(t.status)) {
          // Remaining parties keep their confirmed fares; trip returns to assigned.
          await tx.query("UPDATE trips SET status = 'assigned' WHERE id = $1", [t.id]);
        }
      }
    }

    // Release payment authorisation (idempotent per booking).
    await releaseBookingAuthorisation(tx, {
      bookingId: b.id,
      sponsorUserId: b.sponsor_user_id,
      amountMinor: Number(b.fare_breakdown?.payableMinor ?? b.payable_minor),
      method: b.payment_method,
      groupId: b.group_id,
      reason: "Booking cancelled - payment released",
    });

    // Release programme budget once.
    const br = await tx.query<{ id: string; programme_id: string; amount_minor: string }>(
      "SELECT id, programme_id, amount_minor FROM budget_reservations WHERE booking_id = $1 AND status = 'reserved' FOR UPDATE",
      [b.id]
    );
    for (const r of br.rows) {
      await tx.query("UPDATE programmes SET reserved_minor = GREATEST(0, reserved_minor - $2) WHERE id = $1", [r.programme_id, Number(r.amount_minor)]);
      await tx.query("UPDATE budget_reservations SET status = 'released', updated_at = now() WHERE id = $1", [r.id]);
    }

    // Refund Carbon Credits once.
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

    await tx.query("UPDATE bookings SET status = 'cancelled', cancelled_reason = $2 WHERE id = $1", [b.id, reason || "Cancelled by user"]);
    await tx.query("INSERT INTO trip_events (trip_id, booking_id, type, actor_id, actor_role, payload) VALUES ($1,$2,'booking_cancelled',$3,$4,$5)", [
      b.trip_id, b.id, user.id, isOwner ? "passenger" : "admin", JSON.stringify({ reason }),
    ]);
    const updated = await tx.query<BookingRow>("SELECT * FROM bookings WHERE id = $1", [b.id]);
    return updated.rows[0];
  });
}

export { formatMoney, CURRENCY };

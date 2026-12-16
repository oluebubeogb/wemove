import { describe, expect, it } from "vitest";
import { calculateFare, type FarePolicy, type TaxRule } from "@/lib/fare";
import { evaluatePoolCandidate, rankCandidates, DEFAULT_POOL_CONSTRAINTS } from "@/lib/corridor";
import { angleDiff, bearingDeg, directionCompatible, pointInPolygon, pointInPolygonWithHysteresis } from "@/lib/geo";
import { canTransition } from "@/lib/trip-state";
import { verifyWebhookSignature, signWebhookPayload } from "@/lib/smart-sos";

const policy: FarePolicy = {
  version: 1,
  jurisdiction: "Lagos",
  currency: "NGN",
  base_fare_minor: 80000,
  per_km_minor: 18500,
  per_min_minor: 3500,
  reservation_fee_minor: 20000,
  waiting_per_min_minor: 5000,
  demand_adjustment_bps: 0,
  fuel_adjustment_bps: 500,
  adjustment_cap_bps: 2500,
  category_multipliers: { Go: 1, Share: 1, Commute: 0.95 },
  platform_share_bps: 1500,
  min_driver_payout_minor: 120000,
  shared_discount_bps: 2000,
};

const taxRules: TaxRule[] = [
  { jurisdiction: "Lagos", name: "Passenger levy", tax_type: "passenger_levy", basis: "percent_of_fare", rate_bps: 500, fixed_minor: 0, cap_minor: 100000 },
  { jurisdiction: "Lagos", name: "Permit charge", tax_type: "transport_permit", basis: "fixed_per_trip", rate_bps: 0, fixed_minor: 10000, cap_minor: null },
];

describe("fare engine", () => {
  it("calculates base + distance + time + capped adjustment + reservation + taxes", () => {
    const b = calculateFare(policy, taxRules, { category: "Go", distanceKm: 10, durationMin: 20 });
    expect(b.rideMinor).toBe(351750);
    expect(b.taxesMinor).toBe(28588);
    expect(b.totalMinor).toBe(400338);
    expect(b.settlement.driverGrossMinor + b.settlement.platformRevenueMinor).toBe(371750);
    expect(b.settlement.cashMinor + b.settlement.carbonAppliedMinor + b.settlement.benefitMinor).toBe(b.totalMinor);
  });

  it("always produces a balanced settlement", () => {
    for (const category of ["Go", "Share", "Commute"]) {
      for (const pooled of [true, false]) {
        const b = calculateFare(policy, taxRules, {
          category, distanceKm: 12.3, durationMin: 33, pooled,
          carbon: { rule: { version: 1, percent_bps: 1000, max_per_ride_minor: 50000, max_per_user_daily_minor: 100000, eligible_categories: ["Go", "Share", "Commute"], eligible_corridors: [] }, balanceMinor: 200000, usedTodayMinor: 0 },
          benefitMinor: 30000,
        });
        const debits = b.settlement.cashMinor + b.settlement.carbonAppliedMinor + b.settlement.benefitMinor;
        const credits = b.settlement.driverGrossMinor + b.settlement.platformRevenueMinor + b.settlement.taxesMinor;
        expect(debits).toBe(credits);
        expect(b.payableMinor).toBe(b.totalMinor - b.benefitMinor - b.carbonAppliedMinor);
      }
    }
  });

  it("caps Carbon Credits by percent, per-ride max, daily max and balance", () => {
    const rule = { version: 1, percent_bps: 1000, max_per_ride_minor: 50000, max_per_user_daily_minor: 100000, eligible_categories: ["Go"], eligible_corridors: [] };
    const lowBalance = calculateFare(policy, [], { category: "Go", distanceKm: 10, durationMin: 20, carbon: { rule, balanceMinor: 12000, usedTodayMinor: 0 } });
    expect(lowBalance.carbonAppliedMinor).toBe(12000);

    const dailyCapped = calculateFare(policy, [], { category: "Go", distanceKm: 10, durationMin: 20, carbon: { rule, balanceMinor: 999999, usedTodayMinor: 90000 } });
    expect(dailyCapped.carbonAppliedMinor).toBe(10000);

    const perRideCapped = calculateFare(policy, [], { category: "Go", distanceKm: 40, durationMin: 80, carbon: { rule, balanceMinor: 999999, usedTodayMinor: 0 } });
    expect(perRideCapped.carbonAppliedMinor).toBe(50000);

    const ineligible = calculateFare(policy, [], { category: "Share", distanceKm: 10, durationMin: 20, carbon: { rule, balanceMinor: 999999, usedTodayMinor: 0 } });
    expect(ineligible.carbonAppliedMinor).toBe(0);
  });

  it("applies shared discount and protects the driver minimum payout", () => {
    const share = calculateFare(policy, [], { category: "Share", distanceKm: 10, durationMin: 20, pooled: true });
    expect(share.sharedDiscountMinor).toBeGreaterThan(0);
    expect(share.driverGrossMinor).toBeGreaterThanOrEqual(policy.min_driver_payout_minor);
  });

  it("never applies a negative total from oversized benefits", () => {
    const b = calculateFare(policy, taxRules, { category: "Go", distanceKm: 2, durationMin: 5, benefitMinor: 99_000_000 });
    expect(b.payableMinor).toBe(0);
    expect(b.benefitMinor).toBe(b.totalMinor);
  });
});

describe("corridor matching", () => {
  const corridorPath: [number, number][] = [
    [3.3587, 6.6112], [3.3686, 6.5713], [3.3775, 6.5158], [3.3937, 6.4491],
  ];
  const request = {
    origin: { lat: 6.572, lng: 3.3682 },
    destination: { lat: 6.4505, lng: 3.3932 },
    departureAt: new Date("2026-12-16T08:00:00Z"),
    partySize: 1,
  };

  it("accepts a same-direction journey on the corridor", () => {
    const ev = evaluatePoolCandidate(request, {
      path: corridorPath,
      corridorPath,
      departureAt: new Date("2026-12-16T08:10:00Z"),
      seatsAvailable: 3,
      driverGender: "unknown",
    });
    expect(ev.feasible).toBe(true);
    expect(ev.walkM).toBeLessThanOrEqual(300);
    expect(ev.overlap).toBeGreaterThanOrEqual(0.5);
  });

  it("rejects opposite-direction nearby riders even when origins are close", () => {
    const reverseReq = {
      origin: { lat: 6.4505, lng: 3.3932 },
      destination: { lat: 6.61, lng: 3.359 },
      departureAt: new Date("2026-12-16T08:05:00Z"),
      partySize: 1,
    };
    const ev = evaluatePoolCandidate(reverseReq, {
      path: corridorPath,
      corridorPath,
      departureAt: new Date("2026-12-16T08:10:00Z"),
      seatsAvailable: 3,
    });
    expect(ev.feasible).toBe(false);
    expect(ev.reasons).toContain("Travel direction does not match");
  });

  it("rejects a full vehicle", () => {
    const ev = evaluatePoolCandidate({ ...request, partySize: 2 }, {
      path: corridorPath, corridorPath, departureAt: new Date("2026-12-16T08:05:00Z"), seatsAvailable: 1,
    });
    expect(ev.feasible).toBe(false);
    expect(ev.reasons).toContain("Not enough seats");
  });

  it("rejects a pickup beyond the maximum walk", () => {
    const farReq = { ...request, origin: { lat: 6.572, lng: 3.42 } };
    const ev = evaluatePoolCandidate(farReq, {
      path: corridorPath, corridorPath, departureAt: new Date("2026-12-16T08:05:00Z"), seatsAvailable: 3,
    });
    expect(ev.feasible).toBe(false);
    expect(ev.reasons).toContain("Pickup walk is too far");
  });

  it("enforces Women Connect instead of silently overriding it", () => {
    const ev = evaluatePoolCandidate({ ...request, womenConnect: true }, {
      path: corridorPath, corridorPath, departureAt: new Date("2026-12-16T08:05:00Z"), seatsAvailable: 3, driverGender: "male",
    });
    expect(ev.feasible).toBe(false);
    expect(ev.reasons.join(" ")).toContain("Women Connect");
  });

  it("ranks feasible candidates by lower detour / walk score", () => {
    const ranked = rankCandidates(request, [
      { path: corridorPath, corridorPath, departureAt: new Date("2026-12-16T08:20:00Z"), seatsAvailable: 2 },
      { path: corridorPath, corridorPath, departureAt: new Date("2026-12-16T08:02:00Z"), seatsAvailable: 3 },
    ]);
    expect(ranked.length).toBe(2);
    expect(ranked[0].evaluation.score).toBeLessThanOrEqual(ranked[1].evaluation.score);
    expect(DEFAULT_POOL_CONSTRAINTS.maxWalkM).toBe(300);
  });
});

describe("geofencing", () => {
  const square: [number, number][] = [[3.0, 6.0], [4.0, 6.0], [4.0, 7.0], [3.0, 7.0]];
  it("detects points inside and outside a polygon", () => {
    expect(pointInPolygon({ lat: 6.5, lng: 3.5 }, square)).toBe(true);
    expect(pointInPolygon({ lat: 7.5, lng: 3.5 }, square)).toBe(false);
  });
  it("keeps previous state for GPS drift within the hysteresis margin at a boundary", () => {
    const justOutside = { lat: 6.5, lng: 4.001 };
    expect(pointInPolygon(justOutside, square)).toBe(false);
    expect(pointInPolygonWithHysteresis(justOutside, square, true, 0.25)).toBe(true);
    expect(pointInPolygonWithHysteresis(justOutside, square, false, 0.25)).toBe(false);
    const farOutside = { lat: 6.5, lng: 4.2 };
    expect(pointInPolygonWithHysteresis(farOutside, square, true, 0.25)).toBe(false);
  });
  it("computes direction compatibility", () => {
    const a = { lat: 6.6, lng: 3.36 };
    const b = { lat: 6.45, lng: 3.39 };
    const c = { lat: 6.61, lng: 3.358 };
    const d = { lat: 6.5, lng: 3.38 };
    expect(directionCompatible(a, b, c, d)).toBe(true);
    expect(angleDiff(bearingDeg(a, b), bearingDeg(b, a))).toBeGreaterThan(150);
    expect(directionCompatible(a, b, b, a)).toBe(false);
  });
});

describe("trip state machine", () => {
  it("follows draft -> settled and blocks invalid jumps", () => {
    expect(canTransition("quoted", "payment_authorised")).toBe(true);
    expect(canTransition("payment_authorised", "searching")).toBe(true);
    expect(canTransition("searching", "assigned")).toBe(true);
    expect(canTransition("assigned", "driver_arriving")).toBe(true);
    expect(canTransition("arrived", "boarding_verified")).toBe(true);
    expect(canTransition("in_progress", "completed")).toBe(true);
    expect(canTransition("completed", "settled")).toBe(true);
    expect(canTransition("quoted", "in_progress")).toBe(false);
    expect(canTransition("settled", "cancelled")).toBe(false);
    expect(canTransition("cancelled", "assigned")).toBe(false);
  });
});

describe("Smart SOS webhook signatures", () => {
  it("verifies a valid HMAC signature and rejects tampering", () => {
    const body = JSON.stringify({ type: "session.ended", data: { sessionId: "abc" } });
    const secret = "whsec_test_secret";
    const sig = signWebhookPayload(body, secret);
    expect(verifyWebhookSignature(body, sig, secret)).toBe(true);
    expect(verifyWebhookSignature(body + " ", sig, secret)).toBe(false);
    expect(verifyWebhookSignature(body, "sha256=deadbeef", secret)).toBe(false);
  });
});

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type { AuthUser } from "../src/lib/auth";

/**
 * End-to-end backend integration test against a real PostgreSQL engine (PGlite, in-process).
 * Exercises the schema, booking → dispatch → SOS → boarding → settlement → ledger pipeline,
 * cancellation refunds, webhook signatures and ledger immutability.
 */

const ORIGIN = { lat: 6.6018, lng: 3.3515, label: "Ikeja GRA", address: "Ikeja GRA, Lagos" };
const DEST = { lat: 6.5095, lng: 3.3711, label: "Yaba", address: "Herbert Macaulay Way, Yaba, Lagos" };

type Adapter = { query: (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount: number }> };

let pg: PGlite;
let adapter: Adapter;
let db: typeof import("../src/lib/db");
let bookings: typeof import("../src/lib/bookings");
let trips: typeof import("../src/lib/trips");
let safety: typeof import("../src/lib/safety");
let smartSos: typeof import("../src/lib/smart-sos");
let payments: typeof import("../src/lib/payments");
let ledger: typeof import("../src/lib/ledger");

let ada: AuthUser;
let musa: AuthUser;
let adaId: string;
let musaId: string;
let driverPayableBefore = 0;

async function scalar<T = string>(sql: string, params: unknown[] = []): Promise<T> {
  const res = await pg.query<T>(sql, params as never[]);
  return (res.rows[0] as Record<string, T>)[Object.keys(res.rows[0] as object)[0]];
}

beforeAll(async () => {
  process.env.AUTH_SECRET = "integration-test-secret-that-is-long-enough-123456";
  process.env.PAYMENTS_PROVIDER = "mock";
  process.env.SMART_SOS_MOCK = "true";
  process.env.SMART_SOS_ENABLED = "false";
  process.env.PILOT_STATE = "Lagos";
  process.env.SMART_SOS_WEBHOOK_SECRET = "whsec_integration_test";

  // Load modules after env is set so module-level configuration picks it up.
  db = await import("../src/lib/db");
  bookings = await import("../src/lib/bookings");
  trips = await import("../src/lib/trips");
  safety = await import("../src/lib/safety");
  smartSos = await import("../src/lib/smart-sos");
  payments = await import("../src/lib/payments");
  ledger = await import("../src/lib/ledger");

  pg = new PGlite();
  adapter = {
    async query(text: string, params?: unknown[]) {
      try {
        const res = await pg.query(text, (params ?? []) as never[]);
        const rows = res.rows as Record<string, unknown>[];
        return { rows, rowCount: (res as { affectedRows?: number }).affectedRows ?? rows.length };
      } catch (err) {
        console.error("[test adapter] SQL failed:", text.replace(/\s+/g, " ").slice(0, 240), "\nparams:", params);
        throw err;
      }
    },
  };
  db.setDbForTests(adapter as unknown as import("../src/lib/db").Queryable);

  // Apply all real migrations in order (skip the optional PostGIS extension line; polygons are evaluated in JS).
  const migrationDir = path.join(process.cwd(), "db", "migrations");
  for (const file of readdirSync(migrationDir).filter((f) => f.endsWith(".sql")).sort()) {
    const migration = readFileSync(path.join(migrationDir, file), "utf8").replace(/^CREATE EXTENSION[^;]*;/gm, "");
    await pg.exec(migration);
  }

  // ---------- Minimal pilot fixtures (same shape as scripts/seed.ts) ----------
  const lagosState = [[2.70, 6.30], [4.10, 6.30], [4.10, 6.80], [2.70, 6.80]];
  const pilotArea = [[3.24, 6.39], [3.63, 6.39], [3.63, 6.66], [3.24, 6.66]];
  await pg.query("INSERT INTO geofences (name, class, jurisdiction, polygon, version, rules) VALUES ($1,$2,$3,$4,$5,$6)", ["Lagos State boundary", "state", "Lagos", JSON.stringify(lagosState), 2, "{}"]);
  await pg.query("INSERT INTO geofences (name, class, jurisdiction, polygon, version, rules) VALUES ($1,$2,$3,$4,$5,$6)", ["Lagos Island & Mainland pilot zone", "service_area", "Lagos", JSON.stringify(pilotArea), 2, "{}"]);
  await pg.query(
    `INSERT INTO fare_policies (version, name, jurisdiction, currency, base_fare_minor, per_km_minor, per_min_minor, reservation_fee_minor,
       waiting_per_min_minor, demand_adjustment_bps, fuel_adjustment_bps, adjustment_cap_bps, category_multipliers, platform_share_bps,
       min_driver_payout_minor, shared_discount_bps, active)
     VALUES (1, 'Lagos pilot fare policy v1', 'Lagos', 'NGN', 80000, 18500, 3500, 20000, 5000, 0, 500, 2500, $1, 1500, 120000, 2000, TRUE)`,
    [JSON.stringify({ Go: 1, Share: 1, Commute: 0.95 })]
  );
  await pg.query(
    `INSERT INTO tax_rules (jurisdiction, name, tax_type, basis, rate_bps, fixed_minor, cap_minor, collection_party, filing_cycle, policy_version)
     VALUES ('Lagos', 'Lagos State passenger levy', 'passenger_levy', 'percent_of_fare', 500, 0, 100000, 'Lagos State Government', 'monthly', 1)`
  );
  await pg.query(
    `INSERT INTO tax_rules (jurisdiction, name, tax_type, basis, rate_bps, fixed_minor, cap_minor, collection_party, filing_cycle, policy_version)
     VALUES ('Lagos', 'Transport permit charge', 'transport_permit', 'fixed_per_trip', 0, 10000, NULL, 'Lagos State Government', 'monthly', 1)`
  );
  await pg.query(
    `INSERT INTO carbon_rules (version, active, percent_bps, max_per_ride_minor, max_per_user_daily_minor, eligible_categories, eligible_corridors)
     VALUES (1, TRUE, 1000, 50000, 100000, $1, '{}')`,
    [["Go", "Share", "Commute"]]
  );

  const mkUser = async (username: string, fullName: string, roles: string[], gender: string | null) => {
    const res = await pg.query<{ id: string }>(
      "INSERT INTO users (username, email, phone, full_name, gender, roles, phone_verified, email_verified) VALUES ($1,$2,$3,$4,$5,$6,TRUE,TRUE) RETURNING id",
      [username, `${username}@wemove.test`, `+2348000${Math.floor(Math.random() * 900000 + 100000)}`, fullName, gender, roles]
    );
    return res.rows[0].id;
  };
  adaId = await mkUser("ada", "Ada Obi", ["passenger"], "female");
  musaId = await mkUser("musa", "Musa Ibrahim", ["driver", "passenger"], "male");
  const fleetId = await mkUser("fleet", "Ikeja EV Fleet Owners", ["fleet_owner"], null);

  ada = { id: adaId, username: "ada", fullName: "Ada Obi", roles: ["passenger"] } as unknown as AuthUser;
  musa = { id: musaId, username: "musa", fullName: "Musa Ibrahim", roles: ["driver", "passenger"] } as unknown as AuthUser;

  await pg.query(
    `INSERT INTO driver_profiles (user_id, licence_number, licence_expiry, status, guarantor_name, guarantor_phone, guarantor_consented, orientation_completed)
     VALUES ($1, 'LAG-DL-204118', CURRENT_DATE + 365, 'approved', 'Aisha Ibrahim', '+2348038880001', TRUE, TRUE)`,
    [musaId]
  );
  const veh = await pg.query<{ id: string }>(
    `INSERT INTO vehicles (owner_user_id, ownership_type, cooperative_name, make, model, year, colour, plate, vin, capacity, is_ev, energy_type, public_identifier, status, inspection_expires_at)
     VALUES ($1, 'cooperative', 'Ikeja EV Cooperative Society', 'Nissan', 'Leaf', 2021, 'Pearl White', 'LSD-482EV', 'VINTEST123', 4, TRUE, 'electric', 'WMV-LSD482', 'active', CURRENT_DATE + 180) RETURNING id`,
    [fleetId]
  );
  await pg.query("INSERT INTO fleet_assignments (vehicle_id, driver_user_id, assigned_by, active) VALUES ($1,$2,$3,TRUE)", [veh.rows[0].id, musaId, fleetId]);
  await pg.query("INSERT INTO driver_availability (driver_user_id, lat, lng, heading, available, radius_km) VALUES ($1,$2,$3,120,TRUE,18)", [musaId, 6.601, 3.352]);

  // Fund the restricted Carbon Credit pool and grant Ada credits (restricted, non-withdrawable).
  await ledger.postTransaction(adapter as never, {
    idempotencyKey: "test-carbon-funding",
    memo: "Test: pre-fund restricted Carbon Credit liability",
    entries: [
      { account: ledger.Accounts.providerClearing(), direction: "debit", amountMinor: 500_000, beneficiary: "platform", memo: "Carbon credit funding" },
      { account: ledger.Accounts.carbonLiability(), direction: "credit", amountMinor: 500_000, beneficiary: "passenger", memo: "Carbon credit pool" },
    ],
  });
  await pg.query("INSERT INTO carbon_balances (user_id, balance_minor) VALUES ($1, 50000)", [adaId]);
  await pg.query("INSERT INTO carbon_ledger (user_id, delta_minor, reason) VALUES ($1, 50000, 'grant')", [adaId]);

  // Top up Ada's wallet through the real (mock) payment path.
  const topup = await payments.startWalletTopup({ userId: adaId, email: "ada@wemove.test", amountMinor: 2_000_000, method: "card" });
  expect(topup.status).toBe("captured");
});

afterAll(async () => {
  db?.setDbForTests(undefined);
  await pg?.close();
});

const input = {
  origin: ORIGIN,
  destination: DEST,
  category: "Go",
  partySize: 1,
  paymentMethod: "wallet" as const,
};

describe("WeMove core journey (PGlite integration)", () => {
  let tripId = "";
  let bookingId = "";
  let incidentId = "";
  let sessionId = "";
  let payableMinor = 0;

  it("previews a quote with fare, tax and Carbon Credit breakdown", async () => {
    const q = await bookings.previewQuote(ada, input);
    expect(q.jurisdiction).toBe("Lagos");
    expect(q.breakdown.totalMinor).toBeGreaterThan(0);
    expect(q.breakdown.carbonAppliedMinor).toBeGreaterThan(0);
    expect(q.breakdown.payableMinor).toBe(q.breakdown.totalMinor - q.breakdown.carbonAppliedMinor);
    payableMinor = q.breakdown.payableMinor;
  });

  it("creates a booking, authorises payment and auto-assigns the EV driver", async () => {
    const res = await bookings.createBooking(ada, input);
    bookingId = res.booking.id;
    tripId = res.booking.trip_id as string;
    expect(res.booking.status).toBe("assigned");
    expect(res.dispatch?.driverAssigned).toBe(true);
    expect(tripId).toBeTruthy();
    const trip = await db.one<{ status: string; driver_user_id: string; vehicle_id: string }>("SELECT status, driver_user_id, vehicle_id FROM trips WHERE id = $1", [tripId]);
    expect(trip?.status).toBe("assigned");
    expect(trip?.driver_user_id).toBe(musaId);
    expect(trip?.vehicle_id).toBeTruthy();
    // Wallet funds moved into refundable authorisations.
    const auth = await ledger.getBalanceByCode(adapter as never, "refundable_auth");
    expect(auth.balanceMinor).toBe(payableMinor);
    // Carbon Credits were consumed and logged.
    const carbon = await scalar("SELECT balance_minor FROM carbon_balances WHERE user_id = $1", [adaId]);
    expect(Number(carbon)).toBe(0);
  });

  it("rejects a booking the wallet cannot cover without reserving anything", async () => {
    const before = await ledger.getBalanceByCode(adapter as never, "refundable_auth");
    const tunde = { id: adaId, username: "tunde", fullName: "Tunde Bello", roles: ["passenger"] } as unknown as AuthUser;
    // Create a real second passenger with an empty wallet.
    const res = await pg.query<{ id: string }>("INSERT INTO users (username, email, full_name, roles) VALUES ('tunde','tunde@wemove.test','Tunde Bello',ARRAY['passenger']) RETURNING id");
    const tundeUser = { ...tunde, id: res.rows[0].id } as unknown as AuthUser;
    await expect(bookings.createBooking(tundeUser, input)).rejects.toThrow(/Wallet balance is too low/i);
    const after = await ledger.getBalanceByCode(adapter as never, "refundable_auth");
    expect(after.balanceMinor).toBe(before.balanceMinor);
    const count = await scalar("SELECT COUNT(*) FROM bookings WHERE sponsor_user_id = $1", [res.rows[0].id]);
    expect(Number(count)).toBe(0);
  });

  it("starts Smart SOS (mock), tracks location, verifies webhooks and ends the incident", async () => {
    const sos = await safety.startSos(ada, { tripId, bookingId, deviceId: "test-device" });
    incidentId = sos.incident.id;
    sessionId = sos.incident.smart_sos_session_id as string;
    expect(sos.mock).toBe(true);
    expect(sos.resumed).toBe(false);
    expect(sos.incident.status).toBe("active");
    expect(sessionId).toMatch(/^mock_/);

    // Starting again resumes the same incident (no duplicates).
    const again = await safety.startSos(ada, { tripId, bookingId });
    expect(again.resumed).toBe(true);
    expect(again.incident.id).toBe(incidentId);

    await safety.pushSosLocationPoint(ada, incidentId, { lat: 6.6015, lng: 3.3519, accuracy: 12 });
    const loc = await db.one<{ last_location: { lat: number } }>("SELECT last_location FROM safety_incidents WHERE id = $1", [incidentId]);
    expect(Number(loc?.last_location.lat)).toBeCloseTo(6.6015, 3);

    // Webhook signature: valid accepted, tampered rejected.
    const raw = JSON.stringify({ type: "location", data: { sessionId, lat: 6.6016, lng: 3.352, accuracy: 9 } });
    const sig = smartSos.signWebhookPayload(raw, "whsec_integration_test");
    expect(smartSos.verifyWebhookSignature(raw, sig, "whsec_integration_test")).toBe(true);
    expect(smartSos.verifyWebhookSignature(raw + " ", sig, "whsec_integration_test")).toBe(false);
    expect(smartSos.verifyWebhookSignature(raw, "sha256=deadbeef", "whsec_integration_test")).toBe(false);

    const applied = await safety.applySmartSosWebhook(JSON.parse(raw));
    expect(applied).toEqual({ handled: true, action: "location_stored" });
    const count = await scalar("SELECT COUNT(*) FROM safety_locations WHERE incident_id = $1", [incidentId]);
    expect(Number(count)).toBe(2);

    // Smart SOS sends session events as { event, ts, session: {...}, endedBy }.
    const ended = await safety.applySmartSosWebhook({ event: "session.ended", ts: Date.now(), session: { sessionId, externalRef: sos.incident.external_ref, endedAt: Date.now() }, endedBy: "operator" });
    expect(ended).toEqual({ handled: true, action: "incident_ended" });
    const inc = await db.one<{ status: string }>("SELECT status FROM safety_incidents WHERE id = $1", [incidentId]);
    expect(inc?.status).toBe("ended");
  });

  it("runs the driver flow: arrive, verify boarding PIN, start and complete with settlement", async () => {
    await trips.driverTripAction(musa, tripId, "arriving");
    const arrived = await trips.driverTripAction(musa, tripId, "arrived");
    expect(arrived.trip.status).toBe("arrived");

    const loaded = (await bookings.loadBookingForUser(bookingId, ada)) as { booking: { boarding_pin: string } };
    const pin = loaded.booking.boarding_pin;
    expect(pin).toMatch(/^\d{4}$/);

    const wrongPin = pin === "0000" ? "1111" : "0000";
    await expect(trips.verifyBoarding(musa, { tripId, pin: wrongPin })).rejects.toThrow(/not valid/i);

    const verified = await trips.verifyBoarding(musa, { tripId, pin });
    expect(verified.verified).toBe(true);

    const started = await trips.driverTripAction(musa, tripId, "start");
    expect(started.trip.status).toBe("in_progress");

    const completed = await trips.driverTripAction(musa, tripId, "complete");
    expect(completed.trip.status).toBe("settled");

    const b = await bookings.getBookingRow(bookingId);
    expect(b?.status).toBe("settled");

    // Ledger integrity: balanced trial balance, no overdrawn wallet, driver payable and tax liability funded.
    const trial = await db.one<{ diff: string }>("SELECT COALESCE(SUM(CASE WHEN direction='debit' THEN amount_minor ELSE -amount_minor END),0) AS diff FROM ledger_entries");
    expect(Number(trial?.diff)).toBe(0);
    const driverPayable = await ledger.getBalanceByCode(adapter as never, `driver_payable:${musaId}`);
    driverPayableBefore = driverPayable.balanceMinor;
    expect(driverPayableBefore).toBeGreaterThan(0);
    const tax = await ledger.getBalanceByCode(adapter as never, "govt_tax:Lagos");
    expect(tax.balanceMinor).toBeGreaterThan(0);
    const revenue = await ledger.getBalanceByCode(adapter as never, "platform_revenue");
    expect(revenue.balanceMinor).toBeGreaterThan(0);
    const auth = await ledger.getBalanceByCode(adapter as never, "refundable_auth");
    expect(auth.balanceMinor).toBe(0);
    const wallet = await ledger.getBalanceByCode(adapter as never, `wallet:${adaId}`);
    expect(wallet.balanceMinor).toBe(2_000_000 - payableMinor);

    // Settled fares equal posted settlement debits (reconciliation rule).
    const mismatched = await db.one<{ n: string }>(
      `WITH expected AS (SELECT trip_id, SUM(total_minor) AS expected FROM bookings WHERE status='settled' AND trip_id IS NOT NULL GROUP BY trip_id),
            posted AS (SELECT trip_id, SUM(CASE WHEN direction='debit' THEN amount_minor ELSE 0 END) AS posted FROM ledger_entries WHERE idempotency_key LIKE 'trip-settlement:%' GROUP BY trip_id)
       SELECT COUNT(*) AS n FROM expected e JOIN posted p ON p.trip_id = e.trip_id WHERE e.expected <> p.posted`
    );
    expect(Number(mismatched?.n)).toBe(0);
  });

  it("keeps the ledger append-only", async () => {
    await expect(pg.query("UPDATE ledger_entries SET amount_minor = amount_minor + 1 WHERE id = (SELECT id FROM ledger_entries LIMIT 1)")).rejects.toThrow();
    await expect(pg.query("DELETE FROM ledger_entries WHERE id = (SELECT id FROM ledger_entries LIMIT 1)")).rejects.toThrow();
  });

  it("cancels a booking, refunds exactly once and releases the driver", async () => {
    // Driver is available again after completing the previous trip.
    const second = await bookings.createBooking(ada, input);
    expect(second.booking.status).toBe("assigned");
    // Carbon Credits were fully used on the first trip, so the second trip is paid in full.
    const secondPayable = Number(second.booking.payable_minor);
    expect(secondPayable).toBeGreaterThan(payableMinor);
    const walletAfterSecond = await ledger.getBalanceByCode(adapter as never, `wallet:${adaId}`);
    expect(walletAfterSecond.balanceMinor).toBe(2_000_000 - payableMinor - secondPayable);

    const cancelled = await bookings.cancelBooking(second.booking.id, ada, "Changed my plans");
    expect(cancelled.status).toBe("cancelled");
    // Cancelling again is idempotent (no double refund).
    await bookings.cancelBooking(second.booking.id, ada, "Again");
    const walletAfterCancel = await ledger.getBalanceByCode(adapter as never, `wallet:${adaId}`);
    expect(walletAfterCancel.balanceMinor).toBe(2_000_000 - payableMinor);
    const auth = await ledger.getBalanceByCode(adapter as never, "refundable_auth");
    expect(auth.balanceMinor).toBe(0);

    const trip = await db.one<{ status: string }>("SELECT status FROM trips WHERE id = $1", [second.booking.trip_id]);
    expect(trip?.status).toBe("cancelled");
    const avail = await db.one<{ available: boolean }>("SELECT available FROM driver_availability WHERE driver_user_id = $1", [musaId]);
    expect(avail?.available).toBe(true);
  });

  it("applies a verified payment webhook for wallet top-up and ignores duplicates", async () => {
    const reference = `WM-TOP-WEBHOOK-TEST-${Date.now()}`;
    const processed = await payments.confirmTopup({ reference, userId: adaId, amountMinor: 150_000, provider: "paystack", method: "card" });
    expect(processed.duplicate).toBe(false);
    const replay = await payments.confirmTopup({ reference, userId: adaId, amountMinor: 150_000, provider: "paystack", method: "card" });
    expect(replay.duplicate).toBe(true);
    const wallet = await ledger.getBalanceByCode(adapter as never, `wallet:${adaId}`);
    expect(wallet.balanceMinor).toBe(2_000_000 - payableMinor + 150_000);

    const driverPayable = await ledger.getBalanceByCode(adapter as never, `driver_payable:${musaId}`);
    expect(driverPayable.balanceMinor).toBe(driverPayableBefore);
  });
});

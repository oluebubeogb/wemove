import { api } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { many, query } from "@/lib/db";
import { getBalanceByCode } from "@/lib/ledger";

/**
 * GET /api/settlements - transparent statements.
 * Passengers see settled fares with breakdown; drivers see gross, fees, taxes, bonuses, adjustments and net.
 */
export const GET = api(async () => {
  const user = await requireUser();
  const scope = new URL((globalThis as unknown as { __req?: Request }).__req?.url || "http://local").pathname;
  void scope;
  const isDriver = user.roles.includes("driver");
  const isAdmin = user.roles.includes("admin");

  const passengerSettlements = await many(
    `SELECT b.id, b.ref, b.category, b.status, b.total_minor, b.carbon_applied_minor, b.payable_minor,
            b.fare_breakdown, b.payment_method, b.created_at, t.ref AS trip_ref, t.completed_at, t.settled_at,
            t.jurisdiction, u.full_name AS driver_name, v.make AS vehicle_make, v.model AS vehicle_model, v.plate AS vehicle_plate
     FROM bookings b
     LEFT JOIN trips t ON t.id = b.trip_id
     LEFT JOIN users u ON u.id = t.driver_user_id
     LEFT JOIN vehicles v ON v.id = t.vehicle_id
     WHERE (b.sponsor_user_id = $1 OR b.traveller_user_id = $1) AND b.status IN ('completed','settled')
     ORDER BY b.created_at DESC LIMIT 50`,
    [user.id]
  );

  let driverStatement: Record<string, unknown> | null = null;
  if (isDriver || isAdmin) {
    const payable = await getBalanceByCode({ query }, `driver_payable:${user.id}`);
    const trips = await many(
      `SELECT t.id, t.ref, t.category, t.status, t.completed_at, t.corridor_code, t.jurisdiction,
              b.ref AS booking_ref, b.payment_method, b.fare_breakdown,
              (SELECT COALESCE(SUM(le.amount_minor),0) FROM ledger_entries le JOIN ledger_accounts la ON la.id = le.account_id
                WHERE la.code = $2 AND le.trip_id = t.id AND le.direction = 'credit') AS credited_minor
       FROM trips t JOIN bookings b ON b.trip_id = t.id
       WHERE t.driver_user_id = $1 AND t.status IN ('completed','settled') AND b.status IN ('completed','settled')
       ORDER BY t.completed_at DESC LIMIT 50`,
      [user.id, `driver_payable:${user.id}`]
    );
    const bonuses = await many(
      `SELECT bc.id, bc.amount_minor, bc.status, bc.created_at, db.title, db.funding_source
       FROM bonus_claims bc JOIN driver_bonuses db ON db.id = bc.bonus_id WHERE bc.driver_id = $1 ORDER BY bc.created_at DESC LIMIT 30`,
      [user.id]
    );
    const payouts = await many("SELECT id, amount_minor, status, provider_ref, created_at FROM payments WHERE user_id = $1 AND purpose = 'payout' ORDER BY created_at DESC LIMIT 30", [user.id]);
    const rows = trips.map((t) => {
      const b = t.fare_breakdown as { settlement?: { driverGrossMinor: number; platformRevenueMinor: number; taxesMinor: number }; taxes?: Array<{ name: string; amountMinor: number }> };
      const s = b.settlement || { driverGrossMinor: Number(t.credited_minor) || 0, platformRevenueMinor: 0, taxesMinor: 0 };
      return {
        tripId: t.id, ref: t.ref, bookingRef: t.booking_ref, category: t.category, completedAt: t.completed_at, jurisdiction: t.jurisdiction,
        grossMinor: s.driverGrossMinor, platformFeeMinor: s.platformRevenueMinor, taxesMinor: s.taxesMinor, netMinor: s.driverGrossMinor,
        paymentMethod: t.payment_method, taxes: b.taxes || [],
      };
    });
    driverStatement = {
      payableMinor: payable.balanceMinor,
      trips: rows,
      bonuses,
      payouts,
      totals: {
        grossMinor: rows.reduce((s, r) => s + r.grossMinor, 0),
        netMinor: rows.reduce((s, r) => s + r.netMinor, 0),
        bonusMinor: bonuses.filter((b) => b.status === "approved" || b.status === "paid").reduce((s, b) => s + Number(b.amount_minor), 0),
      },
    };
  }

  return { passengerSettlements, driverStatement };
});

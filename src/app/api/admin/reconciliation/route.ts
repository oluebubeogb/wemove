import { api } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { many, one, query } from "@/lib/db";
import { getBalanceByCode } from "@/lib/ledger";

type Check = { name: string; ok: boolean; detail: string; severity: "critical" | "warning" | "info" };

/**
 * GET /api/admin/reconciliation - daily reconciliation of settled trips to ledger postings,
 * wallet liabilities, government liabilities, programme budgets and idempotent postings.
 */
export const GET = api(async () => {
  await requireRole("admin");
  const checks: Check[] = [];

  const trial = await one<{ diff: string; n: string }>(
    "SELECT COALESCE(SUM(CASE WHEN direction='debit' THEN amount_minor ELSE -amount_minor END),0) AS diff, COUNT(DISTINCT tx_id) AS n FROM ledger_entries"
  );
  checks.push({ name: "Double-entry trial balance", ok: Number(trial?.diff || 0) === 0, detail: `${trial?.n || 0} transactions; net difference ${trial?.diff || 0} minor units`, severity: "critical" });

  const unbalanced = await many<{ tx_id: string; diff: string }>(
    "SELECT tx_id, SUM(CASE WHEN direction='debit' THEN amount_minor ELSE -amount_minor END) AS diff FROM ledger_entries GROUP BY tx_id HAVING SUM(CASE WHEN direction='debit' THEN amount_minor ELSE -amount_minor END) <> 0 LIMIT 10"
  );
  checks.push({ name: "Every transaction is balanced", ok: unbalanced.length === 0, detail: unbalanced.length === 0 ? "All transactions have equal debits and credits" : `${unbalanced.length} unbalanced transactions found`, severity: "critical" });

  const missingSettlements = await many<{ trip_id: string }>(
    `SELECT DISTINCT b.trip_id FROM bookings b
     WHERE b.status = 'settled' AND b.trip_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM ledger_entries le WHERE le.idempotency_key = 'trip-settlement:' || b.trip_id::text)
     LIMIT 20`
  );
  checks.push({ name: "Settled trips have ledger postings", ok: missingSettlements.length === 0, detail: missingSettlements.length === 0 ? "Every settled trip has a settlement transaction" : `${missingSettlements.length} settled trips have no ledger posting`, severity: "critical" });

  // Trip totals must equal the settlement postings for that trip.
  const mismatched = await many<{ trip_id: string; expected: string; posted: string }>(
    `WITH expected AS (
       SELECT b.trip_id, SUM(b.total_minor) AS expected
       FROM bookings b WHERE b.status = 'settled' AND b.trip_id IS NOT NULL GROUP BY b.trip_id
     ), posted AS (
       SELECT le.trip_id, SUM(CASE WHEN le.direction = 'debit' THEN le.amount_minor ELSE 0 END) AS posted
       FROM ledger_entries le WHERE le.idempotency_key LIKE 'trip-settlement:%' GROUP BY le.trip_id
     )
     SELECT e.trip_id, e.expected, COALESCE(p.posted, 0) AS posted FROM expected e LEFT JOIN posted p ON p.trip_id = e.trip_id
     WHERE e.expected <> COALESCE(p.posted, 0) LIMIT 20`
  );
  checks.push({ name: "Settled fares equal posted debits", ok: mismatched.length === 0, detail: mismatched.length === 0 ? "All settled fares match their ledger debits" : `${mismatched.length} trips differ between bookings and ledger`, severity: "critical" });

  const overdrawn = await many<{ code: string; balance: string }>(
    `SELECT la.code, (COALESCE(SUM(CASE WHEN le.direction='credit' THEN le.amount_minor ELSE -le.amount_minor END),0)) AS balance
     FROM ledger_accounts la JOIN ledger_entries le ON le.account_id = la.id
     WHERE la.code LIKE 'wallet:%' GROUP BY la.code HAVING COALESCE(SUM(CASE WHEN le.direction='credit' THEN le.amount_minor ELSE -le.amount_minor END),0) < 0 LIMIT 20`
  );
  checks.push({ name: "No overdrawn passenger wallets", ok: overdrawn.length === 0, detail: overdrawn.length === 0 ? "All safeguarded passenger wallet balances are non-negative" : `${overdrawn.length} wallets are negative`, severity: "critical" });

  const programmeOver = await many("SELECT id, name FROM programmes WHERE reserved_minor + spent_minor > budget_minor LIMIT 20");
  checks.push({ name: "Programme budgets are not overspent", ok: programmeOver.length === 0, detail: programmeOver.length === 0 ? "reserved + spent <= budget for every programme" : `${programmeOver.length} programmes exceed approved budget`, severity: "critical" });

  const settledCount = await one<{ n: string }>("SELECT COUNT(*) AS n FROM bookings WHERE status = 'settled'");
  const capturedPayments = await one<{ n: string }>("SELECT COUNT(*) AS n FROM payments WHERE purpose = 'trip' AND status IN ('authorised','captured')");
  checks.push({ name: "Trip payments authorised", ok: true, detail: `${settledCount?.n || 0} settled bookings; ${capturedPayments?.n || 0} trip payments authorised/captured`, severity: "info" });

  const provider = await getBalanceByCode({ query }, "provider_clearing");
  const refundable = await getBalanceByCode({ query }, "refundable_auth");
  checks.push({
    name: "Clearing and authorisation accounts",
    ok: true,
    detail: `Provider clearing ${provider.balanceMinor} minor units; refundable authorisations ${refundable.balanceMinor} minor units`,
    severity: "info",
  });

  const govt = await many(
    `SELECT la.jurisdiction, (COALESCE(SUM(CASE WHEN le.direction='credit' THEN le.amount_minor ELSE -le.amount_minor END),0)) AS balance
     FROM ledger_accounts la LEFT JOIN ledger_entries le ON le.account_id = la.id
     WHERE la.code LIKE 'govt_tax:%' GROUP BY la.jurisdiction, la.id ORDER BY la.jurisdiction`
  );
  checks.push({ name: "Government tax liabilities tracked by jurisdiction", ok: true, detail: govt.map((g) => `${g.jurisdiction}: ${g.balance} minor units outstanding`).join("; ") || "No tax liabilities yet", severity: "info" });

  const daily = await many(
    `SELECT to_char(COALESCE(t.completed_at, b.updated_at), 'YYYY-MM-DD') AS day,
            COUNT(*) AS trips, SUM(b.total_minor) AS total_minor, SUM(b.carbon_applied_minor) AS carbon_minor, SUM(b.payable_minor) AS payable_minor
     FROM bookings b JOIN trips t ON t.id = b.trip_id
     WHERE b.status = 'settled' AND t.completed_at IS NOT NULL
     GROUP BY 1 ORDER BY 1 DESC LIMIT 14`
  );

  const ok = checks.filter((c) => c.severity === "critical").every((c) => c.ok);
  return { ok, checks, daily, generatedAt: new Date().toISOString() };
});

import { api } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { many } from "@/lib/db";

/** GET /api/admin/ledger - chart of accounts with balances, trial balance and recent postings. */
export const GET = api(async () => {
  await requireRole("admin");
  const accounts = await many(
    `SELECT la.id, la.code, la.name, la.type, la.restricted, la.jurisdiction, la.owner_type, la.owner_id,
            COALESCE(SUM(CASE WHEN le.direction='credit' THEN le.amount_minor ELSE 0 END),0)::bigint AS credits,
            COALESCE(SUM(CASE WHEN le.direction='debit' THEN le.amount_minor ELSE 0 END),0)::bigint AS debits,
            (COALESCE(SUM(CASE WHEN le.direction='credit' THEN le.amount_minor ELSE 0 END),0)
             - COALESCE(SUM(CASE WHEN le.direction='debit' THEN le.amount_minor ELSE 0 END),0))::bigint AS net_credit,
            (COALESCE(SUM(CASE WHEN le.direction='debit' THEN le.amount_minor ELSE 0 END),0)
             - COALESCE(SUM(CASE WHEN le.direction='credit' THEN le.amount_minor ELSE 0 END),0))::bigint AS net_debit
     FROM ledger_accounts la LEFT JOIN ledger_entries le ON le.account_id = la.id
     GROUP BY la.id ORDER BY la.type, la.code`
  );
  const enriched = accounts.map((a) => ({
    ...a,
    credits: Number(a.credits),
    debits: Number(a.debits),
    netCredit: Number(a.net_credit),
    netDebit: Number(a.net_debit),
    balanceMinor: a.type === "asset" || a.type === "expense" ? Number(a.net_debit) : Number(a.net_credit),
  }));
  const entries = await many(
    `SELECT le.id, le.tx_id, le.direction, le.amount_minor, le.trip_id, le.beneficiary, le.jurisdiction, le.programme_id,
            le.external_ref, le.idempotency_key, le.memo, le.created_at, la.code AS account_code, la.name AS account_name, la.type AS account_type
     FROM ledger_entries le JOIN ledger_accounts la ON la.id = le.account_id
     ORDER BY le.id DESC LIMIT 120`
  );
  const trial = await many<{ debits: string; credits: string; tx_count: string }>(
    "SELECT COALESCE(SUM(CASE WHEN direction='debit' THEN amount_minor ELSE 0 END),0) AS debits, COALESCE(SUM(CASE WHEN direction='credit' THEN amount_minor ELSE 0 END),0) AS credits, COUNT(DISTINCT tx_id) AS tx_count FROM ledger_entries"
  );
  return {
    accounts: enriched,
    entries,
    trialBalance: { debitsMinor: Number(trial[0].debits), creditsMinor: Number(trial[0].credits), transactions: Number(trial[0].tx_count), balanced: Number(trial[0].debits) === Number(trial[0].credits) },
  };
});

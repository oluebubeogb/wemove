import { randomUUID } from "node:crypto";
import type { Queryable } from "./db";
import type { FareBreakdown } from "./fare";

export type AccountType = "asset" | "liability" | "equity" | "revenue" | "expense";

export type AccountSpec = {
  code: string;
  name: string;
  type: AccountType;
  ownerType?: string;
  ownerId?: string;
  jurisdiction?: string;
  restricted?: boolean;
};

export const Accounts = {
  providerClearing: (): AccountSpec => ({ code: "provider_clearing", name: "Payment provider clearing", type: "asset" }),
  refundableAuth: (): AccountSpec => ({ code: "refundable_auth", name: "Refundable authorisations", type: "liability" }),
  platformRevenue: (): AccountSpec => ({ code: "platform_revenue", name: "Platform service revenue", type: "revenue" }),
  promoLiability: (): AccountSpec => ({ code: "promo_liability", name: "Promotional rewards liability", type: "liability" }),
  refunds: (): AccountSpec => ({ code: "refunds_chargebacks", name: "Refunds and chargebacks", type: "expense" }),
  carbonLiability: (): AccountSpec => ({ code: "carbon_credit_liability", name: "Carbon Credit liability (restricted)", type: "liability", restricted: true }),
  wallet: (userId: string): AccountSpec => ({ code: `wallet:${userId}`, name: `Passenger wallet ${userId}`, type: "liability", ownerType: "user", ownerId: userId, restricted: true }),
  driverPayable: (driverId: string): AccountSpec => ({ code: `driver_payable:${driverId}`, name: `Driver payable ${driverId}`, type: "liability", ownerType: "user", ownerId: driverId }),
  fleetPayable: (fleetId: string): AccountSpec => ({ code: `fleet_payable:${fleetId}`, name: `Fleet payable ${fleetId}`, type: "liability", ownerType: "user", ownerId: fleetId }),
  govtTax: (jurisdiction: string): AccountSpec => ({ code: `govt_tax:${jurisdiction}`, name: `Government tax liability - ${jurisdiction}`, type: "liability", jurisdiction, ownerType: "government", ownerId: jurisdiction }),
  programmeFunds: (programmeId: string, name: string, jurisdiction?: string): AccountSpec => ({
    code: `programme_funds:${programmeId}`,
    name: `Programme funds - ${name}`,
    type: "liability",
    ownerType: "programme",
    ownerId: programmeId,
    jurisdiction,
    restricted: true,
  }),
  partnerPayable: (partnerId: string): AccountSpec => ({ code: `partner_payable:${partnerId}`, name: `Partner payable ${partnerId}`, type: "liability", ownerType: "partner", ownerId: partnerId }),
  employerBudget: (groupId: string, name?: string): AccountSpec => ({ code: `employer_budget:${groupId}`, name: `Employer / group budget${name ? ` - ${name}` : ""}`, type: "liability", ownerType: "group", ownerId: groupId, restricted: true }),
};

export async function ensureAccount(db: Queryable, spec: AccountSpec): Promise<string> {
  const res = await db.query<{ id: string }>(
    `INSERT INTO ledger_accounts (code, name, type, owner_type, owner_id, jurisdiction, restricted)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`,
    [spec.code, spec.name, spec.type, spec.ownerType ?? null, spec.ownerId ?? null, spec.jurisdiction ?? null, spec.restricted ?? false]
  );
  return res.rows[0].id;
}

export type EntryInput = {
  account: AccountSpec;
  direction: "debit" | "credit";
  amountMinor: number;
  beneficiary?: string;
  memo?: string;
};

export type PostTransactionInput = {
  idempotencyKey: string;
  entries: EntryInput[];
  tripId?: string;
  jurisdiction?: string;
  farePolicyVersion?: number;
  taxPolicyVersion?: number;
  programmeId?: string;
  externalRef?: string;
  memo?: string;
};

export type PostResult = { txId: string; duplicate: boolean };

/**
 * Post a balanced double-entry transaction. Sum of debits must equal sum of
 * credits. Posted entries are immutable. Retrying with the same idempotency
 * key returns the original transaction and posts nothing new.
 */
export async function postTransaction(db: Queryable, input: PostTransactionInput): Promise<PostResult> {
  const entries = input.entries.filter((e) => e.amountMinor > 0);
  if (entries.length === 0) {
    return { txId: randomUUID(), duplicate: true };
  }
  let debit = 0;
  let credit = 0;
  for (const e of entries) {
    if (!Number.isInteger(e.amountMinor) || e.amountMinor <= 0) {
      throw new Error("Ledger amounts must be positive integer minor units");
    }
    if (e.direction === "debit") debit += e.amountMinor;
    else credit += e.amountMinor;
  }
  if (debit !== credit) {
    throw new Error(`Ledger transaction is not balanced: debits ${debit} != credits ${credit}`);
  }

  const existing = await db.query<{ tx_id: string }>(
    "SELECT tx_id FROM ledger_entries WHERE idempotency_key = $1 LIMIT 1",
    [input.idempotencyKey]
  );
  if (existing.rows.length > 0) return { txId: existing.rows[0].tx_id, duplicate: true };

  const txId = randomUUID();
  for (const e of entries) {
    const accountId = await ensureAccount(db, e.account);
    await db.query(
      `INSERT INTO ledger_entries
        (tx_id, account_id, direction, amount_minor, trip_id, beneficiary, jurisdiction,
         fare_policy_version, tax_policy_version, programme_id, external_ref, idempotency_key, memo)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        txId,
        accountId,
        e.direction,
        e.amountMinor,
        input.tripId ?? null,
        e.beneficiary ?? null,
        input.jurisdiction ?? null,
        input.farePolicyVersion ?? null,
        input.taxPolicyVersion ?? null,
        input.programmeId ?? null,
        input.externalRef ?? null,
        input.idempotencyKey,
        e.memo ?? input.memo ?? null,
      ]
    );
  }
  return { txId, duplicate: false };
}

/** Normal-side balance for an account: credits - debits for liabilities/revenue/equity. */
export async function getAccountBalance(db: Queryable, accountId: string, type: AccountType): Promise<number> {
  const res = await db.query<{ credits: string; debits: string }>(
    `SELECT COALESCE(SUM(CASE WHEN direction='credit' THEN amount_minor ELSE 0 END),0) AS credits,
            COALESCE(SUM(CASE WHEN direction='debit' THEN amount_minor ELSE 0 END),0) AS debits
     FROM ledger_entries WHERE account_id = $1`,
    [accountId]
  );
  const credits = Number(res.rows[0].credits);
  const debits = Number(res.rows[0].debits);
  return type === "asset" || type === "expense" ? debits - credits : credits - debits;
}

export async function getBalanceByCode(db: Queryable, code: string): Promise<{ accountId: string | null; balanceMinor: number }> {
  const res = await db.query<{ id: string; type: AccountType }>("SELECT id, type FROM ledger_accounts WHERE code = $1", [code]);
  if (res.rows.length === 0) return { accountId: null, balanceMinor: 0 };
  const row = res.rows[0];
  return { accountId: row.id, balanceMinor: await getAccountBalance(db, row.id, row.type) };
}

export async function getWalletBalance(userId: string, db: Queryable): Promise<number> {
  return (await getBalanceByCode(db, `wallet:${userId}`)).balanceMinor;
}

export type SettleInput = {
  tripId: string;
  bookingId: string;
  sponsorUserId: string;
  driverUserId: string;
  jurisdiction: string;
  farePolicyVersion: number;
  taxPolicyVersion: number;
  paymentMethod: string;
  breakdown: FareBreakdown;
  benefit?: { programmeId: string; programmeName: string; amountMinor: number } | null;
};

/**
 * Post the full settlement for a completed trip. Returns the transaction id.
 * Sources (debits): cash/payable + programme funds + Carbon Credits.
 * Uses (credits): driver payable + platform revenue + government tax liabilities.
 */
export async function settleTripLedger(db: Queryable, input: SettleInput): Promise<PostResult> {
  const b = input.breakdown.settlement;
  const entries: EntryInput[] = [];

  if (b.cashMinor > 0) {
    const cashAccount =
      input.paymentMethod === "wallet" || input.paymentMethod === "employer" ? Accounts.refundableAuth() : Accounts.providerClearing();
    entries.push({ account: cashAccount, direction: "debit", amountMinor: b.cashMinor, beneficiary: "passenger", memo: "Passenger payment" });
  } else if (b.cashMinor < 0) {
    throw new Error("Settlement cash cannot be negative");
  }

  if (b.benefitMinor > 0) {
    if (!input.benefit) throw new Error("Benefit settlement requires a programme reservation");
    entries.push({
      account: Accounts.programmeFunds(input.benefit.programmeId, input.benefit.programmeName, input.jurisdiction),
      direction: "debit",
      amountMinor: b.benefitMinor,
      beneficiary: "passenger",
      memo: "Programme benefit applied",
    });
  }

  if (b.carbonAppliedMinor > 0) {
    entries.push({
      account: Accounts.carbonLiability(),
      direction: "debit",
      amountMinor: b.carbonAppliedMinor,
      beneficiary: "passenger",
      memo: "Carbon Credits applied to fare",
    });
  }

  entries.push({ account: Accounts.driverPayable(input.driverUserId), direction: "credit", amountMinor: b.driverGrossMinor, beneficiary: "driver", memo: "Driver earnings" });
  entries.push({ account: Accounts.platformRevenue(), direction: "credit", amountMinor: b.platformRevenueMinor, beneficiary: "platform", memo: "Platform service fee" });
  if (b.taxesMinor > 0) {
    entries.push({
      account: Accounts.govtTax(input.jurisdiction),
      direction: "credit",
      amountMinor: b.taxesMinor,
      beneficiary: input.jurisdiction,
      memo: `Government levies: ${input.breakdown.taxes.map((t) => `${t.name} ${t.amountMinor}`).join("; ")}`,
    });
  }

  return postTransaction(db, {
    idempotencyKey: `trip-settlement:${input.tripId}`,
    entries,
    tripId: input.tripId,
    jurisdiction: input.jurisdiction,
    farePolicyVersion: input.farePolicyVersion,
    taxPolicyVersion: input.taxPolicyVersion,
    programmeId: input.benefit?.programmeId,
    externalRef: input.bookingId,
    memo: `Trip settlement for booking ${input.bookingId}`,
  });
}

/** Reversal helper: swap debit and credit of an existing transaction. */
export async function reverseTransaction(db: Queryable, txId: string, idempotencyKey: string, memo: string): Promise<PostResult> {
  const existing = await db.query<{ tx_id: string }>("SELECT tx_id FROM ledger_entries WHERE idempotency_key = $1 LIMIT 1", [idempotencyKey]);
  if (existing.rows.length > 0) return { txId: existing.rows[0].tx_id, duplicate: true };
  const rows = await db.query<{
    account_id: string; direction: "debit" | "credit"; amount_minor: string; trip_id: string | null; beneficiary: string | null;
    jurisdiction: string | null; fare_policy_version: number | null; tax_policy_version: number | null; programme_id: string | null; external_ref: string | null;
  }>(
    "SELECT account_id, direction, amount_minor, trip_id, beneficiary, jurisdiction, fare_policy_version, tax_policy_version, programme_id, external_ref FROM ledger_entries WHERE tx_id = $1",
    [txId]
  );
  if (rows.rows.length === 0) throw new Error("Transaction not found");
  const newTx = randomUUID();
  for (const r of rows.rows) {
    await db.query(
      `INSERT INTO ledger_entries
        (tx_id, account_id, direction, amount_minor, trip_id, beneficiary, jurisdiction,
         fare_policy_version, tax_policy_version, programme_id, external_ref, idempotency_key, memo)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        newTx, r.account_id, r.direction === "debit" ? "credit" : "debit", r.amount_minor, r.trip_id, r.beneficiary, r.jurisdiction,
        r.fare_policy_version, r.tax_policy_version, r.programme_id, r.external_ref, idempotencyKey, `Reversal: ${memo}`,
      ]
    );
  }
  return { txId: newTx, duplicate: false };
}

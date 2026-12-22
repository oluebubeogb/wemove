import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Queryable } from "./db";
import { withTransaction } from "./db";
import { paymentsConfig } from "./config";
import { Accounts, postTransaction } from "./ledger";

export type PaymentMethod = "wallet" | "card" | "transfer" | "ussd" | "contactless" | "employer";

export function activeProvider(): "mock" | "paystack" | "flutterwave" | "monnify" {
  const cfg = paymentsConfig();
  if (cfg.provider === "paystack" && cfg.paystackSecret) return "paystack";
  if (cfg.provider === "flutterwave" && cfg.flutterwaveSecret) return "flutterwave";
  if (cfg.provider === "monnify" && cfg.monnifyApiKey && cfg.monnifySecretKey && cfg.monnifyContractCode) return "monnify";
  return "mock";
}

export type TopupResult = {
  reference: string;
  provider: string;
  status: "captured" | "pending";
  authorizationUrl?: string | null;
};

/**
 * Start a wallet top-up. In mock mode the top-up is captured immediately.
 * With live keys, a provider checkout URL is returned.
 */
export async function startWalletTopup(input: {
  userId: string;
  email: string;
  customerName?: string;
  amountMinor: number;
  method: PaymentMethod;
  callbackUrl?: string;
}): Promise<TopupResult> {
  const reference = `WM-TOP-${Date.now()}-${randomUUID().slice(0, 8)}`;
  const provider = activeProvider();
  const cfg = paymentsConfig();

  if (provider === "mock") {
    await confirmTopup({ reference, userId: input.userId, amountMinor: input.amountMinor, provider: "mock", method: input.method });
    return { reference, provider: "mock", status: "captured", authorizationUrl: null };
  }

  if (provider === "paystack") {
    const res = await fetch(`${cfg.paystackBase}/transaction/initialize`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.paystackSecret}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: input.email,
        amount: input.amountMinor,
        reference,
        currency: "NGN",
        channels: ["card", "bank_transfer", "ussd", "bank"],
        callback_url: input.callbackUrl,
        metadata: { userId: input.userId, purpose: "wallet_topup" },
      }),
    });
    const body = (await res.json()) as { status?: boolean; data?: { authorization_url?: string }; message?: string };
    if (!res.ok || !body.status) throw new Error(body.message || "Payment provider rejected the request");
    return { reference, provider, status: "pending", authorizationUrl: body.data?.authorization_url || null };
  }

  if (provider === "monnify") {
    const credentials = Buffer.from(`${cfg.monnifyApiKey}:${cfg.monnifySecretKey}`).toString("base64");
    const loginRes = await fetch(`${cfg.monnifyBase}/api/v1/auth/login`, {
      method: "POST",
      headers: { Authorization: `Basic ${credentials}`, "Content-Type": "application/json" },
    });
    const loginBody = (await loginRes.json()) as { requestSuccessful?: boolean; responseBody?: { accessToken?: string }; responseMessage?: string };
    const token = loginBody.responseBody?.accessToken;
    if (!loginRes.ok || !loginBody.requestSuccessful || !token) throw new Error(loginBody.responseMessage || "Payment provider rejected the request");
    const res = await fetch(`${cfg.monnifyBase}/api/v1/merchant/transactions/init-transaction`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        amount: Number((input.amountMinor / 100).toFixed(2)),
        customerName: input.customerName || input.email,
        customerEmail: input.email,
        paymentReference: reference,
        paymentDescription: "WeMove wallet top-up",
        currencyCode: "NGN",
        contractCode: cfg.monnifyContractCode,
        redirectUrl: input.callbackUrl,
        paymentMethods: ["CARD", "ACCOUNT_TRANSFER", "USSD"],
        metadata: { userId: input.userId, purpose: "wallet_topup" },
      }),
    });
    const body = (await res.json()) as { requestSuccessful?: boolean; responseBody?: { checkoutUrl?: string }; responseMessage?: string };
    if (!res.ok || !body.requestSuccessful) throw new Error(body.responseMessage || "Payment provider rejected the request");
    return { reference, provider, status: "pending", authorizationUrl: body.responseBody?.checkoutUrl || null };
  }

  // Flutterwave
  const res = await fetch(`${cfg.flutterwaveBase}/payments`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.flutterwaveSecret}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      tx_ref: reference,
      amount: (input.amountMinor / 100).toFixed(2),
      currency: "NGN",
      redirect_url: input.callbackUrl,
      customer: { email: input.email, name: input.userId },
      payment_options: "card,banktransfer,ussd",
      meta: { userId: input.userId, purpose: "wallet_topup" },
    }),
  });
  const body = (await res.json()) as { status?: string; data?: { link?: string }; message?: string };
  if (!res.ok || body.status !== "success") throw new Error(body.message || "Payment provider rejected the request");
  return { reference, provider, status: "pending", authorizationUrl: body.data?.link || null };
}

export type PaymentVerification = {
  paid: boolean;
  status: string;
  amountMinor: number;
  userId?: string;
};

/** Ask Paystack (or a Paystack-compatible sandbox such as Bannk) for the status of a payment reference. */
export async function verifyPaystackPayment(reference: string): Promise<PaymentVerification> {
  const cfg = paymentsConfig();
  if (!cfg.paystackSecret) throw new Error("Paystack key is not set");
  const res = await fetch(`${cfg.paystackBase}/transaction/verify/${encodeURIComponent(reference)}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${cfg.paystackSecret}` },
  });
  const body = (await res.json()) as {
    status?: boolean;
    message?: string;
    data?: { status?: string; amount?: number; metadata?: Record<string, unknown> | string };
  };
  if (!res.ok || !body.status || !body.data) throw new Error(body.message || "Could not verify the payment");
  const data = body.data;
  let meta: Record<string, unknown> = {};
  if (typeof data.metadata === "string") {
    try { meta = JSON.parse(data.metadata) as Record<string, unknown>; } catch { meta = {}; }
  } else if (data.metadata && typeof data.metadata === "object") {
    meta = data.metadata;
  }
  const status = String(data.status || "");
  return {
    paid: status === "success",
    status,
    amountMinor: Math.round(Number(data.amount || 0)),
    userId: meta.userId ? String(meta.userId) : meta.user_id ? String(meta.user_id) : undefined,
  };
}

export type MonnifyVerification = PaymentVerification;

/** Ask Monnify for the status of a payment reference. Used to credit a top-up when the webhook does not arrive. */
export async function verifyMonnifyPayment(reference: string): Promise<MonnifyVerification> {
  const cfg = paymentsConfig();
  if (!cfg.monnifyApiKey || !cfg.monnifySecretKey) throw new Error("Monnify keys are not set");
  const credentials = Buffer.from(`${cfg.monnifyApiKey}:${cfg.monnifySecretKey}`).toString("base64");
  const loginRes = await fetch(`${cfg.monnifyBase}/api/v1/auth/login`, {
    method: "POST",
    headers: { Authorization: `Basic ${credentials}`, "Content-Type": "application/json" },
  });
  const loginBody = (await loginRes.json()) as { requestSuccessful?: boolean; responseBody?: { accessToken?: string }; responseMessage?: string };
  const token = loginBody.responseBody?.accessToken;
  if (!loginRes.ok || !loginBody.requestSuccessful || !token) throw new Error(loginBody.responseMessage || "Payment provider rejected the request");
  const res = await fetch(`${cfg.monnifyBase}/api/v2/merchant/transactions/query?paymentReference=${encodeURIComponent(reference)}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = (await res.json()) as {
    requestSuccessful?: boolean;
    responseMessage?: string;
    responseBody?: { paymentStatus?: string; amountPaid?: string | number; metaData?: Record<string, unknown>; metadata?: Record<string, unknown> };
  };
  if (!res.ok || !body.requestSuccessful) throw new Error(body.responseMessage || "Could not verify the payment");
  const data = body.responseBody || {};
  const status = String(data.paymentStatus || "");
  const meta = (data.metaData || data.metadata || {}) as Record<string, unknown>;
  return {
    paid: status === "PAID" || status === "OVERPAID",
    status,
    amountMinor: Math.round(Number(data.amountPaid || 0) * 100),
    userId: meta.userId ? String(meta.userId) : undefined,
  };
}

/** Capture a wallet top-up exactly once and credit the passenger wallet. */
export async function confirmTopup(input: {
  reference: string;
  userId: string;
  amountMinor: number;
  provider: string;
  method?: string;
}): Promise<{ duplicate: boolean; balanceMinor?: number }> {
  return withTransaction(async (tx) => {
    const existing = await tx.query<{ id: string; status: string }>(
      "SELECT id, status FROM payments WHERE idempotency_key = $1",
      [`topup:${input.reference}`]
    );
    if (existing.rows.length > 0 && ["captured", "authorised"].includes(existing.rows[0].status)) {
      return { duplicate: true };
    }
    if (existing.rows.length === 0) {
      await tx.query(
        `INSERT INTO payments (user_id, provider, provider_ref, method, purpose, amount_minor, status, idempotency_key, metadata)
         VALUES ($1,$2,$3,$4,'wallet_topup',$5,'captured',$6,$7)`,
        [
          input.userId,
          input.provider,
          input.reference,
          input.method || "card",
          input.amountMinor,
          `topup:${input.reference}`,
          JSON.stringify({ reference: input.reference }),
        ]
      );
    } else {
      await tx.query("UPDATE payments SET status = 'captured' WHERE id = $1", [existing.rows[0].id]);
    }
    await postTransaction(tx, {
      idempotencyKey: `wallet-topup:${input.reference}`,
      externalRef: input.reference,
      memo: "Wallet top-up",
      entries: [
        { account: Accounts.providerClearing(), direction: "debit", amountMinor: input.amountMinor, beneficiary: "platform", memo: "Provider collection" },
        { account: Accounts.wallet(input.userId), direction: "credit", amountMinor: input.amountMinor, beneficiary: "passenger", memo: "Wallet top-up" },
      ],
    });
    const bal = await tx.query<{ bal: string }>(
      `SELECT COALESCE(SUM(CASE WHEN le.direction='credit' THEN le.amount_minor ELSE -le.amount_minor END),0) AS bal
       FROM ledger_entries le JOIN ledger_accounts la ON la.id = le.account_id WHERE la.code = $1`,
      [`wallet:${input.userId}`]
    );
    return { duplicate: false, balanceMinor: Number(bal.rows[0]?.bal || 0) };
  });
}

/**
 * Reserve funds for a trip before dispatch (inside the booking transaction).
 * Wallet: move money from the passenger wallet into refundable authorisations.
 * Other methods: authorise (mock mode captures on settlement).
 */
export async function authoriseBookingPayment(
  tx: Queryable,
  input: { bookingId: string; sponsorUserId: string; amountMinor: number; method: PaymentMethod; groupId?: string | null }
): Promise<{ ok: boolean; reason?: string; paymentId?: string }> {
  if (input.amountMinor <= 0) return { ok: true };
  const method = input.method;
  if (method === "wallet") {
    const balRes = await tx.query<{ bal: string }>(
      `SELECT COALESCE(SUM(CASE WHEN le.direction='credit' THEN le.amount_minor ELSE -le.amount_minor END),0) AS bal
       FROM ledger_entries le JOIN ledger_accounts la ON la.id = le.account_id WHERE la.code = $1`,
      [`wallet:${input.sponsorUserId}`]
    );
    const balance = Number(balRes.rows[0]?.bal || 0);
    if (balance < input.amountMinor) return { ok: false, reason: "Wallet balance is too low. Top up your wallet first." };
    await postTransaction(tx, {
      idempotencyKey: `payment-authorise:${input.bookingId}`,
      externalRef: input.bookingId,
      memo: "Trip payment authorisation",
      entries: [
        { account: Accounts.wallet(input.sponsorUserId), direction: "debit", amountMinor: input.amountMinor, beneficiary: "passenger", memo: "Trip payment reserved" },
        { account: Accounts.refundableAuth(), direction: "credit", amountMinor: input.amountMinor, beneficiary: "platform", memo: "Refundable authorisation" },
      ],
    });
  } else if (method === "employer") {
    if (!input.groupId) return { ok: false, reason: "Group budget is required" };
    const gRes = await tx.query<{ id: string; balance_minor: string }>("SELECT id, balance_minor FROM groups WHERE id = $1 FOR UPDATE", [input.groupId]);
    const g = gRes.rows[0];
    if (!g || Number(g.balance_minor) < input.amountMinor) return { ok: false, reason: "Group budget is too low" };
    await tx.query("UPDATE groups SET balance_minor = balance_minor - $2 WHERE id = $1", [g.id, input.amountMinor]);
    await postTransaction(tx, {
      idempotencyKey: `payment-authorise:${input.bookingId}`,
      externalRef: input.bookingId,
      memo: "Trip payment authorisation (group budget)",
      entries: [
        { account: Accounts.employerBudget(g.id), direction: "debit", amountMinor: input.amountMinor, beneficiary: "employer", memo: "Group budget reserved for trip" },
        { account: Accounts.refundableAuth(), direction: "credit", amountMinor: input.amountMinor, beneficiary: "platform", memo: "Refundable authorisation" },
      ],
    });
  }
  const provider = method === "wallet" ? "wallet" : method === "employer" ? "employer_budget" : activeProvider();
  const pay = await tx.query<{ id: string }>(
    `INSERT INTO payments (user_id, booking_id, provider, method, purpose, amount_minor, status, idempotency_key, metadata)
     VALUES ($1,$2,$3,$4,'trip',$5,'authorised',$6,$7)
     ON CONFLICT (idempotency_key) DO UPDATE SET status = EXCLUDED.status
     RETURNING id`,
    [input.sponsorUserId, input.bookingId, provider, method, input.amountMinor, `trip:${input.bookingId}`, JSON.stringify({ bookingId: input.bookingId })]
  );
  return { ok: true, paymentId: pay.rows[0].id };
}

/** Release a pre-authorised trip payment (cancellation / failed dispatch). */
export async function releaseBookingAuthorisation(
  tx: Queryable,
  input: { bookingId: string; sponsorUserId: string; amountMinor: number; method: string; reason?: string; groupId?: string | null }
): Promise<void> {
  if (input.amountMinor <= 0) return;
  if (input.method === "wallet") {
    await postTransaction(tx, {
      idempotencyKey: `payment-release:${input.bookingId}`,
      externalRef: input.bookingId,
      memo: input.reason || "Trip payment authorisation released",
      entries: [
        { account: Accounts.refundableAuth(), direction: "debit", amountMinor: input.amountMinor, beneficiary: "passenger", memo: "Release authorisation" },
        { account: Accounts.wallet(input.sponsorUserId), direction: "credit", amountMinor: input.amountMinor, beneficiary: "passenger", memo: "Refund to wallet" },
      ],
    });
  } else if (input.method === "employer" && input.groupId) {
    const gRes = await tx.query<{ id: string }>("SELECT id FROM groups WHERE id = $1 FOR UPDATE", [input.groupId]);
    if (gRes.rows.length > 0) {
      await tx.query("UPDATE groups SET balance_minor = balance_minor + $2 WHERE id = $1", [input.groupId, input.amountMinor]);
      await postTransaction(tx, {
        idempotencyKey: `payment-release:${input.bookingId}`,
        externalRef: input.bookingId,
        memo: input.reason || "Trip payment authorisation released",
        entries: [
          { account: Accounts.refundableAuth(), direction: "debit", amountMinor: input.amountMinor, beneficiary: "employer", memo: "Release authorisation" },
          { account: Accounts.employerBudget(input.groupId), direction: "credit", amountMinor: input.amountMinor, beneficiary: "employer", memo: "Refund to group budget" },
        ],
      });
    }
  }
  await tx.query("UPDATE payments SET status = 'refunded' WHERE booking_id = $1 AND purpose = 'trip'", [input.bookingId]);
}

export function verifyPaystackSignature(rawBody: string, signature: string | null): boolean {
  const cfg = paymentsConfig();
  if (!cfg.paystackSecret || !signature) return false;
  const expected = createHmac("sha512", cfg.paystackSecret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(signature, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifyFlutterwaveSignature(headerHash: string | null): boolean {
  const cfg = paymentsConfig();
  if (!cfg.flutterwaveHash || !headerHash) return false;
  const expected = createHash("sha256").update(cfg.flutterwaveHash).digest("hex");
  const a = Buffer.from(headerHash, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifyMonnifySignature(rawBody: string, signature: string | null): boolean {
  const cfg = paymentsConfig();
  if (!cfg.monnifySecretKey || !signature) return false;
  const expected = createHmac("sha512", cfg.monnifySecretKey).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(signature.toLowerCase(), "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export type WebhookOutcome = { received: true; duplicate?: boolean; handled: string };

/** Process a signed payment provider webhook exactly once. */
export async function handlePaymentWebhook(
  provider: "paystack" | "flutterwave" | "monnify" | "mock",
  rawBody: string,
  headers: { paystackSignature?: string | null; flutterwaveHash?: string | null; monnifySignature?: string | null; mockSignature?: string | null }
): Promise<WebhookOutcome> {
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new Error("Invalid webhook payload");
  }

  if (provider === "paystack" && !verifyPaystackSignature(rawBody, headers.paystackSignature ?? null)) {
    throw new Error("Invalid Paystack signature");
  }
  if (provider === "flutterwave" && !verifyFlutterwaveSignature(headers.flutterwaveHash ?? null)) {
    throw new Error("Invalid Flutterwave signature");
  }
  if (provider === "monnify") {
    const valid = verifyMonnifySignature(rawBody, headers.monnifySignature ?? null);
    const production = /^https:\/\/api\.monnify\.com(\/|$)/.test(paymentsConfig().monnifyBase);
    // Monnify does not sign sandbox webhooks. Accept no signature there and on a custom dev bank, but never accept a wrong signature.
    if (!valid && (production || headers.monnifySignature)) {
      throw new Error("Invalid Monnify signature");
    }
  }

  const eventId =
    provider === "paystack"
      ? String(parsed?.data && (parsed.data as Record<string, unknown>).id ? (parsed.data as Record<string, unknown>).id : parsed?.event || createHash("sha256").update(rawBody).digest("hex"))
      : provider === "flutterwave"
        ? String(parsed?.data && (parsed.data as Record<string, unknown>).id ? (parsed.data as Record<string, unknown>).id : parsed?.txRef || createHash("sha256").update(rawBody).digest("hex"))
        : provider === "monnify"
          ? String((parsed?.eventData as Record<string, unknown> | undefined)?.transactionReference || (parsed?.eventData as Record<string, unknown> | undefined)?.paymentReference || parsed?.eventType || createHash("sha256").update(rawBody).digest("hex"))
          : String(parsed?.id || parsed?.reference || createHash("sha256").update(rawBody).digest("hex"));

  const inserted = await withTransaction(async (tx) => {
    const res = await tx.query<{ id: number }>(
      `INSERT INTO webhook_events (provider, event_id, payload) VALUES ($1,$2,$3)
       ON CONFLICT (provider, event_id) DO NOTHING RETURNING id`,
      [provider, eventId, JSON.stringify(parsed)]
    );
    return res.rows.length > 0;
  });
  if (!inserted) return { received: true, duplicate: true, handled: "duplicate" };

  // Normalise a successful top-up / charge.
  type Normalised = { successful: boolean; reference?: string; amountMinor?: number; meta?: Record<string, unknown>; event?: string };
  let norm: Normalised = { successful: false };
  if (provider === "paystack") {
    const data = (parsed.data || {}) as Record<string, unknown>;
    norm = {
      successful: parsed.event === "charge.success",
      reference: String(data.reference || ""),
      amountMinor: Number(data.amount || 0),
      meta: (data.metadata || {}) as Record<string, unknown>,
      event: String(parsed.event || ""),
    };
  } else if (provider === "flutterwave") {
    const data = (parsed.data || {}) as Record<string, unknown>;
    norm = {
      successful: parsed.event === "charge.completed" && String(data.status || "") === "successful",
      reference: String(data.tx_ref || ""),
      amountMinor: Math.round(Number(data.amount || 0) * 100),
      meta: (data.meta || {}) as Record<string, unknown>,
      event: String(parsed.event || ""),
    };
  } else if (provider === "monnify") {
    const data = (parsed.eventData || {}) as Record<string, unknown>;
    norm = {
      successful: parsed.eventType === "SUCCESSFUL_TRANSACTION" && String(data.paymentStatus || "") === "PAID",
      reference: String(data.paymentReference || ""),
      amountMinor: Math.round(Number(data.amountPaid || 0) * 100),
      meta: ((data.metaData || data.metadata || {}) as Record<string, unknown>),
      event: String(parsed.eventType || ""),
    };
  } else {
    norm = {
      successful: String(parsed.status || "") === "success",
      reference: String(parsed.reference || ""),
      amountMinor: Number(parsed.amountMinor || 0),
      meta: (parsed.meta || {}) as Record<string, unknown>,
      event: "mock",
    };
  }

  if (!norm.successful || !norm.reference) return { received: true, handled: "ignored" };

  const meta = norm.meta || {};
  if (meta.userId && norm.amountMinor) {
    const payment = await withTransaction(async (tx) => {
      const existing = await tx.query<{ purpose: string }>("SELECT purpose FROM payments WHERE user_id = $1 AND idempotency_key = $2", [String(meta.userId), `topup:${norm.reference}`]);
      return existing.rows[0]?.purpose;
    });
    // Treat as top-up when metadata says so or no trip booking is attached.
    if (!meta.bookingId || payment === "wallet_topup") {
      await confirmTopup({
        reference: norm.reference,
        userId: String(meta.userId),
        amountMinor: norm.amountMinor,
        provider,
        method: "card",
      });
      return { received: true, handled: "wallet_topup" };
    }
  }

  if (meta.bookingId) {
    const bookingId = String(meta.bookingId);
    const sponsorId = String(meta.userId || "");
    await withTransaction(async (tx) => {
      const b = await tx.query<{ status: string; payable_minor: number }>("SELECT status, payable_minor FROM bookings WHERE id = $1 FOR UPDATE", [bookingId]);
      if (b.rows.length === 0) return;
      if (!["quoted", "payment_authorised"].includes(b.rows[0].status)) return;
      await tx.query("UPDATE payments SET status = 'captured', provider_ref = $2 WHERE booking_id = $1 AND purpose = 'trip'", [bookingId, norm.reference]);
      await tx.query("UPDATE bookings SET status = 'payment_authorised' WHERE id = $1 AND status = 'quoted'", [bookingId]);
      await tx.query(
        "INSERT INTO trip_events (trip_id, booking_id, type, payload) SELECT trip_id, id, 'payment_authorised', $2 FROM bookings WHERE id = $1 AND trip_id IS NOT NULL",
        [bookingId, JSON.stringify({ reference: norm.reference })]
      );
      void sponsorId;
    });
    const { dispatchBooking } = await import("./bookings");
    await dispatchBooking(bookingId);
    return { received: true, handled: "trip_payment" };
  }

  return { received: true, handled: "ignored" };
}

import { z } from "zod";
import { api, badRequest, forbidden, readJson } from "@/lib/api";
import { audit, requireUser } from "@/lib/auth";
import { activeProvider, confirmTopup, verifyMonnifyPayment, verifyPaystackPayment } from "@/lib/payments";
import { getBalanceByCode } from "@/lib/ledger";
import { query } from "@/lib/db";

const schema = z.object({
  reference: z.string().min(5).max(120),
});

/** POST /api/wallet/topup/verify - confirm a top-up after the checkout redirect and credit the wallet once. */
export const POST = api(async (req) => {
  const user = await requireUser();
  const { reference } = schema.parse(await readJson(req));
  const provider = activeProvider();
  if (provider !== "monnify" && provider !== "paystack") throw badRequest("The active payment provider cannot verify top-ups");

  const check = provider === "monnify" ? await verifyMonnifyPayment(reference) : await verifyPaystackPayment(reference);
  const walletMinor = async () => (await getBalanceByCode({ query }, `wallet:${user.id}`)).balanceMinor;

  if (!check.paid || check.amountMinor <= 0) {
    return { credited: false, status: check.status || "PENDING", walletMinor: await walletMinor() };
  }

  let ownerId = check.userId;
  if (!ownerId) {
    const row = await query<{ user_id: string }>("SELECT user_id FROM payments WHERE idempotency_key = $1", [`topup:${reference}`]);
    ownerId = row.rows[0]?.user_id;
  }
  if (ownerId && ownerId !== user.id) throw forbidden("This payment belongs to another account");

  await confirmTopup({
    reference,
    userId: user.id,
    amountMinor: check.amountMinor,
    provider,
    method: "card",
  });
  await audit(user.id, "wallet.topup", "payment", reference, { amountMinor: check.amountMinor, provider, status: "captured" });
  return { credited: true, status: check.status, walletMinor: await walletMinor() };
});

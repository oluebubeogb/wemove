import { z } from "zod";
import { api, clientIp, readJson } from "@/lib/api";
import { audit, requireUser } from "@/lib/auth";
import { startWalletTopup } from "@/lib/payments";
import { getBalanceByCode } from "@/lib/ledger";
import { query } from "@/lib/db";

const schema = z.object({
  amountMinor: z.number().int().min(10000, "Minimum top-up is ₦100").max(50_000_000),
  method: z.enum(["card", "transfer", "ussd", "contactless"]).default("card"),
});

/** POST /api/wallet/topup - start a top-up. Sandbox mode credits the wallet immediately. */
export const POST = api(async (req) => {
  const user = await requireUser();
  const input = schema.parse(await readJson(req));
  const appUrl = process.env.APP_URL || "http://localhost:3000";
  const result = await startWalletTopup({
    userId: user.id,
    email: user.email || `${user.username}@wemove.local`,
    amountMinor: input.amountMinor,
    method: input.method,
    callbackUrl: `${appUrl}/app/wallet`,
  });
  await audit(user.id, "wallet.topup", "payment", result.reference, { amountMinor: input.amountMinor, provider: result.provider, status: result.status }, clientIp(req));
  const wallet = await getBalanceByCode({ query }, `wallet:${user.id}`);
  return {
    ...result,
    walletMinor: wallet.balanceMinor,
    message: result.status === "captured"
      ? "Wallet topped up (sandbox payment captured)."
      : "Continue to the payment provider to complete the top-up. Your wallet updates after the signed provider callback.",
  };
});

export const GET = api(async () => {
  const user = await requireUser();
  const wallet = await getBalanceByCode({ query }, `wallet:${user.id}`);
  return { walletMinor: wallet.balanceMinor };
});

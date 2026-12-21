import { redirect } from "next/navigation";
import { getAuthUser } from "@/lib/auth";
import { many, query } from "@/lib/db";
import { getBalanceByCode } from "@/lib/ledger";
import { paymentsConfig } from "@/lib/config";
import { ensureReferralCode } from "@/lib/referrals";
import WalletClient from "@/components/WalletClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Wallet & credits" };

export default async function WalletPage() {
  const user = await getAuthUser();
  if (!user) redirect("/login");
  const [wallet, carbon, rule, payments, carbonLedger, rewards, referral] = await Promise.all([
    getBalanceByCode({ query }, `wallet:${user.id}`),
    query<{ balance_minor: string }>("SELECT balance_minor FROM carbon_balances WHERE user_id = $1", [user.id]),
    query<{ version: number; percent_bps: number; max_per_ride_minor: number; max_per_user_daily_minor: number; eligible_categories: string[] }>(
      "SELECT version, percent_bps, max_per_ride_minor, max_per_user_daily_minor, eligible_categories FROM carbon_rules WHERE active = TRUE ORDER BY version DESC LIMIT 1"
    ),
    many("SELECT id, provider, method, purpose, amount_minor, status, provider_ref, created_at FROM payments WHERE user_id = $1 ORDER BY created_at DESC LIMIT 40", [user.id]),
    many("SELECT id, delta_minor, reason, reference, created_at FROM carbon_ledger WHERE user_id = $1 ORDER BY id DESC LIMIT 40", [user.id]),
    many("SELECT id, type, amount_minor, points, description, status, created_at FROM rewards WHERE user_id = $1 ORDER BY created_at DESC LIMIT 40", [user.id]),
    ensureReferralCode(user.id, user.username),
  ]);
  const invited = await many<{ username: string; full_name: string; status: string; reward_minor: string }>(
    "SELECT u.username, u.full_name, r.status, r.reward_minor FROM referrals r JOIN users u ON u.id = r.referee_id WHERE r.referrer_id = $1 ORDER BY r.created_at DESC",
    [user.id]
  );
  return (
    <WalletClient
      walletMinor={wallet.balanceMinor}
      carbonMinor={Number(carbon.rows[0]?.balance_minor || 0)}
      carbonRule={rule.rows[0] || null}
      payments={payments as never}
      carbonLedger={carbonLedger as never}
      rewards={rewards as never}
      referral={{ ...referral, invited }}
      paymentsMock={paymentsConfig().provider === "mock" || !["paystack", "flutterwave", "monnify"].includes(paymentsConfig().provider)}
    />
  );
}

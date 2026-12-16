import { api } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { many, query } from "@/lib/db";
import { getBalanceByCode } from "@/lib/ledger";

export const GET = api(async () => {
  const user = await requireUser();
  const wallet = await getBalanceByCode({ query }, `wallet:${user.id}`);
  const carbon = await query<{ balance_minor: string }>("SELECT balance_minor FROM carbon_balances WHERE user_id = $1", [user.id]);
  const driverPayable = await getBalanceByCode({ query }, `driver_payable:${user.id}`);
  const payments = await many("SELECT id, provider, method, purpose, amount_minor, status, provider_ref, created_at FROM payments WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50", [user.id]);
  const carbonLedger = await many("SELECT id, delta_minor, reason, reference, created_at FROM carbon_ledger WHERE user_id = $1 ORDER BY id DESC LIMIT 50", [user.id]);
  const rewards = await many("SELECT id, type, amount_minor, points, description, status, created_at FROM rewards WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50", [user.id]);
  return {
    walletMinor: wallet.balanceMinor,
    carbonMinor: Number(carbon.rows[0]?.balance_minor || 0),
    driverPayableMinor: driverPayable.balanceMinor,
    payments,
    carbonLedger,
    rewards,
  };
});

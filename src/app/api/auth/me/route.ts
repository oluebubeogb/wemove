import { api } from "@/lib/api";
import { getAuthUser, userHasPermission } from "@/lib/auth";
import { one, query } from "@/lib/db";
import { getBalanceByCode } from "@/lib/ledger";

export const GET = api(async () => {
  const user = await getAuthUser();
  if (!user) return { user: null };
  const admin = await userHasPermission(user, "*");
  const wallet = await getBalanceByCode({ query }, `wallet:${user.id}`);
  const carbon = await one<{ balance_minor: string }>("SELECT balance_minor FROM carbon_balances WHERE user_id = $1", [user.id]);
  return {
    user,
    isAdmin: admin,
    balances: { walletMinor: wallet.balanceMinor, carbonMinor: Number(carbon?.balance_minor || 0) },
  };
});

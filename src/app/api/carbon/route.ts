import { api } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { many, one } from "@/lib/db";

export const GET = api(async () => {
  const user = await requireUser();
  const bal = await one<{ balance_minor: string }>("SELECT balance_minor FROM carbon_balances WHERE user_id = $1", [user.id]);
  const ledger = await many("SELECT id, delta_minor, reason, reference, created_at FROM carbon_ledger WHERE user_id = $1 ORDER BY id DESC LIMIT 50", [user.id]);
  const rule = await one("SELECT version, percent_bps, max_per_ride_minor, max_per_user_daily_minor, eligible_categories, eligible_corridors FROM carbon_rules WHERE active = TRUE ORDER BY version DESC LIMIT 1");
  return { balanceMinor: Number(bal?.balance_minor || 0), ledger, rule };
});

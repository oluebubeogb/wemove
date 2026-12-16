import { api } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { many, one, query } from "@/lib/db";
import { referralCode } from "@/lib/ids";

/** GET /api/referrals - returns (and creates on first use) the user's referral code. */
export const GET = api(async () => {
  const user = await requireUser();
  let mine = await one<{ code: string; status: string; reward_minor: number }>("SELECT code, status, reward_minor FROM referrals WHERE referrer_id = $1 AND referee_id IS NULL LIMIT 1", [user.id]);
  if (!mine) {
    let code = referralCode(user.username);
    if (await one("SELECT 1 FROM referrals WHERE code = $1", [code])) code = referralCode(user.username);
    await query("INSERT INTO referrals (referrer_id, code) VALUES ($1,$2)", [user.id, code]);
    mine = await one("SELECT code, status, reward_minor FROM referrals WHERE code = $1", [code]);
  }
  const invited = await many(
    "SELECT r.status, r.reward_minor, r.created_at, r.qualified_at, u.username, u.full_name FROM referrals r JOIN users u ON u.id = r.referee_id WHERE r.referrer_id = $1 ORDER BY r.created_at DESC",
    [user.id]
  );
  return { code: mine!.code, rewardMinor: mine!.reward_minor, invited };
});

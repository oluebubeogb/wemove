import { one, query } from "./db";
import { referralCode } from "./ids";

/** Return the user's unused referral code, creating one on first use. */
export async function ensureReferralCode(userId: string, username: string): Promise<{ code: string; rewardMinor: number }> {
  let mine = await one<{ code: string; reward_minor: string }>(
    "SELECT code, reward_minor FROM referrals WHERE referrer_id = $1 AND referee_id IS NULL LIMIT 1",
    [userId]
  );
  if (!mine) {
    let code = referralCode(username);
    for (let i = 0; i < 3; i++) {
      const clash = await one("SELECT 1 FROM referrals WHERE code = $1", [code]);
      if (!clash) break;
      code = referralCode(username);
    }
    await query("INSERT INTO referrals (referrer_id, code) VALUES ($1,$2)", [userId, code]);
    mine = await one("SELECT code, reward_minor FROM referrals WHERE code = $1", [code]);
  }
  return { code: mine!.code, rewardMinor: Number(mine!.reward_minor) };
}

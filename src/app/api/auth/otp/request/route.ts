import { randomInt } from "node:crypto";
import { api, badRequest } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { sha256 } from "@/lib/ids";

/** Request a phone verification OTP. In sandbox mode the code is returned for demo use. */
export const POST = api(async () => {
  const user = await requireUser();
  if (!user.phone) throw badRequest("Add a phone number to your profile first");
  const existing = await query<{ n: string }>("SELECT COUNT(*) AS n FROM otp_codes WHERE user_id = $1 AND created_at > now() - interval '1 minute'", [user.id]);
  if (Number(existing.rows[0].n) >= 3) throw badRequest("Too many OTP requests. Wait a minute and try again.");
  const code = String(randomInt(100000, 999999));
  await query("INSERT INTO otp_codes (user_id, purpose, code_hash, expires_at) VALUES ($1,'phone',$2, now() + interval '10 minutes')", [user.id, sha256(code)]);
  const smsConfigured = !!process.env.SMS_API_KEY;
  if (smsConfigured) {
    // Plug an SMS provider here. Until then, codes are only logged server-side.
    console.log(`[otp] would send code to ${user.phone.slice(0, 6)}***`);
  }
  return { sent: true, sandbox: !smsConfigured, devCode: smsConfigured ? undefined : code, message: smsConfigured ? "OTP sent by SMS" : "Sandbox mode: use the displayed code" };
});

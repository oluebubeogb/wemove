import { z } from "zod";
import { api, badRequest, readJson } from "@/lib/api";
import { audit, requireUser } from "@/lib/auth";
import { one, query } from "@/lib/db";
import { sha256 } from "@/lib/ids";

const schema = z.object({ code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code") });

export const POST = api(async (req) => {
  const user = await requireUser();
  const { code } = schema.parse(await readJson(req));
  const otp = await one<{ id: string; code_hash: string }>(
    "SELECT id, code_hash FROM otp_codes WHERE user_id = $1 AND purpose = 'phone' AND consumed_at IS NULL AND expires_at > now() AND code_hash = $2 ORDER BY created_at DESC LIMIT 1",
    [user.id, sha256(code)]
  );
  if (!otp) throw badRequest("That code is not valid or has expired");
  await query("UPDATE otp_codes SET consumed_at = now() WHERE id = $1", [otp.id]);
  await query("UPDATE users SET phone_verified = TRUE WHERE id = $1", [user.id]);
  await audit(user.id, "auth.phone_verified", "user", user.id);
  return { verified: true };
});

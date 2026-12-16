import { z } from "zod";
import { api, badRequest, clientIp, readJson } from "@/lib/api";
import { applyAdminAllowList, audit, hashPassword, setSessionCookie, rowToAuthUser } from "@/lib/auth";
import { one, query } from "@/lib/db";

const schema = z.object({
  username: z.string().min(3).max(30).regex(/^[a-zA-Z0-9_.-]+$/, "Use letters, numbers, dots, dashes or underscores"),
  fullName: z.string().min(2).max(80),
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().min(7).max(20).optional().or(z.literal("")),
  password: z.string().min(8).max(120),
  intent: z.enum(["passenger", "driver", "fleet_owner", "employer"]).optional(),
  referralCode: z.string().max(40).optional(),
  gender: z.enum(["female", "male", "prefer_not_to_say"]).optional(),
});

export const POST = api(async (req) => {
  const body = await readJson(req);
  const input = schema.parse(body);
  const username = input.username.toLowerCase();
  const email = input.email ? input.email.toLowerCase() : null;
  const phone = input.phone || null;

  if (await one("SELECT 1 FROM users WHERE username = $1", [username])) throw badRequest("That username is already taken");
  if (email && (await one("SELECT 1 FROM users WHERE email = $1", [email]))) throw badRequest("That email is already registered");

  const roles = ["passenger"];
  if (input.intent && input.intent !== "passenger") roles.push(input.intent);

  const inserted = await query<{ id: string }>(
    `INSERT INTO users (username, email, phone, password_hash, full_name, gender, roles)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [username, email, phone, hashPassword(input.password), input.fullName.trim(), input.gender === "prefer_not_to_say" ? null : input.gender || null, roles]
  );
  const userId = inserted.rows[0].id;

  if (input.intent === "driver") {
    await query("INSERT INTO driver_profiles (user_id, status) VALUES ($1,'pending')", [userId]);
  }
  // Phone OTP verification is required before driver payout. Record consent records.
  await query(
    `INSERT INTO consent_records (user_id, type, version) VALUES ($1,'terms','2026-12'), ($1,'privacy','2026-12') ON CONFLICT DO NOTHING`,
    [userId]
  );
  if (input.referralCode) {
    await query("UPDATE referrals SET referee_id = $2 WHERE code = $1 AND referee_id IS NULL", [input.referralCode.trim().toUpperCase(), userId]);
  }
  await applyAdminAllowList(userId, username, email);

  const row = await one<Parameters<typeof rowToAuthUser>[0]>("SELECT * FROM users WHERE id = $1", [userId]);
  const user = rowToAuthUser(row!);
  await setSessionCookie(user);
  await audit(user.id, "auth.signup", "user", user.id, { intent: input.intent || "passenger" }, clientIp(req));
  return { user, redirect: homeFor(user.roles) };
});

function homeFor(roles: string[]): string {
  if (roles.includes("admin")) return "/admin";
  if (roles.includes("safety_desk")) return "/safety";
  if (roles.includes("government")) return "/government";
  if (roles.includes("partner")) return "/partner";
  if (roles.includes("driver")) return "/driver";
  if (roles.includes("fleet_owner")) return "/fleet";
  if (roles.includes("employer")) return "/group";
  return "/app";
}

import { z } from "zod";
import { api, ApiError, clientIp, readJson } from "@/lib/api";
import { applyAdminAllowList, audit, rowToAuthUser, setSessionCookie, verifyPassword } from "@/lib/auth";
import { one } from "@/lib/db";

const schema = z.object({ identifier: z.string().min(2).max(120), password: z.string().min(1).max(200) });

export const POST = api(async (req) => {
  const input = schema.parse(await readJson(req));
  const ident = input.identifier.trim().toLowerCase();
  const row = await one<Parameters<typeof rowToAuthUser>[0] & { password_hash: string | null }>(
    "SELECT * FROM users WHERE lower(username) = $1 OR lower(email) = $1 OR phone = $2 LIMIT 1",
    [ident, input.identifier.trim()]
  );
  if (!row || !row.is_active || !verifyPassword(input.password, row.password_hash)) {
    throw new ApiError(401, "Incorrect username or password");
  }
  await applyAdminAllowList(row.id, row.username, row.email);
  const fresh = await one<Parameters<typeof rowToAuthUser>[0]>("SELECT * FROM users WHERE id = $1", [row.id]);
  const user = rowToAuthUser(fresh!);
  await setSessionCookie(user);
  await audit(user.id, "auth.login", "user", user.id, {}, clientIp(req));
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

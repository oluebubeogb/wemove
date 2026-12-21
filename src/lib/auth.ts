import { cookies } from "next/headers";
import { hashPassword, verifyPassword } from "./password";
import { SignJWT, jwtVerify } from "jose";
import { one, query } from "./db";
import { ApiError, forbidden, unauthorized } from "./api";
import { isAdminAllowListed } from "./config";

export const SESSION_COOKIE = "wm_session";
const SESSION_DAYS = 7;

export type AuthUser = {
  id: string;
  username: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  roles: string[];
  gender: string | null;
  womenConnect: boolean;
  phoneVerified: boolean;
  emailVerified: boolean;
  preferredLanguage: string;
  accessibilityNeeds: string | null;
  isActive: boolean;
};

type UserRow = {
  id: string;
  username: string;
  email: string | null;
  phone: string | null;
  full_name: string;
  gender: string | null;
  roles: string[];
  women_connect: boolean;
  phone_verified: boolean;
  email_verified: boolean;
  preferred_language: string;
  accessibility_needs: string | null;
  is_active: boolean;
};

export function rowToAuthUser(r: UserRow): AuthUser {
  return {
    id: r.id,
    username: r.username,
    fullName: r.full_name,
    email: r.email,
    phone: r.phone,
    roles: r.roles || [],
    gender: r.gender ?? null,
    womenConnect: r.women_connect,
    phoneVerified: r.phone_verified,
    emailVerified: r.email_verified,
    preferredLanguage: r.preferred_language,
    accessibilityNeeds: r.accessibility_needs,
    isActive: r.is_active,
  };
}

function secretKey(): Uint8Array {
  const secret = process.env.AUTH_SECRET || "wemove-dev-secret-change-me-please-32chars";
  return new TextEncoder().encode(secret);
}

export { hashPassword, verifyPassword };

export async function createSessionToken(user: Pick<AuthUser, "id" | "username" | "roles" | "fullName">): Promise<string> {
  return new SignJWT({ username: user.username, roles: user.roles, name: user.fullName })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DAYS}d`)
    .sign(secretKey());
}

export async function setSessionCookie(user: Pick<AuthUser, "id" | "username" | "roles" | "fullName">) {
  const token = await createSessionToken(user);
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && (process.env.APP_URL || "").startsWith("https"),
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

export async function clearSessionCookie() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
}

export async function getSessionUserId(): Promise<string | null> {
  try {
    const jar = await cookies();
    const token = jar.get(SESSION_COOKIE)?.value;
    if (!token) return null;
    const { payload } = await jwtVerify(token, secretKey());
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

export async function getAuthUser(): Promise<AuthUser | null> {
  const id = await getSessionUserId();
  if (!id) return null;
  const row = await one<UserRow>("SELECT * FROM users WHERE id = $1", [id]);
  if (!row || !row.is_active) return null;
  return rowToAuthUser(row);
}

export async function requireUser(): Promise<AuthUser> {
  const user = await getAuthUser();
  if (!user) throw unauthorized();
  return user;
}

export function hasRole(user: AuthUser | null, ...roles: string[]): boolean {
  if (!user) return false;
  if (user.roles.includes("admin")) return true;
  return roles.some((r) => user.roles.includes(r));
}

export async function requireRole(...roles: string[]): Promise<AuthUser> {
  const user = await requireUser();
  if (!hasRole(user, ...roles)) throw forbidden();
  return user;
}

/** Apply ADMIN_USERNAMES allow-list: matching users receive the Admin role. */
export async function applyAdminAllowList(userId: string, username: string, email?: string | null) {
  if (!isAdminAllowListed(username, email)) return;
  await query(
    `UPDATE users SET roles = CASE WHEN 'admin' = ANY(roles) THEN roles ELSE array_append(roles, 'admin') END WHERE id = $1`,
    [userId]
  );
}

export async function loadUserWithRoles(user: AuthUser): Promise<AuthUser> {
  const custom = await query<{ name: string }>(
    "SELECT name FROM custom_roles WHERE name = ANY($1::text[])",
    [user.roles]
  ).catch(() => ({ rows: [] as { name: string }[] }));
  return { ...user, roles: Array.from(new Set([...user.roles, ...custom.rows.map((r) => r.name)])) };
}

export async function customRolePermissions(roleNames: string[]): Promise<string[]> {
  if (roleNames.length === 0) return [];
  const res = await query<{ permissions: string[] }>(
    "SELECT permissions FROM custom_roles WHERE name = ANY($1::text[])",
    [roleNames]
  );
  return Array.from(new Set(res.rows.flatMap((r) => r.permissions)));
}

export const ROLE_PERMISSIONS: Record<string, string[]> = {
  passenger: ["book", "review", "report", "wallet", "sos"],
  driver: ["drive", "review", "report", "wallet", "sos", "own_vehicle"],
  fleet_owner: ["fleet", "own_vehicle"],
  employer: ["group"],
  safety_desk: ["safety", "support"],
  government: ["government"],
  partner: ["partner"],
  admin: ["*"],
};

export async function userHasPermission(user: AuthUser, permission: string): Promise<boolean> {
  if (user.roles.includes("admin")) return true;
  const builtIn = user.roles.flatMap((r) => ROLE_PERMISSIONS[r] || []);
  if (builtIn.includes(permission) || builtIn.includes("*")) return true;
  const custom = await customRolePermissions(user.roles);
  return custom.includes(permission) || custom.includes("*");
}

export async function requirePermission(permission: string): Promise<AuthUser> {
  const user = await requireUser();
  const ok = await userHasPermission(user, permission);
  if (!ok) throw forbidden();
  return user;
}

export class QuotaError extends ApiError {}

export async function audit(
  actorId: string | null,
  action: string,
  entityType?: string,
  entityId?: unknown,
  details: Record<string, unknown> = {},
  ip?: string
) {
  try {
    await query(
      "INSERT INTO audit_events (actor_id, action, entity_type, entity_id, details, ip) VALUES ($1,$2,$3,$4,$5,$6)",
      [actorId, action, entityType ?? null, entityId == null ? null : String(entityId), JSON.stringify(details), ip ?? null]
    );
  } catch (err) {
    console.error("[audit] failed", err);
  }
}

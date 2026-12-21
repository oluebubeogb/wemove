import { z } from "zod";
import { api, badRequest, clientIp, readJson } from "@/lib/api";
import { audit, requireRole } from "@/lib/auth";
import { many, one, query } from "@/lib/db";

export const GET = api(async (req) => {
  await requireRole("admin");
  const sp = new URL(req.url).searchParams;
  const q = (sp.get("q") || "").trim().toLowerCase();
  const rawPage = parseInt(sp.get("page") || "1", 10);
  const rawSize = parseInt(sp.get("pageSize") || "25", 10);
  const pageSize = Math.min(100, Math.max(1, Number.isFinite(rawSize) ? rawSize : 25));
  const page = Math.max(1, Number.isFinite(rawPage) ? rawPage : 1);
  const where = `WHERE ($1 = '' OR lower(u.username) LIKE '%' || $1 || '%' OR lower(u.full_name) LIKE '%' || $1 || '%' OR lower(COALESCE(u.email,'')) LIKE '%' || $1 || '%')`;
  const users = await many(
    `SELECT u.id, u.username, u.full_name, u.email, u.phone, u.roles, u.is_active, u.phone_verified, u.women_connect, u.created_at,
            dp.status AS driver_status
     FROM users u LEFT JOIN driver_profiles dp ON dp.user_id = u.id
     ${where}
     ORDER BY u.created_at DESC LIMIT $2 OFFSET $3`,
    [q, pageSize, (page - 1) * pageSize]
  );
  const totalRows = await many<{ n: string }>(
    `SELECT COUNT(*) AS n FROM users u ${where}`,
    [q]
  );
  const customRoles = await many<{ name: string }>("SELECT name FROM custom_roles");
  return { users, total: Number(totalRows[0]?.n || 0), page, pageSize, customRoles: customRoles.map((r) => r.name) };
});

const schema = z.object({
  userId: z.string().uuid(),
  roles: z.array(z.string().min(2).max(40)).max(12).optional(),
  isActive: z.boolean().optional(),
});

/** PATCH /api/admin/users - assign built-in or custom roles / deactivate an account. */
export const PATCH = api(async (req) => {
  const admin = await requireRole("admin");
  const input = schema.parse(await readJson(req));
  const target = await one<{ id: string; roles: string[]; username: string }>("SELECT id, roles, username FROM users WHERE id = $1", [input.userId]);
  if (!target) throw badRequest("User not found");
  if (input.roles) {
    const builtIn = ["passenger", "driver", "fleet_owner", "employer", "safety_desk", "government", "partner", "admin"];
    const custom = (await many<{ name: string }>("SELECT name FROM custom_roles")).map((r) => r.name);
    const allowed = new Set([...builtIn, ...custom]);
    const bad = input.roles.filter((r) => !allowed.has(r));
    if (bad.length > 0) throw badRequest(`Unknown roles: ${bad.join(", ")}`);
    if (input.userId === admin.id && !input.roles.includes("admin")) throw badRequest("You cannot remove your own Admin role");
    await query("UPDATE users SET roles = $2 WHERE id = $1", [input.userId, Array.from(new Set(input.roles))]);
  }
  if (typeof input.isActive === "boolean") {
    if (input.userId === admin.id && !input.isActive) throw badRequest("You cannot deactivate your own account");
    await query("UPDATE users SET is_active = $2 WHERE id = $1", [input.userId, input.isActive]);
  }
  await audit(admin.id, "admin.user_updated", "user", input.userId, { roles: input.roles, isActive: input.isActive }, clientIp(req));
  return { user: await one("SELECT id, username, full_name, email, phone, roles, is_active FROM users WHERE id = $1", [input.userId]), message: "User updated" };
});

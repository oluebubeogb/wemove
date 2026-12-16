import { z } from "zod";
import { api, badRequest, clientIp, readJson } from "@/lib/api";
import { audit, requireRole } from "@/lib/auth";
import { many, one, query } from "@/lib/db";

const KNOWN_PERMISSIONS = ["book", "review", "report", "wallet", "sos", "drive", "fleet", "own_vehicle", "group", "safety", "support", "government", "partner", "*"];

export const GET = api(async () => {
  await requireRole("admin");
  const customRoles = await many("SELECT * FROM custom_roles ORDER BY created_at ASC");
  const counts = await many<{ role: string; n: string }>("SELECT unnest(roles) AS role, COUNT(*) AS n FROM users GROUP BY 1");
  return {
    builtIn: [
      { name: "passenger", description: "Book, pay, review and trigger SOS", permissions: ["book", "review", "report", "wallet", "sos"] },
      { name: "driver", description: "Drive, verify boarding, manage earnings", permissions: ["drive", "review", "report", "wallet", "sos", "own_vehicle"] },
      { name: "fleet_owner", description: "Own and manage EV vehicles (individual, investor, cooperative)", permissions: ["fleet", "own_vehicle"] },
      { name: "employer", description: "Manage named groups and commute budgets", permissions: ["group"] },
      { name: "safety_desk", description: "Staffed safety response and Smart SOS console", permissions: ["safety", "support"] },
      { name: "government", description: "Revenue reports, incentive oversight and audit evidence", permissions: ["government"] },
      { name: "partner", description: "Approved partner redemptions (charging, inspections)", permissions: ["partner"] },
      { name: "admin", description: "Full platform administration", permissions: ["*"] },
    ],
    customRoles,
    counts,
    knownPermissions: KNOWN_PERMISSIONS,
  };
});

const schema = z.object({
  name: z.string().min(2).max(30).regex(/^[a-z][a-z0-9_-]*$/, "Use lowercase letters, numbers, dashes or underscores"),
  description: z.string().max(200).optional(),
  permissions: z.array(z.string()).min(1).max(20),
});

/** POST /api/admin/roles - define additional custom roles. */
export const POST = api(async (req) => {
  const admin = await requireRole("admin");
  const input = schema.parse(await readJson(req));
  const bad = input.permissions.filter((p) => !KNOWN_PERMISSIONS.includes(p));
  if (bad.length > 0) throw badRequest(`Unknown permissions: ${bad.join(", ")}`);
  const reserved = ["passenger", "driver", "fleet_owner", "employer", "safety_desk", "government", "partner", "admin"];
  if (reserved.includes(input.name)) throw badRequest("That role name is reserved");
  const role = await query(
    "INSERT INTO custom_roles (name, description, permissions, created_by) VALUES ($1,$2,$3,$4) RETURNING *",
    [input.name, input.description ?? null, Array.from(new Set(input.permissions)), admin.id]
  );
  await audit(admin.id, "admin.role_created", "custom_role", role.rows[0].id, { name: input.name, permissions: input.permissions }, clientIp(req));
  return { role: role.rows[0], message: `Custom role "${input.name}" created. Assign it to users from the Users tab.` };
});

export const DELETE = api(async (req) => {
  const admin = await requireRole("admin");
  const name = new URL(req.url).searchParams.get("name") || "";
  const role = await one<{ id: string; name: string }>("SELECT id, name FROM custom_roles WHERE name = $1", [name]);
  if (!role) throw badRequest("Custom role not found");
  await query("UPDATE users SET roles = array_remove(roles, $1) WHERE $1 = ANY(roles)", [name]);
  await query("DELETE FROM custom_roles WHERE id = $1", [role.id]);
  await audit(admin.id, "admin.role_deleted", "custom_role", role.id, { name }, clientIp(req));
  return { ok: true, message: `Role "${name}" removed from all users and deleted` };
});

import { z } from "zod";
import { api, clientIp, readJson } from "@/lib/api";
import { audit, requireUser } from "@/lib/auth";
import { many, query, withTransaction } from "@/lib/db";

const schema = z.object({ name: z.string().min(3).max(80), type: z.enum(["private_circle", "employer", "community"]).default("private_circle") });

/** POST /api/groups - create a named group (private circle, employer or community). */
export const POST = api(async (req) => {
  const user = await requireUser();
  const input = schema.parse(await readJson(req));
  const group = await withTransaction(async (tx) => {
    const res = await tx.query(
      "INSERT INTO groups (name, type, owner_id) VALUES ($1,$2,$3) RETURNING *",
      [input.name, input.type, user.id]
    );
    const g = res.rows[0];
    await tx.query("INSERT INTO group_members (group_id, user_id, role, status) VALUES ($1,$2,'admin','active')", [g.id, user.id]);
    if (input.type !== "private_circle") {
      await tx.query("UPDATE users SET roles = CASE WHEN 'employer' = ANY(roles) THEN roles ELSE array_append(roles, 'employer') END WHERE id = $1", [user.id]);
    }
    return g;
  });
  await audit(user.id, "group.created", "group", group.id, { type: input.type }, clientIp(req));
  return { group, message: input.type === "private_circle" ? "Circle created. Invite members by username or email; they must accept." : "Group created." };
});

export const GET = api(async () => {
  const user = await requireUser();
  const groups = await many(
    `SELECT g.*, (SELECT COUNT(*) FROM group_members gm WHERE gm.group_id = g.id AND gm.status = 'active') AS member_count,
            (SELECT COUNT(*) FROM group_members gm WHERE gm.group_id = g.id AND gm.status = 'invited') AS invited_count,
            gm.role AS my_role
     FROM groups g JOIN group_members gm ON gm.group_id = g.id
     WHERE gm.user_id = $1 AND gm.status = 'active'
     ORDER BY g.created_at DESC`,
    [user.id]
  );
  return { groups };
});

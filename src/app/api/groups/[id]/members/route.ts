import { z } from "zod";
import { api, badRequest, clientIp, conflict, forbidden, notFound, readJson } from "@/lib/api";
import { audit, requireUser } from "@/lib/auth";
import { one, query } from "@/lib/db";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({ identifier: z.string().min(2).max(120) });

async function requireGroupAdmin(groupId: string, userId: string) {
  const g = await one<{ id: string; name: string; type: string; owner_id: string }>("SELECT * FROM groups WHERE id = $1", [groupId]);
  if (!g) throw notFound("Group not found");
  const m = await one<{ role: string }>("SELECT role FROM group_members WHERE group_id = $1 AND user_id = $2 AND status = 'active'", [groupId, userId]);
  if (g.owner_id !== userId && m?.role !== "admin" && !(await isAdmin(userId))) throw forbidden("Only group admins can manage members");
  return g;
}

async function isAdmin(userId: string) {
  const r = await one<{ roles: string[] }>("SELECT roles FROM users WHERE id = $1", [userId]);
  return !!r?.roles.includes("admin");
}

/** POST /api/groups/:id/members - add or invite a named member. Circles need mutual consent. */
export const POST = api<Ctx>(async (req, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const g = await requireGroupAdmin(id, user.id);
  const input = schema.parse(await readJson(req));
  const ident = input.identifier.trim().toLowerCase();
  const target = await one<{ id: string; username: string; full_name: string }>(
    "SELECT id, username, full_name FROM users WHERE lower(username) = $1 OR lower(email) = $1 OR phone = $2 LIMIT 1",
    [ident, input.identifier.trim()]
  );
  if (!target) throw badRequest("No WeMove user matches that username, email or phone");
  if (target.id === user.id) throw badRequest("You are already in this group");
  const existing = await one<{ status: string }>("SELECT status FROM group_members WHERE group_id = $1 AND user_id = $2", [id, target.id]);
  if (existing?.status === "active") throw conflict(`${target.full_name} is already a member`);
  const status = g.type === "private_circle" ? "invited" : "active";
  await query(
    `INSERT INTO group_members (group_id, user_id, role, status) VALUES ($1,$2,'member',$3)
     ON CONFLICT (group_id, user_id) DO UPDATE SET status = EXCLUDED.status, joined_at = now()`,
    [id, target.id, status]
  );
  await audit(user.id, "group.member_added", "group", id, { targetUserId: target.id, status }, clientIp(req));
  return {
    member: { userId: target.id, name: target.full_name, status },
    message: status === "invited" ? `Invitation sent to ${target.full_name}. They must accept before joining.` : `${target.full_name} added as an authorised member.`,
  };
});

/** DELETE /api/groups/:id/members?userId= - revoke a member (or leave if userId is self). */
export const DELETE = api<Ctx>(async (req, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const targetId = new URL(req.url).searchParams.get("userId") || "";
  if (!targetId) throw badRequest("userId is required");
  const g = await one<{ owner_id: string }>("SELECT owner_id FROM groups WHERE id = $1", [id]);
  if (!g) throw notFound("Group not found");
  if (targetId !== user.id) await requireGroupAdmin(id, user.id);
  if (g.owner_id === targetId) throw badRequest("The group owner cannot be removed");
  await query("UPDATE group_members SET status = 'revoked' WHERE group_id = $1 AND user_id = $2", [id, targetId]);
  await audit(user.id, "group.member_revoked", "group", id, { targetUserId: targetId });
  return { ok: true, message: "Member removed" };
});

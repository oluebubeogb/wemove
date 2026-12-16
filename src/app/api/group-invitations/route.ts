import { z } from "zod";
import { api, forbidden, notFound, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { many, one, query } from "@/lib/db";

/** GET /api/group-invitations - pending invitations for the signed-in user. */
export const GET = api(async () => {
  const user = await requireUser();
  const invitations = await many(
    `SELECT gm.id, gm.group_id, g.name AS group_name, g.type AS group_type, u.full_name AS invited_by, gm.joined_at
     FROM group_members gm JOIN groups g ON g.id = gm.group_id JOIN users u ON u.id = g.owner_id
     WHERE gm.user_id = $1 AND gm.status = 'invited' ORDER BY gm.joined_at DESC`,
    [user.id]
  );
  return { invitations };
});

const schema = z.object({ groupId: z.string().uuid(), action: z.enum(["accept", "decline"]) });

export const POST = api(async (req) => {
  const user = await requireUser();
  const input = schema.parse(await readJson(req));
  const gm = await one<{ id: string; status: string }>("SELECT id, status FROM group_members WHERE group_id = $1 AND user_id = $2", [input.groupId, user.id]);
  if (!gm) throw notFound("Invitation not found");
  if (gm.status !== "invited") throw forbidden("This invitation is no longer pending");
  await query("UPDATE group_members SET status = $2, joined_at = now() WHERE id = $1", [gm.id, input.action === "accept" ? "active" : "revoked"]);
  return { ok: true, message: input.action === "accept" ? "You joined the group" : "Invitation declined" };
});

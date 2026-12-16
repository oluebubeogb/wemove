import { redirect } from "next/navigation";
import { getAuthUser } from "@/lib/auth";
import { many } from "@/lib/db";
import GroupClient from "@/components/GroupClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Groups & commute" };

export default async function GroupPage() {
  const user = await getAuthUser();
  if (!user) redirect("/login");
  const [groups, invitations] = await Promise.all([
    many<{ id: string; name: string; type: string; owner_id: string; budget_minor: string; balance_minor: string; active: boolean; my_role: string; member_count: string; invited_count: string }>(
      `SELECT g.*, gm.role AS my_role,
              (SELECT COUNT(*) FROM group_members x WHERE x.group_id = g.id AND x.status = 'active') AS member_count,
              (SELECT COUNT(*) FROM group_members x WHERE x.group_id = g.id AND x.status = 'invited') AS invited_count
       FROM groups g JOIN group_members gm ON gm.group_id = g.id
       WHERE gm.user_id = $1 AND gm.status = 'active' ORDER BY g.created_at DESC`,
      [user.id]
    ),
    many<{ group_id: string; group_name: string; group_type: string; invited_by: string }>(
      `SELECT gm.group_id, g.name AS group_name, g.type AS group_type, u.full_name AS invited_by
       FROM group_members gm JOIN groups g ON g.id = gm.group_id JOIN users u ON u.id = g.owner_id
       WHERE gm.user_id = $1 AND gm.status = 'invited' ORDER BY gm.joined_at DESC`,
      [user.id]
    ),
  ]);
  const adminIds = groups.filter((g) => g.my_role === "admin" || g.owner_id === user.id).map((g) => g.id);
  const members = adminIds.length > 0
    ? await many<{ group_id: string; user_id: string | null; full_name: string | null; username: string | null; role: string; status: string; joined_at: string }>(
        `SELECT gm.group_id, gm.user_id, u.full_name, u.username, gm.role, gm.status, gm.joined_at
         FROM group_members gm LEFT JOIN users u ON u.id = gm.user_id
         WHERE gm.group_id = ANY($1::uuid[]) ORDER BY gm.role DESC, gm.joined_at`,
        [adminIds]
      )
    : [];
  return (
    <GroupClient
      groups={groups.map((g) => ({ ...g, budget_minor: Number(g.budget_minor), balance_minor: Number(g.balance_minor), member_count: Number(g.member_count), invited_count: Number(g.invited_count) }))}
      invitations={invitations}
      members={members}
      userId={user.id}
      isAdmin={user.roles.includes("admin")}
    />
  );
}

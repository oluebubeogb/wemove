import { api } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { many } from "@/lib/db";

export const GET = api(async () => {
  await requireRole("admin");
  const events = await many(
    `SELECT ae.id, ae.action, ae.entity_type, ae.entity_id, ae.details, ae.created_at, u.username AS actor_username
     FROM audit_events ae LEFT JOIN users u ON u.id = ae.actor_id ORDER BY ae.id DESC LIMIT 120`
  );
  return { events };
});

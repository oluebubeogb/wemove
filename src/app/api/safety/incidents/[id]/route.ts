import { z } from "zod";
import { api, notFound, readJson } from "@/lib/api";
import { audit, requirePermission } from "@/lib/auth";
import { query, one } from "@/lib/db";
import { getIncidentForUser } from "@/lib/safety";

type Ctx = { params: Promise<{ id: string }> };

export const GET = api<Ctx>(async (_req, ctx) => {
  const user = await requirePermission("safety");
  const { id } = await ctx.params;
  const data = await getIncidentForUser(id, user);
  await audit(user.id, "incident.viewed", "safety_incident", id);
  return data;
});

const schema = z.object({ status: z.enum(["closed", "reviewing"]), notes: z.string().max(2000).optional() });

export const PATCH = api<Ctx>(async (req, ctx) => {
  const user = await requirePermission("safety");
  const { id } = await ctx.params;
  const input = schema.parse(await readJson(req));
  const incident = await one<{ id: string; trip_id: string | null; user_id: string }>("SELECT * FROM safety_incidents WHERE id = $1", [id]);
  if (!incident) throw notFound("Incident not found");
  if (input.status === "closed") {
    await query("UPDATE safety_incidents SET status = 'closed', ended_at = COALESCE(ended_at, now()), ended_by = COALESCE(ended_by, $2) WHERE id = $1", [id, user.id]);
    await query(
      "UPDATE support_cases SET status = 'resolved', resolution = COALESCE($3, resolution) WHERE trip_id = $1 AND kind = 'sos' AND status IN ('open','in_review')",
      [incident.trip_id, id, input.notes ?? "SOS case closed by safety desk"]
    );
  }
  await audit(user.id, "incident.updated", "safety_incident", id, { status: input.status });
  return { incident: await one("SELECT * FROM safety_incidents WHERE id = $1", [id]) };
});

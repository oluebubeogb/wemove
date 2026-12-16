import { z } from "zod";
import { api, badRequest, clientIp, forbidden, notFound, readJson } from "@/lib/api";
import { audit, requirePermission } from "@/lib/auth";
import { one, query, withTransaction } from "@/lib/db";
import type { VehicleRow } from "@/lib/types";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({
  centre: z.string().min(2).max(100),
  passed: z.boolean(),
  expiresAt: z.string().optional(),
  notes: z.string().max(1000).optional(),
  evidenceUrl: z.string().max(600).optional(),
});

/** POST /api/fleet/vehicles/:id/inspection - approved inspection evidence. Failed/expired blocks new assignments. */
export const POST = api<Ctx>(async (req, ctx) => {
  const user = await requirePermission("own_vehicle");
  const { id } = await ctx.params;
  const v = await one<VehicleRow>("SELECT * FROM vehicles WHERE id = $1", [id]);
  if (!v) throw notFound("Vehicle not found");
  if (v.owner_user_id !== user.id && !user.roles.includes("admin")) throw forbidden();
  const input = schema.parse(await readJson(req));
  let expires = new Date();
  if (input.passed) {
    if (!input.expiresAt) throw badRequest("Set the inspection expiry date");
    expires = new Date(input.expiresAt);
    if (Number.isNaN(expires.getTime()) || expires.getTime() <= Date.now()) throw badRequest("Expiry must be in the future");
  } else {
    expires = new Date(Date.now() - 60_000);
  }
  await withTransaction(async (tx) => {
    await tx.query(
      "INSERT INTO inspections (vehicle_id, centre, passed, notes, evidence_url, expires_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [id, input.centre, input.passed, input.notes ?? null, input.evidenceUrl ?? null, expires.toISOString(), user.id]
    );
    await tx.query(
      "UPDATE vehicles SET inspection_expires_at = $2, status = CASE WHEN $3::boolean = FALSE AND status = 'active' THEN 'suspended' ELSE status END WHERE id = $1",
      [id, expires.toISOString(), input.passed]
    );
    if (input.passed) await tx.query("UPDATE vehicles SET status = 'active' WHERE id = $1 AND status = 'suspended'", [id]);
    await tx.query(
      "INSERT INTO audit_events (actor_id, action, entity_type, entity_id, details) VALUES ($1,$2,'vehicle',$3,$4)",
      [user.id, input.passed ? "inspection.passed" : "inspection.failed", id, JSON.stringify({ centre: input.centre, expiresAt: expires.toISOString() })]
    );
  });
  const updated = await one<VehicleRow>("SELECT * FROM vehicles WHERE id = $1", [id]);
  await audit(user.id, "inspection.recorded", "vehicle", id, { passed: input.passed }, clientIp(req));
  return {
    vehicle: updated,
    message: input.passed ? "Inspection recorded. Vehicle is eligible for assignments." : "Inspection failed. New assignments are blocked until an approved inspection is recorded.",
  };
});

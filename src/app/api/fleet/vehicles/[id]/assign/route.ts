import { z } from "zod";
import { api, badRequest, clientIp, forbidden, notFound, readJson } from "@/lib/api";
import { audit, requirePermission } from "@/lib/auth";
import { one, query, withTransaction } from "@/lib/db";
import type { VehicleRow } from "@/lib/types";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({
  driverUserId: z.string().uuid(),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

/** POST /api/fleet/vehicles/:id/assign - date-stamped driver-vehicle assignment. */
export const POST = api<Ctx>(async (req, ctx) => {
  const user = await requirePermission("own_vehicle");
  const { id } = await ctx.params;
  const body = await readJson(req);
  const input = schema.parse(body);
  const v = await one<VehicleRow>("SELECT * FROM vehicles WHERE id = $1", [id]);
  if (!v) throw notFound("Vehicle not found");
  if (v.owner_user_id !== user.id && !user.roles.includes("admin")) throw forbidden();
  if (!v.is_ev) throw badRequest("Only EV vehicles can be assigned");
  if (!v.inspection_expires_at || new Date(v.inspection_expires_at).getTime() <= Date.now()) {
    throw badRequest("This vehicle has no valid inspection. New assignments are blocked until an approved inspection is recorded.");
  }
  if (v.status !== "active") throw badRequest(`Vehicle is ${v.status} and cannot be assigned`);
  const driver = await one<{ id: string; full_name: string; roles: string[] }>("SELECT id, full_name, roles FROM users WHERE id = $1", [input.driverUserId]);
  if (!driver) throw badRequest("Driver not found");
  const profile = await one<{ status: string }>("SELECT status FROM driver_profiles WHERE user_id = $1", [driver.id]);
  if (!profile) throw badRequest("Driver has not completed onboarding");

  const result = await withTransaction(async (tx) => {
    // One active vehicle per driver; history rows remain dated.
    await tx.query("UPDATE fleet_assignments SET active = FALSE, to_date = CURRENT_DATE WHERE driver_user_id = $1 AND active = TRUE", [driver.id]);
    await tx.query("UPDATE fleet_assignments SET active = FALSE, to_date = CURRENT_DATE WHERE vehicle_id = $1 AND active = TRUE", [id]);
    const res = await tx.query(
      "INSERT INTO fleet_assignments (vehicle_id, driver_user_id, assigned_by, from_date, active) VALUES ($1,$2,$3,COALESCE($4::date, CURRENT_DATE),TRUE) RETURNING *",
      [id, driver.id, user.id, input.fromDate ?? null]
    );
    return res.rows[0];
  });
  await audit(user.id, "vehicle.assigned", "vehicle", id, { driverUserId: driver.id, assignmentId: result.id }, clientIp(req));
  // Preserve audit intent; return assignment.
  return { assignment: result, message: `${driver.full_name} is now assigned to ${v.plate} from ${result.from_date}.` };
});

/** DELETE - end the active assignment with a dated record. */
export const DELETE = api<Ctx>(async (req, ctx) => {
  const user = await requirePermission("own_vehicle");
  const { id } = await ctx.params;
  const v = await one<VehicleRow>("SELECT * FROM vehicles WHERE id = $1", [id]);
  if (!v) throw notFound("Vehicle not found");
  if (v.owner_user_id !== user.id && !user.roles.includes("admin")) throw forbidden();
  const res = await query(
    "UPDATE fleet_assignments SET active = FALSE, to_date = CURRENT_DATE WHERE vehicle_id = $1 AND active = TRUE RETURNING id",
    [id]
  );
  await audit(user.id, "vehicle.unassigned", "vehicle", id, { ended: res.rowCount });
  return { ok: true, ended: res.rowCount, message: "Active assignment ended." };
});

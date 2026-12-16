import { z } from "zod";
import { api, badRequest, clientIp, readJson } from "@/lib/api";
import { audit, requirePermission } from "@/lib/auth";
import { many, one, query } from "@/lib/db";
import { sha256 } from "@/lib/ids";

const schema = z.object({
  make: z.string().min(2).max(40),
  model: z.string().min(1).max(40),
  year: z.number().int().min(2010).max(2030).optional(),
  colour: z.string().min(2).max(30),
  plate: z.string().min(4).max(16),
  vin: z.string().max(40).optional(),
  capacity: z.number().int().min(2).max(8),
  ownershipType: z.enum(["individual", "investor", "cooperative"]).default("individual"),
  cooperativeName: z.string().max(80).optional(),
  energyType: z.string().optional(),
});

/** POST /api/fleet/vehicles - add an EV to the platform. EVs only. */
export const POST = api(async (req) => {
  const user = await requirePermission("own_vehicle");
  const input = schema.parse(await readJson(req));
  if (input.energyType && input.energyType !== "electric") throw badRequest("WeMove is EV-only. Petrol or diesel vehicles cannot be registered.");
  if (input.ownershipType === "cooperative" && !input.cooperativeName) throw badRequest("Enter the cooperative society name");
  const plate = input.plate.toUpperCase().replace(/\s+/g, "-");
  if (await one("SELECT 1 FROM vehicles WHERE plate = $1", [plate])) throw badRequest("A vehicle with this plate already exists");
  const publicIdentifier = `WMV-${sha256(`${plate}:${input.vin || ""}:${process.env.AUTH_SECRET || "wemove"}`).slice(0, 8).toUpperCase()}`;
  const res = await query(
    `INSERT INTO vehicles (owner_user_id, ownership_type, cooperative_name, make, model, year, colour, plate, vin, capacity, is_ev, energy_type, public_identifier, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE,'electric',$11,'active') RETURNING *`,
    [user.id, input.ownershipType, input.cooperativeName ?? null, input.make, input.model, input.year ?? null, input.colour, plate, input.vin ?? null, input.capacity, publicIdentifier]
  );
  await audit(user.id, "vehicle.registered", "vehicle", res.rows[0].id, { plate, ownershipType: input.ownershipType }, clientIp(req));
  return { vehicle: res.rows[0], message: "EV added. Book an inspection before assigning it to trips." };
});

export const GET = api(async () => {
  const user = await requirePermission("own_vehicle");
  const isAdmin = user.roles.includes("admin");
  const vehicles = await many(
    `SELECT v.*, u.full_name AS owner_name,
            (SELECT fa.driver_user_id FROM fleet_assignments fa WHERE fa.vehicle_id = v.id AND fa.active AND (fa.to_date IS NULL OR fa.to_date >= CURRENT_DATE) ORDER BY fa.from_date DESC LIMIT 1) AS active_driver_id,
            (SELECT u2.full_name FROM fleet_assignments fa JOIN users u2 ON u2.id = fa.driver_user_id WHERE fa.vehicle_id = v.id AND fa.active AND (fa.to_date IS NULL OR fa.to_date >= CURRENT_DATE) ORDER BY fa.from_date DESC LIMIT 1) AS active_driver_name,
            (SELECT max(i.inspected_at) FROM inspections i WHERE i.vehicle_id = v.id) AS last_inspection_at
     FROM vehicles v JOIN users u ON u.id = v.owner_user_id
     WHERE ($1::boolean OR v.owner_user_id = $2)
     ORDER BY v.created_at DESC LIMIT 100`,
    [isAdmin, user.id]
  );
  return { vehicles };
});

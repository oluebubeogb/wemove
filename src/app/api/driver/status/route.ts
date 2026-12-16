import { z } from "zod";
import { api, readJson } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { query } from "@/lib/db";

const schema = z.object({
  available: z.boolean().optional(),
  corridorId: z.string().uuid().nullable().optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  radiusKm: z.number().min(1).max(80).optional(),
});

/** POST /api/driver/status - publish availability, corridor and radius. */
export const POST = api(async (req) => {
  const user = await requireRole("driver");
  const input = schema.parse(await readJson(req));
  const res = await query(
    `INSERT INTO driver_availability (driver_user_id, corridor_id, lat, lng, available, radius_km, updated_at)
     VALUES ($1,$2,$3,$4,COALESCE($5,FALSE),COALESCE($6,15),now())
     ON CONFLICT (driver_user_id) DO UPDATE SET
       corridor_id = COALESCE($2, driver_availability.corridor_id),
       lat = COALESCE($3, driver_availability.lat),
       lng = COALESCE($4, driver_availability.lng),
       available = COALESCE($5, driver_availability.available),
       radius_km = COALESCE($6, driver_availability.radius_km),
       updated_at = now()
     RETURNING *`,
    [user.id, input.corridorId ?? null, input.lat ?? null, input.lng ?? null, input.available ?? null, input.radiusKm ?? null]
  );
  return { availability: res.rows[0] };
});

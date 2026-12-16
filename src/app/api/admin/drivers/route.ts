import { z } from "zod";
import { api, badRequest, clientIp, readJson } from "@/lib/api";
import { audit, requireRole } from "@/lib/auth";
import { many, one, query } from "@/lib/db";

export const GET = api(async () => {
  await requireRole("admin");
  const drivers = await many(
    `SELECT dp.*, u.full_name, u.username, u.email, u.phone, u.gender, u.phone_verified,
            (SELECT v.plate FROM fleet_assignments fa JOIN vehicles v ON v.id = fa.vehicle_id WHERE fa.driver_user_id = dp.user_id AND fa.active AND (fa.to_date IS NULL OR fa.to_date >= CURRENT_DATE) ORDER BY fa.from_date DESC LIMIT 1) AS vehicle_plate
     FROM driver_profiles dp JOIN users u ON u.id = dp.user_id ORDER BY dp.created_at DESC`
  );
  return { drivers };
});

const schema = z.object({ userId: z.string().uuid(), status: z.enum(["approved", "rejected", "suspended", "pending"]), note: z.string().max(500).optional() });

/** PATCH /api/admin/drivers - approve, reject or suspend a driver after evidence review. */
export const PATCH = api(async (req) => {
  const admin = await requireRole("admin");
  const input = schema.parse(await readJson(req));
  const dp = await one<{ user_id: string; licence_number: string | null; guarantor_consented: boolean; orientation_completed: boolean; status: string }>("SELECT * FROM driver_profiles WHERE user_id = $1", [input.userId]);
  if (!dp) throw badRequest("Driver profile not found");
  if (input.status === "approved") {
    const missing: string[] = [];
    if (!dp.licence_number) missing.push("licence");
    if (!dp.guarantor_consented) missing.push("guarantor consent");
    if (!dp.orientation_completed) missing.push("orientation");
    if (missing.length > 0) throw badRequest(`Cannot approve yet. Missing: ${missing.join(", ")}.`);
  }
  if (input.status === "suspended") {
    // Suspension also removes them from availability so dispatch cannot assign them.
    await query("UPDATE driver_availability SET available = FALSE WHERE driver_user_id = $1", [input.userId]);
  }
  await query("UPDATE driver_profiles SET status = $2 WHERE user_id = $1", [input.userId, input.status]);
  await audit(admin.id, "admin.driver_status", "driver_profile", input.userId, { status: input.status, note: input.note ?? null }, clientIp(req));
  return { ok: true, message: `Driver ${input.status}` };
});

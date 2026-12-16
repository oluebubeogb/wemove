import { z } from "zod";
import { api, clientIp, readJson } from "@/lib/api";
import { audit, requireUser } from "@/lib/auth";
import { one, query } from "@/lib/db";

const schema = z.object({
  licenceNumber: z.string().min(4).max(40),
  licenceExpiry: z.string().optional(),
  guarantorName: z.string().min(2).max(80),
  guarantorPhone: z.string().min(7).max(20),
  guarantorConsented: z.literal(true, { errorMap: () => ({ message: "Guarantor consent is required" }) }),
  orientationCompleted: z.boolean().optional(),
});

/** POST /api/driver/onboard - driver identity, licence and consented guarantor. */
export const POST = api(async (req) => {
  const user = await requireUser();
  const input = schema.parse(await readJson(req));
  await query(
    "UPDATE users SET roles = CASE WHEN 'driver' = ANY(roles) THEN roles ELSE array_append(roles, 'driver') END WHERE id = $1",
    [user.id]
  );
  const existing = await one<{ status: string; id: string }>("SELECT id, status FROM driver_profiles WHERE user_id = $1", [user.id]);
  const expiry = input.licenceExpiry && /^\d{4}-\d{2}-\d{2}$/.test(input.licenceExpiry) ? input.licenceExpiry : null;
  let profile;
  if (existing) {
    profile = await query(
      `UPDATE driver_profiles SET licence_number = $2, licence_expiry = $3, guarantor_name = $4, guarantor_phone = $5,
         guarantor_consented = TRUE, orientation_completed = COALESCE($6, orientation_completed),
         status = CASE WHEN status = 'approved' THEN 'pending' ELSE status END
       WHERE user_id = $1 RETURNING *`,
      [user.id, input.licenceNumber, expiry, input.guarantorName, input.guarantorPhone, input.orientationCompleted ?? null]
    );
  } else {
    profile = await query(
      `INSERT INTO driver_profiles (user_id, licence_number, licence_expiry, guarantor_name, guarantor_phone, guarantor_consented, orientation_completed, status)
       VALUES ($1,$2,$3,$4,$5,TRUE,$6,'pending') RETURNING *`,
      [user.id, input.licenceNumber, expiry, input.guarantorName, input.guarantorPhone, input.orientationCompleted ?? false]
    );
  }
  await audit(user.id, "driver.onboarding_submitted", "driver_profile", existing?.id, { licenceNumber: input.licenceNumber }, clientIp(req));
  return { profile: profile.rows[0], message: "Driver application submitted for review. Add an EV vehicle and inspection next." };
});

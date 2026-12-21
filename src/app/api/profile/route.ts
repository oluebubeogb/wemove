import { z } from "zod";
import { api, badRequest, clientIp, readJson } from "@/lib/api";
import { audit, requireUser } from "@/lib/auth";
import { one, query } from "@/lib/db";

const schema = z.object({
  fullName: z.string().min(2).max(80).optional(),
  gender: z.enum(["female", "male"]).optional(),
  womenConnect: z.boolean().optional(),
  accessibilityNeeds: z.string().max(500).nullable().optional(),
  preferredLanguage: z.enum(["en", "yo", "ig", "ha", "pcm"]).optional(),
  emergencyContacts: z.array(z.object({ name: z.string().min(1).max(80), phone: z.string().min(7).max(20), relation: z.string().max(40).optional() })).max(5).optional(),
});

/** PATCH /api/profile - personal preferences, Women Connect, accessibility and emergency contacts. */
export const PATCH = api(async (req) => {
  const user = await requireUser();
  const input = schema.parse(await readJson(req));
  const current = await one<{ gender: string | null }>("SELECT gender FROM users WHERE id = $1", [user.id]);
  let effectiveGender = current?.gender || null;
  if (input.gender !== undefined) {
    if (effectiveGender && effectiveGender !== input.gender) throw badRequest("Gender can only be set once.");
    if (!effectiveGender) {
      await query("UPDATE users SET gender = $2 WHERE id = $1", [user.id, input.gender]);
      effectiveGender = input.gender;
      if (input.gender !== "female") await query("UPDATE users SET women_connect = FALSE WHERE id = $1", [user.id]);
    }
  }
  if (input.fullName !== undefined) await query("UPDATE users SET full_name = $2 WHERE id = $1", [user.id, input.fullName.trim()]);
  if (input.womenConnect !== undefined) {
    if (input.womenConnect && effectiveGender !== "female") throw badRequest("Women Connect is only available for female users.");
    await query("UPDATE users SET women_connect = $2 WHERE id = $1", [user.id, input.womenConnect]);
  }
  if (input.accessibilityNeeds !== undefined) await query("UPDATE users SET accessibility_needs = $2 WHERE id = $1", [user.id, input.accessibilityNeeds || null]);
  if (input.preferredLanguage !== undefined) await query("UPDATE users SET preferred_language = $2 WHERE id = $1", [user.id, input.preferredLanguage]);
  if (input.emergencyContacts !== undefined) await query("UPDATE users SET emergency_contacts = $2 WHERE id = $1", [user.id, JSON.stringify(input.emergencyContacts)]);
  await audit(user.id, "profile.updated", "user", user.id, { fields: Object.keys(input) }, clientIp(req));
  const updated = await one("SELECT id, username, full_name, email, phone, roles, gender, women_connect, accessibility_needs, preferred_language, emergency_contacts, phone_verified FROM users WHERE id = $1", [user.id]);
  return { user: updated, message: "Profile saved" };
});

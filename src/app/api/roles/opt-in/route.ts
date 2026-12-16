import { z } from "zod";
import { api, badRequest, clientIp, readJson } from "@/lib/api";
import { audit, requireUser } from "@/lib/auth";
import { one, query } from "@/lib/db";

const schema = z.object({ role: z.enum(["driver", "fleet_owner", "employer"]) });

/** POST /api/roles/opt-in - add a capability to the same login (own a vehicle, drive, or run a group). */
export const POST = api(async (req) => {
  const user = await requireUser();
  const input = schema.parse(await readJson(req));
  if (user.roles.includes(input.role)) throw badRequest(`You already have the ${input.role.replace("_", " ")} capability`);
  await query("UPDATE users SET roles = array_append(roles, $2) WHERE id = $1", [user.id, input.role]);
  if (input.role === "driver") {
    const exists = await one("SELECT 1 FROM driver_profiles WHERE user_id = $1", [user.id]);
    if (!exists) await query("INSERT INTO driver_profiles (user_id, status) VALUES ($1,'pending')", [user.id]);
  }
  await audit(user.id, "role.opt_in", "user", user.id, { role: input.role }, clientIp(req));
  const messages: Record<string, string> = {
    driver: "Driver capability added. Complete onboarding and vehicle inspection to be approved.",
    fleet_owner: "Fleet capability added. Register your EV or fleet from the Fleet page.",
    employer: "Group organiser capability added. Create or manage groups from the Groups page.",
  };
  return { ok: true, message: messages[input.role], redirect: input.role === "driver" ? "/driver" : input.role === "fleet_owner" ? "/fleet" : "/group" };
});

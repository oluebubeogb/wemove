import { z } from "zod";
import { api, badRequest, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { many, query } from "@/lib/db";

const schema = z.object({ label: z.string().min(1).max(40), address: z.string().min(2).max(200), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });

export const POST = api(async (req) => {
  const user = await requireUser();
  const input = schema.parse(await readJson(req));
  const count = await many<{ n: string }>("SELECT COUNT(*) AS n FROM saved_places WHERE user_id = $1", [user.id]);
  if (Number(count[0].n) >= 12) throw badRequest("You can save up to 12 places");
  const res = await query("INSERT INTO saved_places (user_id, label, address, lat, lng) VALUES ($1,$2,$3,$4,$5) RETURNING *", [user.id, input.label, input.address, input.lat, input.lng]);
  return { place: res.rows[0], message: "Place saved" };
});

export const DELETE = api(async (req) => {
  const user = await requireUser();
  const id = new URL(req.url).searchParams.get("id");
  if (!id) throw badRequest("id is required");
  await query("DELETE FROM saved_places WHERE id = $1 AND user_id = $2", [id, user.id]);
  return { ok: true, message: "Place removed" };
});

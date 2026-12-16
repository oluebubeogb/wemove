import { z } from "zod";
import { api, forbidden, notFound, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { many, one } from "@/lib/db";
import type { TripRow } from "@/lib/types";

type Ctx = { params: Promise<{ id: string }> };

async function relation(tripId: string, userId: string) {
  const trip = await one<TripRow>("SELECT * FROM trips WHERE id = $1", [tripId]);
  if (!trip) throw notFound("Trip not found");
  const isDriver = trip.driver_user_id === userId;
  const isParty = await one("SELECT 1 FROM bookings WHERE trip_id = $1 AND (sponsor_user_id = $2 OR traveller_user_id = $2) LIMIT 1", [tripId, userId]);
  if (!isDriver && !isParty) throw forbidden("Only trip participants can use trip chat");
  return { trip, isDriver };
}

/** In-app masked chat. Phone numbers and full names are never shared. */
export const GET = api<Ctx>(async (_req, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { isDriver } = await relation(id, user.id);
  const rows = await many<{ id: string; sender_id: string; sender_role: string; alias: string; body: string; created_at: string }>(
    "SELECT id, sender_id, sender_role, alias, body, created_at FROM chat_messages WHERE trip_id = $1 ORDER BY id ASC LIMIT 200",
    [id]
  );
  return {
    messages: rows.map((m) => ({ ...m, mine: m.sender_id === user.id })),
    me: { role: isDriver ? "driver" : "passenger", alias: isDriver ? "Driver" : "Passenger" },
  };
});

const schema = z.object({ body: z.string().min(1).max(1000) });

export const POST = api<Ctx>(async (req, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { isDriver } = await relation(id, user.id);
  const { body } = schema.parse(await readJson(req));
  const clean = body.replace(/(\+?\d[\d\s-]{9,})/g, "[number hidden]").trim();
  const alias = isDriver ? "Driver" : "Passenger";
  const res = await query(
    "INSERT INTO chat_messages (trip_id, sender_id, sender_role, alias, body) VALUES ($1,$2,$3,$4,$5) RETURNING id, sender_id, sender_role, alias, body, created_at",
    [id, user.id, isDriver ? "driver" : "passenger", alias, clean]
  );
  return { message: { ...res.rows[0], mine: true } };
});

import { query } from "@/lib/db";

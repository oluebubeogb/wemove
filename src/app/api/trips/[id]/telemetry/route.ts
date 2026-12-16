import { z } from "zod";
import { api, forbidden, notFound, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { many, one } from "@/lib/db";
import { recordTelemetry } from "@/lib/trips";
import type { TripRow } from "@/lib/types";

type Ctx = { params: Promise<{ id: string }> };

const point = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  speedKmh: z.number().min(0).max(400).optional(),
  accuracyM: z.number().min(0).optional(),
  recordedAt: z.string().optional(),
});

export const POST = api<Ctx>(async (req, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const body = await readJson(req);
  const points = Array.isArray(body.points) ? body.points : [body];
  const results = [];
  for (const raw of points.slice(0, 20)) {
    const p = point.parse(raw);
    results.push(await recordTelemetry(user, id, p));
  }
  return { ok: true, stored: results.filter((r) => r.stored).length, exceptions: Array.from(new Set(results.flatMap((r) => r.exceptions))) };
});

export const GET = api<Ctx>(async (_req, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const trip = await one<TripRow>("SELECT * FROM trips WHERE id = $1", [id]);
  if (!trip) throw notFound("Trip not found");
  const isDriver = trip.driver_user_id === user.id;
  const isParty = await one("SELECT 1 FROM bookings WHERE trip_id = $1 AND (sponsor_user_id = $2 OR traveller_user_id = $2) LIMIT 1", [id, user.id]);
  if (!isDriver && !isParty && !user.roles.includes("admin") && !user.roles.includes("safety_desk")) throw forbidden();
  const points = await many(
    "SELECT lat, lng, speed_kmh, accuracy_m, recorded_at FROM trip_telemetry WHERE trip_id = $1 ORDER BY recorded_at DESC LIMIT 120",
    [id]
  );
  return { points: points.reverse() };
});

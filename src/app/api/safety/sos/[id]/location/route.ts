import { z } from "zod";
import { api, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { pushSosLocationPoint } from "@/lib/safety";

type Ctx = { params: Promise<{ id: string }> };

const point = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0).optional(),
  speed: z.number().min(0).optional(),
  ts: z.string().optional(),
});

/** POST /api/safety/sos/:id/location - push one GPS point or a batch. */
export const POST = api<Ctx>(async (req, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const body = await readJson(req);
  const rawPoints = Array.isArray(body.points) ? body.points : [body];
  let stored = 0;
  for (const raw of rawPoints.slice(0, 30)) {
    const p = point.parse(raw);
    await pushSosLocationPoint(user, id, p);
    stored++;
  }
  return { ok: true, stored };
});

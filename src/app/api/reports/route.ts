import { z } from "zod";
import { api, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { many, query } from "@/lib/db";

const schema = z.object({
  tripId: z.string().uuid().optional().nullable(),
  bookingId: z.string().uuid().optional().nullable(),
  kind: z.enum(["general", "safety", "conduct", "fare", "lost_item", "payment", "driver_support", "passenger_support"]).default("general"),
  subject: z.string().min(3).max(140),
  description: z.string().min(5).max(4000),
  attachmentUrl: z.string().max(600).optional(),
});

/** POST /api/reports - structured report or support case, with optional photo attachment URL. */
export const POST = api(async (req) => {
  const user = await requireUser();
  const input = schema.parse(await readJson(req));
  const res = await query(
    "INSERT INTO support_cases (user_id, trip_id, booking_id, kind, subject, description, attachment_url) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *",
    [user.id, input.tripId ?? null, input.bookingId ?? null, input.kind, input.subject, input.description, input.attachmentUrl ?? null]
  );
  return { case: res.rows[0], message: "Report received. Support will follow up in the app." };
});

export const GET = api(async () => {
  const user = await requireUser();
  const cases = await many("SELECT * FROM support_cases WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50", [user.id]);
  return { cases };
});

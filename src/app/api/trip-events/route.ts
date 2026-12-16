import { api, badRequest, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { many } from "@/lib/db";
import { driverTripAction, recordRouteException } from "@/lib/trips";

const DRIVER_ACTIONS = ["arriving", "arrived", "start", "complete", "driver_cancel", "vehicle_failure"] as const;

/**
 * POST /api/trip-events
 * Driver lifecycle actions (arriving, arrived, start, complete, driver_cancel, vehicle_failure)
 * or in-trip reports from passengers/drivers.
 */
export const POST = api(async (req) => {
  const user = await requireUser();
  const body = await readJson(req);
  const tripId = String(body.tripId || "");
  const action = String(body.action || "");
  if (!tripId) throw badRequest("tripId is required");

  if ((DRIVER_ACTIONS as readonly string[]).includes(action)) {
    return driverTripAction(user, tripId, action as (typeof DRIVER_ACTIONS)[number], body.payload && typeof body.payload === "object" ? (body.payload as Record<string, unknown>) : {});
  }
  if (action === "report") {
    const exception = await recordRouteException(user, tripId, {
      type: String(body.type || "other"),
      severity: (body.severity as "low" | "medium" | "high") || "medium",
      details: { note: typeof body.note === "string" ? body.note.slice(0, 1000) : "" },
    });
    return { exception, message: "Report sent to the safety desk" };
  }
  throw badRequest("Unknown trip action");
});

export const GET = api(async (req) => {
  await requireUser();
  const tripId = new URL(req.url).searchParams.get("tripId");
  if (!tripId) throw badRequest("tripId is required");
  const events = await many("SELECT id, trip_id, booking_id, type, actor_role, payload, created_at FROM trip_events WHERE trip_id = $1 ORDER BY id DESC LIMIT 100", [tripId]);
  return { events };
});

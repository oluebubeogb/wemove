import { redirect } from "next/navigation";
import { getAuthUser } from "@/lib/auth";
import { many, query, one } from "@/lib/db";
import { pingSmartSos } from "@/lib/smart-sos";
import { userHasPermission } from "@/lib/auth";
import { ShieldAlert } from "lucide-react";
import SafetyClient from "@/components/SafetyClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Safety desk" };

export default async function SafetyPage() {
  const user = await getAuthUser();
  if (!user) redirect("/login");
  const allowed = await userHasPermission(user, "safety");
  if (!allowed) {
    return (
      <div className="card p-8 text-center">
        <h1 className="flex items-center justify-center gap-2 text-xl font-bold"><ShieldAlert className="h-5 w-5 text-brand" /> Safety desk access required</h1>
      </div>
    );
  }

  const sos = await pingSmartSos();
  const [incidents, exceptions, cases, activeTrips, stats] = await Promise.all([
    many<{ id: string; trip_id: string | null; trip_ref: string | null; user_id: string; user_name: string; role: string; smart_sos_session_id: string | null; external_ref: string | null; status: string; started_at: string; ended_at: string | null; ended_by: string | null; last_location: { lat: number; lng: number; accuracy?: number; ts?: string } | null; livekit_room: string | null; metadata: Record<string, unknown>; location_count: string; user_phone: string | null; vehicle_plate: string | null; driver_name: string | null }>(
      `SELECT si.*, u.full_name AS user_name, u.phone AS user_phone, t.ref AS trip_ref, v.plate AS vehicle_plate,
              (SELECT u2.full_name FROM users u2 WHERE u2.id = t.driver_user_id) AS driver_name,
              (SELECT COUNT(*) FROM safety_locations sl WHERE sl.incident_id = si.id) AS location_count
       FROM safety_incidents si JOIN users u ON u.id = si.user_id
       LEFT JOIN trips t ON t.id = si.trip_id LEFT JOIN vehicles v ON v.id = t.vehicle_id
       ORDER BY (si.status IN ('active','active_local','starting')) DESC, si.started_at DESC LIMIT 30`
    ),
    many<{ id: string; trip_id: string; trip_ref: string | null; type: string; severity: string; details: Record<string, unknown>; status: string; created_at: string; driver_name: string | null }>(
      `SELECT re.*, t.ref AS trip_ref, u.full_name AS driver_name FROM route_exceptions re
       LEFT JOIN trips t ON t.id = re.trip_id LEFT JOIN users u ON u.id = t.driver_user_id
       ORDER BY (re.status IN ('open','reviewing')) DESC, re.created_at DESC LIMIT 40`
    ),
    many<{ id: string; kind: string; subject: string; description: string; status: string; created_at: string; user_name: string; username: string; trip_ref: string | null; resolution: string | null }>(
      `SELECT sc.*, u.full_name AS user_name, u.username, t.ref AS trip_ref FROM support_cases sc JOIN users u ON u.id = sc.user_id
       LEFT JOIN trips t ON t.id = sc.trip_id ORDER BY (sc.status IN ('open','in_review')) DESC, sc.created_at DESC LIMIT 40`
    ),
    many<{ id: string; ref: string; status: string; driver_name: string | null; last_telemetry_at: string | null; last_speed: number | null; passengers: string }>(
      `SELECT t.id, t.ref, t.status, u.full_name AS driver_name,
              (SELECT max(recorded_at) FROM trip_telemetry tt WHERE tt.trip_id = t.id) AS last_telemetry_at,
              (SELECT speed_kmh FROM trip_telemetry tt WHERE tt.trip_id = t.id ORDER BY recorded_at DESC LIMIT 1) AS last_speed,
              (SELECT string_agg(DISTINCT bu.full_name, ', ') FROM bookings b JOIN users bu ON bu.id = b.sponsor_user_id WHERE b.trip_id = t.id AND b.status NOT IN ('cancelled','payment_failed','expired')) AS passengers
       FROM trips t LEFT JOIN users u ON u.id = t.driver_user_id
       WHERE t.status IN ('assigned','driver_arriving','arrived','boarding_verified','in_progress')
       ORDER BY t.created_at DESC LIMIT 20`
    ),
    one<{ active_incidents: string; open_exceptions: string; open_cases: string; total_trips: string }>(
      `SELECT (SELECT COUNT(*) FROM safety_incidents WHERE status IN ('active','active_local','starting')) AS active_incidents,
              (SELECT COUNT(*) FROM route_exceptions WHERE status IN ('open','reviewing')) AS open_exceptions,
              (SELECT COUNT(*) FROM support_cases WHERE status IN ('open','in_review')) AS open_cases,
              (SELECT COUNT(*) FROM trips WHERE status IN ('settled','completed')) AS total_trips`
    ),
  ]);
  void query;

  return (
    <SafetyClient
      operator={{ id: user.id, name: user.fullName }}
      sosStatus={sos}
      incidents={incidents}
      exceptions={exceptions}
      cases={cases}
      activeTrips={activeTrips}
      stats={{ activeIncidents: Number(stats?.active_incidents || 0), openExceptions: Number(stats?.open_exceptions || 0), openCases: Number(stats?.open_cases || 0), totalTrips: Number(stats?.total_trips || 0) }}
    />
  );
}

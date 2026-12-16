import { redirect } from "next/navigation";
import Link from "next/link";
import { getAuthUser } from "@/lib/auth";
import { many } from "@/lib/db";
import { formatNaira } from "@/lib/money";
import TripLive from "@/components/TripLive";
import { Badge, Card, Empty, statusTone } from "@/components/ui";
import { stateLabel } from "@/lib/trip-state";
import { History } from "lucide-react";

export const dynamic = "force-dynamic";
export const metadata = { title: "My trips" };

type Row = {
  id: string; ref: string; booking_status: string; category: string; created_at: string; total_minor: number; payable_minor: number;
  origin: { label?: string }; destination: { label?: string }; is_guest: boolean; guest_name: string | null; cancelled_reason: string | null;
  trip_id: string | null; trip_status: string | null; cancelled_at?: string;
};

export default async function TripsPage() {
  const user = await getAuthUser();
  if (!user) redirect("/login");
  const rows = await many<Row>(
    `SELECT b.id, b.ref, b.status AS booking_status, b.category, b.created_at, b.total_minor, b.payable_minor, b.origin, b.destination,
            b.is_guest, b.guest_name, b.cancelled_reason, b.trip_id, t.status AS trip_status
     FROM bookings b LEFT JOIN trips t ON t.id = b.trip_id
     WHERE b.sponsor_user_id = $1 OR b.traveller_user_id = $1
     ORDER BY b.created_at DESC LIMIT 40`,
    [user.id]
  );

  const live = rows.filter((r) => r.trip_id && r.trip_status && ["searching", "assigned", "driver_arriving", "arrived", "boarding_verified", "in_progress"].includes(r.trip_status));
  const completed = rows.filter((r) => r.trip_id && ["completed", "settled"].includes(r.booking_status));
  const closed = rows.filter((r) => ["cancelled", "payment_failed", "no_driver", "expired"].includes(r.booking_status) || (r.booking_status === "quoted" && !r.trip_id));

  // Keep one live card per trip.
  const liveTrips = new Map<string, Row>();
  for (const r of live) if (r.trip_id && !liveTrips.has(r.trip_id)) liveTrips.set(r.trip_id, r);
  const completedTrips = new Map<string, Row>();
  for (const r of completed) if (r.trip_id && !completedTrips.has(r.trip_id)) completedTrips.set(r.trip_id, r);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">My trips</h1>
        <p className="muted mt-1">Live journeys, boarding passes, receipts, reviews and cancellations.</p>
      </div>

      {liveTrips.size > 0 ? (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Live &amp; upcoming</h2>
          {[...liveTrips.values()].map((r) => <TripLive key={r.trip_id as string} tripId={r.trip_id as string} bookingId={r.id} mode="passenger" />)}
        </section>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Completed trips</h2>
        {completedTrips.size === 0 ? (
          <Empty icon={<History className="h-5 w-5" />} title="No completed trips yet" hint="Book your first EV ride from the Book a ride page." />
        ) : (
          [...completedTrips.values()].map((r) => <TripLive key={`c-${r.trip_id}`} tripId={r.trip_id as string} bookingId={r.id} mode="passenger" />)
        )}
      </section>

      {closed.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Cancelled &amp; closed</h2>
          <Card className="divide-y divide-slate-100">
            {closed.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-800">
                    <span>{r.ref}</span>
                    <Badge tone="brand">{r.category}</Badge>
                    <Badge tone={statusTone(r.booking_status)}>{stateLabel(r.booking_status)}</Badge>
                    {r.trip_status && r.trip_status !== r.booking_status ? <Badge>{stateLabel(r.trip_status)}</Badge> : null}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">{r.origin?.label || "Pickup"} → {r.destination?.label || "Drop-off"} · {new Date(r.created_at).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</div>
                  {r.cancelled_reason ? <div className="mt-0.5 text-xs text-slate-400">{r.cancelled_reason}</div> : null}
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-sm text-slate-600">{formatNaira(r.total_minor)}</span>
                  <Link href="/app" className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">Book again</Link>
                </div>
              </div>
            ))}
          </Card>
        </section>
      ) : null}
    </div>
  );
}

import { redirect } from "next/navigation";
import { getAuthUser } from "@/lib/auth";
import { many, query, one } from "@/lib/db";
import { getBalanceByCode } from "@/lib/ledger";
import { PILOT_STATE, paymentsConfig } from "@/lib/config";
import { listCorridors, listGeofences } from "@/lib/policy";
import { PILOT_PLACES } from "@/lib/address";
import { formatNaira } from "@/lib/money";
import BookClient from "@/components/BookClient";
import TripLive from "@/components/TripLive";
import { Badge } from "@/components/ui";
import { Car, Wallet } from "lucide-react";
import type { ProgrammeRow } from "@/lib/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "Book a ride" };

export default async function AppHome() {
  const user = await getAuthUser();
  if (!user) redirect("/login");

  const [wallet, carbonRow, corridors, fences, programmes, groups, active] = await Promise.all([
    getBalanceByCode({ query }, `wallet:${user.id}`),
    one<{ balance_minor: string }>("SELECT balance_minor FROM carbon_balances WHERE user_id = $1", [user.id]),
    listCorridors(),
    listGeofences(),
    many<ProgrammeRow>(
      `SELECT * FROM programmes
       WHERE active = TRUE AND type = 'passenger_subsidy' AND jurisdiction = $1
         AND starts_at <= NOW() AND (ends_at IS NULL OR ends_at >= NOW())
         AND budget_minor - reserved_minor - spent_minor > 0
       ORDER BY name`,
      [PILOT_STATE]
    ),
    many<{ id: string; name: string; balance_minor: string }>(
      `SELECT g.id, g.name, g.balance_minor FROM groups g JOIN group_members gm ON gm.group_id = g.id
       WHERE gm.user_id = $1 AND gm.status = 'active' AND g.type <> 'private_circle' AND g.active = TRUE`,
      [user.id]
    ),
    many<{ trip_id: string; booking_id: string; status: string; category: string; destination_label: string | null }>(
      `SELECT DISTINCT ON (t.id) t.id AS trip_id, b.id AS booking_id, t.status, t.category, b.destination->>'label' AS destination_label
       FROM bookings b JOIN trips t ON t.id = b.trip_id
       WHERE (b.sponsor_user_id = $1 OR b.traveller_user_id = $1)
         AND b.status NOT IN ('cancelled','payment_failed','expired')
         AND t.status IN ('searching','assigned','driver_arriving','arrived','boarding_verified','in_progress')
       ORDER BY t.id, b.created_at LIMIT 5`,
      [user.id]
    ),
  ]);

  const serviceAreas = fences.filter((f) => f.class === "service_area").map((f) => f.polygon);

  // Only groups this user actually belongs to are offered as employer budgets; membership check stays authoritative server-side.
  const groupsFiltered = groups.filter(Boolean);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight"><Car className="h-6 w-6 text-brand" /> Hello, {user.fullName.split(" ")[0]}</h1>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5"><Wallet className="h-3.5 w-3.5 text-brand" /> Wallet <b>{formatNaira(wallet.balanceMinor)}</b></span>
          <span className="rounded-full border border-slate-200 bg-white px-3 py-1.5">Carbon Credits <b>{formatNaira(Number(carbonRow?.balance_minor || 0))}</b></span>
        </div>
      </div>

      {active.length > 0 ? (
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight">Active journeys</h2>
            <Badge tone="amber">{active.length} live</Badge>
          </div>
          {active.map((a) => <TripLive key={`${a.trip_id}-${a.booking_id}`} tripId={a.trip_id} bookingId={a.booking_id} mode="passenger" />)}
        </section>
      ) : null}

      <BookClient
        corridors={corridors.map((c) => ({ code: c.code, name: c.name }))}
        programmes={programmes.map((p) => ({
          id: p.id,
          name: p.name,
          sponsor: p.sponsor,
          perRideMinor: Number((p.rules as { per_ride_minor?: number }).per_ride_minor ?? 50000),
        }))}
        groups={groupsFiltered.map((g) => ({ id: g.id, name: g.name, balanceMinor: Number(g.balance_minor) }))}
        walletMinor={wallet.balanceMinor}
        carbonMinor={Number(carbonRow?.balance_minor || 0)}
        places={PILOT_PLACES.map((p) => ({ label: p.label, address: p.address, lat: p.lat, lng: p.lng, source: p.source }))}
        serviceAreas={serviceAreas}
        paymentsMock={paymentsConfig().provider === "mock" || !["paystack", "flutterwave", "monnify"].includes(paymentsConfig().provider)}
        gender={user.gender}
      />
    </div>
  );
}

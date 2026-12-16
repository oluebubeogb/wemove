"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, BadgeCheck, Car, CheckCircle2, Coins, MapPin, Navigation, Power, Route, ShieldCheck, Star, Wallet } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Select, Spinner, Stat, statusTone } from "./ui";
import TripLive from "./TripLive";
import { formatNaira } from "@/lib/money";

type Corridor = { id: string; code: string; name: string; lat: number; lng: number };
type RequestRow = { id: string; ref: string; category: string; corridor_code: string | null; corridor_name: string | null; seats_used: number; distance_km: string; duration_min: number; scheduled_departure_at: string | null; origin_label: string | null; origin_address: string | null; destination_label: string | null; destination_address: string | null; women_connect: boolean; driver_gross_minor: string | null };
type Bonus = { id: string; title: string; description: string; eligible_area: string | null; starts_at: string; ends_at: string; ride_count: number; value_minor: number; cap_minor: number; funding_source: string; verification_rule: string; claimed: boolean };

type Props = {
  profile: { licence_number: string | null; licence_expiry: string | null; status: string; guarantor_name: string | null; guarantor_phone: string | null; guarantor_consented: boolean; orientation_completed: boolean; rating: string; completed_trips: number } | null;
  availability: { available: boolean; corridor_id: string | null; radius_km: string; lat: number | null; lng: number | null } | null;
  vehicle: { id: string; plate: string; make: string; model: string; colour: string; capacity: number; inspection_expires_at: string | null; status: string; public_identifier: string; owner_name: string } | null;
  staleVehicle: { plate: string; inspection_expires_at: string | null; status: string } | null;
  corridors: Corridor[];
  requests: RequestRow[];
  activeTripId: string | null;
  eligible: boolean;
  approved: boolean;
  isFemale: boolean;
  earnings: { payableMinor: number; completedTrips: number; rating: string; trips: Array<{ tripId: string; ref: string; bookingRef: string; category: string; completedAt: string; corridor: string | null; grossMinor: number; platformFeeMinor: number; taxesMinor: number; netMinor: number }> };
  bonuses: Bonus[];
  payouts: Array<{ id: string; amount_minor: string; created_at: string; provider_ref: string | null }>;
};

export default function DriverClient(props: Props) {
  const router = useRouter();
  const [available, setAvailable] = useState(props.availability?.available ?? false);
  const [corridorId, setCorridorId] = useState(props.availability?.corridor_id || props.corridors[0]?.id || "");
  const [radius, setRadius] = useState(Number(props.availability?.radius_km || 15));
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [form, setForm] = useState({
    licenceNumber: props.profile?.licence_number || "",
    licenceExpiry: props.profile?.licence_expiry ? String(props.profile.licence_expiry).slice(0, 10) : "",
    guarantorName: props.profile?.guarantor_name || "",
    guarantorPhone: props.profile?.guarantor_phone || "",
    guarantorConsented: props.profile?.guarantor_consented || false,
    orientationCompleted: props.profile?.orientation_completed || false,
  });

  async function call(url: string, body: Record<string, unknown>, okMsg?: string) {
    setBusy(url); setError(""); setMessage("");
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || d.message || "Request failed");
      setMessage(d.message || okMsg || "Saved");
      router.refresh();
      return d;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy("");
    }
  }

  async function toggleAvailable() {
    const next = !available;
    const c = props.corridors.find((x) => x.id === corridorId) || props.corridors[0];
    const d = await call("/api/driver/status", { available: next, corridorId: corridorId || null, radiusKm: radius, lat: c?.lat, lng: c?.lng }, next ? "You are online. Trip requests will appear here." : "You are offline.");
    if (d) setAvailable(next);
  }

  async function onboard(e: React.FormEvent) {
    e.preventDefault();
    await call("/api/driver/onboard", form, "Driver application submitted for review.");
  }

  async function accept(id: string) {
    const d = await call(`/api/driver/requests/${id}/accept`, {}, "Request accepted. Head to the pickup point.");
    if (d) router.refresh();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Driver</h1>
          <p className="muted mt-1">EV-only. Publish your corridor, accept same-route or on-demand trips, verify boarding and track earnings.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge tone={statusTone(props.profile?.status || "pending")}>Profile: {props.profile?.status || "not started"}</Badge>
          {props.vehicle ? <Badge tone="green"><BadgeCheck className="h-3 w-3" /> EV {props.vehicle.plate}</Badge> : props.staleVehicle ? <Badge tone="red">Inspection expired · {props.staleVehicle.plate}</Badge> : <Badge tone="amber">No EV assigned</Badge>}
        </div>
      </div>

      {error ? <Alert tone="error">{error}</Alert> : null}
      {message ? <Alert tone="success">{message}</Alert> : null}

      {props.activeTripId ? (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Active trip</h2>
          <TripLive tripId={props.activeTripId} mode="driver" />
        </section>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader title="Availability & corridor" subtitle="Declare where you want to drive. Dispatch matches by corridor direction and overlap." />
          <div className="space-y-3 p-5">
            <div className="flex items-center justify-between rounded-xl bg-slate-50 p-3">
              <div>
                <div className="text-sm font-semibold">{available ? "Online" : "Offline"}</div>
                <div className="text-xs text-slate-500">{available ? "Visible to dispatch and open requests" : "Not receiving requests"}</div>
              </div>
              <Button variant={available ? "secondary" : "primary"} size="sm" onClick={toggleAvailable} disabled={busy !== "" || !props.approved || !!props.activeTripId || !props.vehicle}>
                {busy.includes("/status") ? <Spinner /> : <Power className="h-3.5 w-3.5" />} {available ? "Go offline" : "Go online"}
              </Button>
            </div>
            {!props.approved ? <p className="text-[11px] text-amber-700">You can go online after admin approval of your driver profile.</p> : null}
            {props.approved && !props.vehicle ? <p className="text-[11px] text-amber-700">Assign an EV with a valid inspection to you from the Fleet page before going online.</p> : null}
            <Field label="Corridor">
              <Select value={corridorId} onChange={(e) => setCorridorId(e.target.value)}>
                {props.corridors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <Field label={`Pickup radius: ${radius} km`}>
              <input type="range" min={3} max={40} value={radius} onChange={(e) => setRadius(Number(e.target.value))} className="w-full accent-brand" />
            </Field>
            {props.vehicle ? (
              <div className="rounded-xl border border-slate-200 p-3 text-xs text-slate-600">
                <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900"><Car className="h-4 w-4" /> {props.vehicle.make} {props.vehicle.model} · {props.vehicle.plate}</div>
                <div className="mt-1">{props.vehicle.colour} · {props.vehicle.capacity} seats · Code <span className="font-mono">{props.vehicle.public_identifier}</span></div>
                <div className="mt-1">Inspection valid until {new Date(props.vehicle.inspection_expires_at as string).toLocaleDateString()}</div>
                <div className="mt-1 text-slate-400">Owner: {props.vehicle.owner_name}</div>
              </div>
            ) : props.staleVehicle ? (
              <Alert tone="warning">Your assigned vehicle {props.staleVehicle.plate} has no valid inspection. New assignments and trips are blocked until an approved inspection is recorded. <Link href="/fleet" className="font-semibold underline">Open Fleet</Link></Alert>
            ) : (
              <Alert tone="info">No EV is assigned to you yet. If you own one, enable Fleet capability from your <Link href="/app/profile" className="font-semibold underline">profile</Link> and register it.</Alert>
            )}
          </div>
        </Card>

        <div className="space-y-5 lg:col-span-2">
          <div className="grid gap-4 sm:grid-cols-3">
            <Stat label="Driver payable" value={formatNaira(props.earnings.payableMinor)} hint="Cleared balance for payout" tone="brand" icon={<Wallet className="h-5 w-5" />} />
            <Stat label="Completed trips" value={props.earnings.completedTrips} hint="Lifetime" icon={<Route className="h-5 w-5" />} />
            <Stat label="Rating" value={Number(props.earnings.rating).toFixed(2)} hint="Post-trip reviews" tone="amber" icon={<Star className="h-5 w-5" />} />
          </div>

          <Card>
            <CardHeader title="Open trip requests" subtitle={props.eligible ? "Accept a request or wait for auto-assignment on your corridor." : "Requests appear when your profile is approved and an inspected EV is assigned to you."} />
            <div className="space-y-3 p-5">
              {!props.eligible ? (
                <div className="rounded-xl border border-dashed border-slate-200 p-5 text-sm text-slate-500">
                  {props.activeTripId ? "Finish your active trip to receive new requests." : !props.approved ? "Your driver profile must be approved first." : "A valid EV inspection is required before accepting requests."}
                </div>
              ) : props.requests.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-sm text-slate-500">No open requests right now. Stay online on your corridor. Go online to receive auto-assigned trips.</div>
              ) : (
                props.requests.map((r) => (
                  <div key={r.id} className="rounded-xl border border-slate-200 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                          {r.category} <Badge tone="brand">{r.category}</Badge>
                          {r.corridor_code ? <Badge>Corridor {r.corridor_code}</Badge> : null}
                          {r.women_connect ? <Badge tone="purple">Women Connect</Badge> : null}
                        </div>
                        <div className="mt-1 flex items-start gap-1.5 text-sm text-slate-700"><MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" /><span>{r.origin_label || "Pickup"} <span className="text-xs text-slate-400">· {r.origin_address}</span></span></div>
                        <div className="mt-0.5 flex items-start gap-1.5 text-sm text-slate-700"><MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" /><span>{r.destination_label || "Drop-off"} <span className="text-xs text-slate-400">· {r.destination_address}</span></span></div>
                        <div className="mt-1.5 text-xs text-slate-500">{Number(r.distance_km).toFixed(1)} km · ~{r.duration_min} min · {r.seats_used} seat{r.seats_used === 1 ? "" : "s"} · {r.scheduled_departure_at ? new Date(r.scheduled_departure_at).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "Now"}</div>
                      </div>
                      <div className="text-right">
                        <div className="text-xs text-slate-500">Your fare share</div>
                        <div className="text-lg font-bold text-slate-900">{formatNaira(Number(r.driver_gross_minor || 0))}</div>
                        <Button size="sm" className="mt-2" onClick={() => accept(r.id)} disabled={busy !== ""}>{busy.includes(r.id) ? <Spinner /> : <Navigation className="h-3.5 w-3.5" />} Accept</Button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>

      {!props.approved ? (
        <Card>
          <CardHeader title={props.profile ? "Driver application" : "Driver onboarding"} subtitle="Identity, licence, consented guarantor and orientation. Admin review is required before your first trip." />
          <form onSubmit={onboard} className="grid gap-4 p-5 sm:grid-cols-2">
            <Field label="Driver licence number"><Input value={form.licenceNumber} onChange={(e) => setForm({ ...form, licenceNumber: e.target.value })} required placeholder="LAG-DL-123456" /></Field>
            <Field label="Licence expiry"><Input type="date" value={form.licenceExpiry} onChange={(e) => setForm({ ...form, licenceExpiry: e.target.value })} /></Field>
            <Field label="Guarantor name"><Input value={form.guarantorName} onChange={(e) => setForm({ ...form, guarantorName: e.target.value })} required placeholder="Full name" /></Field>
            <Field label="Guarantor phone"><Input value={form.guarantorPhone} onChange={(e) => setForm({ ...form, guarantorPhone: e.target.value })} required placeholder="+234..." /></Field>
            <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 p-3 text-sm sm:col-span-2">
              <input type="checkbox" className="mt-1" checked={form.guarantorConsented} onChange={(e) => setForm({ ...form, guarantorConsented: e.target.checked })} required />
              <span>My guarantor consents to WeMove contacting them to confirm my identity. <span className="text-slate-500">(Required)</span></span>
            </label>
            <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 p-3 text-sm sm:col-span-2">
              <input type="checkbox" className="mt-1" checked={form.orientationCompleted} onChange={(e) => setForm({ ...form, orientationCompleted: e.target.checked })} />
              <span>I completed driver orientation: customer conduct, defensive driving, pooling, privacy, emergency response, cashless payment and fatigue.</span>
            </label>
            <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={busy !== ""}>{busy.includes("/onboard") ? <Spinner /> : <ShieldCheck className="h-4 w-4" />} Submit for review</Button>
              {props.profile ? <span className="text-xs text-slate-500">Current status: <b className="capitalize">{props.profile.status}</b></span> : null}
            </div>
          </form>
        </Card>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Earnings & statements" subtitle="Gross, platform fee, taxes and net per completed trip." />
          {props.earnings.trips.length === 0 ? <div className="p-5 text-sm text-slate-400">No completed trips yet.</div> : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500">
                  <tr><th className="px-5 py-2">Trip</th><th className="px-5 py-2">Date</th><th className="px-5 py-2 text-right">Gross</th><th className="px-5 py-2 text-right">Platform fee</th><th className="px-5 py-2 text-right">Govt levies</th><th className="px-5 py-2 text-right">Net</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {props.earnings.trips.map((t) => (
                    <tr key={t.tripId}>
                      <td className="px-5 py-2.5 font-medium">{t.ref} <span className="text-xs text-slate-400">{t.category}</span></td>
                      <td className="whitespace-nowrap px-5 py-2.5 text-xs text-slate-500">{t.completedAt ? new Date(t.completedAt).toLocaleDateString("en-NG", { day: "numeric", month: "short" }) : "—"}</td>
                      <td className="whitespace-nowrap px-5 py-2.5 text-right">{formatNaira(t.grossMinor)}</td>
                      <td className="whitespace-nowrap px-5 py-2.5 text-right text-slate-500">{formatNaira(t.platformFeeMinor)}</td>
                      <td className="whitespace-nowrap px-5 py-2.5 text-right text-slate-500">{formatNaira(t.taxesMinor)}</td>
                      <td className="whitespace-nowrap px-5 py-2.5 text-right font-semibold">{formatNaira(t.netMinor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {props.payouts.length > 0 ? (
            <div className="border-t border-slate-100 p-4 text-xs text-slate-500">
              Recent payouts: {props.payouts.map((p) => `${formatNaira(Number(p.amount_minor))} (${new Date(p.created_at).toLocaleDateString()})`).join(" · ")}
            </div>
          ) : null}
        </Card>

        <Card>
          <CardHeader title="Bonuses & rewards" subtitle="Published before opt-in. Never rewarded for speed or unsafe hours." />
          <div className="space-y-3 p-5">
            {props.bonuses.length === 0 ? <div className="text-sm text-slate-400">No active bonuses on your corridors.</div> : null}
            {props.bonuses.map((b) => (
              <div key={b.id} className="rounded-xl border border-slate-200 p-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900"><Coins className="h-4 w-4 text-amber-500" /> {b.title} {b.claimed ? <Badge tone="green"><CheckCircle2 className="h-3 w-3" /> earned</Badge> : null}</div>
                    <p className="mt-1 text-xs text-slate-600">{b.description}</p>
                  </div>
                  <div className="text-right text-sm font-bold text-slate-900">{formatNaira(b.value_minor)}</div>
                </div>
                <div className="mt-2 grid gap-1 text-[11px] text-slate-500 sm:grid-cols-2">
                  <span>Area: {b.eligible_area || "All corridors"}</span>
                  <span>Trips needed: {b.ride_count}</span>
                  <span>Ends: {new Date(b.ends_at).toLocaleDateString()}</span>
                  <span>Funding: {b.funding_source}</span>
                  <span className="sm:col-span-2">Verification: {b.verification_rule} · Cap {formatNaira(b.cap_minor)}</span>
                </div>
              </div>
            ))}
            <Alert tone="info" className="text-xs"><AlertTriangle className="mr-1 inline h-3.5 w-3.5" /> Safety first: take rest breaks. Bonuses never depend on speeding or long unsafe hours.</Alert>
          </div>
        </Card>
      </div>
    </div>
  );
}

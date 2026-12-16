"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  AlertTriangle, BadgeCheck, Car, CheckCircle2, ChevronDown, ChevronUp, Flag, MapPin, MessageCircle, Navigation, Play, Send, ShieldCheck, Square, Star, XCircle,
} from "lucide-react";
import { Alert, Badge, Button, Field, Input, Select, Spinner, Textarea, statusTone } from "./ui";
import MapView from "./MapView";
import SosPanel from "./SosPanel";
import { stateLabel } from "@/lib/trip-state";
import { formatNaira } from "@/lib/money";
import type { FareBreakdown } from "@/lib/fare";

type Place = { lat: number; lng: number; label?: string; address?: string };

type BookingT = {
  id: string;
  ref: string;
  status: string;
  seats: number;
  sponsor_user_id: string;
  is_guest?: boolean;
  guest_name?: string | null;
  guest_access_token?: string | null;
  origin: Place;
  destination: Place;
  departure_at: string;
  payment_method: string;
  total_minor: number;
  carbon_applied_minor: number;
  payable_minor: number;
  women_connect: boolean;
  boarding_pin?: string;
  qrCode?: string;
  qrSeconds?: number;
  fare_breakdown: FareBreakdown;
  notes?: string | null;
};

type TripT = {
  id: string;
  ref: string;
  category: string;
  status: string;
  corridor_code: string | null;
  driver_user_id: string | null;
  vehicle_id: string | null;
  seats_total: number;
  seats_used: number;
  manifest: Array<{ bookingId: string; type: string; lat: number; lng: number; label?: string; partySize: number; status: string; seq: number }>;
  route_path: [number, number][];
  distance_km: number | string;
  duration_min: number;
  scheduled_departure_at: string | null;
  started_at: string | null;
  completed_at: string | null;
};

type TripResponse = {
  trip: TripT;
  bookings: BookingT[];
  events: Array<{ id: number; type: string; actor_role: string | null; payload: Record<string, unknown>; created_at: string }>;
  driver: { id: string; full_name: string; phone: string | null; rating: string | null; completed_trips?: number } | null;
  vehicle: { make: string; model: string; colour: string; plate: string; public_identifier: string; is_ev: boolean; capacity: number } | null;
  latestLocation: { lat: number; lng: number; speed_kmh: number | null; recorded_at: string } | null;
  exceptions: Array<{ id: string; type: string; severity: string; status: string; created_at: string }>;
  activeSos: { id: string; status: string; smart_sos_session_id: string | null; livekit_room: string | null; started_at: string; last_location?: { lat: number; lng: number; accuracy?: number | null } | null } | null;
  isDriver: boolean;
};

const TERMINAL = ["settled", "completed", "cancelled", "no_driver", "payment_failed", "expired", "driver_cancelled", "vehicle_failure"];
const ACTIVE_FOR_SOS = ["searching", "assigned", "driver_arriving", "arrived", "boarding_verified", "in_progress"];
const REVIEW_TAGS = ["Safe driving", "Clean EV", "On time", "Great communication", "Comfortable", "Careful with sharing"];

function fmtTime(iso?: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function PointAlongRoute(route: [number, number][], fraction: number): { lat: number; lng: number } | null {
  if (!route || route.length === 0) return null;
  if (route.length === 1) return { lng: route[0][0], lat: route[0][1] };
  const f = Math.max(0, Math.min(1, fraction));
  const seg = f * (route.length - 1);
  const i = Math.min(route.length - 2, Math.floor(seg));
  const t = seg - i;
  return { lng: route[i][0] + (route[i + 1][0] - route[i][0]) * t, lat: route[i][1] + (route[i + 1][1] - route[i][1]) * t };
}

export default function TripLive({ tripId, mode, bookingId, onChanged }: { tripId: string; mode: "passenger" | "driver"; bookingId?: string; onChanged?: () => void }) {
  const [data, setData] = useState<TripResponse | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [actError, setActError] = useState("");
  const [pin, setPin] = useState("");
  const [qrImage, setQrImage] = useState("");
  const [chatOpen, setChatOpen] = useState(false);
  const [chat, setChat] = useState<Array<{ id: string; alias: string; body: string; created_at: string; mine: boolean }>>([]);
  const [chatText, setChatText] = useState("");
  const [reportOpen, setReportOpen] = useState(false);
  const [reportKind, setReportKind] = useState("general");
  const [reportText, setReportText] = useState("");
  const [rating, setRating] = useState(0);
  const [tags, setTags] = useState<string[]>([]);
  const [comment, setComment] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [failureConfirm, setFailureConfirm] = useState(false);
  const [useDeviceGps, setUseDeviceGps] = useState(false);
  const [geoNote, setGeoNote] = useState("");
  const [expanded, setExpanded] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/trips/${tripId}`, { cache: "no-store" });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Could not load trip");
      setData(d);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [tripId]);

  useEffect(() => {
    void load();
  }, [load]);

  const status = data?.trip.status || "";
  useEffect(() => {
    if (!data || TERMINAL.includes(status)) return;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [data, status, load]);

  const booking = useMemo(() => {
    if (!data) return null;
    if (bookingId) return data.bookings.find((b) => b.id === bookingId) || data.bookings[0] || null;
    return data.bookings[0] || null;
  }, [data, bookingId]);

  // Rotating QR credential for the boarding party.
  useEffect(() => {
    if (!booking?.qrCode || mode === "driver") {
      setQrImage("");
      return;
    }
    QRCode.toDataURL(booking.qrCode, { margin: 1, width: 168, color: { dark: "#0f172a", light: "#ffffff" } })
      .then(setQrImage)
      .catch(() => setQrImage(""));
  }, [booking?.qrCode, booking?.id, mode]);

  async function post(url: string, body: Record<string, unknown>, okMessage?: string, after?: () => void): Promise<boolean> {
    setBusy(url);
    setActError("");
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || d.message || "Request failed");
      if (okMessage || d.message) setMessage(d.message || okMessage || "");
      await load();
      after?.();
      onChanged?.();
      return true;
    } catch (e) {
      setActError((e as Error).message);
      return false;
    } finally {
      setBusy("");
    }
  }

  // Chat loading while open.
  const loadChat = useCallback(async () => {
    try {
      const res = await fetch(`/api/trips/${tripId}/chat`, { cache: "no-store" });
      if (!res.ok) return;
      const d = await res.json();
      setChat(d.messages || []);
    } catch {
      // ignore
    }
  }, [tripId]);

  useEffect(() => {
    if (!chatOpen) return;
    void loadChat();
    const t = setInterval(loadChat, 5000);
    return () => clearInterval(t);
  }, [chatOpen, loadChat]);

  // Driver telemetry: device GPS when enabled and available, otherwise a demo position along the approved route.
  useEffect(() => {
    if (mode !== "driver" || !data) return;
    const tr = data.trip;
    if (!["assigned", "driver_arriving", "arrived", "boarding_verified", "in_progress"].includes(tr.status)) return;
    let cancelled = false;
    async function tick() {
      const route = tr.route_path || [];
      const send = async (lat: number, lng: number, source: string) => {
        try {
          const res = await fetch(`/api/trips/${tripId}/telemetry`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ lat, lng, speedKmh: tr.status === "in_progress" ? 28 : 12, accuracyM: 8 }),
          });
          const d = await res.json();
          if (!cancelled) {
            const ex = (d.exceptions || []) as string[];
            setGeoNote(`${source} · ${new Date().toLocaleTimeString()}${ex.length ? ` · flagged: ${ex.join(", ")}` : ""}`);
          }
        } catch {
          // offline: next tick retries
        }
      };
      let fraction = 0.02;
      if (tr.status === "in_progress" && tr.started_at) {
        const elapsedMin = (Date.now() - new Date(tr.started_at).getTime()) / 60000;
        fraction = Math.min(0.98, elapsedMin / Math.max(5, tr.duration_min || 20));
      } else if (tr.status === "driver_arriving" || tr.status === "arrived") {
        fraction = 0.0;
      }
      const sim = PointAlongRoute(route, fraction);
      if (useDeviceGps && typeof navigator !== "undefined" && navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (pos) => { if (!cancelled) void send(pos.coords.latitude, pos.coords.longitude, "Device GPS"); },
          () => { if (sim && !cancelled) void send(sim.lat, sim.lng, "Demo GPS (device location unavailable)"); },
          { enableHighAccuracy: true, timeout: 3000, maximumAge: 2000 }
        );
      } else if (sim) {
        await send(sim.lat, sim.lng, "Demo GPS along approved route");
      }
    }
    void tick();
    const t = setInterval(tick, 5000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, data?.trip.status, data?.trip.started_at, data?.trip.id, useDeviceGps]);

  if (!data) {
    return <div className="card p-5 text-sm text-slate-500">{error ? <Alert tone="error">{error}</Alert> : <span className="flex items-center gap-2"><Spinner /> Loading live trip…</span>}</div>;
  }

  const trip = data.trip;
  const isParty = mode === "passenger";
  const activeTrip = ACTIVE_FOR_SOS.includes(trip.status);
  const pendingBoarding = trip.status === "arrived" && mode === "driver";
  const route = trip.route_path || [];
  const showBoardPass = isParty && booking && booking.boarding_pin && ["searching", "assigned", "driver_arriving", "arrived"].includes(trip.status);
  const canReview = isParty && booking && ["completed", "settled"].includes(trip.status) && !reviewed;
  const breakdown = booking?.fare_breakdown;

  function toggleTag(t: string) {
    setTags((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));
  }

  return (
    <div className="card overflow-hidden">
      <button type="button" onClick={() => setExpanded((e) => !e)} className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left hover:bg-slate-50">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-soft text-brand"><Car className="h-4 w-4" /></span>
          <span className="font-semibold text-slate-900">{trip.ref}</span>
          <Badge tone="brand">{trip.category}{mode === "driver" ? " · Driver" : ""}</Badge>
          <Badge tone={statusTone(trip.status)}>{stateLabel(trip.status)}</Badge>
          {booking ? <span className="truncate text-xs text-slate-500">{booking.origin?.label || "Pickup"} → {booking.destination?.label || "Drop-off"}</span> : null}
        </div>
        {expanded ? <ChevronUp className="h-4 w-4 shrink-0 text-slate-400" /> : <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />}
      </button>

      {expanded ? (
        <div className="space-y-4 border-t border-slate-100 p-4 sm:p-5">
          {error ? <Alert tone="error">{error}</Alert> : null}
          {actError ? <Alert tone="error">{actError}</Alert> : null}
          {message ? <Alert tone="success">{message}</Alert> : null}

          <div className="grid gap-4 lg:grid-cols-5">
            <div className="space-y-3 lg:col-span-3">
              <MapView
                className="h-60 w-full overflow-hidden rounded-xl border border-slate-200"
                origin={booking ? { lat: booking.origin.lat, lng: booking.origin.lng } : null}
                destination={booking ? { lat: booking.destination.lat, lng: booking.destination.lng } : null}
                route={route.length > 0 ? route : null}
                driver={data.latestLocation ? { lat: data.latestLocation.lat, lng: data.latestLocation.lng } : null}
              />
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5 text-brand" /> {booking?.origin?.label || "Pickup"}</span>
                <span className="inline-flex items-center gap-1"><Flag className="h-3.5 w-3.5 text-amber-500" /> {booking?.destination?.label || "Drop-off"}</span>
                <span>{Number(trip.distance_km).toFixed(1)} km · ~{trip.duration_min} min</span>
                {trip.corridor_code ? <Badge tone="brand">Corridor {trip.corridor_code}</Badge> : null}
                {trip.scheduled_departure_at ? <span>Departure {fmtTime(trip.scheduled_departure_at)}</span> : null}
              </div>
              {data.latestLocation ? (
                <div className="text-[11px] text-slate-500">
                  Latest driver position {fmtTime(data.latestLocation.recorded_at)}{data.latestLocation.speed_kmh != null ? ` · ${Math.round(data.latestLocation.speed_kmh)} km/h` : ""}
                  {Date.now() - new Date(data.latestLocation.recorded_at).getTime() > 45000 ? <span className="ml-1 font-medium text-amber-600">· location is stale</span> : null}
                </div>
              ) : null}

              {trip.status === "searching" && isParty ? (
                <Alert tone="info">
                  <b>Finding your EV driver.</b> Your request is visible to approved EV drivers near your corridor. You can cancel for a full release of funds.
                </Alert>
              ) : null}

              {data.driver || data.vehicle ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand text-sm font-bold text-brand-fg">{(data.driver?.full_name || "D").slice(0, 1)}</span>
                      <div>
                        <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">{data.driver?.full_name || "Driver assigned"} <BadgeCheck className="h-4 w-4 text-brand" /></div>
                        <div className="text-xs text-slate-500">Rating {data.driver?.rating ? Number(data.driver.rating).toFixed(2) : "5.00"} · {data.driver?.completed_trips ?? 0} completed trips</div>
                      </div>
                    </div>
                    {data.vehicle ? (
                      <div className="text-right">
                        <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900"><Car className="h-4 w-4" /> {data.vehicle.make} {data.vehicle.model}</div>
                        <div className="text-xs text-slate-500">{data.vehicle.colour} · {data.vehicle.plate} · <span className="font-mono">{data.vehicle.public_identifier}</span></div>
                        <div className="mt-1 flex justify-end gap-1"><Badge tone="green">EV</Badge><Badge>Max {data.vehicle.capacity} seats</Badge></div>
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {showBoardPass && booking ? (
                <div className="rounded-xl border-2 border-dashed border-brand/40 bg-brand-soft/50 p-4">
                  <div className="flex flex-wrap items-center gap-4">
                    {qrImage ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={qrImage} alt="Boarding QR code" className="h-[120px] w-[120px] rounded-lg border border-slate-200 bg-white p-1" />
                    ) : null}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-brand"><ShieldCheck className="h-4 w-4" /> Boarding pass</div>
                      <div className="mt-1 text-3xl font-black tracking-[0.3em] text-slate-900">{booking.boarding_pin}</div>
                      <p className="mt-1 text-xs text-slate-600">Give this 4-digit PIN or let the driver scan the rotating QR code only after you confirm the driver, the EV and the signed vehicle ID. {booking.qrSeconds ? `QR refreshes in about ${booking.qrSeconds}s.` : ""}</p>
                    </div>
                  </div>
                </div>
              ) : null}

              {pendingBoarding && isParty ? null : null}

              {mode === "driver" && pendingBoarding ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void post("/api/boarding-verifications", { tripId: trip.id, pin }, "Boarding verified. You can start the trip once everyone is verified.");
                  }}
                  className="rounded-xl border border-slate-200 bg-white p-4"
                >
                  <div className="text-sm font-semibold text-slate-900">Verify passenger boarding</div>
                  <p className="mt-0.5 text-xs text-slate-500">Check the passenger&apos;s 4-digit PIN or rotating QR. Never start without verification. {trip.seats_used} seat{trip.seats_used === 1 ? "" : "s"} booked across {data.bookings.filter((b) => !["cancelled", "payment_failed", "expired"].includes(b.status)).length} part{data.bookings.filter((b) => !["cancelled", "payment_failed", "expired"].includes(b.status)).length === 1 ? "y" : "ies"}.</p>
                  <div className="mt-3 flex flex-wrap items-end gap-2">
                    <Field label="Boarding PIN" className="w-40"><Input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))} inputMode="numeric" placeholder="1234" className="text-center text-lg font-bold tracking-[0.3em]" /></Field>
                    <Button type="submit" disabled={pin.length < 4 || busy !== ""}>{busy ? <Spinner /> : <ShieldCheck className="h-4 w-4" />} Verify boarding</Button>
                  </div>
                  <p className="mt-2 text-[11px] text-slate-400">Wrong PIN or a vehicle/driver mismatch blocks boarding and opens a help path automatically.</p>
                </form>
              ) : null}

              {mode === "driver" ? (
                <div className="flex flex-wrap items-center gap-2">
                  {trip.status === "assigned" ? <Button onClick={() => post("/api/trip-events", { tripId: trip.id, action: "arriving" }, "Passenger notified that you are on the way.")} disabled={busy !== ""}><Navigation className="h-4 w-4" /> I&apos;m on the way</Button> : null}
                  {trip.status === "driver_arriving" ? <Button onClick={() => post("/api/trip-events", { tripId: trip.id, action: "arrived" }, "Marked as arrived. Verify the passenger's boarding PIN.")} disabled={busy !== ""}><MapPin className="h-4 w-4" /> I have arrived</Button> : null}
                  {trip.status === "boarding_verified" ? <Button onClick={() => post("/api/trip-events", { tripId: trip.id, action: "start" }, "Trip started. Drive safely.")} disabled={busy !== ""}><Play className="h-4 w-4" /> Start trip</Button> : null}
                  {trip.status === "in_progress" ? <Button onClick={() => post("/api/trip-events", { tripId: trip.id, action: "complete" }, "Trip completed and settled.")} disabled={busy !== ""}><CheckCircle2 className="h-4 w-4" /> Complete trip &amp; settle</Button> : null}
                  {["assigned", "driver_arriving", "arrived"].includes(trip.status) ? (
                    failureConfirm ? (
                      <span className="flex items-center gap-2">
                        <Button variant="danger" size="sm" onClick={() => { setFailureConfirm(false); void post("/api/trip-events", { tripId: trip.id, action: "vehicle_failure" }, "Vehicle failure recorded. Passengers released and refunded."); }} disabled={busy !== ""}>Confirm vehicle failure</Button>
                        <Button variant="secondary" size="sm" onClick={() => setFailureConfirm(false)}>Keep trip</Button>
                      </span>
                    ) : (
                      <Button variant="secondary" size="sm" onClick={() => setFailureConfirm(true)}><AlertTriangle className="h-3.5 w-3.5" /> Problem / vehicle failure</Button>
                    )
                  ) : null}
                  {mode === "driver" && trip.status !== "searching" && !TERMINAL.includes(trip.status) ? (
                    <label className="ml-auto flex items-center gap-1.5 text-[11px] text-slate-500"><input type="checkbox" checked={useDeviceGps} onChange={(e) => setUseDeviceGps(e.target.checked)} /> Use device GPS for telemetry</label>
                  ) : null}
                </div>
              ) : null}

              {mode === "driver" && geoNote ? <div className="text-[11px] text-slate-500">Telemetry: {geoNote}</div> : null}

              {mode === "driver" && (trip.manifest || []).length > 0 ? (
                <div className="rounded-xl border border-slate-200 p-4">
                  <div className="text-sm font-semibold text-slate-900">Route manifest</div>
                  <ol className="mt-2 space-y-1.5 text-sm">
                    {[...trip.manifest].sort((a, b) => a.seq - b.seq).map((s, i) => (
                      <li key={`${s.bookingId}-${s.type}-${i}`} className="flex items-center gap-2 text-slate-700">
                        <span className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold ${s.type === "pickup" ? "bg-brand-soft text-brand" : "bg-amber-50 text-amber-700"}`}>{i + 1}</span>
                        <span className="capitalize">{s.type}</span>
                        <span className="text-slate-500">{s.lat.toFixed(4)}, {s.lng.toFixed(4)}</span>
                        <span className="ml-auto text-xs text-slate-400">Party of {s.partySize} · {s.bookingId.slice(0, 4)}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : null}
            </div>

            <div className="space-y-3 lg:col-span-2">
              {activeTrip ? <SosPanel tripId={trip.id} initialIncident={data.activeSos} /> : null}

              {isParty && booking ? (
                <div className="rounded-xl border border-slate-200 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-slate-900">Booking {booking.ref}</span>
                    <Badge tone={statusTone(booking.status)}>{stateLabel(booking.status)}</Badge>
                  </div>
                  <div className="mt-2 space-y-1 text-xs text-slate-600">
                    <div>Seats: {booking.seats} · Payment: {booking.payment_method}</div>
                    <div>Total {formatNaira(booking.total_minor)} · Carbon Credits −{formatNaira(booking.carbon_applied_minor)} · <b className="text-slate-900">Payable {formatNaira(booking.payable_minor)}</b></div>
                    {booking.women_connect ? <div className="text-brand">Women Connect requested</div> : null}
                    {booking.is_guest && booking.guest_name ? <div>Guest traveller: {booking.guest_name}</div> : null}
                  </div>
                  {["searching", "assigned", "driver_arriving", "arrived"].includes(trip.status) ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button variant="secondary" size="sm" onClick={() => post(`/api/bookings/${booking.id}/cancel`, { reason: "Cancelled by passenger before boarding" }, "Booking cancelled. Your payment, Carbon Credits and programme benefit were released.")} disabled={busy !== ""}>
                        <XCircle className="h-3.5 w-3.5" /> Cancel booking
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {isParty && breakdown && ["completed", "settled"].includes(trip.status) ? (
                <div className="rounded-xl border border-slate-200 p-3">
                  <div className="text-sm font-semibold text-slate-900">Receipt &amp; fare breakdown</div>
                  <div className="mt-2 space-y-1 text-xs">
                    {breakdown.lines.map((l) => (
                      <div key={l.key} className={`flex justify-between gap-2 ${l.kind === "total" ? "font-semibold text-slate-900" : "text-slate-600"}`}>
                        <span>{l.label}</span>
                        <span className={l.amountMinor < 0 ? "text-emerald-700" : ""}>{l.amountMinor < 0 ? "−" : ""}{formatNaira(Math.abs(l.amountMinor))}</span>
                      </div>
                    ))}
                  </div>
                  <p className="mt-2 text-[11px] text-slate-400">Fare policy v{breakdown.farePolicyVersion}. Settlement posted to the shared-value ledger.</p>
                </div>
              ) : null}

              {canReview && booking ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3">
                  {reviewed ? (
                    <Alert tone="success">Thank you. Your feedback helps keep WeMove safe.</Alert>
                  ) : (
                    <>
                      <div className="text-sm font-semibold text-slate-900">Rate your trip</div>
                      <div className="mt-2 flex gap-1">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <button key={n} type="button" onClick={() => setRating(n)} aria-label={`${n} star`} className="p-0.5">
                            <Star className={`h-6 w-6 ${n <= rating ? "fill-amber-400 text-amber-400" : "text-slate-300"}`} />
                          </button>
                        ))}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {REVIEW_TAGS.map((t) => (
                          <button key={t} type="button" onClick={() => toggleTag(t)} className={`rounded-full border px-2.5 py-1 text-[11px] ${tags.includes(t) ? "border-brand bg-brand text-brand-fg" : "border-slate-200 bg-white text-slate-600"}`}>{t}</button>
                        ))}
                      </div>
                      <Textarea className="mt-2 min-h-[70px] text-xs" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={5000} placeholder="Tell us more (up to 5,000 characters)…" />
                      <div className="mt-2 flex items-center justify-between">
                        <span className="text-[11px] text-slate-400">{comment.length}/5000 characters</span>
                        <Button size="sm" disabled={rating === 0 || busy !== ""} onClick={() => post("/api/reviews", { bookingId: booking.id, rating, tags, comment }, "Thank you for your feedback", () => setReviewed(true))}>Submit review</Button>
                      </div>
                    </>
                  )}
                </div>
              ) : null}

              {isParty && booking && booking.is_guest && booking.guest_access_token && ["searching", "assigned", "driver_arriving", "arrived"].includes(trip.status) ? (
                <div className="rounded-xl border border-slate-200 p-3 text-xs text-slate-600">
                  <div className="font-semibold text-slate-900">Guest link</div>
                  <div className="mt-1 break-all font-mono text-[11px]">/guest/{booking.guest_access_token}</div>
                  <p className="mt-1">Send this secure link to {booking.guest_name || "your traveller"}. They confirm identity there and get their own boarding PIN.</p>
                </div>
              ) : null}

              {isParty && !TERMINAL.includes(trip.status) && trip.status !== "searching" ? (
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setChatOpen((o) => !o)}><MessageCircle className="h-3.5 w-3.5" /> Masked chat</Button>
                  <Button variant="secondary" size="sm" onClick={() => setReportOpen((o) => !o)}><Flag className="h-3.5 w-3.5" /> Report an issue</Button>
                </div>
              ) : null}

              {reportOpen ? (
                <div className="rounded-xl border border-slate-200 p-3">
                  <div className="text-sm font-semibold text-slate-900">Report without confronting</div>
                  <Select className="mt-2 text-xs" value={reportKind} onChange={(e) => setReportKind(e.target.value)}>
                    <option value="general">General issue</option>
                    <option value="safety">Safety concern</option>
                    <option value="conduct">Conduct</option>
                    <option value="fare">Fare / route</option>
                    <option value="lost_item">Lost item</option>
                  </Select>
                  <Textarea className="mt-2 min-h-[64px] text-xs" value={reportText} onChange={(e) => setReportText(e.target.value)} placeholder="What happened?" maxLength={2000} />
                  <Button
                    size="sm"
                    className="mt-2"
                    disabled={reportText.trim().length < 5 || busy !== ""}
                    onClick={async () => {
                      const ok = await post("/api/reports", { tripId: trip.id, bookingId: booking?.id, kind: reportKind, subject: `${reportKind.replace("_", " ")} report on trip ${trip.ref}`, description: reportText.trim() }, "Report received. Support will follow up.");
                      if (ok) {
                        setReportText("");
                        setReportOpen(false);
                      }
                    }}
                  >
                    <Send className="h-3.5 w-3.5" /> Send report
                  </Button>
                </div>
              ) : null}
            </div>
          </div>

          {chatOpen ? (
            <div className="rounded-xl border border-slate-200 p-3">
              <div className="flex items-center justify-between">
                <div className="text-sm font-semibold text-slate-900">Masked trip chat</div>
                <span className="text-[11px] text-slate-400">Names and phone numbers stay hidden</span>
              </div>
              <div className="mt-2 max-h-56 space-y-2 overflow-y-auto">
                {chat.length === 0 ? <div className="text-xs text-slate-400">No messages yet.</div> : null}
                {chat.map((m) => (
                  <div key={m.id} className={`flex ${m.mine ? "justify-end" : "justify-start"}`}>
                    <div className={`max-w-[80%] rounded-2xl px-3 py-1.5 text-xs ${m.mine ? "bg-brand text-brand-fg" : "bg-slate-100 text-slate-800"}`}>
                      <div className="text-[10px] opacity-70">{m.alias} · {new Date(m.created_at).toLocaleTimeString()}</div>
                      {m.body}
                    </div>
                  </div>
                ))}
              </div>
              <form
                className="mt-2 flex gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!chatText.trim()) return;
                  const text = chatText.trim();
                  setChatText("");
                  try {
                    const res = await fetch(`/api/trips/${tripId}/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body: text }) });
                    if (res.ok) await loadChat();
                  } catch {
                    // ignore
                  }
                }}
              >
                <Input value={chatText} onChange={(e) => setChatText(e.target.value)} placeholder="Write a message…" maxLength={1000} className="h-9 text-sm" />
                <Button type="submit" size="sm" className="h-9"><Send className="h-3.5 w-3.5" /></Button>
              </form>
            </div>
          ) : null}

          {data.events.length > 0 ? (
            <details className="rounded-xl border border-slate-200 p-3">
              <summary className="cursor-pointer text-sm font-semibold text-slate-900">Trip timeline ({data.events.length})</summary>
              <ol className="mt-2 space-y-1.5 text-xs text-slate-600">
                {data.events.slice(0, 14).map((e) => (
                  <li key={e.id} className="flex justify-between gap-3">
                    <span className="capitalize">{e.type.replace(/_/g, " ")} <span className="text-slate-400">· {e.actor_role || "system"}</span></span>
                    <span className="shrink-0 text-slate-400">{fmtTime(e.created_at)}</span>
                  </li>
                ))}
              </ol>
            </details>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

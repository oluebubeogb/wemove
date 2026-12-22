"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, Leaf, Loader2, MapPin, Search, Sparkles, UserPlus, Users, Wallet, X } from "lucide-react";
import { Alert, Badge, Button, Field, Input, Select, Spinner, Textarea } from "./ui";
import MapView from "./MapView";
import { formatNaira } from "@/lib/money";
import type { FareBreakdown } from "@/lib/fare";

type Place = { lat: number; lng: number; label?: string; address?: string };
type PlaceResult = { label: string; address: string; lat: number; lng: number; source: string };

type Quote = {
  category: string;
  jurisdiction: string;
  warnings: string[];
  distanceKm: number;
  durationMin: number;
  routePath: [number, number][];
  corridor: { id: string; code: string; name: string } | null;
  arrivalEstimate: string;
  breakdown: FareBreakdown;
  pooled: boolean;
  carbonEligibleMinor: number;
  carbonAppliedMinor: number;
  benefitMinor: number;
  programme: { id: string; name: string; sponsor: string; potentialMinor: number } | null;
};

type Props = {
  corridors: Array<{ code: string; name: string }>;
  programmes: Array<{ id: string; name: string; sponsor: string; perRideMinor: number }>;
  groups: Array<{ id: string; name: string; balanceMinor: number }>;
  walletMinor: number;
  carbonMinor: number;
  places: PlaceResult[];
  serviceAreas: [number, number][][];
  paymentsMock: boolean;
  gender: string | null;
};

const CATEGORIES = [
  { code: "Go", title: "Go", blurb: "A car to yourself, door to door." },
  { code: "Share", title: "Share", blurb: "Share the car with others going your way. Pay less." },
  { code: "Commute", title: "Commute", blurb: "Plan your daily ride ahead and pay less." },
];

function localInput(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function BookClient(props: Props) {
  const router = useRouter();
  const [category, setCategory] = useState("Go");
  const [origin, setOrigin] = useState<Place | null>(null);
  const [destination, setDestination] = useState<Place | null>(null);
  const [pickMode, setPickMode] = useState<"origin" | "destination" | null>(null);
  const [pickNote, setPickNote] = useState("");
  const [mapFocus, setMapFocus] = useState<{ lat: number; lng: number; zoom?: number; key?: number } | null>(null);
  const [departure, setDeparture] = useState(() => localInput(new Date(Date.now() + 20 * 60000)));
  const [partySize, setPartySize] = useState(1);
  const [paymentMethod, setPaymentMethod] = useState("wallet");
  const [groupId, setGroupId] = useState(props.groups[0]?.id || "");
  const [womenConnect, setWomenConnect] = useState(false);
  const [poolConsent, setPoolConsent] = useState(false);
  const [useCarbon, setUseCarbon] = useState(false);
  const [programmeId, setProgrammeId] = useState("");
  const [guestMode, setGuestMode] = useState(false);
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [quoteError, setQuoteError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState<{ ref: string; message: string; joined: boolean; guestToken?: string; paymentUrl?: string | null; tripId?: string | null } | null>(null);
  const [walletMinor, setWalletMinor] = useState(props.walletMinor);

  const pooled = category !== "Go";

  // Debounced quote preview.
  useEffect(() => {
    if (!origin || !destination) {
      setQuote(null);
      return;
    }
    setQuoting(true);
    setQuoteError("");
    const handle = setTimeout(async () => {
      try {
        const res = await fetch("/api/quotes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            origin, destination, category, partySize,
            departureAt: new Date(departure).toISOString(),
            paymentMethod, womenConnect: props.gender === "female" ? womenConnect : false, pooled,
            poolConsent: pooled ? { accepted: poolConsent, maxExtraStops: 2, maxAddedMinutes: 10 } : undefined,
            useCarbon, benefitProgrammeId: programmeId || undefined, groupId: paymentMethod === "employer" ? groupId || undefined : undefined,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Could not calculate a quote");
        setQuote(data.quote);
      } catch (e) {
        setQuoteError((e as Error).message);
        setQuote(null);
      } finally {
        setQuoting(false);
      }
    }, 350);
    return () => clearTimeout(handle);
  }, [origin, destination, category, partySize, departure, paymentMethod, womenConnect, pooled, poolConsent, useCarbon, programmeId, groupId, props.gender]);

  const setPinned = useCallback((lat: number, lng: number) => {
    if (!pickMode) return;
    const place: Place = { lat, lng, label: pickMode === "origin" ? "Pinned pickup" : "Pinned drop-off", address: `${lat.toFixed(4)}, ${lng.toFixed(4)} (map pin)` };
    if (pickMode === "origin") setOrigin(place);
    else setDestination(place);
    setPickMode(null);
    setPickNote("");
    setSuccess(null);
  }, [pickMode]);

  // Clicking the Pickup / Drop-off label starts map picking, uses the current location, and animates the map there.
  const activatePick = useCallback((mode: "origin" | "destination") => {
    setPickMode(mode);
    setSuccess(null);
    setPickNote("");
    const fallback = mode === "origin" ? (origin || destination) : (destination || origin);
    if (typeof navigator !== "undefined" && "geolocation" in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = Number(pos.coords.latitude.toFixed(6));
          const lng = Number(pos.coords.longitude.toFixed(6));
          const place: Place = { lat, lng, label: "Current location", address: `${lat.toFixed(4)}, ${lng.toFixed(4)} (your location)` };
          if (mode === "origin") setOrigin(place);
          else setDestination(place);
          setMapFocus({ lat, lng, zoom: 15, key: Date.now() });
          setPickNote(`Using your current location for ${mode === "origin" ? "pickup" : "drop-off"}. Click the map to change it.`);
        },
        () => {
          setPickNote(`Location is off. Click the map to set your ${mode === "origin" ? "pickup" : "drop-off"}.`);
          setMapFocus({ lat: fallback?.lat ?? 6.5244, lng: fallback?.lng ?? 3.3792, zoom: 14, key: Date.now() });
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
      );
    } else {
      setPickNote(`Click the map to set your ${mode === "origin" ? "pickup" : "drop-off"}.`);
    }
  }, [origin, destination]);

  // Prefill pickup / drop-off when the global search links here.
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const from = sp.get("from");
    const to = sp.get("to");
    if (from) {
      const p = props.places.find((x) => x.label.toLowerCase() === from.toLowerCase());
      if (p) setOrigin(p);
    }
    if (to) {
      const p = props.places.find((x) => x.label.toLowerCase() === to.toLowerCase());
      if (p) setDestination(p);
    }
  }, [props.places]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!origin || !destination || !quote) return;
    if (pooled && !poolConsent) {
      setError("Tick the pooling consent to continue with a shared ride.");
      return;
    }
    if (paymentMethod === "employer" && !groupId) {
      setError("Choose an employer or group budget.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          origin, destination, category, partySize,
          departureAt: new Date(departure).toISOString(),
          paymentMethod, womenConnect: props.gender === "female" ? womenConnect : false, pooled,
          poolConsent: pooled ? { accepted: poolConsent, maxExtraStops: 2, maxAddedMinutes: 10 } : undefined,
          useCarbon, benefitProgrammeId: programmeId || undefined,
          groupId: paymentMethod === "employer" ? groupId : undefined,
          notes: notes || undefined,
          guest: guestMode ? { name: guestName, phone: guestPhone } : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Booking failed");
      setSuccess({
        ref: data.booking.ref,
        message: data.message || "Booking confirmed",
        joined: !!data.dispatch?.joinedPool,
        guestToken: data.booking.guest_access_token || undefined,
        paymentUrl: data.paymentUrl || null,
        tripId: data.booking.trip_id || null,
      });
      setWalletMinor((w) => Math.max(0, w - (paymentMethod === "wallet" ? Number(data.booking.fare_breakdown?.payableMinor || 0) : 0)));
      router.refresh();
    } catch (e2) {
      setError((e2 as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  const walletShort = paymentMethod === "wallet" && quote ? quote.breakdown.payableMinor > walletMinor : false;

  return (
    <div className="space-y-4">
      {success ? (
        <div className="card border-emerald-200 bg-emerald-50/70 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-emerald-900"><Check className="h-4 w-4" /> Booking {success.ref} confirmed</div>
              <p className="mt-1 text-sm text-emerald-800">{success.message}</p>
              {success.guestToken ? (
                <div className="mt-2 rounded-lg bg-white/70 p-2 text-xs">
                  <div className="font-semibold">Guest link to share with your traveller:</div>
                  <div className="mt-1 break-all font-mono">/guest/{success.guestToken}</div>
                  <button type="button" className="mt-1 font-semibold text-brand" onClick={() => navigator.clipboard?.writeText(`${window.location.origin}/guest/${success.guestToken}`)}>Copy link</button>
                </div>
              ) : null}
              {success.paymentUrl ? <a href={success.paymentUrl} className="mt-2 inline-block text-sm font-semibold text-brand underline">Continue to payment provider</a> : null}
            </div>
            <Button variant="secondary" size="sm" onClick={() => { setSuccess(null); setNotes(""); }}>New booking</Button>
          </div>
        </div>
      ) : null}

      <form onSubmit={submit} className="grid gap-5 lg:grid-cols-5">
        <div className="space-y-4 lg:col-span-3">
          <div className="card p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <h2 className="section-title">Where are you going?</h2>
            </div>
            {pickMode ? <Alert tone="info" className="mt-3">{pickNote || `Click the map to set your ${pickMode === "origin" ? "pickup" : "drop-off"}.`} <button type="button" className="underline" onClick={() => { setPickMode(null); setPickNote(""); }}>Cancel</button></Alert> : null}
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <PlacePicker label="Pickup" value={origin} onChange={(p) => { setOrigin(p); setSuccess(null); }} places={props.places} accent="brand" picking={pickMode === "origin"} onPickOnMap={() => activatePick("origin")} />
              <PlacePicker label="Drop-off" value={destination} onChange={(p) => { setDestination(p); setSuccess(null); }} places={props.places} accent="amber" picking={pickMode === "destination"} onPickOnMap={() => activatePick("destination")} />
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {props.places.slice(0, 6).map((p) => (
                <button key={p.label} type="button" onClick={() => { if (!origin) setOrigin(p); else setDestination(p); }} className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-600 hover:border-brand hover:text-brand">{p.label}</button>
              ))}
            </div>
            <div className="mt-4">
              <MapView
                className="h-64 w-full overflow-hidden rounded-xl border border-slate-200"
                origin={origin}
                destination={destination}
                route={quote?.routePath || null}
                serviceAreas={props.serviceAreas}
                pickMode={pickMode}
                focus={mapFocus}
                onPick={(lat, lng) => setPinned(lat, lng)}
              />
            </div>
            {origin && destination && quote?.corridor ? (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <Badge tone="brand">Corridor matched · {quote.corridor.name}</Badge>
                <span>{quote.distanceKm.toFixed(1)} km · ~{quote.durationMin} min · arrives about {new Date(quote.arrivalEstimate).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
              </div>
            ) : origin && destination && !quote && !quoting ? (
              <div className="mt-2 text-xs text-slate-500">No corridor match for this route — available as Go or a new shared trip.</div>
            ) : null}
          </div>

          <div className="card p-4 sm:p-5">
            <h2 className="section-title">Choose your service</h2>
            <div className="mt-3 grid gap-2 sm:grid-cols-3">
              {CATEGORIES.map((c) => (
                <button key={c.code} type="button" onClick={() => { setCategory(c.code); setSuccess(null); }} className={`rounded-xl border p-3 text-left transition ${category === c.code ? "border-brand bg-brand-soft/60 ring-1 ring-brand/20" : "border-slate-200 hover:bg-slate-50"}`}>
                  <div className="flex items-center justify-between text-sm font-semibold text-slate-900">{c.title}{category === c.code ? <Check className="h-4 w-4 text-brand" /> : null}</div>
                  <div className="mt-1 text-[11px] leading-snug text-slate-500">{c.blurb}</div>
                </button>
              ))}
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <Field label="Party size">
                <Select value={partySize} onChange={(e) => setPartySize(Number(e.target.value))}>
                  {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n} passenger{n > 1 ? "s" : ""}</option>)}
                </Select>
              </Field>
              <Field label="Departure">
                <Input type="datetime-local" value={departure} onChange={(e) => setDeparture(e.target.value)} />
              </Field>
              <Field label="Payment method">
                <Select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                  <option value="wallet">WeMove wallet ({formatNaira(walletMinor)})</option>
                  <option value="card">Debit / credit card</option>
                  <option value="transfer">Bank transfer / virtual account</option>
                  <option value="ussd">USSD</option>
                  <option value="contactless">Contactless card</option>
                  {props.groups.length > 0 ? <option value="employer">Employer / group budget</option> : null}
                </Select>
              </Field>
            </div>
            {paymentMethod === "employer" ? (
              <Field label="Group budget" className="mt-3">
                <Select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                  {props.groups.map((g) => <option key={g.id} value={g.id}>{g.name} — {formatNaira(g.balanceMinor)} available</option>)}
                </Select>
              </Field>
            ) : null}
            {paymentMethod === "wallet" && walletShort ? (
              <Alert tone="warning" className="mt-3">Wallet balance is below the payable amount. <Link href="/app/wallet" className="font-semibold underline">Top up your wallet</Link></Alert>
            ) : null}
            {paymentMethod !== "wallet" && !props.paymentsMock ? (
              <p className="mt-2 text-[11px] text-slate-500">You will complete payment with the payment provider. Your booking starts after payment is confirmed.</p>
            ) : null}

            <div className="mt-4 space-y-2.5 rounded-xl bg-slate-50 p-3 text-sm">
              {props.gender === "female" ? (
                <label className="flex items-start gap-2.5">
                  <input type="checkbox" className="mt-1" checked={womenConnect} onChange={(e) => setWomenConnect(e.target.checked)} />
                  <span><b>Women Connect</b> <span className="text-slate-500">— prefer a female driver. If one is not available, we will tell you.</span></span>
                </label>
              ) : null}
              <label className="flex items-start gap-2.5">
                <input type="checkbox" className="mt-1" checked={useCarbon} onChange={(e) => setUseCarbon(e.target.checked)} />
                <span><b>Use Carbon Credits</b> <span className="text-slate-500">— balance {formatNaira(props.carbonMinor)}</span></span>
              </label>
              {props.programmes.length > 0 ? (
                <div>
                  <div className="mb-1 text-xs font-medium text-slate-600">Government / sponsor programme benefit</div>
                  <Select value={programmeId} onChange={(e) => setProgrammeId(e.target.value)} className="h-9 text-sm">
                    <option value="">No programme benefit</option>
                    {props.programmes.map((p) => <option key={p.id} value={p.id}>{p.name} — up to {formatNaira(p.perRideMinor)}/ride</option>)}
                  </Select>
                </div>
              ) : null}
            </div>

            {pooled ? (
              <label className="mt-3 flex items-start gap-2.5 rounded-xl border border-brand/20 bg-brand-soft/40 p-3 text-sm">
                <input type="checkbox" className="mt-1" checked={poolConsent} onChange={(e) => setPoolConsent(e.target.checked)} />
                <span>
                  <b>Pooling consent (required for {category}).</b>{" "}
                  <span className="text-slate-600">I agree to share this EV with others going the same way. Limits: at most 2 extra stops, at most 10 minutes or 20% added travel time, pickup walk at most 300 m. My fare is fixed at booking.</span>
                </span>
              </label>
            ) : null}

            <div className="mt-4 rounded-xl border border-slate-200 p-3">
              <label className="flex items-center gap-2.5 text-sm font-medium text-slate-800">
                <input type="checkbox" checked={guestMode} onChange={(e) => setGuestMode(e.target.checked)} />
                <UserPlus className="h-4 w-4 text-brand" /> Booking for someone else (WeMove Guest)
              </label>
              {guestMode ? (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Field label="Traveller name"><Input value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder="Chika Obi" /></Field>
                  <Field label="Traveller phone"><Input value={guestPhone} onChange={(e) => setGuestPhone(e.target.value)} placeholder="+234..." /></Field>
                  <p className="text-[11px] text-slate-500 sm:col-span-2">You pay. The traveller gets a secure link and their own boarding PIN.</p>
                </div>
              ) : null}
            </div>

            <Field label="Notes for the driver (optional)" className="mt-4">
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} className="min-h-[60px] text-sm" placeholder="Landmark, luggage, accessibility needs…" />
            </Field>
          </div>
        </div>

        <div className="lg:col-span-2">
          <div className="card sticky top-20 overflow-hidden">
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 className="section-title">Your quote</h2>
            </div>
            <div className="space-y-3 p-5">
              {!origin || !destination ? (
                <div className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-sm text-slate-500">
                  <MapPin className="mx-auto mb-2 h-5 w-5 text-slate-400" />
                  Choose a pickup and drop-off to see your fare.
                </div>
              ) : quoteError ? (
                <Alert tone="error">{quoteError}</Alert>
              ) : quoting && !quote ? (
                <div className="flex items-center gap-2 text-sm text-slate-500"><Spinner /> Calculating fare…</div>
              ) : quote ? (
                <>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-slate-600">Arrival estimate</span>
                    <span className="font-semibold text-slate-900">{new Date(quote.arrivalEstimate).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                  </div>
                  {quote.corridor ? (
                    <div className="flex items-center gap-1.5 text-xs text-brand"><Badge tone="brand">{quote.corridor.code}</Badge> {quote.corridor.name}</div>
                  ) : null}
                  {quote.warnings.map((w) => <Alert key={w} tone="warning" className="text-xs">{w}</Alert>)}
                  <div className="space-y-1.5 border-t border-slate-100 pt-3 text-sm">
                    {quote.breakdown.lines.filter((l) => !["total", "payable", "carbon_available"].includes(l.key)).map((l) => (
                      <div key={l.key} className={`flex justify-between gap-3 ${l.kind === "tax" ? "text-slate-500" : "text-slate-700"}`}>
                        <span className="text-xs leading-snug">{l.label}</span>
                        <span className={`shrink-0 text-xs font-medium ${l.amountMinor < 0 ? "text-emerald-700" : ""}`}>{l.amountMinor < 0 ? "−" : ""}{formatNaira(Math.abs(l.amountMinor))}</span>
                      </div>
                    ))}
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3">
                    <div className="flex justify-between text-sm text-slate-600"><span>Total fare</span><span>{formatNaira(quote.breakdown.totalMinor)}</span></div>
                    {quote.breakdown.benefitMinor > 0 ? <div className="mt-1 flex justify-between text-sm text-emerald-700"><span>Programme benefit{quote.programme ? ` · ${quote.programme.name}` : ""}</span><span>−{formatNaira(quote.breakdown.benefitMinor)}</span></div> : null}
                    {quote.breakdown.carbonAppliedMinor > 0 ? <div className="mt-1 flex justify-between text-sm text-brand"><span className="inline-flex items-center gap-1"><Leaf className="h-3.5 w-3.5" /> Carbon Credits applied</span><span>−{formatNaira(quote.breakdown.carbonAppliedMinor)}</span></div> : null}
                    <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 text-base font-bold text-slate-900"><span>Payable now</span><span>{formatNaira(quote.breakdown.payableMinor)}</span></div>
                  </div>
                  {quote.breakdown.sharedSavingMinor > 0 ? (
                    <div className="flex items-center justify-between text-xs text-emerald-700"><span className="inline-flex items-center gap-1"><Users className="h-3.5 w-3.5" /> Shared-ride saving included</span><span>{formatNaira(quote.breakdown.sharedSavingMinor)}</span></div>
                  ) : null}
                  <div className="rounded-lg border border-slate-100 bg-slate-50/60 p-2.5 text-[11px] leading-relaxed text-slate-500">
                    <b className="text-slate-600">Fare breakdown:</b> driver {formatNaira(quote.breakdown.driverGrossMinor)} · service fee {formatNaira(quote.breakdown.platformRevenueMinor)} · government levies {formatNaira(quote.breakdown.taxesMinor)}.
                  </div>
                  {error ? <Alert tone="error">{error}</Alert> : null}
                  <Button type="submit" size="lg" className="w-full" disabled={submitting || (pooled && !poolConsent) || (paymentMethod === "employer" && !groupId)}>
                    {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wallet className="h-4 w-4" />}
                    Confirm &amp; pay {formatNaira(quote.breakdown.payableMinor)}
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                </>
              ) : null}
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}

function PlacePicker({ label, value, onChange, places, accent, picking, onPickOnMap }: { label: string; value: Place | null; onChange: (p: Place | null) => void; places: PlaceResult[]; accent: "brand" | "amber"; picking?: boolean; onPickOnMap?: () => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PlaceResult[]>([]);
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [snapNote, setSnapNote] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (query.trim().length < 2) {
      setResults([]);
      return;
    }
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/geo/search?q=${encodeURIComponent(query.trim())}`);
        const data = await res.json();
        if (res.ok) {
          setResults(data.results || []);
          setOpen(true);
        }
      } catch {
        // offline fallback: leave existing results
      } finally {
        setSearching(false);
      }
    }, 320);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  async function snap() {
    if (query.trim().length < 3) return;
    setSearching(true);
    setSnapNote("");
    try {
      const res = await fetch("/api/geo/snap", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: query.trim() }) });
      const data = await res.json();
      if (res.ok) {
        if (data.suggestion) setSnapNote(`AI normalised: ${data.suggestion}`);
        if (data.results?.length) {
          setResults(data.results);
          setOpen(true);
        }
      }
    } catch {
      // ignore
    } finally {
      setSearching(false);
    }
  }

  function pick(p: PlaceResult) {
    onChange(p);
    setQuery("");
    setOpen(false);
    setResults([]);
    setSnapNote("");
  }

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        onClick={onPickOnMap}
        title={`Click to set ${label.toLowerCase()} on the map`}
        className={`label flex items-center gap-2 text-left transition hover:text-brand ${picking ? "text-brand" : ""}`}
      >
        <span className={`pick-ring ${accent === "brand" ? "text-brand" : "text-amber-500"}`} aria-hidden />
        <span className="underline decoration-dotted underline-offset-2">{label} · set on map</span>
      </button>
      {value ? (
        <div className="flex items-start justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          <div className="min-w-0">
            <div className="truncate text-sm font-medium text-slate-900">{value.label || "Pinned location"}</div>
            <div className="truncate text-[11px] text-slate-500">{value.address || `${value.lat.toFixed(4)}, ${value.lng.toFixed(4)}`}</div>
          </div>
          <button type="button" onClick={() => onChange(null)} className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700" aria-label={`Clear ${label}`}><X className="h-3.5 w-3.5" /></button>
        </div>
      ) : (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} onFocus={() => { if (results.length > 0 || query.trim().length < 2) { setResults(places.slice(0, 8)); setOpen(true); } }} placeholder={`Search ${label.toLowerCase()} address or landmark`} className="pl-9 pr-16" />
          <button type="button" onClick={snap} title="Normalise address with AI" className="absolute right-2 top-1/2 inline-flex -translate-y-1/2 items-center gap-1 rounded-md px-1.5 py-1 text-[10px] font-semibold text-brand hover:bg-brand-soft">
            {searching ? <Spinner className="h-3 w-3" /> : <Sparkles className="h-3 w-3" />} AI
          </button>
        </div>
      )}
      {snapNote ? <div className="mt-1 text-[11px] text-brand">{snapNote}</div> : null}
      {open && !value ? (
        <div className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-lg">
          {results.length === 0 ? <div className="px-3 py-2 text-xs text-slate-500">{searching ? "Searching…" : "No matches. Drop a pin on the map instead."}</div> : null}
          {results.map((r, i) => (
            <button key={`${r.label}-${i}`} type="button" onClick={() => pick(r)} className="flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-slate-50">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" />
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-slate-800">{r.label}</span>
                <span className="block truncate text-[11px] text-slate-500">{r.address}{r.source && r.source !== "local" ? ` · ${r.source}` : ""}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

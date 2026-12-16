import Link from "next/link";
import { ArrowRight, BatteryCharging, Building2, Car, CheckCircle2, Coins, Landmark, Leaf, MapPin, Route, ShieldCheck, Siren, Users, Wallet } from "lucide-react";
import { brandCssVars, getBranding, LAUNCH_CATEGORIES, SERVICE_BRANDS } from "@/lib/config";
import { listCorridors } from "@/lib/policy";
import type { CorridorRow } from "@/lib/policy";

export const dynamic = "force-dynamic";

export default async function LandingPage() {
  const branding = await getBranding();
  let corridors: CorridorRow[] = [];
  try {
    corridors = (await listCorridors()).filter((c) => c.code.startsWith("LAG-IKE") || c.code === "LAG-LEK-VI" || c.code === "LAG-VI-LEK" || c.code === "LAG-YAB-CBD");
  } catch {
    corridors = [];
  }

  return (
    <div className="min-h-screen bg-white" style={{ ["--brand-primary" as string]: branding.primary, ["--brand-primary-fg" as string]: branding.primaryFg, ["--brand-secondary" as string]: branding.secondary, ["--brand-soft" as string]: branding.soft } as React.CSSProperties}>
      <header className="sticky top-0 z-30 border-b border-slate-100 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand text-lg font-black text-brand-fg">W</span>
            <span className="text-lg font-bold tracking-tight text-slate-900">{branding.name}</span>
          </Link>
          <nav className="hidden items-center gap-6 text-sm font-medium text-slate-600 md:flex">
            <a href="#services" className="hover:text-slate-900">Services</a>
            <a href="#safety" className="hover:text-slate-900">Safety</a>
            <a href="#value" className="hover:text-slate-900">Shared value</a>
            <a href="#roles" className="hover:text-slate-900">For everyone</a>
          </nav>
          <div className="flex items-center gap-2">
            <Link href="/login" className="rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100">Sign in</Link>
            <Link href="/signup" className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-brand-fg shadow-sm hover:brightness-110">Get started</Link>
          </div>
        </div>
      </header>

      <main>
        <section className="relative overflow-hidden bg-brand-soft/50">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 sm:px-6 lg:grid-cols-2 lg:items-center lg:py-20">
            <div>
              <span className="inline-flex items-center gap-2 rounded-full border border-brand/20 bg-white px-3 py-1 text-xs font-semibold text-brand">
                <span className="h-1.5 w-1.5 rounded-full bg-brand" /> Lagos single-state pilot · EV-only
              </span>
              <h1 className="mt-5 text-4xl font-extrabold leading-tight tracking-tight text-slate-900 sm:text-5xl">
                Safer journeys.<br />
                <span className="text-brand">Shared value.</span>
              </h1>
              <p className="mt-5 max-w-xl text-lg leading-relaxed text-slate-600">
                {branding.name} is a cashless, security-led mobility platform for electric vehicles. Book on-demand rides, share
                same-route journeys, pay with wallet, card, transfer, USSD or Carbon Credits, and travel with verified drivers,
                verified vehicles and a staffed safety desk.
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                <Link href="/signup" className="inline-flex h-12 items-center gap-2 rounded-xl bg-brand px-6 text-base font-semibold text-brand-fg shadow-sm hover:brightness-110">
                  Create your account <ArrowRight className="h-4 w-4" />
                </Link>
                <Link href="/login" className="inline-flex h-12 items-center rounded-xl border border-slate-200 bg-white px-6 text-base font-semibold text-slate-800 hover:bg-slate-50">
                  Sign in
                </Link>
              </div>
              <div className="mt-8 grid grid-cols-3 gap-4 text-sm">
                <div><div className="font-semibold text-slate-900">EV only</div><div className="text-slate-500">Every vehicle is electric</div></div>
                <div><div className="font-semibold text-slate-900">Verified boarding</div><div className="text-slate-500">PIN or rotating QR</div></div>
                <div><div className="font-semibold text-slate-900">Smart SOS</div><div className="text-slate-500">Live media + staffed response</div></div>
              </div>
            </div>

            <div className="relative">
              <div className="card overflow-hidden">
                <div className="flex items-center justify-between bg-brand px-5 py-4 text-brand-fg">
                  <div>
                    <div className="text-xs uppercase tracking-wide opacity-80">Same-route shared ride</div>
                    <div className="text-lg font-semibold">Ikeja → Lagos Island (CBD)</div>
                  </div>
                  <span className="rounded-full bg-white/15 px-2.5 py-1 text-xs font-medium">WeMove Share</span>
                </div>
                <div className="space-y-4 p-5">
                  <div className="flex items-center gap-3">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-soft text-brand"><MapPin className="h-4 w-4" /></span>
                    <div className="flex-1"><div className="text-xs text-slate-500">Pickup</div><div className="text-sm font-medium">Ikeja City Mall bay · 08:10</div></div>
                    <span className="text-xs text-slate-500">180 m walk</span>
                  </div>
                  <div className="ml-4 h-6 border-l-2 border-dashed border-brand/30" />
                  <div className="flex items-center gap-3">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-amber-50 text-amber-600"><MapPin className="h-4 w-4" /></span>
                    <div className="flex-1"><div className="text-xs text-slate-500">Drop-off</div><div className="text-sm font-medium">Marina, Lagos Island · 09:00</div></div>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-4 text-sm">
                    <div className="flex justify-between"><span className="text-slate-600">Go (solo) estimate</span><span className="line-through text-slate-400">₦4,950</span></div>
                    <div className="mt-1 flex justify-between"><span className="text-slate-600">Shared ride discount</span><span className="text-emerald-700">−20%</span></div>
                    <div className="mt-1 flex justify-between"><span className="text-slate-600">Carbon Credits applied</span><span className="text-brand">−₦396</span></div>
                    <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 font-semibold"><span>Payable now</span><span>₦3,564 + levies</span></div>
                  </div>
                  <div className="flex items-center gap-2 rounded-xl border border-red-100 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                    <Siren className="h-4 w-4" /> Smart SOS: live location, audio and staffed response
                  </div>
                </div>
              </div>
              <div className="absolute -bottom-4 -left-4 hidden rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs shadow-lg sm:block">
                <div className="flex items-center gap-2 font-semibold text-slate-800"><ShieldCheck className="h-4 w-4 text-brand" /> Boarding verified</div>
                <div className="mt-0.5 text-slate-500">PIN · rotating QR · signed vehicle ID</div>
              </div>
            </div>
          </div>
        </section>

        <section id="services" className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="max-w-2xl">
            <h2 className="text-3xl font-bold tracking-tight">One platform. Configurable service brands.</h2>
            <p className="mt-3 text-slate-600">The pilot launches with {LAUNCH_CATEGORIES.join(", ")}. The remaining brands are defined and ready for expansion. Branding, colours and the product name are configuration, not code.</p>
          </div>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {SERVICE_BRANDS.map((s) => (
              <div key={s.code} className={`card p-5 ${s.code === "Go" || s.code === "Share" || s.code === "Commute" ? "ring-1 ring-brand/20" : "opacity-80"}`}>
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-900">{branding.name} {s.name}</span>
                  {["Go", "Share", "Commute"].includes(s.code) ? <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-semibold uppercase text-brand">Pilot</span> : null}
                </div>
                <p className="mt-2 text-sm text-slate-600">{s.description}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="safety" className="bg-slate-900 py-16 text-slate-100">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="max-w-2xl">
              <span className="text-xs font-semibold uppercase tracking-widest text-brand-secondary">Two-sided safety</span>
              <h2 className="mt-2 text-3xl font-bold tracking-tight text-white">Protection for passengers and drivers.</h2>
              <p className="mt-3 text-slate-300">Safety is built into each trip, not added as a button. Hard safety constraints are never traded for a better match.</p>
            </div>
            <div className="mt-10 grid gap-5 md:grid-cols-3">
              {[
                { icon: <ShieldCheck className="h-5 w-5" />, title: "Verified boarding", text: "Each booking party gets an independent PIN or rotating QR. Wrong driver, vehicle or PIN blocks boarding and opens a help path." },
                { icon: <Siren className="h-5 w-5" />, title: "Smart SOS", text: "One tap starts a Smart SOS session: live background audio/video via LiveKit, continuous location and a staffed safety desk that can join the room. Feature-flagged with a local fallback." },
                { icon: <Route className="h-5 w-5" />, title: "Exception monitoring", text: "Unexpected stops, route deviation, location loss and sustained speeding are flagged with GPS-credibility checks. No automatic debit from GPS alone." },
                { icon: <Users className="h-5 w-5" />, title: "Women Connect", text: "Voluntary female-driver / female-passenger preference where lawful and supply exists. A strict preference is never silently overridden." },
                { icon: <Car className="h-5 w-5" />, title: "EV-only registry", text: "Vehicle plate, colour, model, VIN, photos and capacity. Expired or failed inspections block new assignments automatically." },
                { icon: <MapPin className="h-5 w-5" />, title: "State-aware geofencing", text: "State boundaries, service areas, pickup bays, restricted and safety-sensitive zones. Boundary versions are recorded on every trip." },
              ].map((f) => (
                <div key={f.title} className="rounded-2xl border border-slate-800 bg-slate-800/50 p-5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand/20 text-brand-secondary">{f.icon}</div>
                  <h3 className="mt-4 font-semibold text-white">{f.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-300">{f.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="value" className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="grid gap-10 lg:grid-cols-2 lg:items-center">
            <div>
              <span className="text-xs font-semibold uppercase tracking-widest text-brand">Shared-value ledger</span>
              <h2 className="mt-2 text-3xl font-bold tracking-tight">Every naira is accounted for.</h2>
              <p className="mt-3 text-slate-600">Fares split cleanly between driver payables, platform service fee, government tax liabilities, restricted programme funds, promotional rewards and Carbon Credits. All in integer kobo, double-entry, immutable, idempotent.</p>
              <ul className="mt-6 space-y-3 text-sm text-slate-700">
                {[
                  "Versioned fare engine: base, distance, time, category, capped adjustment, reservation, waiting and jurisdictional taxes.",
                  "Carbon Credits: admin-configurable percent, per-ride and daily caps, eligible categories and corridors. Partial or full payment.",
                  "Government programmes and driver bonuses with atomic budget reservation — no programme can overspend.",
                  "Daily reconciliation of settled trips to ledger postings, wallet balances, tax liabilities and programme budgets.",
                  "Remittances with maker-checker approval and bank-confirmed postings.",
                ].map((t) => (
                  <li key={t} className="flex gap-2.5"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-brand" />{t}</li>
                ))}
              </ul>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {[
                { icon: <Wallet className="h-5 w-5" />, title: "Wallet, card, transfer, USSD, contactless", text: "All methods from day one, including employer balances and Carbon Credit part-payment." },
                { icon: <Coins className="h-5 w-5" />, title: "Driver prosperity", text: "Transparent gross, fees, taxes, bonuses and net. Published bonuses before opt-in. Minimum payout protected." },
                { icon: <Landmark className="h-5 w-5" />, title: "Government accountability", text: "Effective-dated state policy packs, segregated tax liabilities, restricted incentive budgets and downloadable statements." },
                { icon: <Leaf className="h-5 w-5" />, title: "EV-only by design", text: "Only electric vehicles enter the registry, charging partners redeem against verified drivers and vehicles." },
              ].map((c) => (
                <div key={c.title} className="card p-5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand">{c.icon}</div>
                  <h3 className="mt-3 text-sm font-semibold">{c.title}</h3>
                  <p className="mt-1.5 text-sm text-slate-600">{c.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="roles" className="border-y border-slate-100 bg-slate-50 py-16">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <h2 className="text-3xl font-bold tracking-tight">One login. Capabilities by role.</h2>
            <p className="mt-3 max-w-2xl text-slate-600">Passengers, drivers, fleet owners and cooperatives, employers, safety desk, government and partners each get a purpose-built workspace. Admins can define additional custom roles.</p>
            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { icon: <Car className="h-5 w-5" />, title: "Passengers", text: "Quote, book, split with Carbon Credits, track, verify boarding, SOS, review, report and pay for someone else." },
                { icon: <Route className="h-5 w-5" />, title: "Drivers", text: "Onboard, publish corridors and availability, accept requests, verify PINs, track earnings and bonuses, trigger SOS." },
                { icon: <Building2 className="h-5 w-5" />, title: "Fleet owners & cooperatives", text: "Register EVs as an individual, investor or cooperative society, record inspections and date-stamped driver assignments." },
                { icon: <Users className="h-5 w-5" />, title: "Employers & groups", text: "Named groups with mutual consent, commute schedules and funded budgets that members spend on rides." },
                { icon: <Siren className="h-5 w-5" />, title: "Safety desk", text: "Smart SOS incidents, live location quality, viewer tokens, route exceptions, reports and support cases." },
                { icon: <Landmark className="h-5 w-5" />, title: "Government", text: "Permission-limited view of revenue by jurisdiction, incentive programmes, remittances and audit evidence — never general tracking." },
                { icon: <BatteryCharging className="h-5 w-5" />, title: "Partners", text: "Charging and inspection partners confirm redemptions with replay protection and reconcile payables." },
                { icon: <ShieldCheck className="h-5 w-5" />, title: "Operations & admin", text: "Roles, branding, fare policies, tax rules, geofences, programmes, Carbon rules, ledger, reconciliation and audit log." },
              ].map((r) => (
                <div key={r.title} className="card p-5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-soft text-brand">{r.icon}</div>
                  <h3 className="mt-3 font-semibold">{r.title}</h3>
                  <p className="mt-1.5 text-sm text-slate-600">{r.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {corridors.length > 0 ? (
          <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
            <h2 className="text-2xl font-bold tracking-tight">Pilot corridors</h2>
            <p className="mt-2 text-sm text-slate-600">Same-route intelligence matches by corridor direction, overlap, departure window, detour limits (≤ 10 min / 20 %), walk distance (≤ 300 m) and seat capacity.</p>
            <div className="mt-6 flex flex-wrap gap-2">
              {corridors.map((c) => (
                <span key={c.id} className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700">
                  <Route className="h-3.5 w-3.5 text-brand" /> {c.name}
                </span>
              ))}
            </div>
          </section>
        ) : null}
      </main>

      <footer className="border-t border-slate-100 bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-8 text-sm text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div>© {new Date().getFullYear()} {branding.legalEntity}. {branding.name} — {branding.tagline}</div>
          <div className="text-xs">Pilot configuration: example rates and limits require validation before public launch.</div>
        </div>
      </footer>
    </div>
  );
}

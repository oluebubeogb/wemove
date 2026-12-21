import Link from "next/link";
import { ArrowRight, BatteryCharging, Building2, Car, CheckCircle2, Coins, Landmark, Leaf, MapPin, Route, ShieldCheck, Siren, Users, Wallet } from "lucide-react";
import { getBranding, SERVICE_BRANDS } from "@/lib/config";
import { getAuthUser } from "@/lib/auth";
import { listCorridors } from "@/lib/policy";
import type { CorridorRow } from "@/lib/policy";
import SignOutButton from "@/components/SignOutButton";

export const dynamic = "force-dynamic";

export default async function LandingPage() {
  const branding = await getBranding();
  let user = null;
  try {
    user = await getAuthUser();
  } catch {
    user = null;
  }
  let corridors: CorridorRow[] = [];
  try {
    corridors = (await listCorridors()).filter((c) => c.code.startsWith("LAG-IKE") || c.code === "LAG-LEK-VI" || c.code === "LAG-VI-LEK" || c.code === "LAG-YAB-CBD");
  } catch {
    corridors = [];
  }
  const launchBrands = SERVICE_BRANDS.filter((s) => ["Go", "Share", "Commute"].includes(s.code));

  return (
    <div className="min-h-screen bg-white" style={{ ["--brand-primary" as string]: branding.primary, ["--brand-primary-fg" as string]: branding.primaryFg, ["--brand-secondary" as string]: branding.secondary, ["--brand-soft" as string]: branding.soft } as React.CSSProperties}>
      <header className="sticky top-0 z-30 border-b border-slate-100 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={branding.logoUrl || "/logo.png"} alt={branding.name} className="h-10 w-auto object-contain" />
            <span className="text-lg font-bold tracking-tight text-slate-900">{branding.name}</span>
          </Link>
          <nav className="hidden items-center gap-6 text-sm font-medium text-slate-600 md:flex">
            <a href="#services" className="hover:text-slate-900">Services</a>
            <a href="#safety" className="hover:text-slate-900">Safety</a>
            <a href="#value" className="hover:text-slate-900">Shared value</a>
            <a href="#roles" className="hover:text-slate-900">For everyone</a>
          </nav>
          <div className="flex items-center gap-2">
            {user ? (
              <>
                <Link href="/app" className="hidden rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 sm:block">Open app</Link>
                <SignOutButton className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-brand-fg shadow-sm hover:brightness-110">Sign out</SignOutButton>
              </>
            ) : (
              <>
                <Link href="/login" className="rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100">Sign in</Link>
                <Link href="/signup" className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-brand-fg shadow-sm hover:brightness-110">Get started</Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        <section className="relative overflow-hidden bg-brand-soft/50">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 sm:px-6 lg:grid-cols-2 lg:items-center lg:py-20">
            <div>
              <h1 className="text-4xl font-extrabold leading-tight tracking-tight text-slate-900 sm:text-5xl">
                Safer journeys.<br />
                <span className="text-brand">Shared value.</span>
              </h1>
              <p className="mt-5 max-w-xl text-lg leading-relaxed text-slate-600">
                {branding.name} makes everyday travel easier. Book a ride in minutes, share the route with people going your way, and pay
                with your wallet, card, bank transfer or USSD. Every trip uses an electric car with a verified driver.
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                {user ? (
                  <>
                    <Link href="/app" className="inline-flex h-12 items-center gap-2 rounded-xl bg-brand px-6 text-base font-semibold text-brand-fg shadow-sm hover:brightness-110">
                      Open app <ArrowRight className="h-4 w-4" />
                    </Link>
                    <SignOutButton className="inline-flex h-12 items-center rounded-xl border border-slate-200 bg-white px-6 text-base font-semibold text-slate-800 hover:bg-slate-50">
                      Sign out
                    </SignOutButton>
                  </>
                ) : (
                  <>
                    <Link href="/signup" className="inline-flex h-12 items-center gap-2 rounded-xl bg-brand px-6 text-base font-semibold text-brand-fg shadow-sm hover:brightness-110">
                      Create your account <ArrowRight className="h-4 w-4" />
                    </Link>
                    <Link href="/login" className="inline-flex h-12 items-center rounded-xl border border-slate-200 bg-white px-6 text-base font-semibold text-slate-800 hover:bg-slate-50">
                      Sign in
                    </Link>
                  </>
                )}
              </div>
              <div className="mt-8 grid grid-cols-3 gap-4 text-sm">
                <div><div className="font-semibold text-slate-900">Electric cars</div><div className="text-slate-500">Clean, quiet rides</div></div>
                <div><div className="font-semibold text-slate-900">Verified boarding</div><div className="text-slate-500">PIN or QR code</div></div>
                <div><div className="font-semibold text-slate-900">Smart SOS</div><div className="text-slate-500">Help at one tap</div></div>
              </div>
            </div>

            <div className="relative">
              <div className="card overflow-hidden">
                <div className="flex items-center justify-between bg-brand px-5 py-4 text-brand-fg">
                  <div>
                    <div className="text-xs uppercase tracking-wide opacity-80">Shared ride</div>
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
                    <div className="flex justify-between"><span className="text-slate-600">Solo ride estimate</span><span className="line-through text-slate-400">₦4,950</span></div>
                    <div className="mt-1 flex justify-between"><span className="text-slate-600">Shared ride saving</span><span className="text-emerald-700">−20%</span></div>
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
                <div className="mt-0.5 text-slate-500">PIN and vehicle check</div>
              </div>
            </div>
          </div>
        </section>

        <section id="services" className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="max-w-2xl">
            <h2 className="text-3xl font-bold tracking-tight">Choose how you ride.</h2>
            <p className="mt-3 text-slate-600">Ride alone, share a seat or plan your daily commute. Pick what fits your day.</p>
          </div>
          <div className="mt-8 grid gap-4 sm:grid-cols-3">
            {launchBrands.map((s) => (
              <div key={s.code} className="card p-5 ring-1 ring-brand/20">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-900">{branding.name} {s.name}</span>
                </div>
                <p className="mt-2 text-sm text-slate-600">{s.description}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="safety" className="bg-slate-900 py-16 text-slate-100">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="max-w-2xl">
              <span className="text-xs font-semibold uppercase tracking-widest text-brand-secondary">Your safety</span>
              <h2 className="mt-2 text-3xl font-bold tracking-tight text-white">Safety on every trip.</h2>
              <p className="mt-3 text-slate-300">Know who is driving, who is riding and where you are at every step.</p>
            </div>
            <div className="mt-10 grid gap-5 md:grid-cols-3">
              {[
                { icon: <ShieldCheck className="h-5 w-5" />, title: "Verified boarding", text: "You get a PIN or QR code for your trip. The car and driver must match before boarding starts." },
                { icon: <Siren className="h-5 w-5" />, title: "Smart SOS", text: "One tap shares your live location and alerts our safety desk. They can listen or watch and send help." },
                { icon: <Route className="h-5 w-5" />, title: "Trip monitoring", text: "We flag unexpected stops, route changes and speeding during your trip." },
                { icon: <Users className="h-5 w-5" />, title: "Women Connect", text: "Women can ask for a female driver when one is available. We tell you if one cannot be found." },
                { icon: <Car className="h-5 w-5" />, title: "Inspected electric cars", text: "Every car is electric and must pass inspection. Cars with expired inspections cannot take trips." },
                { icon: <MapPin className="h-5 w-5" />, title: "Safe pickup points", text: "We check pickup areas and service zones before you book." },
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
              <span className="text-xs font-semibold uppercase tracking-widest text-brand">Shared value</span>
              <h2 className="mt-2 text-3xl font-bold tracking-tight">Fair prices. Clear value.</h2>
              <p className="mt-3 text-slate-600">You see your fare before you book. Drivers see their pay clearly. Every trip also supports your community.</p>
              <ul className="mt-6 space-y-3 text-sm text-slate-700">
                {[
                  "See the full fare before you confirm.",
                  "Use Carbon Credits to pay part or all of your ride.",
                  "Get discounts from government and sponsor programmes.",
                  "Earn rewards for shared rides and referrals.",
                  "Drivers get clear earnings, bonuses and secure payouts.",
                ].map((t) => (
                  <li key={t} className="flex gap-2.5"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-brand" />{t}</li>
                ))}
              </ul>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {[
                { icon: <Wallet className="h-5 w-5" />, title: "Pay your way", text: "Wallet, card, bank transfer or USSD. Use Carbon Credits for part payment." },
                { icon: <Coins className="h-5 w-5" />, title: "Driver rewards", text: "Drivers see their pay clearly and get paid on time." },
                { icon: <Landmark className="h-5 w-5" />, title: "Community benefit", text: "Public programmes and incentives are funded and tracked openly." },
                { icon: <Leaf className="h-5 w-5" />, title: "Clean rides", text: "Only electric cars. Charging partners offer rewards for verified drivers." },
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
            <h2 className="text-3xl font-bold tracking-tight">One account for everything.</h2>
            <p className="mt-3 max-w-2xl text-slate-600">Book rides, drive, manage a fleet or run a group commute. Add a new role when you need it.</p>
            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { icon: <Car className="h-5 w-5" />, title: "Passengers", text: "Book a ride, share with others, use credits and call SOS." },
                { icon: <Route className="h-5 w-5" />, title: "Drivers", text: "Go online, accept trips, check trips and get paid." },
                { icon: <Building2 className="h-5 w-5" />, title: "Fleet owners", text: "Register electric cars, track inspections and assign drivers." },
                { icon: <Users className="h-5 w-5" />, title: "Employers & groups", text: "Share commute budgets with your team or group." },
                { icon: <Siren className="h-5 w-5" />, title: "Safety desk", text: "Our team responds to SOS alerts and watches active trips." },
                { icon: <Landmark className="h-5 w-5" />, title: "Government", text: "See revenue from taxes and programme spending. No personal tracking." },
                { icon: <BatteryCharging className="h-5 w-5" />, title: "Partners", text: "Charging stations confirm redemptions and settle payments." },
                { icon: <ShieldCheck className="h-5 w-5" />, title: "Operations", text: "Manages accounts, fares, payments and safety." },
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
            <h2 className="text-2xl font-bold tracking-tight">Popular routes</h2>
            <p className="mt-2 text-sm text-slate-600">Shared rides work best on busy routes. These routes are live now:</p>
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
        </div>
      </footer>
    </div>
  );
}

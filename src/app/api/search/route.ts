import { api } from "@/lib/api";
import { hasRole, requireUser } from "@/lib/auth";
import { many } from "@/lib/db";
import { PILOT_PLACES } from "@/lib/address";

type SearchResult = {
  id: string;
  type: "page" | "person" | "trip" | "group" | "place" | "admin";
  title: string;
  subtitle?: string;
  href: string;
};

type PageDef = { href: string; label: string; roles: string[]; keywords: string };

const PAGES: PageDef[] = [
  { href: "/app", label: "Book a ride", roles: ["passenger"], keywords: "book ride go share commute car travel home work" },
  { href: "/app/trips", label: "My trips", roles: ["passenger"], keywords: "trips history rides bookings completed cancelled" },
  { href: "/app/wallet", label: "Wallet & credits", roles: ["passenger"], keywords: "wallet top up balance carbon credits rewards referral payments" },
  { href: "/app/profile", label: "Profile", roles: ["passenger"], keywords: "profile account settings places emergency contacts" },
  { href: "/driver", label: "Driver", roles: ["driver"], keywords: "driver drive requests online corridor earnings bonuses" },
  { href: "/fleet", label: "Fleet & vehicles", roles: ["fleet_owner"], keywords: "fleet vehicles ev cars inspection assign" },
  { href: "/group", label: "Groups & commute", roles: ["employer"], keywords: "group groups commute budget members circle employer" },
  { href: "/partner", label: "Partner", roles: ["partner"], keywords: "partner charging incentives redemption" },
  { href: "/safety", label: "Safety desk", roles: ["safety_desk"], keywords: "safety sos incident exceptions cases reports" },
  { href: "/government", label: "Government", roles: ["government"], keywords: "government levies tax revenue remittances programmes" },
  { href: "/admin", label: "Admin console", roles: ["admin"], keywords: "admin console settings" },
];

const ADMIN_TABS: Array<{ id: string; label: string; keywords: string }> = [
  { id: "overview", label: "Reconciliation overview", keywords: "overview reconciliation settlement checks" },
  { id: "drivers", label: "Drivers", keywords: "drivers onboarding approve suspend" },
  { id: "users", label: "Users", keywords: "users accounts roles deactivate people" },
  { id: "roles", label: "Roles & permissions", keywords: "roles permissions custom access" },
  { id: "fares", label: "Fare policies", keywords: "fares fare policy pricing" },
  { id: "taxes", label: "Tax & levy rules", keywords: "tax taxes levy rules government" },
  { id: "carbon", label: "Carbon Credits", keywords: "carbon credits rules grant" },
  { id: "programmes", label: "Programmes & budgets", keywords: "programmes budgets sponsor subsidy incentive" },
  { id: "payouts", label: "Payouts", keywords: "payouts driver payable pay" },
  { id: "bonuses", label: "Driver bonuses", keywords: "bonuses driver incentive claims" },
  { id: "remittances", label: "Remittances", keywords: "remittances government maker checker" },
  { id: "ledger", label: "Ledger", keywords: "ledger accounts entries trial balance" },
  { id: "geofences", label: "Geofences", keywords: "geofences zones areas map polygon" },
  { id: "policy", label: "State policy packs", keywords: "policy pack state rules" },
  { id: "branding", label: "Branding", keywords: "branding logo colours name tagline" },
  { id: "integrations", label: "Integrations", keywords: "integrations smart sos payments maps redis google" },
  { id: "audit", label: "Audit trail", keywords: "audit trail events log" },
];

/**
 * GET /api/search?q= - gate-aware global search.
 * Every query is live against the database, so new trips and groups appear at once.
 * Results are limited to rows the signed-in user is allowed to see.
 */
export const GET = api(async (req) => {
  const user = await requireUser();
  const q = (new URL(req.url).searchParams.get("q") || "").trim().toLowerCase().slice(0, 80);
  const like = `%${q.replace(/[%_]/g, " ")}%`;
  const isAdmin = hasRole(user, "admin");
  const canPassenger = isAdmin || hasRole(user, "passenger");
  const canDrive = isAdmin || hasRole(user, "driver");
  const canSafety = isAdmin || hasRole(user, "safety_desk");
  const canFleet = isAdmin || hasRole(user, "fleet_owner");
  const canGroup = isAdmin || hasRole(user, "employer");
  const canPartner = isAdmin || hasRole(user, "partner");

  const results: SearchResult[] = [];

  // Navigation pages the user can open.
  const pages = PAGES.filter((p) => isAdmin || p.roles.some((r) => user.roles.includes(r)));
  for (const p of pages) {
    if (!q || p.label.toLowerCase().includes(q) || p.keywords.includes(q)) {
      results.push({ id: `page:${p.href}`, type: "page", title: p.label, subtitle: "Open page", href: p.href });
    }
  }
  if (isAdmin) {
    for (const t of ADMIN_TABS) {
      if (q && (t.label.toLowerCase().includes(q) || t.keywords.includes(q))) {
        results.push({ id: `admin:${t.id}`, type: "admin", title: t.label, subtitle: "Admin console", href: `/admin?tab=${t.id}` });
      }
    }
  }

  if (!q) {
    // Autosuggest defaults: allowed pages plus nearby pilot places for riders.
    if (canPassenger) {
      for (const p of PILOT_PLACES.slice(0, 5)) {
        results.push({ id: `place:${p.label}`, type: "place", title: p.label, subtitle: p.address, href: `/app?to=${encodeURIComponent(p.label)}` });
      }
    }
    return { results: results.slice(0, 20), query: q };
  }

  // People: admins and the safety desk see a directory; other roles see only people they share a group or trip with.
  if (canSafety) {
    const people = await many<{ id: string; full_name: string; username: string; email: string | null }>(
      `SELECT id, full_name, username, email FROM users
       WHERE is_active AND (full_name ILIKE $1 OR username ILIKE $1 OR COALESCE(email,'') ILIKE $1)
       ORDER BY full_name LIMIT 8`,
      [like]
    );
    for (const p of people) {
      results.push({
        id: `person:${p.id}`, type: "person", title: p.full_name, subtitle: `@${p.username}${isAdmin && p.email ? ` · ${p.email}` : ""}`,
        href: isAdmin ? `/admin?tab=users&q=${encodeURIComponent(p.username)}` : "/safety",
      });
    }
  } else {
    const people = await many<{ id: string; full_name: string; username: string }>(
      `SELECT DISTINCT u.id, u.full_name, u.username FROM users u
       WHERE u.is_active AND (u.full_name ILIKE $1 OR u.username ILIKE $1) AND (
         u.id = $2
         OR u.id IN (
           SELECT gm2.user_id FROM group_members gm1 JOIN group_members gm2 ON gm2.group_id = gm1.group_id
           WHERE gm1.user_id = $2 AND gm1.status = 'active' AND gm2.status = 'active' AND gm2.user_id IS NOT NULL
         )
         OR u.id IN (
           SELECT t.driver_user_id FROM trips t JOIN bookings b ON b.trip_id = t.id
           WHERE (b.sponsor_user_id = $2 OR b.traveller_user_id = $2) AND t.driver_user_id IS NOT NULL
         )
       ) ORDER BY u.full_name LIMIT 8`,
      [like, user.id]
    );
    for (const p of people) {
      results.push({ id: `person:${p.id}`, type: "person", title: p.full_name, subtitle: `@${p.username}`, href: p.id === user.id ? "/app/profile" : "/group" });
    }
  }

  // Trips / rides. Queries run live, so new bookings show up in search at once.
  if (canSafety) {
    const trips = await many<{ id: string; ref: string; category: string; status: string; corridor_code: string | null; created_at: string }>(
      `SELECT id, ref, category, status, corridor_code, created_at FROM trips
       WHERE ref ILIKE $1 OR category ILIKE $1 OR status ILIKE $1 OR COALESCE(corridor_code,'') ILIKE $1
       ORDER BY created_at DESC LIMIT 8`,
      [like]
    );
    for (const t of trips) {
      results.push({
        id: `trip:${t.id}`, type: "trip", title: `Trip ${t.ref}`,
        subtitle: `${t.category} · ${t.status.replace(/_/g, " ")}${t.corridor_code ? ` · ${t.corridor_code}` : ""} · ${new Date(t.created_at).toLocaleDateString()}`,
        href: "/safety",
      });
    }
  }
  if (isAdmin) {
    const incidents = await many<{ id: string; status: string; full_name: string; started_at: string }>(
      `SELECT si.id, si.status, u.full_name, si.started_at FROM safety_incidents si JOIN users u ON u.id = si.user_id
       WHERE u.full_name ILIKE $1 OR si.status ILIKE $1 ORDER BY si.started_at DESC LIMIT 5`,
      [like]
    );
    for (const i of incidents) {
      results.push({ id: `incident:${i.id}`, type: "trip", title: `SOS · ${i.full_name}`, subtitle: `${i.status.replace(/_/g, " ")} · ${new Date(i.started_at).toLocaleString()}`, href: "/safety" });
    }
  }
  let bookings: Array<{ id: string; ref: string; category: string; status: string; origin: { label?: string } | null; destination: { label?: string } | null; created_at: string; trip_id: string | null }> = [];
  if (canPassenger) {
    bookings = await many(
      `SELECT b.id, b.ref, b.category, b.status, b.origin, b.destination, b.created_at, b.trip_id
       FROM bookings b
       WHERE ($3::boolean OR b.sponsor_user_id = $2 OR b.traveller_user_id = $2)
         AND (b.ref ILIKE $1 OR b.category ILIKE $1 OR b.status ILIKE $1 OR COALESCE(b.origin->>'label','') ILIKE $1 OR COALESCE(b.destination->>'label','') ILIKE $1)
       ORDER BY b.created_at DESC LIMIT 8`,
      [like, user.id, isAdmin]
    );
  }
  for (const b of bookings) {
    results.push({
      id: `booking:${b.id}`, type: "trip", title: b.ref,
      subtitle: `${b.origin?.label || "Pickup"} → ${b.destination?.label || "Drop-off"} · ${b.category} · ${b.status.replace(/_/g, " ")}`,
      href: isAdmin ? "/admin?tab=overview" : "/app/trips",
    });
  }
  if (canDrive) {
    const trips = await many<{ id: string; ref: string; category: string; status: string; corridor_code: string | null }>(
      `SELECT t.id, t.ref, t.category, t.status, t.corridor_code FROM trips t
       WHERE (t.driver_user_id = $2 OR ($3::boolean AND t.status = 'searching' AND t.driver_user_id IS NULL))
         AND (t.ref ILIKE $1 OR t.category ILIKE $1 OR t.status ILIKE $1 OR COALESCE(t.corridor_code,'') ILIKE $1)
       ORDER BY t.created_at DESC LIMIT 8`,
      [like, user.id, user.roles.includes("driver")]
    );
    for (const t of trips) {
      results.push({
        id: `drivertrip:${t.id}`, type: "trip", title: `Trip ${t.ref}`,
        subtitle: `${t.category} · ${t.status.replace(/_/g, " ")}${t.corridor_code ? ` · ${t.corridor_code}` : ""}`,
        href: "/driver",
      });
    }
  }

  // Groups: own groups for members; all groups for admins.
  if (canGroup || isAdmin) {
    const groups = await many<{ id: string; name: string; type: string }>(
      `SELECT DISTINCT g.id, g.name, g.type FROM groups g
       LEFT JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = $2 AND gm.status = 'active'
       WHERE ($3::boolean OR gm.id IS NOT NULL) AND g.name ILIKE $1 ORDER BY g.name LIMIT 8`,
      [like, user.id, isAdmin]
    );
    for (const g of groups) {
      results.push({ id: `group:${g.id}`, type: "group", title: g.name, subtitle: g.type.replace(/_/g, " "), href: "/group" });
    }
  }

  // Fleet vehicles for fleet owners and admins.
  if (canFleet) {
    const vehicles = await many<{ id: string; plate: string; make: string; model: string; status: string }>(
      `SELECT v.id, v.plate, v.make, v.model, v.status FROM vehicles v
       WHERE ($3::boolean OR v.owner_user_id = $2)
         AND (v.plate ILIKE $1 OR v.make ILIKE $1 OR v.model ILIKE $1 OR v.public_identifier ILIKE $1)
       ORDER BY v.created_at DESC LIMIT 6`,
      [like, user.id, isAdmin]
    );
    for (const v of vehicles) {
      results.push({ id: `vehicle:${v.id}`, type: "trip", title: `${v.make} ${v.model} · ${v.plate}`, subtitle: `EV · ${v.status}`, href: "/fleet" });
    }
  }
  if (canPartner && ("partner".includes(q) || "redemption".includes(q) || "charge".includes(q))) {
    results.push({ id: "page:/partner", type: "page", title: "Partner portal", subtitle: "Confirm redemptions", href: "/partner" });
  }

  // Places: book a ride straight from search.
  if (canPassenger) {
    for (const p of PILOT_PLACES) {
      if (`${p.label} ${p.address}`.toLowerCase().includes(q)) {
        results.push({ id: `place:${p.label}`, type: "place", title: p.label, subtitle: p.address, href: `/app?to=${encodeURIComponent(p.label)}` });
      }
    }
  }

  const seen = new Set<string>();
  const unique = results.filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)));
  return { results: unique.slice(0, 24), query: q };
});

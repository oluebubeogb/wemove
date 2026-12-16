import type { LatLng } from "./geo";

export type PlaceResult = { label: string; address: string; lat: number; lng: number; source: string };

/** Known pilot places used as an offline/fallback gazetteer. */
export const PILOT_PLACES: PlaceResult[] = [
  { label: "Ikeja City Mall", address: "Obafemi Awolowo Way, Alausa, Ikeja, Lagos", lat: 6.6112, lng: 3.3587, source: "local" },
  { label: "Ikeja Computer Village", address: "Otis Street, Ikeja, Lagos", lat: 6.5966, lng: 3.3436, source: "local" },
  { label: "Murtala Muhammed Airport (MMIA)", address: "Airport Road, Ikeja, Lagos", lat: 6.5774, lng: 3.3216, source: "local" },
  { label: "Maryland", address: "Ikorodu Road, Maryland, Lagos", lat: 6.5713, lng: 3.3686, source: "local" },
  { label: "Yaba (Sabo)", address: "Herbert Macaulay Way, Yaba, Lagos", lat: 6.5158, lng: 3.3775, source: "local" },
  { label: "Lagos Island (Marina)", address: "Marina Road, Lagos Island, Lagos", lat: 6.4491, lng: 3.3937, source: "local" },
  { label: "Victoria Island (Adeola Odeku)", address: "Adeola Odeku Street, Victoria Island, Lagos", lat: 6.4281, lng: 3.4219, source: "local" },
  { label: "Lekki Phase 1", address: "Admiralty Way, Lekki Phase 1, Lagos", lat: 6.4415, lng: 3.4708, source: "local" },
  { label: "Ajah", address: "Lekki-Epe Expressway, Ajah, Lagos", lat: 6.4667, lng: 3.5667, source: "local" },
  { label: "Surulere (Ojuelegba)", address: "Masha Road, Surulere, Lagos", lat: 6.5002, lng: 3.3569, source: "local" },
  { label: "Ikorodu Town", address: "Ikorodu, Lagos", lat: 6.6194, lng: 3.5105, source: "local" },
  { label: "Festac Town", address: "2nd Avenue, Festac Town, Lagos", lat: 6.4667, lng: 3.2833, source: "local" },
  { label: "Apapa Port", address: "Wharf Road, Apapa, Lagos", lat: 6.4433, lng: 3.3647, source: "local" },
  { label: "Oshodi Transport Interchange", address: "Oshodi, Lagos", lat: 6.5561, lng: 3.3421, source: "local" },
];

function searchLocal(q: string): PlaceResult[] {
  const needle = q.toLowerCase().trim();
  if (!needle) return PILOT_PLACES.slice(0, 6);
  return PILOT_PLACES.filter((p) => `${p.label} ${p.address}`.toLowerCase().includes(needle));
}

/**
 * Search addresses. Uses Mapbox when MAPBOX_TOKEN is set, otherwise
 * OpenStreetMap Nominatim, and always falls back to the local pilot gazetteer.
 */
export async function searchPlaces(q: string): Promise<PlaceResult[]> {
  const query = q.trim();
  const local = searchLocal(query);
  if (query.length < 2) return local;

  const token = process.env.MAPBOX_TOKEN;
  if (token) {
    try {
      const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json?country=ng&limit=6&proximity=3.3792,6.5244&access_token=${token}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(3500) });
      if (res.ok) {
        const data = (await res.json()) as { features?: Array<{ place_name: string; text: string; center: [number, number] }> };
        const results = (data.features || []).map((f) => ({
          label: f.text,
          address: f.place_name,
          lng: f.center[0],
          lat: f.center[1],
          source: "mapbox",
        }));
        if (results.length > 0) return [...results, ...local].slice(0, 8);
      }
    } catch {
      // fall through
    }
  }

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=ng&limit=6&q=${encodeURIComponent(query)}`;
    const res = await fetch(url, {
      headers: { "User-Agent": "WeMove-PWA/0.1 (pilot)" },
      signal: AbortSignal.timeout(3500),
    });
    if (res.ok) {
      const data = (await res.json()) as Array<{ display_name: string; name?: string; lat: string; lon: string }>;
      const results = data.map((d) => ({
        label: d.name || d.display_name.split(",")[0],
        address: d.display_name,
        lat: Number(d.lat),
        lng: Number(d.lon),
        source: "osm",
      }));
      if (results.length > 0) return [...results, ...local].slice(0, 8);
    }
  } catch {
    // fall through to local
  }

  return local.slice(0, 8);
}

/** Road route via Mapbox directions if configured, else estimated path. */
export async function routeBetween(a: LatLng, b: LatLng): Promise<{ distanceKm: number; durationMin: number; path: [number, number][]; source: string } | null> {
  const token = process.env.MAPBOX_TOKEN;
  if (!token) return null;
  try {
    const url = `https://api.mapbox.com/directions/v5/mapbox/driving/${a.lng},${a.lat};${b.lng},${b.lat}?geometries=geojson&overview=full&access_token=${token}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    const data = (await res.json()) as { routes?: Array<{ distance: number; duration: number; geometry: { coordinates: [number, number][] } }> };
    const r = data.routes?.[0];
    if (!r) return null;
    return {
      distanceKm: Number((r.distance / 1000).toFixed(2)),
      durationMin: Math.max(2, Math.round(r.duration / 60)),
      path: r.geometry.coordinates,
      source: "mapbox",
    };
  } catch {
    return null;
  }
}

/**
 * AI address snap / import using Replicate. Returns a normalised address
 * suggestion for messy free-text landmarks. Disabled when no token is set.
 */
export async function snapAddressWithReplicate(rawAddress: string): Promise<{ suggestion: string; source: string } | null> {
  const token = process.env.REPLICATE_API_TOKEN;
  if (!token) return null;
  const model = process.env.REPLICATE_ADDRESS_MODEL || "black-forest-labs/flux-schnell";
  try {
    const res = await fetch("https://api.replicate.com/v1/predictions", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "wait" },
      body: JSON.stringify({
        version: model,
        input: {
          prompt: `Normalise this Nigerian street address into one clean line with landmark, area, city, state: "${rawAddress.slice(0, 300)}"`,
        },
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { output?: string | string[] };
    const out = Array.isArray(data.output) ? data.output.join(" ") : data.output;
    if (!out) return null;
    return { suggestion: String(out).trim(), source: "replicate" };
  } catch {
    return null;
  }
}

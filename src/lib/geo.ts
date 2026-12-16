export type LatLng = { lat: number; lng: number };
export type Point = [number, number]; // [lng, lat]

const EARTH_RADIUS_KM = 6371.0088;
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function bearingDeg(a: LatLng, b: LatLng): number {
  const y = Math.sin(toRad(b.lng - a.lng)) * Math.cos(toRad(b.lat));
  const x =
    Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
    Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lng - a.lng));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function angleDiff(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/** True when two travel directions are broadly the same (within maxDeg). */
export function directionCompatible(a: LatLng, b: LatLng, c: LatLng, d: LatLng, maxDeg = 60): boolean {
  return angleDiff(bearingDeg(a, b), bearingDeg(c, d)) <= maxDeg;
}

/** Ray-casting point-in-polygon. Polygon is an array of [lng, lat]. */
export function pointInPolygon(point: LatLng, polygon: Point[]): boolean {
  if (!polygon || polygon.length < 3) return false;
  const x = point.lng;
  const y = point.lat;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0];
    const yi = polygon[i][1];
    const xj = polygon[j][0];
    const yj = polygon[j][1];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Distance in km from a point to a polygon edge (0 when inside). */
export function distanceToPolygonKm(point: LatLng, polygon: Point[]): number {
  if (pointInPolygon(point, polygon)) return 0;
  let min = Infinity;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const d = distanceToSegmentKm(point, { lng: polygon[j][0], lat: polygon[j][1] }, { lng: polygon[i][0], lat: polygon[i][1] });
    if (d < min) min = d;
  }
  return min;
}

/**
 * Point-in-polygon with hysteresis. A point within `marginKm` outside the
 * boundary keeps its previous state, so GPS drift at a boundary does not
 * flip jurisdiction, tax or alarms.
 */
export function pointInPolygonWithHysteresis(
  point: LatLng,
  polygon: Point[],
  previousInside: boolean | undefined,
  marginKm = 0.25
): boolean {
  if (pointInPolygon(point, polygon)) return true;
  if (previousInside === true && distanceToPolygonKm(point, polygon) <= marginKm) return true;
  return false;
}

export function polygonCentroid(polygon: Point[]): LatLng {
  let lng = 0;
  let lat = 0;
  for (const p of polygon) {
    lng += p[0];
    lat += p[1];
  }
  return { lng: lng / polygon.length, lat: lat / polygon.length };
}

export function distanceToSegmentKm(p: LatLng, a: LatLng, b: LatLng): number {
  // Local equirectangular projection is accurate enough for city distances.
  const latRef = toRad((a.lat + b.lat + p.lat) / 3);
  const kx = Math.cos(latRef) * 111.32;
  const ky = 110.574;
  const ax = a.lng * kx;
  const ay = a.lat * ky;
  const bx = b.lng * kx;
  const by = b.lat * ky;
  const px = p.lng * kx;
  const py = p.lat * ky;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

export function pathLengthKm(path: Point[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    total += haversineKm({ lng: path[i - 1][0], lat: path[i - 1][1] }, { lng: path[i][0], lat: path[i][1] });
  }
  return total;
}

export type Projection = { alongKm: number; offsetKm: number; point: LatLng; segmentIndex: number };

/** Project a point onto a polyline path. Returns distance along the path and offset. */
export function projectOntoPath(point: LatLng, path: Point[]): Projection {
  if (path.length === 0) return { alongKm: 0, offsetKm: Infinity, point, segmentIndex: 0 };
  if (path.length === 1) {
    const only = { lng: path[0][0], lat: path[0][1] };
    return { alongKm: 0, offsetKm: haversineKm(point, only), point: only, segmentIndex: 0 };
  }
  let best: Projection = { alongKm: 0, offsetKm: Infinity, point: { lng: path[0][0], lat: path[0][1] }, segmentIndex: 0 };
  let cumulative = 0;
  for (let i = 1; i < path.length; i++) {
    const a = { lng: path[i - 1][0], lat: path[i - 1][1] };
    const b = { lng: path[i][0], lat: path[i][1] };
    const segLen = haversineKm(a, b);
    const latRef = toRad((a.lat + b.lat + point.lat) / 3);
    const kx = Math.cos(latRef) * 111.32;
    const ky = 110.574;
    const ax = a.lng * kx, ay = a.lat * ky;
    const bx = b.lng * kx, by = b.lat * ky;
    const px = point.lng * kx, py = point.lat * ky;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const proj = { lng: a.lng + (b.lng - a.lng) * t, lat: a.lat + (b.lat - a.lat) * t };
    const offset = haversineKm(point, proj);
    if (offset < best.offsetKm) {
      best = { alongKm: cumulative + segLen * t, offsetKm: offset, point: proj, segmentIndex: i - 1 };
    }
    cumulative += segLen;
  }
  return best;
}

/** Fraction (0..1) of path B that lies within `bufferKm` of path A. */
export function routeOverlapFraction(pathA: Point[], pathB: Point[], bufferKm = 0.6): number {
  if (pathA.length < 2 || pathB.length < 2) return 0;
  const samples = 24;
  let covered = 0;
  for (let i = 0; i <= samples; i++) {
    const p = sampleAlongPath(pathB, i / samples);
    if (p && projectOntoPath(p, pathA).offsetKm <= bufferKm) covered++;
  }
  return covered / (samples + 1);
}

export function sampleAlongPath(path: Point[], t: number): LatLng | null {
  if (path.length === 0) return null;
  if (path.length === 1) return { lng: path[0][0], lat: path[0][1] };
  const total = pathLengthKm(path);
  const target = Math.max(0, Math.min(1, t)) * total;
  let acc = 0;
  for (let i = 1; i < path.length; i++) {
    const a = { lng: path[i - 1][0], lat: path[i - 1][1] };
    const b = { lng: path[i][0], lat: path[i][1] };
    const seg = haversineKm(a, b);
    if (acc + seg >= target || i === path.length - 1) {
      const f = seg === 0 ? 0 : (target - acc) / seg;
      return { lng: a.lng + (b.lng - a.lng) * f, lat: a.lat + (b.lat - a.lat) * f };
    }
    acc += seg;
  }
  return null;
}

/** Build a simple road-aligned-ish path between two points (fallback when no routing provider). */
export function simplePath(a: LatLng, b: LatLng): Point[] {
  // Add a gentle midpoint offset so the path is not a straight line.
  const mid = { lng: (a.lng + b.lng) / 2, lat: (a.lat + b.lat) / 2 };
  const dx = b.lng - a.lng;
  const dy = b.lat - a.lat;
  const bend = 0.08;
  const ctrl = { lng: mid.lng - dy * bend, lat: mid.lat + dx * bend };
  const pts: Point[] = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const lng = (1 - t) ** 2 * a.lng + 2 * (1 - t) * t * ctrl.lng + t ** 2 * b.lng;
    const lat = (1 - t) ** 2 * a.lat + 2 * (1 - t) * t * ctrl.lat + t ** 2 * b.lat;
    pts.push([Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
  }
  return pts;
}

export function toPoint(latLng: LatLng): Point {
  return [latLng.lng, latLng.lat];
}

export function fromPoint(p: Point): LatLng {
  return { lng: p[0], lat: p[1] };
}

/** Estimate road distance/duration when no routing provider is configured. */
export function estimateRoadTrip(a: LatLng, b: LatLng): { distanceKm: number; durationMin: number; path: Point[] } {
  const straight = haversineKm(a, b);
  const distanceKm = Math.max(0.5, straight * 1.35);
  const durationMin = Math.max(4, Math.round((distanceKm / 24) * 60));
  return { distanceKm: Number(distanceKm.toFixed(2)), durationMin, path: simplePath(a, b) };
}

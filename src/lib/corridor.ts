import {
  angleDiff,
  bearingDeg,
  fromPoint,
  haversineKm,
  pathLengthKm,
  projectOntoPath,
  routeOverlapFraction,
  simplePath,
  type LatLng,
  type Point,
} from "./geo";

export type PoolConstraints = {
  maxExtraStops: number;
  maxAddedMinutes: number;
  maxAddedPct: number;
  maxWalkM: number;
  accessibleMaxWalkM: number;
  departureWindowMin: number;
  avgSpeedKmh: number;
  stopDwellMin: number;
  overlapMin: number;
  directionToleranceDeg: number;
  overlapBufferKm: number;
};

export const DEFAULT_POOL_CONSTRAINTS: PoolConstraints = {
  maxExtraStops: 2,
  maxAddedMinutes: 10,
  maxAddedPct: 20,
  maxWalkM: 300,
  accessibleMaxWalkM: 50,
  departureWindowMin: 45,
  avgSpeedKmh: 24,
  stopDwellMin: 2,
  overlapMin: 0.5,
  directionToleranceDeg: 60,
  overlapBufferKm: 1.2,
};

export type PoolRequest = {
  origin: LatLng;
  destination: LatLng;
  departureAt: Date;
  partySize: number;
  accessible?: boolean;
  womenConnect?: boolean;
};

export type PoolCandidate = {
  tripId?: string;
  path: Point[];
  departureAt: Date;
  seatsAvailable: number;
  existingStops?: number;
  driverGender?: "female" | "male" | "unknown";
  blocked?: boolean;
  corridorPath?: Point[];
};

export type PoolEvaluation = {
  feasible: boolean;
  reasons: string[];
  score: number;
  detourKm: number;
  addedMinutes: number;
  addedPct: number;
  walkM: number;
  overlap: number;
  pickupAlongKm: number;
  dropoffAlongKm: number;
  routePath: Point[];
  pickupProjection: LatLng;
  dropoffProjection: LatLng;
};

/**
 * Evaluate whether a passenger journey can be inserted into an existing or
 * planned shared trip. Hard safety and legal constraints are never traded
 * away for a better score.
 */
export function evaluatePoolCandidate(
  request: PoolRequest,
  candidate: PoolCandidate,
  constraints: PoolConstraints = DEFAULT_POOL_CONSTRAINTS
): PoolEvaluation {
  const reasons: string[] = [];
  const path = candidate.corridorPath && candidate.corridorPath.length >= 2 ? candidate.corridorPath : candidate.path;
  const passengerPath = simplePath(request.origin, request.destination);
  const directKm = Math.max(0.1, haversineKm(request.origin, request.destination));

  // 1. Capacity & blocks
  if (candidate.seatsAvailable < request.partySize) reasons.push("Not enough seats");
  if (candidate.blocked) reasons.push("Blocked pairing");

  // 2. Women Connect strict preference: never silently overridden.
  if (request.womenConnect && candidate.driverGender && candidate.driverGender !== "female") {
    reasons.push("Women Connect preference unavailable for this driver");
  }

  // 3. Departure window
  const depDiffMin = Math.abs(candidate.departureAt.getTime() - request.departureAt.getTime()) / 60000;
  if (depDiffMin > constraints.departureWindowMin) reasons.push("Outside departure window");

  // 4. Direction: opposite-direction nearby riders must not be pooled.
  const candStart = fromPoint(path[0]);
  const candEnd = fromPoint(path[path.length - 1]);
  const dirRequest = bearingDeg(request.origin, request.destination);
  const dirCandidate = bearingDeg(candStart, candEnd);
  const dirDiff = angleDiff(dirRequest, dirCandidate);
  if (dirDiff > constraints.directionToleranceDeg) reasons.push("Travel direction does not match");

  // 5. Route overlap
  const overlap = path.length >= 2 ? routeOverlapFraction(path, passengerPath, constraints.overlapBufferKm) : 0;
  if (overlap < constraints.overlapMin) reasons.push("Route overlap is too low");

  // 6. Pickup / drop-off on corridor & insertion order
  const pickup = projectOntoPath(request.origin, path);
  const dropoff = projectOntoPath(request.destination, path);
  const walkM = Math.round(pickup.offsetKm * 1000);
  const maxWalkM = request.accessible ? constraints.accessibleMaxWalkM : constraints.maxWalkM;
  if (walkM > maxWalkM) reasons.push(request.accessible ? "Accessible pickup requires step-free access" : "Pickup walk is too far");
  if (dropoff.alongKm - pickup.alongKm < Math.min(0.5, directKm * 0.3)) reasons.push("Pickup and drop-off order is not feasible");

  // 7. Detour in road-network time (deviation to pickup and drop-off + dwell)
  const extraStops = 2;
  const detourKm = 2 * (pickup.offsetKm + dropoff.offsetKm);
  const addedMinutes = (detourKm / constraints.avgSpeedKmh) * 60 + extraStops * constraints.stopDwellMin;
  const baseDurationMin = Math.max(1, (pathLengthKm(path) / constraints.avgSpeedKmh) * 60);
  const addedPct = (addedMinutes / baseDurationMin) * 100;
  if (extraStops > constraints.maxExtraStops) reasons.push("Too many additional stops");
  if (addedMinutes > constraints.maxAddedMinutes) reasons.push("Detour exceeds added-time limit");
  if (addedPct > constraints.maxAddedPct) reasons.push("Detour exceeds added-percentage limit");

  // Build the new route: existing path with detour points inserted at projections.
  const routePath: Point[] = [];
  for (let i = 0; i < path.length; i++) {
    const p = fromPoint(path[i]);
    const along = projectOntoPath(p, path).alongKm;
    if (i === 0 && pickup.alongKm <= 0.01) routePath.push([request.origin.lng, request.origin.lat]);
    if (i > 0) {
      const prevAlong = projectOntoPath(fromPoint(path[i - 1]), path).alongKm;
      if (pickup.alongKm > prevAlong && pickup.alongKm <= along) routePath.push(pickup.point.lng !== undefined ? [pickup.point.lng, pickup.point.lat] : path[i]);
      if (dropoff.alongKm > prevAlong && dropoff.alongKm <= along && dropoff.alongKm !== pickup.alongKm) {
        routePath.push([dropoff.point.lng, dropoff.point.lat]);
      }
    }
    routePath.push(path[i]);
  }

  const feasible = reasons.length === 0;
  // Lower score is better: little detour, short walk, strong overlap, more free seats.
  const score =
    addedMinutes * 2 + walkM / 100 + (1 - overlap) * 10 - Math.min(candidate.seatsAvailable, 4) * 0.1 + (depDiffMin / constraints.departureWindowMin) * 1.5;

  return {
    feasible,
    reasons,
    score: Number(score.toFixed(3)),
    detourKm: Number(detourKm.toFixed(3)),
    addedMinutes: Number(addedMinutes.toFixed(2)),
    addedPct: Number(addedPct.toFixed(1)),
    walkM,
    overlap: Number(overlap.toFixed(3)),
    pickupAlongKm: Number(pickup.alongKm.toFixed(3)),
    dropoffAlongKm: Number(dropoff.alongKm.toFixed(3)),
    routePath,
    pickupProjection: pickup.point,
    dropoffProjection: dropoff.point,
  };
}

export type RankedCandidate<T extends PoolCandidate> = { candidate: T; evaluation: PoolEvaluation };

/** Stage 5: rank feasible combinations by score (pickup time, detour, overlap, seats). */
export function rankCandidates<T extends PoolCandidate>(
  request: PoolRequest,
  candidates: T[],
  constraints: PoolConstraints = DEFAULT_POOL_CONSTRAINTS
): RankedCandidate<T>[] {
  return candidates
    .map((candidate) => ({ candidate, evaluation: evaluatePoolCandidate(request, candidate, constraints) }))
    .filter((r) => r.evaluation.feasible)
    .sort((a, b) => a.evaluation.score - b.evaluation.score);
}

/** Build initial manifest stops for a new trip carrying one booking party. */
export function manifestForNewTrip(
  bookingId: string,
  origin: LatLng,
  destination: LatLng,
  partySize: number
): Array<Record<string, unknown>> {
  return [
    { bookingId, type: "pickup", lat: origin.lat, lng: origin.lng, partySize, status: "pending", seq: 0 },
    { bookingId, type: "dropoff", lat: destination.lat, lng: destination.lng, partySize, status: "pending", seq: 1 },
  ];
}

/** Insert a joined booking's stops into an existing manifest (ordered by sequence). */
export type ManifestStop = { bookingId?: string; type?: string; seq: number; [key: string]: unknown };

export function insertStopsIntoManifest(
  manifest: ManifestStop[],
  bookingId: string,
  origin: LatLng,
  destination: LatLng,
  partySize: number,
  pickupSeq: number,
  dropoffSeq: number
): ManifestStop[] {
  const next: ManifestStop[] = manifest.map((s) => ({ ...s, seq: Number(s.seq) }));
  next.push({ bookingId, type: "pickup", lat: origin.lat, lng: origin.lng, partySize, status: "pending", seq: pickupSeq });
  next.push({ bookingId, type: "dropoff", lat: destination.lat, lng: destination.lng, partySize, status: "pending", seq: dropoffSeq });
  // Push existing stops that collide with the insertion position.
  for (const stop of next) {
    if (stop.bookingId === bookingId) continue;
    if (stop.seq >= pickupSeq && stop.seq < dropoffSeq) stop.seq = stop.seq + 0.5;
    if (stop.seq >= dropoffSeq) stop.seq = stop.seq + 1;
  }
  return next
    .sort((a, b) => Number(a.seq) - Number(b.seq))
    .map((s, i) => ({ ...s, seq: i }));
}

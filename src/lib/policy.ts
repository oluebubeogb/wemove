import { many, one } from "./db";
import { PILOT_STATE } from "./config";
import type { CarbonRule, FarePolicy, TaxRule } from "./fare";
import {
  directionCompatible,
  fromPoint,
  haversineKm,
  pointInPolygon,
  pointInPolygonWithHysteresis,
  routeOverlapFraction,
  simplePath,
  type LatLng,
  type Point,
} from "./geo";

export type GeofenceRow = {
  id: string;
  name: string;
  class: string;
  jurisdiction: string;
  polygon: Point[];
  version: number;
  active: boolean;
  rules: Record<string, unknown>;
};

export async function listGeofences(activeOnly = true): Promise<GeofenceRow[]> {
  return many<GeofenceRow>(
    `SELECT id, name, class, jurisdiction, polygon, version, active, rules FROM geofences ${activeOnly ? "WHERE active = TRUE" : ""} ORDER BY class, name`
  );
}

export type JurisdictionResolution = {
  jurisdiction: string;
  geofenceVersion: number;
  insideServiceArea: boolean;
  warnings: string[];
  previousStateKept: boolean;
};

/** Resolve jurisdiction & service-area status for a point, with hysteresis. */
export async function resolveJurisdiction(
  point: LatLng,
  previous?: { jurisdiction?: string; insideServiceArea?: boolean }
): Promise<JurisdictionResolution> {
  const fences = await listGeofences();
  const states = fences.filter((f) => f.class === "state");
  const services = fences.filter((f) => f.class === "service_area");

  let jurisdiction = PILOT_STATE;
  let geofenceVersion = 1;
  let previousStateKept = false;

  if (states.length > 0) {
    const hit = states.find((f) => pointInPolygonWithHysteresis(point, f.polygon, previous?.jurisdiction === f.jurisdiction, 0.25));
    if (hit) {
      jurisdiction = hit.jurisdiction;
      geofenceVersion = Math.max(geofenceVersion, hit.version);
    } else {
      // Inter-state or unsupported boundary: keep law applicable at origin if any, flag warning.
      jurisdiction = previous?.jurisdiction || states[0].jurisdiction;
      previousStateKept = true;
    }
  }
  for (const s of states) geofenceVersion = Math.max(geofenceVersion, s.version);

  // Any active service area makes the point serviceable. Do not filter by the
  // jurisdiction text, so a newly drawn area still works when its label differs
  // from the state boundary label.
  let insideServiceArea = services.length === 0;
  if (services.length > 0) {
    insideServiceArea = services.some((f) =>
      pointInPolygonWithHysteresis(point, f.polygon, previous?.insideServiceArea, 0.25)
    );
  }

  const warnings: string[] = [];
  if (previousStateKept) warnings.push("Location is outside the configured state boundary; origin jurisdiction rules are kept.");
  return { jurisdiction, geofenceVersion, insideServiceArea, warnings, previousStateKept };
}

export async function isRestrictedPoint(point: LatLng, jurisdiction?: string): Promise<GeofenceRow | null> {
  const fences = await listGeofences();
  return (
    fences.find(
      (f) => f.class === "restricted" && (!jurisdiction || f.jurisdiction === jurisdiction) && pointInPolygon(point, f.polygon)
    ) || null
  );
}

export type CorridorRow = {
  id: string;
  code: string;
  name: string;
  state: string;
  description: string | null;
  path: Point[];
  active: boolean;
};

export async function listCorridors(activeOnly = true): Promise<CorridorRow[]> {
  return many<CorridorRow>(
    `SELECT id, code, name, state, description, path, active FROM corridors ${activeOnly ? "WHERE active = TRUE" : ""} ORDER BY name`
  );
}

export type CorridorMatch = { corridor: CorridorRow; overlap: number; directionOk: boolean };

/** Find the corridor that best fits a journey: overlap + direction, not mere proximity. */
export function matchCorridor(corridors: CorridorRow[], origin: LatLng, destination: LatLng): CorridorMatch | null {
  if (corridors.length === 0) return null;
  const journey = simplePath(origin, destination);
  let best: CorridorMatch | null = null;
  for (const corridor of corridors) {
    if (!corridor.path || corridor.path.length < 2) continue;
    const start = fromPoint(corridor.path[0]);
    const end = fromPoint(corridor.path[corridor.path.length - 1]);
    const directionOk = directionCompatible(start, end, origin, destination, 75);
    const overlap = routeOverlapFraction(corridor.path, journey, 1.5);
    const score = overlap + (directionOk ? 0.4 : -0.5);
    if (!best || score > best.overlap + (best.directionOk ? 0.4 : -0.5)) {
      best = { corridor, overlap, directionOk };
    }
  }
  if (!best) return null;
  return best.overlap >= 0.35 || (best.directionOk && best.overlap >= 0.2) ? best : null;
}

export async function getActiveFarePolicy(jurisdiction: string): Promise<FarePolicy> {
  const row =
    (await one<FarePolicy>(
      "SELECT * FROM fare_policies WHERE active = TRUE AND jurisdiction = $1 ORDER BY version DESC LIMIT 1",
      [jurisdiction]
    )) ||
    (await one<FarePolicy>("SELECT * FROM fare_policies WHERE active = TRUE ORDER BY version DESC LIMIT 1"));
  if (!row) throw new Error("No active fare policy is configured");
  return row;
}

export async function getTaxRules(jurisdiction: string): Promise<TaxRule[]> {
  return many<TaxRule>(
    "SELECT * FROM tax_rules WHERE active = TRUE AND jurisdiction = $1 ORDER BY effective_from DESC, name",
    [jurisdiction]
  );
}

export async function getActiveCarbonRule(): Promise<CarbonRule | null> {
  return one<CarbonRule>("SELECT * FROM carbon_rules WHERE active = TRUE ORDER BY version DESC LIMIT 1");
}

export type PolicyPack = {
  id: string;
  state: string;
  version: number;
  ev_only: boolean;
  licence_requirements: Record<string, unknown>;
  permitted_geofence_names: string[];
  notes: string | null;
  effective_from: string;
  effective_to: string | null;
};

export async function getPolicyPack(state: string): Promise<PolicyPack | null> {
  return one<PolicyPack>(
    "SELECT * FROM state_policy_packs WHERE state = $1 AND active = TRUE ORDER BY version DESC LIMIT 1",
    [state]
  );
}

/** Distance between two points in metres (walking approximation). */
export function walkMetres(a: LatLng, b: LatLng): number {
  return Math.round(haversineKm(a, b) * 1000 * 1.25);
}

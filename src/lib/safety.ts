import { randomUUID } from "node:crypto";
import type { Queryable } from "./db";
import { many, one, query, withTransaction } from "./db";
import { ApiError, badRequest, forbidden, notFound } from "./api";
import type { AuthUser } from "./auth";
import { smartSosConfig } from "./config";
import {
  endSosSession,
  finalizeSosAudio,
  mintPublisherToken,
  mintViewerToken,
  pushSosLocation,
  renewUploadToken,
  startSosSession,
} from "./smart-sos";
import type { BookingRow, SafetyIncidentRow, TripRow, VehicleRow } from "./types";

/** Short-lived settings the browser needs to upload clips straight to Smart SOS. */
export type SosUploadInfo = {
  baseUrl: string;
  sessionId: string;
  uploadToken: string;
  expiresAt: number | null;
  maxAudioBytes: number;
  clipSeconds: number;
};

export type SosStartResult = {
  incident: SafetyIncidentRow;
  livekit: { token: string; url: string; room: string } | null;
  upload: SosUploadInfo | null;
  resumed: boolean;
  fallback: boolean;
  mock: boolean;
  message: string;
};

function uploadInfoFor(
  sessionId: string,
  res: { uploadToken?: string | null; uploadTokenExpiresAt?: number }
): SosUploadInfo | null {
  if (!res.uploadToken || sessionId.startsWith("mock_")) return null;
  const cfg = smartSosConfig();
  if (!cfg.publicBaseUrl) return null;
  return {
    baseUrl: cfg.publicBaseUrl,
    sessionId,
    uploadToken: res.uploadToken,
    expiresAt: res.uploadTokenExpiresAt ?? null,
    maxAudioBytes: 25 * 1024 * 1024,
    clipSeconds: 60,
  };
}

async function saveUploadToken(incidentId: string, upload: SosUploadInfo) {
  await query(
    "UPDATE safety_incidents SET smart_sos_upload_token = $2, smart_sos_upload_expires_at = $3 WHERE id = $1",
    [incidentId, upload.uploadToken, upload.expiresAt ? new Date(upload.expiresAt).toISOString() : null]
  );
}

/** Join saved audio clips into one recording on Smart SOS. Best-effort; never blocks closing locally. */
async function finalizeSosRecording(sessionId: string | null | undefined, incidentId: string) {
  if (!sessionId || sessionId.startsWith("mock_")) return null;
  try {
    const res = await finalizeSosAudio(sessionId);
    if (res?.recording) {
      await query(
        "UPDATE safety_incidents SET recording_file = $2, metadata = metadata || $3 WHERE id = $1",
        [incidentId, res.recording, JSON.stringify({ recording: { file: res.recording, bytes: res.bytes ?? null, chunks: res.chunks ?? null } })]
      );
    }
    return res;
  } catch (err) {
    console.error("[safety] Smart SOS audio finalize failed:", (err as Error).message);
    return null;
  }
}

export async function startSos(
  user: AuthUser,
  input: { tripId: string; bookingId?: string; deviceId?: string; clientRole?: "passenger" | "driver" }
): Promise<SosStartResult> {
  if (!input.tripId) throw badRequest("SOS can only be triggered from an active trip");
  const trip = await one<TripRow>("SELECT * FROM trips WHERE id = $1", [input.tripId]);
  if (!trip) throw notFound("Trip not found");
  if (!["searching", "assigned", "driver_arriving", "arrived", "boarding_verified", "in_progress", "safety_hold"].includes(trip.status)) {
    throw badRequest("SOS can only be triggered from an active trip");
  }
  const isDriver = trip.driver_user_id === user.id;
  const booking = await one<BookingRow>(
    "SELECT * FROM bookings WHERE trip_id = $1 AND (sponsor_user_id = $2 OR traveller_user_id = $2) AND status NOT IN ('cancelled','payment_failed','expired') LIMIT 1",
    [input.tripId, user.id]
  );
  if (!isDriver && !booking) throw forbidden("Only the trip driver or an active passenger can trigger SOS for this trip");
  const role: "driver" | "passenger" = isDriver ? "driver" : "passenger";

  // Resume an active incident for the same user and trip (idempotent).
  const existing = await one<SafetyIncidentRow>(
    "SELECT * FROM safety_incidents WHERE trip_id = $1 AND user_id = $2 AND status IN ('active','active_local','starting') ORDER BY started_at DESC LIMIT 1",
    [input.tripId, user.id]
  );
  if (existing) {
    let livekit: SosStartResult["livekit"] = null;
    let upload: SosUploadInfo | null = null;
    const sid = existing.smart_sos_session_id;
    if (sid && !sid.startsWith("mock_") && smartSosConfig().enabled) {
      try {
        // Same external_ref while active returns the existing session with a fresh upload token and LiveKit token.
        const s = await startSosSession({
          externalRef: existing.external_ref as string,
          deviceId: input.deviceId,
          user: { id: user.id, name: user.fullName.split(" ")[0], phone: user.phone, role },
          metadata: existing.metadata,
          forceNew: false,
        });
        if (s.livekit) livekit = s.livekit;
        upload = uploadInfoFor(sid, s);
        if (upload) await saveUploadToken(existing.id, upload);
      } catch {
        // The active incident is still valid without a fresh publisher/upload token.
      }
    }
    return { incident: existing, livekit, upload, resumed: true, fallback: existing.status === "active_local", mock: smartSosConfig().mock, message: "SOS is already active. Safety desk has been alerted." };
  }

  const vehicle = trip.vehicle_id ? await one<VehicleRow>("SELECT * FROM vehicles WHERE id = $1", [trip.vehicle_id]) : null;
  const passengerRows = await many<{ sponsor_user_id: string }>("SELECT sponsor_user_id FROM bookings WHERE trip_id = $1 AND status NOT IN ('cancelled','payment_failed','expired')", [input.tripId]);
  const ts = Date.now();
  const externalRef = `wm-trip-${trip.id}-user-${user.id}-${ts}`;
  const metadata = {
    tripId: trip.id,
    tripRef: trip.ref,
    bookingId: input.bookingId || booking?.id || null,
    vehicleId: trip.vehicle_id,
    plate: vehicle?.plate || null,
    publicIdentifier: vehicle?.public_identifier || null,
    driverId: trip.driver_user_id,
    passengerIds: Array.from(new Set([...passengerRows.map((p) => p.sponsor_user_id), ...(booking ? [booking.sponsor_user_id] : [])])),
    serviceCategory: trip.category,
    isEV: vehicle?.is_ev ?? true,
    corridor: trip.corridor_code || null,
  };

  const inserted = await query<SafetyIncidentRow>(
    `INSERT INTO safety_incidents (trip_id, user_id, role, external_ref, status, metadata)
     VALUES ($1,$2,$3,$4,'starting',$5) RETURNING *`,
    [input.tripId, user.id, role, externalRef, JSON.stringify(metadata)]
  );
  const incident = inserted.rows[0];

  let fallback = false;
  let livekit: SosStartResult["livekit"] = null;
  let upload: SosUploadInfo | null = null;
  let sessionId: string | null = null;
  let message = "SOS active. Live location is sharing with the safety desk.";
  const cfg = smartSosConfig();

  if (!cfg.mock && !cfg.enabled) {
    fallback = true;
  } else {
    try {
      const res = await startSosSession({
        externalRef,
        deviceId: input.deviceId,
        user: { id: user.id, name: user.fullName.split(" ")[0], phone: user.phone, role },
        metadata,
        forceNew: false,
      });
      sessionId = res.sessionId;
      livekit = res.livekit || null;
      upload = uploadInfoFor(sessionId, res);
      message = "SOS active. Smart SOS is streaming live location and media to the safety desk.";
    } catch (err) {
      fallback = true;
      console.error("[safety] Smart SOS start failed, using local fallback:", (err as Error).message);
    }
  }

  const status = fallback ? "active_local" : "active";
  const updated = await query<SafetyIncidentRow>(
    `UPDATE safety_incidents SET smart_sos_session_id = $2, status = $3, livekit_room = $4, metadata = metadata || $5,
       smart_sos_upload_token = COALESCE($6, smart_sos_upload_token),
       smart_sos_upload_expires_at = COALESCE($7, smart_sos_upload_expires_at)
     WHERE id = $1 RETURNING *`,
    [
      incident.id,
      sessionId,
      status,
      livekit?.room || null,
      JSON.stringify(fallback ? { smartSosError: cfg.enabled ? "Smart SOS unreachable" : "Smart SOS disabled - local safety desk case only" } : {}),
      upload?.uploadToken ?? null,
      upload?.expiresAt ? new Date(upload.expiresAt).toISOString() : null,
    ]
  );

  await query("INSERT INTO trip_events (trip_id, booking_id, type, actor_id, actor_role, payload) VALUES ($1,$2,'sos_started',$3,$4,$5)", [
    trip.id, booking?.id || null, user.id, role, JSON.stringify({ incidentId: incident.id, sessionId, fallback }),
  ]);
  await query("INSERT INTO audit_events (actor_id, action, entity_type, entity_id, details) VALUES ($1,'sos.started','safety_incident',$2,$3)", [
    user.id, incident.id, JSON.stringify({ tripId: trip.id, role, fallback, sessionId }),
  ]);
  if (fallback) {
    await query(
      "INSERT INTO support_cases (user_id, trip_id, kind, subject, description, status) VALUES ($1,$2,'sos','SOS activated (Smart SOS unavailable)',$3,'open')",
      [user.id, trip.id, `Local SOS fallback for trip ${trip.ref}. Live media unavailable - call the passenger and emergency contacts. Latest location is tracked in WeMove.`]
    );
  }

  return { incident: updated.rows[0], livekit, upload, resumed: false, fallback, mock: cfg.mock, message };
}

/** Mint a fresh Smart SOS upload token for the caller's active incident (keeps the API key server-side). */
export async function renewSosUploadToken(
  incidentId: string,
  user: AuthUser
): Promise<{ upload: SosUploadInfo | null; livekit: SosStartResult["livekit"]; fallback: boolean; message?: string }> {
  const incident = await one<SafetyIncidentRow>("SELECT * FROM safety_incidents WHERE id = $1", [incidentId]);
  if (!incident) throw notFound("Incident not found");
  if (incident.user_id !== user.id) throw forbidden();
  if (!["active", "active_local"].includes(incident.status)) throw badRequest("SOS is not active");
  const sessionId = incident.smart_sos_session_id;
  if (!sessionId || sessionId.startsWith("mock_")) {
    return { upload: null, livekit: null, fallback: true, message: "Smart SOS is unavailable; audio uses the WeMove relay." };
  }
  let livekit: SosStartResult["livekit"] = null;
  try {
    livekit = await mintPublisherToken(sessionId);
  } catch {
    // Live stream stays off if Smart SOS cannot mint a publisher token; clips still upload.
  }
  try {
    const res = await renewUploadToken(sessionId);
    const upload = uploadInfoFor(sessionId, res);
    if (upload) {
      await saveUploadToken(incident.id, upload);
      return { upload, livekit, fallback: false };
    }
    return { upload: null, livekit, fallback: true, message: "Smart SOS did not return an upload token." };
  } catch (err) {
    return { upload: null, livekit, fallback: true, message: (err as Error).message };
  }
}

export async function pushSosLocationPoint(
  actor: AuthUser | null,
  incidentId: string,
  point: { lat: number; lng: number; accuracy?: number; speed?: number; ts?: string }
) {
  const incident = await one<SafetyIncidentRow>("SELECT * FROM safety_incidents WHERE id = $1", [incidentId]);
  if (!incident) throw notFound("Incident not found");
  if (actor) {
    const trip = incident.trip_id ? await one<TripRow>("SELECT * FROM trips WHERE id = $1", [incident.trip_id]) : null;
    const allowed = incident.user_id === actor.id || trip?.driver_user_id === actor.id || actor.roles.includes("admin") || actor.roles.includes("safety_desk");
    if (!allowed) throw forbidden();
  }
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) throw badRequest("Invalid coordinates");
  const ts = point.ts || new Date().toISOString();
  await query("INSERT INTO safety_locations (incident_id, ts, lat, lng, accuracy, speed) VALUES ($1,$2,$3,$4,$5,$6)", [
    incidentId, ts, point.lat, point.lng, point.accuracy ?? null, point.speed ?? null,
  ]);
  await query("UPDATE safety_incidents SET last_location = $2 WHERE id = $1", [
    incidentId, JSON.stringify({ lat: point.lat, lng: point.lng, accuracy: point.accuracy ?? null, speed: point.speed ?? null, ts }),
  ]);
  if (incident.smart_sos_session_id && ["active", "active_local"].includes(incident.status)) {
    try {
      await pushSosLocation(incident.smart_sos_session_id, { ...point, ts });
    } catch (err) {
      // Continuous WeMove-side location keeps flowing even if Smart SOS is down.
      console.error("[safety] Smart SOS location push failed:", (err as Error).message);
    }
  }
  return { ok: true, stored: true };
}

export async function endSos(incidentId: string, actor: { id: string; roles: string[] } | null, endedBy?: string, reason?: string) {
  const incident = await one<SafetyIncidentRow>("SELECT * FROM safety_incidents WHERE id = $1", [incidentId]);
  if (!incident) throw notFound("Incident not found");
  if (actor) {
    const trip = incident.trip_id ? await one<TripRow>("SELECT * FROM trips WHERE id = $1", [incident.trip_id]) : null;
    const allowed = incident.user_id === actor.id || trip?.driver_user_id === actor.id || actor.roles.includes("admin") || actor.roles.includes("safety_desk");
    if (!allowed) throw forbidden();
  }
  if (["ended", "closed", "cancelled"].includes(incident.status)) {
    return { incident, idempotent: true, message: "SOS was already ended" };
  }
  if (incident.smart_sos_session_id) {
    try {
      await endSosSession(incident.smart_sos_session_id, endedBy || "wemove");
    } catch (err) {
      console.error("[safety] Smart SOS end call failed (closing locally):", (err as Error).message);
    }
    // Join the saved audio clips into one recording (Smart SOS keeps the clips too).
    await finalizeSosRecording(incident.smart_sos_session_id, incident.id);
  }
  const updated = await query<SafetyIncidentRow>(
    "UPDATE safety_incidents SET status = 'ended', ended_at = now(), ended_by = $2 WHERE id = $1 RETURNING *",
    [incident.id, endedBy || actor?.roles.join(",") || "system"]
  );
  if (incident.trip_id) {
    await query("INSERT INTO trip_events (trip_id, type, actor_id, actor_role, payload) VALUES ($1,'sos_ended',$2,'system',$3)", [
      incident.trip_id, actor?.id || null, JSON.stringify({ incidentId: incident.id, endedBy: endedBy || "user", reason: reason || null }),
    ]);
  }
  await query("INSERT INTO audit_events (actor_id, action, entity_type, entity_id, details) VALUES ($1,'sos.ended','safety_incident',$2,$3)", [
    actor?.id || null, incident.id, JSON.stringify({ endedBy: endedBy || "user", reason: reason || null }),
  ]);
  return { incident: updated.rows[0], idempotent: false, message: "SOS ended" };
}

/** Get a LiveKit viewer token for the staffed safety desk (never exposed to passengers/drivers). */
export async function getViewerToken(incidentId: string, operatorId: string) {
  const incident = await one<SafetyIncidentRow>("SELECT * FROM safety_incidents WHERE id = $1", [incidentId]);
  if (!incident) throw notFound("Incident not found");
  if (!incident.smart_sos_session_id) {
    return { unavailable: true, reason: "No Smart SOS session for this incident (local fallback).", mock: false } as const;
  }
  try {
    const res = await mintViewerToken(incident.smart_sos_session_id, operatorId);
    return { unavailable: false, ...(res as { token: string; url: string; room: string; mock?: boolean }), sessionId: incident.smart_sos_session_id };
  } catch (err) {
    return { unavailable: true, reason: (err as Error).message, mock: smartSosConfig().mock } as const;
  }
}

/**
 * Apply a verified Smart SOS webhook event to the WeMove incident record.
 * Smart SOS payloads look like { event: "session.ended", ts, session: {...}, endedBy? }.
 * Older test payloads with { type, data: {...} } are still accepted.
 */
export async function applySmartSosWebhook(event: Record<string, unknown>): Promise<{ handled: boolean; action: string }> {
  const flat = event as Record<string, unknown>;
  const type = String(flat.event || flat.type || "");
  const raw = (flat.session && typeof flat.session === "object" ? flat.session : null)
    ?? (flat.data && typeof flat.data === "object" ? flat.data : event);
  const data = raw as Record<string, unknown>;
  const sessionId = String(data.sessionId || data.session_id || flat.sessionId || flat.session_id || "");
  const externalRef = String(data.externalRef || data.external_ref || flat.externalRef || flat.external_ref || "");

  const incident = sessionId
    ? await one<SafetyIncidentRow>("SELECT * FROM safety_incidents WHERE smart_sos_session_id = $1 LIMIT 1", [sessionId])
    : externalRef
      ? await one<SafetyIncidentRow>("SELECT * FROM safety_incidents WHERE external_ref = $1 LIMIT 1", [externalRef])
      : null;

  if (!incident) return { handled: false, action: "no_matching_incident" };

  const shortType = type.replace(/^session\./, "");

  if (type === "session.ended" || shortType === "ended") {
    if (["ended", "closed", "cancelled"].includes(incident.status)) return { handled: true, action: "already_ended" };
    const rawEndedAt = data.endedAt ?? data.ended_at ?? flat.endedAt ?? flat.ended_at ?? null;
    const endedAt = typeof rawEndedAt === "number" && Number.isFinite(rawEndedAt)
      ? new Date(rawEndedAt).toISOString()
      : (typeof rawEndedAt === "string" && rawEndedAt ? rawEndedAt : null);
    const endedBy = String(data.endedBy || data.ended_by || flat.endedBy || flat.ended_by || "smart_sos");
    await query("UPDATE safety_incidents SET status = 'ended', ended_at = COALESCE($2::timestamptz, now()), ended_by = COALESCE($3, 'smart_sos') WHERE id = $1", [
      incident.id, endedAt, endedBy,
    ]);
    await query("INSERT INTO audit_events (actor_id, action, entity_type, entity_id, details) VALUES (NULL,'sos.webhook.ended','safety_incident',$1,$2)", [
      incident.id, JSON.stringify({ sessionId, externalRef, rawType: type }),
    ]);
    if (incident.trip_id) {
      await query("INSERT INTO trip_events (trip_id, type, actor_role, payload) VALUES ($1,'sos_ended','system',$2)", [
        incident.trip_id, JSON.stringify({ incidentId: incident.id, endedBy }),
      ]);
    }
    // The session was ended on the Smart SOS side; join saved audio clips into one recording.
    await finalizeSosRecording(incident.smart_sos_session_id || sessionId || null, incident.id);
    return { handled: true, action: "incident_ended" };
  }

  if (type === "location" || shortType === "location" || data.lat != null) {
    const lat = Number(data.lat ?? (data.location as { lat?: number } | undefined)?.lat);
    const lng = Number(data.lng ?? data.lon ?? (data.location as { lng?: number } | undefined)?.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      delete (data as Record<string, unknown>).lat;
      delete (data as Record<string, unknown>).lng;
      await pushSosLocationPoint(null, incident.id, {
        lat, lng,
        accuracy: data.accuracy != null ? Number(data.accuracy) : undefined,
        speed: data.speed != null ? Number(data.speed) : undefined,
        ts: (data.ts as string) || (data.at as string) || new Date().toISOString(),
      });
      return { handled: true, action: "location_stored" };
    }
  }

  // session.created, media, or other events: touch metadata.
  await query(
    "UPDATE safety_incidents SET metadata = metadata || $2, smart_sos_session_id = COALESCE(smart_sos_session_id, $3) WHERE id = $1",
    [incident.id, JSON.stringify({ lastWebhookEvent: type, lastWebhookAt: new Date().toISOString() }), sessionId || null]
  );
  return { handled: true, action: "metadata_updated" };
}

/** Log SOS media upload metadata (audio/video chunks go straight to Smart SOS). */
export async function logSosMedia(incidentId: string, kind: "audio" | "video", sizeBytes: number, actor: AuthUser) {
  const incident = await one<SafetyIncidentRow>("SELECT * FROM safety_incidents WHERE id = $1", [incidentId]);
  if (!incident) throw notFound("Incident not found");
  if (incident.user_id !== actor.id) throw forbidden();
  await query(
    "UPDATE safety_incidents SET metadata = jsonb_set(COALESCE(metadata, '{}'), '{mediaUploads}', COALESCE(metadata->'mediaUploads','[]') || $2::jsonb) WHERE id = $1",
    [incident.id, JSON.stringify([{ kind, sizeBytes, at: new Date().toISOString() }])]
  );
  await query("INSERT INTO audit_events (actor_id, action, entity_type, entity_id, details) VALUES ($1,'sos.media','safety_incident',$2,$3)", [
    actor.id, incident.id, JSON.stringify({ kind, sizeBytes }),
  ]);
}

export async function getIncidentForUser(incidentId: string, user: AuthUser) {
  const incident = await one<SafetyIncidentRow>("SELECT * FROM safety_incidents WHERE id = $1", [incidentId]);
  if (!incident) throw notFound("Incident not found");
  const trip = incident.trip_id ? await one<TripRow>("SELECT * FROM trips WHERE id = $1", [incident.trip_id]) : null;
  const allowed = incident.user_id === user.id || trip?.driver_user_id === user.id || user.roles.includes("admin") || user.roles.includes("safety_desk");
  if (!allowed) throw forbidden();
  const locations = await many("SELECT ts, lat, lng, accuracy, speed FROM safety_locations WHERE incident_id = $1 ORDER BY ts DESC LIMIT 200", [incidentId]);
  return { incident, locations: locations.reverse() };
}

export { randomUUID, withTransaction, ApiError };

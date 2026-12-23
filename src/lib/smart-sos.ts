import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { smartSosConfig } from "./config";

/**
 * Smart SOS Partner API bridge.
 * All API-key calls happen server-side only. API keys and webhook secrets never
 * reach the browser. Browser audio clips upload directly to Smart SOS with a
 * short-lived upload token (X-Session-Token). When SMART_SOS_MOCK=true a local
 * in-memory emulator is used so the full flow can be demonstrated without a
 * live Smart SOS instance.
 */

type Json = Record<string, unknown>;

type MockSession = {
  sessionId: string;
  externalRef: string;
  active: boolean;
  createdAt: string;
  endedAt?: string;
  livekit: { token: string; url: string; room: string };
  locations: Array<{ ts: string; lat: number; lng: number; accuracy?: number; speed?: number }>;
  events: Array<{ type: string; at: string; data?: Json }>;
  audioChunks: number;
  videoChunks: number;
  endedBy?: string;
};

declare global {
  // eslint-disable-next-line no-var
  var __wemoveMockSos: Map<string, MockSession> | undefined;
}

function mockStore(): Map<string, MockSession> {
  if (!globalThis.__wemoveMockSos) globalThis.__wemoveMockSos = new Map();
  return globalThis.__wemoveMockSos;
}

export const MOCK_WEBHOOK_SECRET = "whsec_mock_wemove_dev";

export class SmartSosError extends Error {
  status?: number;
  code?: string;
  constructor(message: string, status?: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function partnerFetch<T = Json>(path: string, init: RequestInit = {}): Promise<T> {
  const cfg = smartSosConfig();
  if (!cfg.baseUrl || !cfg.apiKey) throw new SmartSosError("Smart SOS is not configured");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
  try {
    const res = await fetch(`${cfg.baseUrl}/api/partner/v1${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": cfg.apiKey,
        ...(init.headers || {}),
      },
      cache: "no-store",
    });
    const text = await res.text();
    let body: unknown = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      body = { raw: text };
    }
    if (!res.ok) {
      const code = (body as Json)?.error as string | undefined;
      const msg = code || (body as Json)?.message || `Smart SOS request failed (${res.status})`;
      throw new SmartSosError(String(msg), res.status, code ? String(code) : undefined);
    }
    return body as T;
  } catch (err) {
    if (err instanceof SmartSosError) throw err;
    const aborted = (err as Error)?.name === "AbortError";
    throw new SmartSosError(aborted ? "Smart SOS request timed out" : "Smart SOS is unreachable");
  } finally {
    clearTimeout(timer);
  }
}

export async function pingSmartSos(): Promise<{ ok: boolean; mode: "mock" | "live" | "disabled" | "error"; detail?: string }> {
  const cfg = smartSosConfig();
  if (cfg.mock) return { ok: true, mode: "mock", detail: "Local Smart SOS emulator" };
  if (!cfg.enabled) return { ok: false, mode: "disabled", detail: "SMART_SOS_ENABLED is false" };
  try {
    await partnerFetch("/ping", { method: "GET" });
    return { ok: true, mode: "live" };
  } catch (err) {
    return { ok: false, mode: "error", detail: (err as Error).message };
  }
}

export type StartSosInput = {
  externalRef: string;
  deviceId?: string;
  user: { id: string; name: string; phone?: string | null; role: "passenger" | "driver" };
  metadata: Json;
  forceNew?: boolean;
};

export type StartSosResponse = {
  sessionId: string;
  externalRef: string;
  active: boolean;
  createdAt: string;
  livekit?: { token: string; url: string; room: string; expiresAt?: number; ttlSeconds?: number; identity?: string };
  uploadToken?: string;
  uploadTokenExpiresAt?: number;
  uploadTokenTtlSeconds?: number;
  mediaUploadOpen?: boolean;
  mediaUploadUntil?: number | null;
  duplicate?: boolean;
  mock?: boolean;
};

export async function startSosSession(input: StartSosInput): Promise<StartSosResponse> {
  const cfg = smartSosConfig();

  if (cfg.mock) {
    const sessionId = `mock_${randomUUID()}`;
    const room = `sos-${sessionId.slice(5, 13)}`;
    const session: MockSession = {
      sessionId,
      externalRef: input.externalRef,
      active: true,
      createdAt: new Date().toISOString(),
      livekit: {
        token: `mock_publisher_${randomUUID()}`,
        url: "wss://mock-livekit.local",
        room,
      },
      locations: [],
      events: [],
      audioChunks: 0,
      videoChunks: 0,
    };
    mockStore().set(sessionId, session);
    return { sessionId, externalRef: session.externalRef, active: true, createdAt: session.createdAt, livekit: session.livekit, mock: true };
  }

  if (!cfg.enabled) throw new SmartSosError("Smart SOS is disabled");

  const payload = {
    external_ref: input.externalRef,
    device_id: input.deviceId || "wemove-web",
    app_id: cfg.appId,
    app_name: cfg.appName,
    user: {
      id: input.user.id,
      name: input.user.name,
      phone: input.user.phone || undefined,
      role: input.user.role,
    },
    metadata: input.metadata,
    callback_url: cfg.callbackUrl,
    want_livekit: true,
    force_new: input.forceNew ?? false,
  };
  const res = await partnerFetch<StartSosResponse>("/sessions", { method: "POST", body: JSON.stringify(payload) });
  return res;
}

export async function endSosSession(sessionId: string, endedBy = "wemove"): Promise<Json> {
  const cfg = smartSosConfig();
  if (cfg.mock || sessionId.startsWith("mock_")) {
    const s = mockStore().get(sessionId);
    if (s) {
      s.active = false;
      s.endedAt = s.endedAt || new Date().toISOString();
      s.endedBy = endedBy;
      s.events.push({ type: "session.ended", at: s.endedAt, data: { endedBy } });
    }
    return { sessionId, active: false, endedBy };
  }
  return partnerFetch(`/sessions/${encodeURIComponent(sessionId)}/end`, {
    method: "POST",
    body: JSON.stringify({ ended_by: endedBy }),
  });
}

export async function pushSosLocation(
  sessionId: string,
  point: { lat: number; lng: number; accuracy?: number; speed?: number; ts?: string }
): Promise<Json> {
  const cfg = smartSosConfig();
  const parsed = point.ts ? Date.parse(point.ts) : NaN;
  const tsMs = Number.isFinite(parsed) ? parsed : Date.now();
  if (cfg.mock || sessionId.startsWith("mock_")) {
    const s = mockStore().get(sessionId);
    if (s) s.locations.push({ ts: new Date(tsMs).toISOString(), lat: point.lat, lng: point.lng, accuracy: point.accuracy, speed: point.speed });
    return { ok: true, mock: true };
  }
  // Partner API fields: lat, lng, acc (accuracy in metres), speed (optional), ts (epoch ms).
  const body: Json = { lat: point.lat, lng: point.lng, acc: point.accuracy ?? null, ts: tsMs };
  if (typeof point.speed === "number") body.speed = point.speed;
  return partnerFetch(`/sessions/${encodeURIComponent(sessionId)}/location`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function pushSosEvent(sessionId: string, type: string, data: Json = {}, message?: string): Promise<Json> {
  const cfg = smartSosConfig();
  if (cfg.mock || sessionId.startsWith("mock_")) {
    const s = mockStore().get(sessionId);
    if (s) s.events.push({ type, at: new Date().toISOString(), data });
    return { ok: true, mock: true };
  }
  return partnerFetch(`/sessions/${encodeURIComponent(sessionId)}/events`, {
    method: "POST",
    body: JSON.stringify({ type, ...(message ? { message } : {}), data }),
  });
}

export type MediaUploadOpts = { seq?: number; idempotencyKey?: string; cam?: string };

/**
 * Upload one complete, playable clip (server-side, with the API key).
 * Browsers upload directly with the upload token instead; this is the relay/fallback path.
 */
export async function pushSosMedia(
  sessionId: string,
  kind: "audio" | "video",
  body: BodyInit | Buffer,
  contentType: string,
  opts: MediaUploadOpts = {}
): Promise<Json> {
  const cfg = smartSosConfig();
  if (cfg.mock || sessionId.startsWith("mock_")) {
    const s = mockStore().get(sessionId);
    if (s) {
      if (kind === "audio") s.audioChunks++;
      else s.videoChunks++;
    }
    return { ok: true, mock: true };
  }
  const q = new URLSearchParams();
  if (typeof opts.seq === "number") q.set("seq", String(opts.seq));
  if (kind === "video" && opts.cam) q.set("cam", opts.cam);
  const qs = q.toString();
  const headers: Record<string, string> = { "Content-Type": contentType };
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
  return partnerFetch(`/sessions/${encodeURIComponent(sessionId)}/${kind}${qs ? `?${qs}` : ""}`, {
    method: "POST",
    headers,
    body: body as BodyInit,
  });
}

export type RenewUploadTokenResponse = {
  sessionId: string;
  uploadToken: string | null;
  uploadTokenExpiresAt?: number;
  uploadTokenTtlSeconds?: number;
  mock?: boolean;
};

/** Mint a fresh short-lived upload token for browser clip uploads (API key stays server-side). */
export async function renewUploadToken(sessionId: string): Promise<RenewUploadTokenResponse> {
  const cfg = smartSosConfig();
  if (cfg.mock || sessionId.startsWith("mock_")) return { sessionId, uploadToken: null, mock: true };
  return partnerFetch(`/sessions/${encodeURIComponent(sessionId)}/upload-token`, { method: "POST", body: "{}" });
}

export type FinalizeAudioResponse = {
  ok: boolean;
  recording?: string;
  chunks?: number;
  bytes?: number;
  codec?: string;
  keptChunks?: boolean;
  mock?: boolean;
};

/** Join all saved audio clips of a session into one recording on the Smart SOS side. */
export async function finalizeSosAudio(sessionId: string): Promise<FinalizeAudioResponse> {
  const cfg = smartSosConfig();
  if (cfg.mock || sessionId.startsWith("mock_")) return { ok: true, mock: true };
  return partnerFetch(`/sessions/${encodeURIComponent(sessionId)}/audio/finalize`, { method: "POST", body: "{}" });
}

export type LiveKitPublisherToken = { token: string; url: string; room: string; expiresAt?: number; ttlSeconds?: number };

/** Mint a fresh LiveKit publisher token so the browser can publish live audio/video. */
export async function mintPublisherToken(sessionId: string, deviceId?: string): Promise<LiveKitPublisherToken> {
  const cfg = smartSosConfig();
  if (cfg.mock || sessionId.startsWith("mock_")) {
    const s = mockStore().get(sessionId);
    const room = s?.livekit.room || `sos-${sessionId.slice(5, 13)}`;
    return { token: `mock_publisher_${randomUUID()}`, url: "wss://mock-livekit.local", room };
  }
  return partnerFetch<LiveKitPublisherToken>(`/sessions/${encodeURIComponent(sessionId)}/livekit/publisher`, {
    method: "POST",
    body: JSON.stringify({ device_id: deviceId || "wemove-web" }),
  });
}

export async function mintViewerToken(sessionId: string, operatorId: string): Promise<Json> {
  const cfg = smartSosConfig();
  if (cfg.mock || sessionId.startsWith("mock_")) {
    const s = mockStore().get(sessionId);
    if (!s) throw new SmartSosError("Mock SOS session not found", 404);
    return { token: `mock_viewer_${operatorId}_${randomUUID()}`, url: s.livekit.url, room: s.livekit.room, mock: true };
  }
  return partnerFetch(`/sessions/${encodeURIComponent(sessionId)}/livekit/viewer`, {
    method: "POST",
    body: JSON.stringify({ operator_id: operatorId }),
  });
}

export async function getSosSession(sessionId: string): Promise<Json> {
  const cfg = smartSosConfig();
  if (cfg.mock || sessionId.startsWith("mock_")) {
    const s = mockStore().get(sessionId);
    if (!s) throw new SmartSosError("Mock SOS session not found", 404);
    return s as unknown as Json;
  }
  return partnerFetch(`/sessions/${encodeURIComponent(sessionId)}`, { method: "GET" });
}

export function webhookSecret(): string {
  const cfg = smartSosConfig();
  return cfg.webhookSecret || (cfg.mock ? MOCK_WEBHOOK_SECRET : "");
}

/** Verify X-SSOS-Signature: sha256=<hmac-sha256 hex of raw body>. */
export function verifyWebhookSignature(rawBody: string, signatureHeader: string | null, secretOverride?: string): boolean {
  const secret = secretOverride ?? webhookSecret();
  if (!secret) return false;
  if (!signatureHeader) return false;
  const provided = signatureHeader.startsWith("sha256=") ? signatureHeader.slice(7) : signatureHeader;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function signWebhookPayload(rawBody: string, secret = webhookSecret()): string {
  return `sha256=${createHmac("sha256", secret).update(rawBody, "utf8").digest("hex")}`;
}

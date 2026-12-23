"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Radio, Siren, Square, X } from "lucide-react";
import { Alert, Button, Spinner } from "./ui";

type Incident = {
  id: string;
  status: string;
  smart_sos_session_id: string | null;
  livekit_room: string | null;
  started_at: string;
  last_location?: { lat: number; lng: number; accuracy?: number | null; ts?: string } | null;
};

type UploadInfo = {
  baseUrl: string;
  sessionId: string;
  uploadToken: string;
  expiresAt: number | null;
};

const ACTIVE = ["active", "active_local", "starting"];
const CLIP_MS = 58_000;

function clipKey(incidentId: string, seq: number) {
  return `${incidentId}-${seq}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Smart SOS control for an active trip. Starts a Smart SOS session through the
 * WeMove backend (API key never reaches the browser), streams location every 4 s
 * and records audio as separate complete clips (about 60 s each, no timeslice).
 * Each clip uploads directly to Smart SOS with the short-lived upload token as
 * X-Session-Token, ?seq=<n> and an Idempotency-Key. When no upload token is
 * available (mock mode or fallback) clips relay through WeMove. A local
 * safety-desk case is kept if Smart SOS is unreachable or disabled.
 */
export default function SosPanel({ tripId, initialIncident }: { tripId: string; initialIncident?: Incident | null }) {
  const [confirming, setConfirming] = useState(false);
  const [incident, setIncident] = useState<Incident | null>(initialIncident ?? null);
  const [livekit, setLivekit] = useState<{ room?: string; url?: string } | null>(null);
  const [upload, setUpload] = useState<UploadInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [locationCount, setLocationCount] = useState(0);
  const [lastPushAt, setLastPushAt] = useState<string>("");
  const [audioChunks, setAudioChunks] = useState(0);
  const [audioState, setAudioState] = useState<"idle" | "starting" | "live" | "unavailable">("idle");
  const [mediaNote, setMediaNote] = useState("");
  const [geoState, setGeoState] = useState<"idle" | "live" | "unavailable">("idle");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const clipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seqRef = useRef(0);
  const uploadChainRef = useRef<Promise<void>>(Promise.resolve());
  const stoppingRef = useRef(false);
  const startingRef = useRef(false);
  const incidentRef = useRef<Incident | null>(initialIncident ?? null);
  const uploadRef = useRef<UploadInfo | null>(null);
  incidentRef.current = incident;
  uploadRef.current = upload;
  const active = !!incident && ACTIVE.includes(incident.status);

  const renewUpload = useCallback(async (incidentId: string): Promise<boolean> => {
    try {
      const res = await fetch(`/api/safety/sos/${incidentId}/upload-token`, { method: "POST" });
      if (!res.ok) return false;
      const d = await res.json();
      if (!d.upload) return false;
      uploadRef.current = d.upload;
      setUpload(d.upload);
      return true;
    } catch {
      return false;
    }
  }, []);

  const uploadClip = useCallback(async (incidentId: string, blob: Blob, seq: number) => {
    const contentType = blob.type || "audio/webm";
    const idem = clipKey(incidentId, seq);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const up = uploadRef.current;
        if (up) {
          const res = await fetch(`${up.baseUrl}/api/partner/v1/sessions/${encodeURIComponent(up.sessionId)}/audio?seq=${seq}`, {
            method: "POST",
            headers: { "Content-Type": contentType, "X-Session-Token": up.uploadToken, "Idempotency-Key": idem },
            body: blob,
          });
          if (res.ok) {
            setAudioChunks((c) => c + 1);
            setMediaNote("");
            return;
          }
          if (res.status === 401) {
            // Upload token expired: mint a new one and retry the same clip.
            if (await renewUpload(incidentId)) continue;
          } else if (res.status === 403) {
            // Origin not allowed for direct upload: fall back to the WeMove relay.
            uploadRef.current = null;
            setUpload(null);
          } else if (res.status !== 408 && res.status !== 429 && res.status < 500) {
            const body = await res.json().catch(() => ({}));
            setMediaNote(`Audio clip ${seq} rejected by Smart SOS: ${body.message || body.error || res.status}`);
            return;
          }
        }
        // Relay through WeMove (mock mode or fallback when direct upload is not available).
        const relay = await fetch(`/api/safety/sos/${incidentId}/audio?seq=${seq}`, {
          method: "POST",
          headers: { "Content-Type": contentType, "Idempotency-Key": idem },
          body: blob,
        });
        if (relay.ok) {
          setAudioChunks((c) => c + 1);
          return;
        }
        if (relay.status >= 400 && relay.status < 500 && relay.status !== 408 && relay.status !== 429) {
          const d = await relay.json().catch(() => ({}));
          setMediaNote(d.error || d.message || `Audio clip ${seq} was not accepted`);
          return;
        }
      } catch {
        // Network error: retry the same clip with the same Idempotency-Key.
      }
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
    setMediaNote(`Audio clip ${seq} could not be uploaded after retries.`);
  }, [renewUpload]);

  const queueUpload = useCallback((incidentId: string, blob: Blob, seq: number) => {
    uploadChainRef.current = uploadChainRef.current.then(() => uploadClip(incidentId, blob, seq)).catch(() => {});
  }, [uploadClip]);

  // Starts one complete clip. When it stops, the next clip starts and the blob uploads.
  const startClipRef = useRef<(incidentId: string) => void>(() => {});
  startClipRef.current = (incidentId: string) => {
    const stream = streamRef.current;
    if (!stream || stoppingRef.current) return;
    if (typeof MediaRecorder === "undefined") {
      setAudioState("unavailable");
      return;
    }
    const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported(m)) || "";
    let rec: MediaRecorder;
    try {
      rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    } catch {
      setAudioState("unavailable");
      return;
    }
    const parts: Blob[] = [];
    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) parts.push(ev.data);
    };
    rec.onstop = () => {
      const type = rec.mimeType || mime || "audio/webm";
      const blob = parts.length === 1 ? parts[0] : new Blob(parts, { type });
      if (blob.size > 0) queueUpload(incidentId, blob, seqRef.current++);
      if (recorderRef.current === rec) recorderRef.current = null;
      if (!stoppingRef.current) startClipRef.current(incidentId);
    };
    recorderRef.current = rec;
    // No timeslice: one complete, playable WebM/MP4 clip per stop.
    rec.start();
    if (clipTimerRef.current) clearTimeout(clipTimerRef.current);
    clipTimerRef.current = setTimeout(() => {
      try {
        if (rec.state !== "inactive") rec.stop();
      } catch {
        // ignore
      }
    }, CLIP_MS);
  };

  const beginAudio = useCallback(async (incidentId: string) => {
    if (streamRef.current || startingRef.current) return;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setAudioState("unavailable");
      return;
    }
    startingRef.current = true;
    setAudioState("starting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      stoppingRef.current = false;
      startingRef.current = false;
      setAudioState("live");
      startClipRef.current(incidentId);
    } catch {
      startingRef.current = false;
      setAudioState("unavailable");
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  // Stops the current clip, keeps the stream open for nothing, and waits until the final clip is uploaded.
  const stopAudio = useCallback((): Promise<void> => {
    stoppingRef.current = true;
    startingRef.current = false;
    if (clipTimerRef.current) {
      clearTimeout(clipTimerRef.current);
      clipTimerRef.current = null;
    }
    const rec = recorderRef.current;
    recorderRef.current = null;
    let stopped: Promise<void> = Promise.resolve();
    if (rec && rec.state !== "inactive") {
      stopped = new Promise<void>((resolve) => {
        rec.addEventListener("stop", () => resolve(), { once: true });
      });
      try {
        rec.stop();
      } catch {
        stopped = Promise.resolve();
      }
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    return stopped.then(() => uploadChainRef.current).then(() => undefined, () => undefined);
  }, []);

  const pushLocation = useCallback(async () => {
    const inc = incidentRef.current;
    if (!inc) return;
    if (!("geolocation" in navigator)) {
      setGeoState("unavailable");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        setGeoState("live");
        try {
          const res = await fetch(`/api/safety/sos/${inc.id}/location`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              accuracy: pos.coords.accuracy ?? undefined,
              speed: pos.coords.speed ?? undefined,
            }),
          });
          if (res.ok) {
            setLocationCount((c) => c + 1);
            setLastPushAt(new Date().toLocaleTimeString());
            setIncident((cur) => cur ? { ...cur, last_location: { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy } } : cur);
          }
        } catch {
          // The next tick retries. Location stays queued in the browser geolocation service.
        }
      },
      () => setGeoState("unavailable"),
      { enableHighAccuracy: true, maximumAge: 4000, timeout: 6000 }
    );
  }, []);

  useEffect(() => {
    if (!active) return;
    pushLocation();
    const t = setInterval(pushLocation, 4000);
    return () => clearInterval(t);
  }, [active, pushLocation]);

  // Active incident restored from the trip page: mint a fresh upload token for direct uploads.
  useEffect(() => {
    const inc = incidentRef.current;
    if (!active || !inc?.smart_sos_session_id || inc.smart_sos_session_id.startsWith("mock_") || uploadRef.current) return;
    void renewUpload(inc.id);
  }, [active, incident?.id, incident?.smart_sos_session_id, renewUpload]);

  useEffect(() => {
    if (active && incident) void beginAudio(incident.id);
    if (!active) {
      void stopAudio();
      setAudioState("idle");
    }
    return () => {
      if (!incidentRef.current || !ACTIVE.includes(incidentRef.current.status)) void stopAudio();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, incident?.id]);

  useEffect(() => {
    return () => {
      void stopAudio();
    };
  }, [stopAudio]);

  async function start() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/safety/sos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tripId }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not start SOS");
      setIncident(data.incident);
      setLivekit(data.livekit || null);
      setUpload(data.upload || null);
      uploadRef.current = data.upload || null;
      setSeqAndCount();
      setMessage(data.message || "SOS active");
      setConfirming(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function setSeqAndCount() {
    seqRef.current = 0;
    setAudioChunks(0);
  }

  async function end() {
    if (!incident) return;
    setBusy(true);
    setError("");
    try {
      // Wait for the final clip to upload, then end and let WeMove finalize the recording.
      await stopAudio();
      setAudioState("idle");
      const res = await fetch(`/api/safety/sos/${incident.id}/end`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: "Ended by user" }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not end SOS");
      setIncident({ ...incident, status: "ended" });
      setMessage(data.message || "SOS ended");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (active && incident) {
    return (
      <div className="rounded-xl border-2 border-red-300 bg-red-50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="relative flex h-9 w-9 items-center justify-center rounded-full bg-red-600 text-white">
              <Siren className="h-5 w-5" />
              <span className="absolute inset-0 animate-ping rounded-full bg-red-500/40" />
            </span>
            <div>
              <div className="text-sm font-bold text-red-800">SOS ACTIVE — safety desk alerted</div>
              <div className="text-xs text-red-700">
                {incident.status === "active_local"
                  ? "Smart SOS unavailable: local safety-desk case with live location only."
                  : incident.smart_sos_session_id
                    ? "Smart SOS session streaming to the staffed safety desk."
                    : "Starting Smart SOS session…"}
              </div>
            </div>
          </div>
          <Button variant="danger" size="sm" onClick={end} disabled={busy}>{busy ? <Spinner /> : <Square className="h-3.5 w-3.5" />} End SOS</Button>
        </div>
        <div className="mt-3 grid gap-2 text-xs text-red-900 sm:grid-cols-2">
          <div className="rounded-lg bg-white/70 px-3 py-2">
            <span className="font-semibold">Location:</span>{" "}
            {geoState === "unavailable" ? "browser location unavailable — call emergency services if in danger" : `${locationCount} point${locationCount === 1 ? "" : "s"} sent${lastPushAt ? ` · last ${lastPushAt}` : ""}`}
            {incident.last_location ? <div className="mt-0.5 text-red-700">{incident.last_location.lat.toFixed(5)}, {incident.last_location.lng.toFixed(5)} (±{Math.round(incident.last_location.accuracy || 0)} m)</div> : null}
          </div>
          <div className="rounded-lg bg-white/70 px-3 py-2">
            <span className="font-semibold">Live audio:</span>{" "}
            {audioState === "live"
              ? `${audioChunks} clip${audioChunks === 1 ? "" : "s"} saved${upload ? " (direct to Smart SOS)" : incident.status === "active_local" ? "" : " (via WeMove relay)"}`
              : audioState === "starting" ? "requesting microphone…" : audioState === "unavailable" ? "microphone unavailable — location still shared" : "not started"}
            {mediaNote ? <div className="mt-0.5 text-red-700">{mediaNote}</div> : null}
            {livekit?.room ? <div className="mt-0.5 text-red-700">Viewer room: {livekit.room}</div> : null}
          </div>
        </div>
        <p className="mt-2 text-[11px] text-red-700">Keep this screen open. You can also call local emergency services directly.</p>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      {error ? <Alert tone="error" className="mb-2">{error}</Alert> : null}
      {message ? <Alert tone="success" className="mb-2">{message}</Alert> : null}
      {!confirming ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-500"><Radio className="h-4 w-4 text-red-500" /> In danger? Start Smart SOS.</div>
          <Button variant="danger" size="sm" onClick={() => setConfirming(true)}><Siren className="h-4 w-4" /> SOS</Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm font-semibold text-red-700">Start SOS now? The safety desk will see your live location and audio.</div>
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={() => setConfirming(false)}><X className="h-3.5 w-3.5" /> Cancel</Button>
            <Button variant="danger" size="sm" onClick={start} disabled={busy}>{busy ? <Spinner /> : <Siren className="h-3.5 w-3.5" />} Start SOS</Button>
          </div>
        </div>
      )}
    </div>
  );
}

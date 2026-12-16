"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, Radio, Siren, Square, X } from "lucide-react";
import { Alert, Button, Spinner } from "./ui";

type Incident = {
  id: string;
  status: string;
  smart_sos_session_id: string | null;
  livekit_room: string | null;
  started_at: string;
  last_location?: { lat: number; lng: number; accuracy?: number | null; ts?: string } | null;
};

/**
 * Smart SOS control for an active trip. Starts a Smart SOS session through the
 * WeMove backend (keys never reach the browser), streams location every 4 s and
 * uploads short audio chunks. Falls back to a local safety-desk case if Smart
 * SOS is unreachable or disabled.
 */
export default function SosPanel({ tripId, initialIncident }: { tripId: string; initialIncident?: Incident | null }) {
  const [confirming, setConfirming] = useState(false);
  const [incident, setIncident] = useState<Incident | null>(initialIncident ?? null);
  const [livekit, setLivekit] = useState<{ room?: string; url?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [locationCount, setLocationCount] = useState(0);
  const [lastPushAt, setLastPushAt] = useState<string>("");
  const [audioChunks, setAudioChunks] = useState(0);
  const [audioState, setAudioState] = useState<"idle" | "starting" | "live" | "unavailable">("idle");
  const [geoState, setGeoState] = useState<"idle" | "live" | "unavailable">("idle");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const incidentRef = useRef<Incident | null>(initialIncident ?? null);
  incidentRef.current = incident;
  const active = !!incident && ["active", "active_local", "starting"].includes(incident.status);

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

  const stopAudio = useCallback(() => {
    try {
      if (recorderRef.current && recorderRef.current.state !== "inactive") recorderRef.current.stop();
    } catch {
      // ignore
    }
    recorderRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const startAudio = useCallback(async (incidentId: string) => {
    if (audioState === "live" || audioState === "starting") return;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setAudioState("unavailable");
      return;
    }
    setAudioState("starting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported(m)) || "";
      const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      recorderRef.current = rec;
      rec.ondataavailable = async (ev) => {
        if (!ev.data || ev.data.size === 0) return;
        const cur = incidentRef.current;
        if (!cur) return;
        try {
          const res = await fetch(`/api/safety/sos/${cur.id}/audio`, {
            method: "POST",
            headers: { "Content-Type": ev.data.type || "audio/webm" },
            body: ev.data,
          });
          if (res.ok) setAudioChunks((c) => c + 1);
        } catch {
          // Audio is best-effort; location keeps flowing even on weak networks.
        }
      };
      rec.start(4000);
      setAudioState("live");
      void incidentId;
    } catch {
      setAudioState("unavailable");
      streamRef.current?.getTracks().forEach((t) => t.stop());
    }
  }, [audioState]);

  useEffect(() => {
    if (!active) return;
    pushLocation();
    const t = setInterval(pushLocation, 4000);
    return () => clearInterval(t);
  }, [active, pushLocation]);

  useEffect(() => {
    if (active && incident) void startAudio(incident.id);
    if (!active) {
      stopAudio();
      setAudioState("idle");
    }
    return () => {
      if (!incidentRef.current || !["active", "active_local", "starting"].includes(incidentRef.current.status)) stopAudio();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, incident?.id]);

  useEffect(() => {
    return () => {
      stopAudio();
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
      setMessage(data.message || "SOS active");
      setConfirming(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function end() {
    if (!incident) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/safety/sos/${incident.id}/end`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: "Ended by user" }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not end SOS");
      stopAudio();
      setIncident({ ...incident, status: "ended" });
      setMessage(data.message || "SOS ended");
      setAudioState("idle");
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
            {audioState === "live" ? `${audioChunks} chunk${audioChunks === 1 ? "" : "s"} sent` : audioState === "starting" ? "requesting microphone…" : audioState === "unavailable" ? "microphone unavailable — location still shared" : "not started"}
            {livekit?.room ? <div className="mt-0.5 text-red-700">LiveKit room: {livekit.room}</div> : null}
          </div>
        </div>
        <p className="mt-2 text-[11px] text-red-700">Keep this screen open. You can also call local emergency services directly. The safety desk sees your latest location quality and can join the live room.</p>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      {error ? <Alert tone="error" className="mb-2">{error}</Alert> : null}
      {message ? <Alert tone="success" className="mb-2">{message}</Alert> : null}
      {!confirming ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-500"><Radio className="h-4 w-4 text-red-500" /> In danger? Smart SOS shares live location and audio with the staffed safety desk.</div>
          <Button variant="danger" size="sm" onClick={() => setConfirming(true)}><Siren className="h-4 w-4" /> SOS</Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm font-semibold text-red-700">Start SOS now? Live location and audio will be shared with the safety desk.</div>
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={() => setConfirming(false)}><X className="h-3.5 w-3.5" /> Cancel</Button>
            <Button variant="danger" size="sm" onClick={start} disabled={busy}>{busy ? <Spinner /> : <Siren className="h-3.5 w-3.5" />} Start SOS</Button>
          </div>
        </div>
      )}
      <div className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-400"><Mic className="h-3 w-3" /> Audio is forwarded to Smart SOS only and is not stored by WeMove.</div>
    </div>
  );
}

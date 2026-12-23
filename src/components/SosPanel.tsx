"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Radio, Siren, Square, X } from "lucide-react";
import type { Room } from "livekit-client";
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

type LiveKitInfo = { room?: string; url?: string; token?: string };

type ClipKind = "audio" | "video";

const ACTIVE = ["active", "active_local", "starting"];
const CLIP_MS = 58_000;

function clipKey(incidentId: string, kind: ClipKind, seq: number) {
  return `${incidentId}-${kind}-${seq}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function camLabelFor(track: MediaStreamTrack) {
  let facing = "";
  try {
    facing = track.getSettings().facingMode || "";
  } catch {
    // ignore
  }
  const label = (track.label || "").toLowerCase();
  if (facing === "environment" || /back|rear|environment/.test(label)) return "rear";
  if (facing === "user" || /front|user|facetime|webcam/.test(label)) return "front";
  return "camera";
}

function pickAudioMime() {
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported(m)) || "";
}

function pickVideoMime() {
  return ["video/webm;codecs=vp8,opus", "video/webm;codecs=vp9,opus", "video/webm", "video/mp4"].find((m) => MediaRecorder.isTypeSupported(m)) || "";
}

/**
 * Smart SOS control for an active trip. Starts a Smart SOS session through the
 * WeMove backend (API key never reaches the browser), streams location every 4 s,
 * publishes live audio and camera over LiveKit, and records separate complete clips
 * (about 60 s each, no timeslice): audio-only clips and video-with-sound clips.
 * Each clip uploads directly to Smart SOS with the short-lived upload token as
 * X-Session-Token, ?seq=<n>, ?cam=<rear|front|...> and an Idempotency-Key. When no
 * upload token is available (mock mode or fallback) clips relay through WeMove.
 * A local safety-desk case is kept if Smart SOS is unreachable or disabled.
 */
export default function SosPanel({ tripId, initialIncident }: { tripId: string; initialIncident?: Incident | null }) {
  const [confirming, setConfirming] = useState(false);
  const [incident, setIncident] = useState<Incident | null>(initialIncident ?? null);
  const [livekit, setLivekit] = useState<LiveKitInfo | null>(null);
  const [upload, setUpload] = useState<UploadInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [locationCount, setLocationCount] = useState(0);
  const [lastPushAt, setLastPushAt] = useState<string>("");
  const [audioChunks, setAudioChunks] = useState(0);
  const [videoChunks, setVideoChunks] = useState(0);
  const [audioState, setAudioState] = useState<"idle" | "starting" | "live" | "unavailable">("idle");
  const [cameraState, setCameraState] = useState<"idle" | "starting" | "live" | "unavailable">("idle");
  const [liveState, setLiveState] = useState<"idle" | "connecting" | "live" | "unavailable">("idle");
  const [audioNote, setAudioNote] = useState("");
  const [videoNote, setVideoNote] = useState("");
  const [liveNote, setLiveNote] = useState("");
  const [geoState, setGeoState] = useState<"idle" | "live" | "unavailable">("idle");

  const streamRef = useRef<MediaStream | null>(null);
  const audioRecorderRef = useRef<MediaRecorder | null>(null);
  const videoRecorderRef = useRef<MediaRecorder | null>(null);
  const audioTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const videoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const audioSeqRef = useRef(0);
  const videoSeqRef = useRef(0);
  const audioChainRef = useRef<Promise<void>>(Promise.resolve());
  const videoChainRef = useRef<Promise<void>>(Promise.resolve());
  const camRef = useRef("camera");
  const lkRoomRef = useRef<Room | null>(null);
  const lkPublishedRef = useRef(false);
  const livekitRef = useRef<LiveKitInfo | null>(null);
  const stoppingRef = useRef(false);
  const mediaStartingRef = useRef(false);
  const incidentRef = useRef<Incident | null>(initialIncident ?? null);
  const uploadRef = useRef<UploadInfo | null>(null);
  incidentRef.current = incident;
  uploadRef.current = upload;
  livekitRef.current = livekit;
  const active = !!incident && ACTIVE.includes(incident.status);

  const renewUpload = useCallback(async (incidentId: string): Promise<boolean> => {
    try {
      const res = await fetch(`/api/safety/sos/${incidentId}/upload-token`, { method: "POST" });
      if (!res.ok) return false;
      const d = await res.json();
      if (d.livekit?.url && d.livekit?.token) {
        // A restored SOS has no publisher token yet; take the fresh one from the backend.
        setLivekit((cur) => (cur?.token ? cur : d.livekit));
      }
      if (!d.upload) return false;
      uploadRef.current = d.upload;
      setUpload(d.upload);
      return true;
    } catch {
      return false;
    }
  }, []);

  const uploadClip = useCallback(async (incidentId: string, kind: ClipKind, blob: Blob, seq: number, cam?: string) => {
    const contentType = blob.type || (kind === "audio" ? "audio/webm" : "video/webm");
    const idem = clipKey(incidentId, kind, seq);
    const label = kind === "audio" ? "Audio" : "Video";
    const setNote = (s: string) => (kind === "audio" ? setAudioNote(s) : setVideoNote(s));
    const countDone = () => (kind === "audio" ? setAudioChunks((c) => c + 1) : setVideoChunks((c) => c + 1));
    const camQuery = kind === "video" ? `&cam=${encodeURIComponent(cam || "camera")}` : "";
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const up = uploadRef.current;
        if (up) {
          const headers: Record<string, string> = {
            "Content-Type": contentType,
            "X-Session-Token": up.uploadToken,
            "Idempotency-Key": idem,
          };
          if (kind === "video") headers["X-Sos-Cam"] = cam || "camera";
          const res = await fetch(`${up.baseUrl}/api/partner/v1/sessions/${encodeURIComponent(up.sessionId)}/${kind}?seq=${seq}${camQuery}`, {
            method: "POST",
            headers,
            body: blob,
          });
          if (res.ok) {
            countDone();
            setNote("");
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
            setNote(`${label} clip ${seq} rejected by Smart SOS: ${body.message || body.error || res.status}`);
            return;
          }
        }
        // Relay through WeMove (mock mode or fallback when direct upload is not available).
        const headers: Record<string, string> = { "Content-Type": contentType, "Idempotency-Key": idem };
        if (kind === "video") headers["X-Sos-Cam"] = cam || "camera";
        const relay = await fetch(`/api/safety/sos/${incidentId}/${kind}?seq=${seq}${camQuery}`, {
          method: "POST",
          headers,
          body: blob,
        });
        if (relay.ok) {
          const d = await relay.json().catch(() => ({}));
          if (d && d.forwarded === false) {
            setNote(d.message || `${label} clip ${seq} was not forwarded to Smart SOS.`);
          } else {
            setNote("");
            countDone();
          }
          return;
        }
        if (relay.status >= 400 && relay.status < 500 && relay.status !== 408 && relay.status !== 429) {
          const d = await relay.json().catch(() => ({}));
          setNote(d.error || d.message || `${label} clip ${seq} was not accepted`);
          return;
        }
      } catch {
        // Network error: retry the same clip with the same Idempotency-Key.
      }
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
    setNote(`${label} clip ${seq} could not be uploaded after retries.`);
  }, [renewUpload]);

  const queueUpload = useCallback((incidentId: string, kind: ClipKind, blob: Blob, seq: number, cam?: string) => {
    const chain = kind === "audio" ? audioChainRef : videoChainRef;
    chain.current = chain.current.then(() => uploadClip(incidentId, kind, blob, seq, cam)).catch(() => {});
  }, [uploadClip]);

  // ---- LiveKit publish (live audio + camera) ----
  const publishLive = useCallback(async () => {
    const room = lkRoomRef.current;
    const stream = streamRef.current;
    if (!room || !stream || lkPublishedRef.current) return;
    const lk = livekitRef.current;
    if (!lk?.url || !lk?.token || lk.url.includes("mock-livekit")) return;
    lkPublishedRef.current = true;
    try {
      const LK = await import("livekit-client");
      const audio = stream.getAudioTracks()[0];
      if (audio && audio.readyState === "live") {
        const aTrack = new LK.LocalAudioTrack(audio, undefined, true);
        await room.localParticipant.publishTrack(aTrack, { name: "mic", source: LK.Track.Source.Microphone });
      }
      const video = stream.getVideoTracks()[0];
      if (video && video.readyState === "live") {
        const vTrack = new LK.LocalVideoTrack(video, undefined, true);
        await room.localParticipant.publishTrack(vTrack, {
          name: camRef.current || "camera",
          source: LK.Track.Source.Camera,
          simulcast: false,
          videoEncoding: { maxBitrate: 200_000, maxFramerate: 10 },
        });
      }
      setLiveState("live");
      setLiveNote("");
    } catch (err) {
      lkPublishedRef.current = false;
      setLiveState("unavailable");
      setLiveNote(`Live stream failed: ${(err as Error).message}`);
    }
  }, []);
  const publishLiveRef = useRef(publishLive);
  publishLiveRef.current = publishLive;

  // Connect to the LiveKit room when a publisher token is available (fresh start or resumed SOS).
  useEffect(() => {
    const lk = livekit;
    const sid = incident?.smart_sos_session_id || "";
    if (!active || !lk?.url || !lk?.token || !sid || sid.startsWith("mock_") || lk.url.includes("mock-livekit")) return;
    let cancelled = false;
    setLiveState("connecting");
    (async () => {
      try {
        const LK = await import("livekit-client");
        const room = new LK.Room({ adaptiveStream: true, dynacast: true });
        room.on(LK.RoomEvent.Disconnected, () => {
          if (lkRoomRef.current === room) {
            lkRoomRef.current = null;
            lkPublishedRef.current = false;
            setLiveState("idle");
          }
        });
        await room.connect(lk.url!, lk.token!);
        if (cancelled) {
          try {
            room.disconnect();
          } catch {
            // ignore
          }
          return;
        }
        lkRoomRef.current = room;
        await publishLiveRef.current();
      } catch (err) {
        if (!cancelled) {
          setLiveState("unavailable");
          setLiveNote(`Live stream failed: ${(err as Error).message}`);
        }
      }
    })();
    return () => {
      cancelled = true;
      const room = lkRoomRef.current;
      lkRoomRef.current = null;
      lkPublishedRef.current = false;
      if (room) {
        try {
          room.disconnect();
        } catch {
          // ignore
        }
      }
    };
  }, [active, incident?.smart_sos_session_id, livekit?.url, livekit?.token]);

  // ---- Clip recorders (one complete, playable clip per stop) ----
  const startAudioClipRef = useRef<(incidentId: string) => void>(() => {});
  startAudioClipRef.current = (incidentId: string) => {
    const stream = streamRef.current;
    if (!stream || stoppingRef.current) return;
    const track = stream.getAudioTracks()[0];
    if (!track || track.readyState !== "live" || typeof MediaRecorder === "undefined") {
      setAudioState("unavailable");
      return;
    }
    const mime = pickAudioMime();
    let clone: MediaStreamTrack;
    let rec: MediaRecorder;
    try {
      clone = track.clone();
      const recStream = new MediaStream([clone]);
      rec = new MediaRecorder(recStream, mime ? { mimeType: mime, audioBitsPerSecond: 64_000 } : { audioBitsPerSecond: 64_000 });
    } catch {
      setAudioState("unavailable");
      return;
    }
    const parts: Blob[] = [];
    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) parts.push(ev.data);
    };
    rec.onstop = () => {
      try {
        clone.stop();
      } catch {
        // ignore
      }
      const type = rec.mimeType || mime || "audio/webm";
      const blob = parts.length === 1 ? parts[0] : new Blob(parts, { type });
      if (blob.size > 0) queueUpload(incidentId, "audio", blob, audioSeqRef.current++);
      if (audioRecorderRef.current === rec) audioRecorderRef.current = null;
      if (!stoppingRef.current) startAudioClipRef.current(incidentId);
    };
    audioRecorderRef.current = rec;
    try {
      // No timeslice: one complete, playable WebM/MP4 clip per stop.
      rec.start();
    } catch {
      try {
        clone.stop();
      } catch {
        // ignore
      }
      audioRecorderRef.current = null;
      setAudioState("unavailable");
      return;
    }
    if (audioTimerRef.current) clearTimeout(audioTimerRef.current);
    audioTimerRef.current = setTimeout(() => {
      try {
        if (rec.state !== "inactive") rec.stop();
      } catch {
        // ignore
      }
    }, CLIP_MS);
  };

  const startVideoClipRef = useRef<(incidentId: string) => void>(() => {});
  startVideoClipRef.current = (incidentId: string) => {
    const stream = streamRef.current;
    if (!stream || stoppingRef.current) return;
    const vTrack = stream.getVideoTracks()[0];
    if (!vTrack || vTrack.readyState !== "live" || typeof MediaRecorder === "undefined") {
      setCameraState("unavailable");
      return;
    }
    const mime = pickVideoMime();
    const clones: MediaStreamTrack[] = [];
    let rec: MediaRecorder;
    try {
      const vClone = vTrack.clone();
      clones.push(vClone);
      const tracks: MediaStreamTrack[] = [vClone];
      const aTrack = stream.getAudioTracks()[0];
      if (aTrack && aTrack.readyState === "live") {
        const aClone = aTrack.clone();
        clones.push(aClone);
        tracks.push(aClone);
      }
      const opts: MediaRecorderOptions = { videoBitsPerSecond: 250_000 };
      if (tracks.length > 1) opts.audioBitsPerSecond = 48_000;
      if (mime) opts.mimeType = mime;
      rec = new MediaRecorder(new MediaStream(tracks), opts);
    } catch {
      clones.forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      setCameraState("unavailable");
      setVideoNote("Video clips are not supported on this device (live video and audio still run).");
      return;
    }
    const parts: Blob[] = [];
    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) parts.push(ev.data);
    };
    rec.onstop = () => {
      clones.forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      const type = rec.mimeType || mime || "video/webm";
      const blob = parts.length === 1 ? parts[0] : new Blob(parts, { type });
      if (blob.size > 0) queueUpload(incidentId, "video", blob, videoSeqRef.current++, camRef.current);
      if (videoRecorderRef.current === rec) videoRecorderRef.current = null;
      if (!stoppingRef.current) startVideoClipRef.current(incidentId);
    };
    videoRecorderRef.current = rec;
    try {
      rec.start();
    } catch {
      clones.forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      videoRecorderRef.current = null;
      setCameraState("unavailable");
      setVideoNote("Video recorder could not start on this device (live video and audio still run).");
      return;
    }
    if (videoTimerRef.current) clearTimeout(videoTimerRef.current);
    videoTimerRef.current = setTimeout(() => {
      try {
        if (rec.state !== "inactive") rec.stop();
      } catch {
        // ignore
      }
    }, CLIP_MS);
  };

  const beginMedia = useCallback(async (incidentId: string) => {
    if (streamRef.current || mediaStartingRef.current) return;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setAudioState("unavailable");
      setCameraState("unavailable");
      return;
    }
    mediaStartingRef.current = true;
    stoppingRef.current = false;
    setAudioState("starting");
    setCameraState("starting");
    const mobile =
      /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "") ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const audioConstraints: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
        video: { facingMode: { ideal: mobile ? "environment" : "user" }, width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 10 } },
      });
    } catch {
      // No camera permission or no camera: keep audio and location working.
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false });
      } catch {
        stream = null;
      }
    }
    mediaStartingRef.current = false;
    if (!stream) {
      setAudioState("unavailable");
      setCameraState("unavailable");
      return;
    }
    if (stoppingRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    streamRef.current = stream;
    const audioTrack = stream.getAudioTracks()[0];
    const videoTrack = stream.getVideoTracks()[0];
    const hasAudio = !!audioTrack && audioTrack.readyState === "live";
    const hasVideo = !!videoTrack && videoTrack.readyState === "live";
    if (videoTrack) camRef.current = camLabelFor(videoTrack);
    setAudioState(hasAudio ? "live" : "unavailable");
    setCameraState(hasVideo ? "live" : "unavailable");
    if (hasVideo) setVideoNote("");
    if (hasAudio) startAudioClipRef.current(incidentId);
    if (hasVideo) startVideoClipRef.current(incidentId);
    // If the LiveKit room is already connected, publish the new tracks now.
    void publishLiveRef.current();
  }, []);

  // Stops all recorders and the live publisher, then waits until the final clips are uploaded.
  const stopMedia = useCallback((): Promise<void> => {
    stoppingRef.current = true;
    mediaStartingRef.current = false;
    if (audioTimerRef.current) {
      clearTimeout(audioTimerRef.current);
      audioTimerRef.current = null;
    }
    if (videoTimerRef.current) {
      clearTimeout(videoTimerRef.current);
      videoTimerRef.current = null;
    }
    const waits: Promise<void>[] = [];
    const stopRec = (rec: MediaRecorder | null) => {
      if (!rec || rec.state === "inactive") return;
      waits.push(
        new Promise<void>((resolve) => {
          rec.addEventListener("stop", () => resolve(), { once: true });
          try {
            rec.stop();
          } catch {
            resolve();
          }
        })
      );
    };
    stopRec(audioRecorderRef.current);
    stopRec(videoRecorderRef.current);
    audioRecorderRef.current = null;
    videoRecorderRef.current = null;
    const room = lkRoomRef.current;
    lkRoomRef.current = null;
    lkPublishedRef.current = false;
    if (room) {
      try {
        void room.localParticipant.setMicrophoneEnabled(false).catch(() => {});
        void room.localParticipant.setCameraEnabled(false).catch(() => {});
      } catch {
        // ignore
      }
      try {
        room.disconnect();
      } catch {
        // ignore
      }
    }
    setLiveState("idle");
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    return Promise.all(waits)
      .then(() => Promise.all([audioChainRef.current, videoChainRef.current]))
      .then(() => undefined, () => undefined);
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
            setIncident((cur) => (cur ? { ...cur, last_location: { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy } } : cur));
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

  // Active incident restored from the trip page: mint fresh upload and publisher tokens.
  useEffect(() => {
    const inc = incidentRef.current;
    if (!active || !inc?.smart_sos_session_id || inc.smart_sos_session_id.startsWith("mock_") || uploadRef.current) return;
    void renewUpload(inc.id);
  }, [active, incident?.id, incident?.smart_sos_session_id, renewUpload]);

  useEffect(() => {
    if (active && incident) void beginMedia(incident.id);
    if (!active) {
      void stopMedia();
      setAudioState("idle");
      setCameraState("idle");
      setLiveState("idle");
    }
    return () => {
      if (!incidentRef.current || !ACTIVE.includes(incidentRef.current.status)) void stopMedia();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, incident?.id]);

  useEffect(() => {
    return () => {
      void stopMedia();
    };
  }, [stopMedia]);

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
    audioSeqRef.current = 0;
    videoSeqRef.current = 0;
    setAudioChunks(0);
    setVideoChunks(0);
    setAudioNote("");
    setVideoNote("");
    setLiveNote("");
  }

  async function end() {
    if (!incident) return;
    setBusy(true);
    setError("");
    try {
      // Wait for the final clips to upload, then end and let WeMove finalize the recording.
      await stopMedia();
      setAudioState("idle");
      setCameraState("idle");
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
            {audioNote ? <div className="mt-0.5 text-red-700">{audioNote}</div> : null}
          </div>
          <div className="rounded-lg bg-white/70 px-3 py-2">
            <span className="font-semibold">Live video:</span>{" "}
            {liveState === "live"
              ? "streaming live to the safety desk"
              : liveState === "connecting"
                ? "connecting…"
                : liveState === "unavailable"
                  ? liveNote || "live stream unavailable"
                  : incident.status === "active_local" ? "unavailable in local mode" : "not started"}
            {liveNote && liveState !== "unavailable" ? <div className="mt-0.5 text-red-700">{liveNote}</div> : null}
            {livekit?.room ? <div className="mt-0.5 text-red-700">Viewer room: {livekit.room}</div> : null}
          </div>
          <div className="rounded-lg bg-white/70 px-3 py-2">
            <span className="font-semibold">Video clips:</span>{" "}
            {cameraState === "live"
              ? `${videoChunks} clip${videoChunks === 1 ? "" : "s"} saved${upload ? " (direct to Smart SOS)" : incident.status === "active_local" ? "" : " (via WeMove relay)"}`
              : cameraState === "starting" ? "requesting camera…" : cameraState === "unavailable" ? "camera unavailable — live audio and location still run" : "not started"}
            {videoNote ? <div className="mt-0.5 text-red-700">{videoNote}</div> : null}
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
          <div className="text-sm font-semibold text-red-700">Start SOS now? The safety desk will see your live location, live audio and live video.</div>
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={() => setConfirming(false)}><X className="h-3.5 w-3.5" /> Cancel</Button>
            <Button variant="danger" size="sm" onClick={start} disabled={busy}>{busy ? <Spinner /> : <Siren className="h-3.5 w-3.5" />} Start SOS</Button>
          </div>
        </div>
      )}
    </div>
  );
}

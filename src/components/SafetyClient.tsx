"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Clock, MapPin, Radio, RefreshCw, ShieldAlert, Siren, Video } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Empty, Spinner, Stat, statusTone } from "./ui";
import MapView from "./MapView";

type Incident = { id: string; trip_id: string | null; trip_ref: string | null; user_id: string; user_name: string; role: string; smart_sos_session_id: string | null; external_ref: string | null; status: string; started_at: string; ended_at: string | null; ended_by: string | null; last_location: { lat: number; lng: number; accuracy?: number; ts?: string } | null; livekit_room: string | null; metadata: Record<string, unknown>; location_count: string; user_phone: string | null; vehicle_plate: string | null; driver_name: string | null };
type ExceptionRow = { id: string; trip_id: string; trip_ref: string | null; type: string; severity: string; details: Record<string, unknown>; status: string; created_at: string; driver_name: string | null };
type CaseRow = { id: string; kind: string; subject: string; description: string; status: string; created_at: string; user_name: string; username: string; trip_ref: string | null; resolution: string | null };
type ActiveTrip = { id: string; ref: string; status: string; driver_name: string | null; last_telemetry_at: string | null; last_speed: number | null; passengers: string };

type Props = {
  operator: { id: string; name: string };
  sosStatus: { ok: boolean; mode: string; detail?: string };
  incidents: Incident[];
  exceptions: ExceptionRow[];
  cases: CaseRow[];
  activeTrips: ActiveTrip[];
  stats: { activeIncidents: number; openExceptions: number; openCases: number; totalTrips: number };
};

export default function SafetyClient({ operator, sosStatus, incidents, exceptions, cases, activeTrips, stats }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [selected, setSelected] = useState<string | null>(incidents.find((i) => ["active", "active_local", "starting"].includes(i.status))?.id || incidents[0]?.id || null);
  const [detail, setDetail] = useState<{ incident: Incident; locations: Array<{ ts: string; lat: number; lng: number; accuracy: number | null; speed: number | null }> } | null>(null);
  const [viewer, setViewer] = useState<{ unavailable?: boolean; token?: string; url?: string; room?: string; reason?: string; sessionId?: string } | null>(null);
  const [viewing, setViewing] = useState(false);

  // Poll the console data while open.
  useEffect(() => {
    const t = setInterval(() => router.refresh(), 6000);
    return () => clearInterval(t);
  }, [router]);

  const loadDetail = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/safety/incidents/${id}`, { cache: "no-store" });
      if (res.ok) setDetail(await res.json());
    } catch {
      // ignore temporary network issues
    }
  }, []);

  useEffect(() => {
    setViewer(null);
    if (!selected) { setDetail(null); return; }
    void loadDetail(selected);
    const t = setInterval(() => loadDetail(selected), 5000);
    return () => clearInterval(t);
  }, [selected, loadDetail]);

  async function post(url: string, method: string, body?: Record<string, unknown>) {
    setBusy(url); setError(""); setMessage("");
    try {
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || d.message || "Request failed");
      setMessage(d.message || "Updated");
      router.refresh();
      if (selected) await loadDetail(selected);
      return d;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy("");
    }
  }

  async function getViewer(id: string) {
    setViewing(true); setError("");
    try {
      const res = await fetch(`/api/safety/sos/${id}/viewer`, { method: "POST" });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Could not mint viewer token");
      setViewer(d);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setViewing(false);
    }
  }

  const sel = incidents.find((i) => i.id === selected) || null;
  const staleMinutes = (iso?: string | null) => (iso ? Math.round((Date.now() - new Date(iso).getTime()) / 60000) : null);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Safety desk</h1>
          <p className="muted mt-1">Staffed response for Smart SOS, route exceptions, in-trip reports and support cases. Access is logged.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={sosStatus.ok ? "green" : "amber"}>Smart SOS: {sosStatus.mode}{sosStatus.mode === "mock" ? " (emulator)" : ""}</Badge>
          <Badge tone="slate">Operator: {operator.name}</Badge>
          <Button size="sm" variant="secondary" onClick={() => router.refresh()}><RefreshCw className="h-3.5 w-3.5" /> Refresh</Button>
        </div>
      </div>

      {sosStatus.detail ? <Alert tone={sosStatus.ok ? "info" : "warning"} className="text-xs">Smart SOS bridge: {sosStatus.detail}. {!sosStatus.ok && sosStatus.mode === "disabled" ? "SOS still works: incidents are created locally with live location and a staffed case, without live audio/video." : ""}</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      {message ? <Alert tone="success">{message}</Alert> : null}

      <div className="grid gap-4 sm:grid-cols-4">
        <Stat label="Active SOS" value={stats.activeIncidents} hint="Live incidents needing response" tone={stats.activeIncidents > 0 ? "red" : "brand"} icon={<Siren className="h-5 w-5" />} />
        <Stat label="Open exceptions" value={stats.openExceptions} hint="Deviation, speeding, stops, reports" tone="amber" icon={<AlertTriangle className="h-5 w-5" />} />
        <Stat label="Open support cases" value={stats.openCases} icon={<ShieldAlert className="h-5 w-5" />} />
        <Stat label="Settled trips" value={stats.totalTrips} hint="History on platform" tone="brand" />
      </div>

      <div className="grid gap-5 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader title="SOS incidents" subtitle="Smart SOS sessions and local fallback cases." />
          <div className="max-h-[520px] space-y-2 overflow-y-auto p-3">
            {incidents.length === 0 ? <Empty title="No SOS incidents" hint="When a passenger or driver triggers SOS, the case appears here instantly." /> : null}
            {incidents.map((i) => {
              const active = ["active", "active_local", "starting"].includes(i.status);
              return (
                <button key={i.id} type="button" onClick={() => setSelected(i.id)} className={`w-full rounded-xl border p-3 text-left transition ${selected === i.id ? "border-brand bg-brand-soft/50" : "border-slate-200 hover:bg-slate-50"} ${active ? "ring-1 ring-red-200" : ""}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">{active ? <span className="relative flex h-2.5 w-2.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400" /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-600" /></span> : null}{i.user_name} <span className="text-xs font-normal text-slate-500">({i.role})</span></span>
                    <Badge tone={statusTone(i.status)}>{i.status.replace("_", " ")}</Badge>
                  </div>
                  <div className="mt-1 text-xs text-slate-500">{i.trip_ref || "No trip"} · {new Date(i.started_at).toLocaleTimeString()} · {Number(i.location_count)} location point{Number(i.location_count) === 1 ? "" : "s"}</div>
                  <div className="mt-0.5 text-[11px] text-slate-400">{i.smart_sos_session_id ? `Smart SOS ${i.smart_sos_session_id.slice(0, 16)}…` : "Local case (no Smart SOS session)"}</div>
                </button>
              );
            })}
          </div>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader title={sel ? `Incident · ${sel.user_name} (${sel.role})` : "Incident detail"} subtitle={sel ? `${sel.trip_ref || "No trip"} · started ${new Date(sel.started_at).toLocaleString()}` : "Select an incident to view live location and media access."} action={sel && ["active", "active_local", "starting"].includes(sel.status) ? (
            <div className="flex flex-wrap gap-2">
              {sel.smart_sos_session_id ? <Button size="sm" variant="secondary" onClick={() => getViewer(sel.id)} disabled={viewing}>{viewing ? <Spinner /> : <Video className="h-3.5 w-3.5" />} Get viewer token</Button> : null}
              <Button size="sm" variant="danger" onClick={() => post(`/api/safety/incidents/${sel.id}`, "PATCH", { status: "closed", notes: "Closed by safety desk" })} disabled={busy !== ""}>Close case</Button>
            </div>
          ) : null} />
          {sel ? (
            <div className="space-y-4 p-5">
              <div className="grid gap-3 text-xs sm:grid-cols-3">
                <div className="rounded-lg bg-slate-50 p-2.5"><div className="text-slate-500">Caller</div><div className="font-medium text-slate-900">{sel.user_name}</div><div className="text-slate-500">{sel.user_phone || "No phone"}</div></div>
                <div className="rounded-lg bg-slate-50 p-2.5"><div className="text-slate-500">Trip / vehicle</div><div className="font-medium text-slate-900">{sel.trip_ref || "—"} · {sel.vehicle_plate || "—"}</div><div className="text-slate-500">Driver: {sel.driver_name || "—"}</div></div>
                <div className="rounded-lg bg-slate-50 p-2.5"><div className="text-slate-500">Latest location quality</div><div className="font-medium text-slate-900">{detail?.locations[0] ? `±${Math.round(detail.locations[0].accuracy || 0)} m` : "No fix yet"}</div><div className="text-slate-500">{detail?.locations[0] ? new Date(detail.locations[0].ts).toLocaleTimeString() : "Awaiting device location"}</div></div>
              </div>

              {detail?.locations.length ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <MapView
                    className="h-52 w-full overflow-hidden rounded-xl border border-slate-200"
                    sos={{ lat: detail.locations[detail.locations.length - 1].lat, lng: detail.locations[detail.locations.length - 1].lng }}
                  />
                  <div className="max-h-52 overflow-y-auto rounded-xl border border-slate-200 p-2 text-xs">
                    <div className="mb-1 font-semibold text-slate-700">Location trail (latest first)</div>
                    {[...detail.locations].reverse().map((l, i) => (
                      <div key={`${l.ts}-${i}`} className="flex justify-between gap-2 border-b border-slate-100 py-1 text-slate-600">
                        <span>{new Date(l.ts).toLocaleTimeString()}</span>
                        <span>{l.lat.toFixed(5)}, {l.lng.toFixed(5)}</span>
                        <span className="text-slate-400">±{Math.round(l.accuracy || 0)} m</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-sm text-slate-500">No location points arrived yet. Ask the caller to keep the SOS screen open with location enabled.</div>
              )}

              {viewer ? (
                viewer.unavailable ? (
                  <Alert tone="warning">Live media unavailable: {viewer.reason}</Alert>
                ) : (
                  <div className="rounded-xl border border-brand/30 bg-brand-soft/50 p-3 text-xs">
                    <div className="flex items-center gap-1.5 font-semibold text-brand"><Radio className="h-4 w-4" /> LiveKit viewer token ready</div>
                    <div className="mt-1 grid gap-1 text-slate-700">
                      <div><b>Room:</b> <span className="font-mono">{viewer.room}</span></div>
                      <div><b>WebSocket URL:</b> <span className="font-mono">{viewer.url}</span></div>
                      <div><b>Token:</b> <span className="break-all font-mono">{viewer.token}</span></div>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">Use this token with a LiveKit client to join the room as a viewer. Tokens are short-lived and this access is logged in the audit trail.</p>
                  </div>
                )
              ) : null}

              <div className="grid gap-2 text-xs text-slate-600 sm:grid-cols-2">
                <div><span className="font-semibold">External ref:</span> <span className="break-all font-mono">{sel.external_ref || "—"}</span></div>
                <div><span className="font-semibold">Session:</span> <span className="break-all font-mono">{sel.smart_sos_session_id || "local fallback"}</span></div>
                <div><span className="font-semibold">LiveKit room:</span> {sel.livekit_room || "—"}</div>
                <div><span className="font-semibold">Ended:</span> {sel.ended_at ? `${new Date(sel.ended_at).toLocaleTimeString()} by ${sel.ended_by || "—"}` : "Still open"}</div>
              </div>
              {sel.metadata && (sel.metadata as { smartSosError?: string }).smartSosError ? <Alert tone="warning" className="text-xs">{String((sel.metadata as { smartSosError?: string }).smartSosError)}</Alert> : null}
              {detailsOf(sel.metadata) ? <div className="rounded-lg bg-slate-50 p-2.5 text-[11px] text-slate-500">Metadata: {detailsOf(sel.metadata)}</div> : null}
            </div>
          ) : <div className="p-5"><Empty title="No incident selected" hint="Active SOS cases appear at the top of the list." /></div>}
        </Card>
      </div>

      <Card>
        <CardHeader title="Live trips & telemetry health" subtitle="Stale location is flagged visibly. Route exceptions are raised automatically with GPS-credibility checks." />
        {activeTrips.length === 0 ? <div className="p-5 text-sm text-slate-400">No active trips right now.</div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="px-5 py-2.5">Trip</th><th className="px-5 py-2.5">Driver</th><th className="px-5 py-2.5">Passengers</th><th className="px-5 py-2.5">Status</th><th className="px-5 py-2.5">Telemetry</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeTrips.map((t) => {
                  const ageSec = t.last_telemetry_at ? (Date.now() - new Date(t.last_telemetry_at).getTime()) / 1000 : null;
                  const stale = ageSec == null || ageSec > 45;
                  return (
                    <tr key={t.id}>
                      <td className="px-5 py-2.5 font-medium">{t.ref}</td>
                      <td className="px-5 py-2.5">{t.driver_name || "Unassigned"}</td>
                      <td className="px-5 py-2.5 text-xs text-slate-600">{t.passengers || "—"}</td>
                      <td className="px-5 py-2.5"><Badge tone={statusTone(t.status)}>{t.status.replace(/_/g, " ")}</Badge></td>
                      <td className="px-5 py-2.5 text-xs">
                        {stale ? (
                          <span className="inline-flex items-center gap-1 font-medium text-amber-600"><Clock className="h-3.5 w-3.5" /> {ageSec == null ? "No telemetry yet" : `Stale · last ${Math.round(ageSec)}s ago`}</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-emerald-700"><MapPin className="h-3.5 w-3.5" /> Live · {Math.round(ageSec as number)}s ago{t.last_speed != null ? ` · ${Math.round(t.last_speed)} km/h` : ""}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Safety & route exceptions" subtitle="Evidence-based review. No automatic driver debit from GPS alone." />
          <div className="max-h-[460px] space-y-2 overflow-y-auto p-4">
            {exceptions.length === 0 ? <Empty title="No exceptions" hint="Unexpected stops, route deviation, sustained speeding and in-trip reports appear here." /> : null}
            {exceptions.map((e) => (
              <div key={e.id} className={`rounded-xl border p-3 text-sm ${["open", "reviewing"].includes(e.status) ? "border-amber-200 bg-amber-50/40" : "border-slate-200"}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-medium capitalize text-slate-900">
                    <AlertTriangle className={`h-4 w-4 ${e.severity === "high" ? "text-red-600" : e.severity === "medium" ? "text-amber-500" : "text-slate-400"}`} /> {e.type.replace(/_/g, " ")}
                    <Badge tone={e.severity === "high" ? "red" : e.severity === "medium" ? "amber" : "slate"}>{e.severity}</Badge>
                    <Badge tone={statusTone(e.status)}>{e.status}</Badge>
                  </span>
                  <span className="text-xs text-slate-400">{new Date(e.created_at).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                </div>
                <div className="mt-1 text-xs text-slate-500">Trip {e.trip_ref || e.trip_id.slice(0, 8)} · driver {e.driver_name || "—"}</div>
                <div className="mt-1 break-words rounded bg-white/70 px-2 py-1 font-mono text-[11px] text-slate-600">{JSON.stringify(e.details)}</div>
                {["open", "reviewing"].includes(e.status) ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {e.status === "open" ? <Button size="sm" variant="secondary" disabled={busy !== ""} onClick={() => post(`/api/safety/exceptions/${e.id}`, "PATCH", { status: "reviewing" })}>Start review</Button> : null}
                    <Button size="sm" variant="outline" disabled={busy !== ""} onClick={() => post(`/api/safety/exceptions/${e.id}`, "PATCH", { status: "resolved", note: "Reviewed by safety desk" })}><CheckCircle2 className="h-3.5 w-3.5" /> Resolve</Button>
                    <Button size="sm" variant="ghost" disabled={busy !== ""} onClick={() => post(`/api/safety/exceptions/${e.id}`, "PATCH", { status: "dismissed", note: "Dismissed after review" })}>Dismiss</Button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <CardHeader title="Reports & support cases" subtitle="In-trip reports, SOS follow-ups, lost items and conduct cases." />
          <div className="max-h-[460px] space-y-2 overflow-y-auto p-4">
            {cases.length === 0 ? <Empty title="No support cases" hint="Reports from passengers and drivers appear here with trip context." /> : null}
            {cases.map((c) => (
              <div key={c.id} className={`rounded-xl border p-3 text-sm ${["open", "in_review"].includes(c.status) ? "border-slate-300" : "border-slate-200 opacity-80"}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-slate-900">{c.subject}</span>
                  <div className="flex gap-1.5"><Badge tone={c.kind === "sos" ? "red" : "brand"}>{c.kind.replace("_", " ")}</Badge><Badge tone={statusTone(c.status)}>{c.status.replace("_", " ")}</Badge></div>
                </div>
                <div className="mt-1 text-xs text-slate-500">{c.user_name} (@{c.username}) · {c.trip_ref || "no trip"} · {new Date(c.created_at).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-700">{c.description}</p>
                {c.resolution ? <p className="mt-1 text-xs text-emerald-700">Resolution: {c.resolution}</p> : null}
                {["open", "in_review"].includes(c.status) ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {c.status === "open" ? <Button size="sm" variant="secondary" disabled={busy !== ""} onClick={() => post(`/api/support/cases/${c.id}`, "PATCH", { status: "in_review" })}>Start review</Button> : null}
                    <Button size="sm" variant="outline" disabled={busy !== ""} onClick={() => post(`/api/support/cases/${c.id}`, "PATCH", { status: "resolved", resolution: "Resolved by safety desk" })}><CheckCircle2 className="h-3.5 w-3.5" /> Resolve</Button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}

function detailsOf(meta: Record<string, unknown> | null | undefined): string {
  if (!meta) return "";
  try {
    const m = { ...meta } as Record<string, unknown>;
    delete m.mediaUploads;
    return JSON.stringify(m);
  } catch {
    return "";
  }
}

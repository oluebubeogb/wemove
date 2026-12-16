"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BadgeCheck, BatteryCharging, Building2, Car, ClipboardCheck, Plus, Unlink, UserCheck } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Select, Spinner, Stat, statusTone, Textarea } from "./ui";

type Vehicle = { id: string; plate: string; make: string; model: string; year: number | null; colour: string; capacity: number; ownership_type: string; cooperative_name: string | null; owner_name: string; status: string; inspection_expires_at: string | null; public_identifier: string; active_driver_id: string | null; active_driver_name: string | null; last_inspection_at: string | null };
type Driver = { id: string; full_name: string; username: string; status: string; vehicle_plate: string | null };

function inspectionState(v: Vehicle): "valid" | "expired" | "none" {
  if (!v.inspection_expires_at) return "none";
  return new Date(v.inspection_expires_at).getTime() > Date.now() ? "valid" : "expired";
}

export default function FleetClient({ vehicles, drivers, canManage }: { vehicles: Vehicle[]; drivers: Driver[]; canManage: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [showAdd, setShowAdd] = useState(vehicles.length === 0);
  const [vform, setVform] = useState({ make: "", model: "", year: new Date().getFullYear(), colour: "", plate: "", vin: "", capacity: 4, ownershipType: "individual", cooperativeName: "" });
  const [assignPick, setAssignPick] = useState<Record<string, string>>({});
  const [inspectOpen, setInspectOpen] = useState<string | null>(null);
  const [iform, setIform] = useState({ centre: "Lagos EV Inspection Centre, Ikeja", passed: true, expiresAt: new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10), notes: "", evidenceUrl: "" });

  async function call(url: string, method: string, body?: Record<string, unknown>, okMsg?: string) {
    setBusy(url); setError(""); setMessage("");
    try {
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || d.message || "Request failed");
      setMessage(d.message || okMsg || "Saved");
      router.refresh();
      return d;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy("");
    }
  }

  async function addVehicle(e: React.FormEvent) {
    e.preventDefault();
    const d = await call("/api/fleet/vehicles", "POST", { ...vform, year: Number(vform.year), capacity: Number(vform.capacity) }, "EV added to the registry.");
    if (d) {
      setShowAdd(false);
      setVform({ make: "", model: "", year: new Date().getFullYear(), colour: "", plate: "", vin: "", capacity: 4, ownershipType: "individual", cooperativeName: "" });
    }
  }

  const validCount = vehicles.filter((v) => inspectionState(v) === "valid").length;
  const assignedCount = vehicles.filter((v) => v.active_driver_id).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Fleet &amp; vehicles</h1>
          <p className="muted mt-1">Register EVs owned by individuals, investors or cooperative societies. Inspections are a hard gate for assignments.</p>
        </div>
        {canManage ? <Button onClick={() => setShowAdd((s) => !s)}><Plus className="h-4 w-4" /> {showAdd ? "Close form" : "Add EV"}</Button> : null}
      </div>

      {error ? <Alert tone="error">{error}</Alert> : null}
      {message ? <Alert tone="success">{message}</Alert> : null}
      {!canManage ? <Alert tone="info">Your login does not have fleet capability yet. Enable &quot;Own a ride / fleet&quot; from your <a href="/app/profile" className="font-semibold underline">profile</a>.</Alert> : null}

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="EVs in registry" value={vehicles.length} hint="Electric only — no petrol or diesel" tone="brand" icon={<BatteryCharging className="h-5 w-5" />} />
        <Stat label="Valid inspections" value={`${validCount}/${vehicles.length}`} hint="Expired or failed blocks new assignments" tone="amber" icon={<ClipboardCheck className="h-5 w-5" />} />
        <Stat label="Active assignments" value={assignedCount} hint="Date-stamped driver ↔ vehicle links" icon={<UserCheck className="h-5 w-5" />} />
      </div>

      {canManage && showAdd ? (
        <Card>
          <CardHeader title="Register an EV" subtitle="EVs only. You can add a vehicle as an individual, an investor, or through a cooperative society." />
          <form onSubmit={addVehicle} className="grid gap-4 p-5 sm:grid-cols-3">
            <Field label="Make"><Input value={vform.make} onChange={(e) => setVform({ ...vform, make: e.target.value })} placeholder="BYD" required /></Field>
            <Field label="Model"><Input value={vform.model} onChange={(e) => setVform({ ...vform, model: e.target.value })} placeholder="Atto 3" required /></Field>
            <Field label="Year"><Input type="number" min={2010} max={2030} value={vform.year} onChange={(e) => setVform({ ...vform, year: Number(e.target.value) })} /></Field>
            <Field label="Colour"><Input value={vform.colour} onChange={(e) => setVform({ ...vform, colour: e.target.value })} placeholder="Pearl White" required /></Field>
            <Field label="Plate number"><Input value={vform.plate} onChange={(e) => setVform({ ...vform, plate: e.target.value.toUpperCase() })} placeholder="LSD-482EV" required /></Field>
            <Field label="VIN (optional)"><Input value={vform.vin} onChange={(e) => setVform({ ...vform, vin: e.target.value })} placeholder="Chassis number" /></Field>
            <Field label="Seats"><Input type="number" min={2} max={8} value={vform.capacity} onChange={(e) => setVform({ ...vform, capacity: Number(e.target.value) })} /></Field>
            <Field label="Ownership type">
              <Select value={vform.ownershipType} onChange={(e) => setVform({ ...vform, ownershipType: e.target.value })}>
                <option value="individual">Individual owner</option>
                <option value="investor">Investor-owned</option>
                <option value="cooperative">Cooperative society</option>
              </Select>
            </Field>
            {vform.ownershipType !== "individual" ? (
              <Field label={vform.ownershipType === "cooperative" ? "Cooperative society name" : "Investor group / fund (optional)"}>
                <Input value={vform.cooperativeName} onChange={(e) => setVform({ ...vform, cooperativeName: e.target.value })} placeholder={vform.ownershipType === "cooperative" ? "Ikeja EV Cooperative Society" : "Optional"} required={vform.ownershipType === "cooperative"} />
              </Field>
            ) : null}
            <div className="sm:col-span-3 flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={busy !== ""}>{busy.includes("/api/fleet/vehicles") && !busy.includes("/inspection") && !busy.includes("/assign") ? <Spinner /> : <Car className="h-4 w-4" />} Register EV</Button>
              <span className="text-xs text-slate-500">Energy type is fixed to electric. A new EV needs an approved inspection before driver assignment.</span>
            </div>
          </form>
        </Card>
      ) : null}

      <div className="space-y-4">
        {vehicles.length === 0 ? (
          <Card className="p-8 text-center text-sm text-slate-500">No vehicles yet. Add your first electric vehicle to start earning on WeMove.</Card>
        ) : null}
        {vehicles.map((v) => {
          const ins = inspectionState(v);
          const open = inspectOpen === v.id;
          return (
            <Card key={v.id} className="overflow-hidden">
              <div className="flex flex-wrap items-start justify-between gap-4 p-5">
                <div className="flex items-start gap-3">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-soft text-brand"><Car className="h-5 w-5" /></span>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">{v.make} {v.model}</span>
                      <span className="font-mono text-sm font-semibold tracking-wide text-slate-700">{v.plate}</span>
                      <Badge tone="green">EV</Badge>
                      <Badge tone={v.status === "active" ? "green" : "red"}>{v.status}</Badge>
                      <Badge tone={ins === "valid" ? "green" : ins === "expired" ? "red" : "amber"}>Inspection: {ins === "valid" ? "valid" : ins === "expired" ? "expired / failed" : "missing"}</Badge>
                    </div>
                    <div className="mt-1 text-xs text-slate-500">{v.year || ""} · {v.colour} · {v.capacity} seats · Code <span className="font-mono">{v.public_identifier}</span></div>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1"><Building2 className="h-3 w-3" /> {v.ownership_type === "cooperative" ? v.cooperative_name || "Cooperative" : v.ownership_type === "investor" ? "Investor-owned" : "Individual"} · owner {v.owner_name}</span>
                      {v.inspection_expires_at ? <span>Inspection expires {new Date(v.inspection_expires_at).toLocaleDateString()}</span> : null}
                    </div>
                  </div>
                </div>
                <div className="flex flex-col items-stretch gap-2 sm:items-end">
                  {v.active_driver_name ? (
                    <div className="text-right text-sm">
                      <div className="text-xs text-slate-500">Assigned driver</div>
                      <div className="inline-flex items-center gap-1 font-medium text-slate-800"><BadgeCheck className="h-4 w-4 text-brand" /> {v.active_driver_name}</div>
                    </div>
                  ) : <span className="text-xs text-slate-400">No active driver</span>}
                  {canManage ? (
                    <div className="flex flex-wrap gap-2">
                      <Button variant="secondary" size="sm" onClick={() => setInspectOpen(open ? null : v.id)}><ClipboardCheck className="h-3.5 w-3.5" /> {open ? "Close inspection" : "Record inspection"}</Button>
                      {v.active_driver_id ? <Button variant="ghost" size="sm" onClick={() => call(`/api/fleet/vehicles/${v.id}/assign`, "DELETE", undefined, "Active assignment ended (dated record kept).")} disabled={busy !== ""}><Unlink className="h-3.5 w-3.5" /> Unassign</Button> : null}
                    </div>
                  ) : null}
                </div>
              </div>

              {canManage && open ? (
                <form
                  className="grid gap-3 border-t border-slate-100 bg-slate-50/60 p-5 sm:grid-cols-4"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const d = await call(`/api/fleet/vehicles/${v.id}/inspection`, "POST", { ...iform, expiresAt: iform.passed ? iform.expiresAt : undefined }, undefined);
                    if (d) setInspectOpen(null);
                  }}
                >
                  <Field label="Inspection centre" className="sm:col-span-2"><Input value={iform.centre} onChange={(e) => setIform({ ...iform, centre: e.target.value })} required /></Field>
                  <Field label="Result">
                    <Select value={iform.passed ? "pass" : "fail"} onChange={(e) => setIform({ ...iform, passed: e.target.value === "pass" })}>
                      <option value="pass">Passed — approved inspection</option>
                      <option value="fail">Failed — block assignments</option>
                    </Select>
                  </Field>
                  {iform.passed ? <Field label="Valid until"><Input type="date" value={iform.expiresAt} onChange={(e) => setIform({ ...iform, expiresAt: e.target.value })} required /></Field> : <div />}
                  <Field label="Notes" className="sm:col-span-2"><Input value={iform.notes} onChange={(e) => setIform({ ...iform, notes: e.target.value })} placeholder="Battery health, brakes, tyres…" /></Field>
                  <Field label="Evidence URL (optional)" className="sm:col-span-2"><Input value={iform.evidenceUrl} onChange={(e) => setIform({ ...iform, evidenceUrl: e.target.value })} placeholder="https://…" /></Field>
                  <div className="sm:col-span-4">
                    <Button type="submit" size="sm" disabled={busy !== ""}>{busy.includes("/inspection") ? <Spinner /> : <ClipboardCheck className="h-3.5 w-3.5" />} Save inspection</Button>
                    <span className="ml-3 text-[11px] text-slate-500">A failed inspection suspends the vehicle and blocks new assignments until an approved renewal is recorded.</span>
                  </div>
                </form>
              ) : null}

              {canManage ? (
                <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 px-5 py-3">
                  <span className="text-xs font-medium text-slate-500">Assign driver:</span>
                  <Select className="h-9 w-64 text-sm" value={assignPick[v.id] ?? ""} onChange={(e) => setAssignPick({ ...assignPick, [v.id]: e.target.value })}>
                    <option value="">Select a driver…</option>
                    {drivers.map((d) => <option key={d.id} value={d.id}>{d.full_name} (@{d.username}) · {d.status}{d.vehicle_plate ? ` · currently ${d.vehicle_plate}` : ""}</option>)}
                  </Select>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!assignPick[v.id] || busy !== ""}
                    onClick={async () => {
                      const d = await call(`/api/fleet/vehicles/${v.id}/assign`, "POST", { driverUserId: assignPick[v.id] });
                      if (d) setAssignPick({ ...assignPick, [v.id]: "" });
                    }}
                  >
                    <UserCheck className="h-3.5 w-3.5" /> Assign
                  </Button>
                  <span className="text-[11px] text-slate-400">Pending drivers can be assigned, but only approved drivers can go online. Every change is dated and logged.</span>
                </div>
              ) : null}
            </Card>
          );
        })}
      </div>
    </div>
  );
}

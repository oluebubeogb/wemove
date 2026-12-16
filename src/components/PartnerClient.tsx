"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BadgeCheck, BatteryCharging, CheckCircle2, RefreshCw } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Select, Spinner, Stat, statusTone } from "./ui";
import { formatNaira } from "@/lib/money";

type Programme = { id: string; name: string; jurisdiction: string; budget_minor: string; reserved_minor: string; spent_minor: string; active: boolean };
type Redemption = { id: string; reference: string; amount_minor: string; status: string; created_at: string; driver_name: string; plate: string; programme_name: string | null; service: string };

export default function PartnerClient({ partner, redemptions, programmes }: { partner: { id: string; name: string; type: string } | null; redemptions: Redemption[]; programmes: Programme[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [form, setForm] = useState({ driverUsername: "", vehiclePlate: "", programmeId: programmes[0]?.id || "", amount: 2500, reference: "", service: "EV charging" });

  async function call(url: string, method: string, body?: Record<string, unknown>) {
    setBusy(url); setError(""); setMessage("");
    try {
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || d.message || "Request failed");
      setMessage(d.message || "Saved");
      router.refresh();
      return d;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy("");
    }
  }

  const total = redemptions.reduce((s, r) => s + Number(r.amount_minor), 0);
  const reconciled = redemptions.filter((r) => r.status === "reconciled");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Partner portal</h1>
        <p className="muted mt-1">Confirm charging and fuel-card redemptions for verified EV drivers and vehicles. Every reference can be used only once.</p>
      </div>

      {!partner ? <Alert tone="warning">No active partner account is linked to this login. Ask an admin to link your account to a partner record.</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      {message ? <Alert tone="success">{message}</Alert> : null}

      {partner ? (
        <>
          <div className="flex items-center gap-2 text-sm text-slate-600"><BadgeCheck className="h-4 w-4 text-brand" /> Signed in for partner <b className="text-slate-900">{partner.name}</b> <Badge tone="brand">{partner.type}</Badge></div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Stat label="Redemptions" value={redemptions.length} hint="All time" tone="brand" icon={<BatteryCharging className="h-5 w-5" />} />
            <Stat label="Total value" value={formatNaira(total)} hint="Charged to incentive programmes" />
            <Stat label="Reconciled" value={`${reconciled.length}/${redemptions.length}`} hint="Partner payable settled" tone="amber" icon={<CheckCircle2 className="h-5 w-5" />} />
          </div>

          <Card>
            <CardHeader title="Confirm a redemption" subtitle="Driver and vehicle must be linked, the vehicle must be electric, and the programme must have approved budget left." />
            <form
              className="grid gap-4 p-5 sm:grid-cols-3"
              onSubmit={async (e) => {
                e.preventDefault();
                const d = await call("/api/partner/redemptions", "POST", {
                  driverUsername: form.driverUsername.trim(), vehiclePlate: form.vehiclePlate.trim().toUpperCase(), programmeId: form.programmeId,
                  amountMinor: Math.round(form.amount * 100), reference: form.reference.trim(), service: form.service,
                });
                if (d) setForm({ ...form, reference: "", amount: 2500 });
              }}
            >
              <Field label="Driver username"><Input value={form.driverUsername} onChange={(e) => setForm({ ...form, driverUsername: e.target.value })} placeholder="musa" required /></Field>
              <Field label="EV plate"><Input value={form.vehiclePlate} onChange={(e) => setForm({ ...form, vehiclePlate: e.target.value.toUpperCase() })} placeholder="LSD-482EV" required /></Field>
              <Field label="Incentive programme">
                <Select value={form.programmeId} onChange={(e) => setForm({ ...form, programmeId: e.target.value })} required>
                  {programmes.map((p) => {
                    const left = Number(p.budget_minor) - Number(p.reserved_minor) - Number(p.spent_minor);
                    return <option key={p.id} value={p.id} disabled={!p.active || left <= 0}>{p.name} — {formatNaira(left)} left{p.active ? "" : " (inactive)"}</option>;
                  })}
                </Select>
              </Field>
              <Field label="Amount (₦)"><Input type="number" min={1} step={50} value={form.amount} onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })} required /></Field>
              <Field label="Redemption reference" hint="Unique — duplicates are refused"><Input value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} placeholder="GC-2026-0002" required minLength={4} /></Field>
              <Field label="Service"><Input value={form.service} onChange={(e) => setForm({ ...form, service: e.target.value })} /></Field>
              <div className="sm:col-span-3"><Button type="submit" disabled={busy !== "" || programmes.length === 0}>{busy.includes("/redemptions") && !busy.includes("reconciled") ? <Spinner /> : <BatteryCharging className="h-4 w-4" />} Confirm redemption</Button></div>
            </form>
          </Card>

          <Card>
            <CardHeader title="Redemptions" subtitle="Reconcile a confirmed redemption to settle the partner payable." />
            {redemptions.length === 0 ? <div className="p-5 text-sm text-slate-400">No redemptions yet.</div> : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500">
                    <tr><th className="px-5 py-2.5">Reference</th><th className="px-5 py-2.5">Driver / EV</th><th className="px-5 py-2.5">Programme</th><th className="px-5 py-2.5 text-right">Amount</th><th className="px-5 py-2.5">Status</th><th className="px-5 py-2.5" /></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {redemptions.map((r) => (
                      <tr key={r.id}>
                        <td className="px-5 py-2.5 font-mono text-xs">{r.reference}<div className="text-[10px] text-slate-400">{new Date(r.created_at).toLocaleDateString()}</div></td>
                        <td className="px-5 py-2.5">{r.driver_name}<div className="text-xs text-slate-500">{r.plate}</div></td>
                        <td className="px-5 py-2.5 text-xs text-slate-600">{r.programme_name || "—"}</td>
                        <td className="whitespace-nowrap px-5 py-2.5 text-right font-medium">{formatNaira(Number(r.amount_minor))}</td>
                        <td className="px-5 py-2.5"><Badge tone={statusTone(r.status)}>{r.status}</Badge></td>
                        <td className="px-5 py-2.5 text-right">
                          {r.status === "confirmed" ? <Button size="sm" variant="secondary" disabled={busy !== ""} onClick={() => call("/api/partner/redemptions", "PATCH", { id: r.id, status: "reconciled" })}><RefreshCw className="h-3.5 w-3.5" /> Reconcile</Button> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      ) : null}
    </div>
  );
}

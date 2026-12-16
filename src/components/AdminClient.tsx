/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity, BadgeCheck, Banknote, Building2, Car, CheckCircle2, CreditCard, Gift, Landmark, Layers, ListChecks, Map as MapIcon, Percent, ReceiptText, RefreshCw, ScrollText, Settings2, ShieldCheck, Users, Wallet,
} from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Empty, Field, Input, Select, Spinner, Stat, Textarea, statusTone } from "./ui";
import { formatNaira } from "@/lib/money";

type Row = Record<string, any>;

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "drivers", label: "Drivers" },
  { id: "users", label: "Users" },
  { id: "roles", label: "Roles & permissions" },
  { id: "fares", label: "Fare policies" },
  { id: "taxes", label: "Tax & levy rules" },
  { id: "carbon", label: "Carbon Credits" },
  { id: "programmes", label: "Programmes & budgets" },
  { id: "payouts", label: "Payouts" },
  { id: "bonuses", label: "Driver bonuses" },
  { id: "remittances", label: "Remittances" },
  { id: "ledger", label: "Ledger" },
  { id: "geofences", label: "Geofences" },
  { id: "policy", label: "State policy packs" },
  { id: "branding", label: "Branding" },
  { id: "integrations", label: "Integrations" },
  { id: "audit", label: "Audit trail" },
];

const ENDPOINTS: Record<string, string> = {
  overview: "/api/admin/reconciliation",
  drivers: "/api/admin/drivers",
  users: "/api/admin/users",
  roles: "/api/admin/roles",
  fares: "/api/admin/fare-policies",
  taxes: "/api/admin/tax-rules",
  carbon: "/api/admin/carbon",
  programmes: "/api/admin/programmes",
  payouts: "/api/admin/payouts",
  bonuses: "/api/admin/bonuses",
  remittances: "/api/admin/remittances",
  ledger: "/api/admin/ledger",
  geofences: "/api/admin/geofences",
  policy: "/api/admin/policy-packs",
  branding: "/api/admin/branding",
  integrations: "/api/admin/integrations",
  audit: "/api/admin/audit",
};

const ngn = (v: unknown) => formatNaira(Number(v || 0));
const minor = (naira: unknown) => Math.round(Number(naira || 0) * 100);
const pctBps = (p: unknown) => Math.round(Number(p || 0) * 100);

export default function AdminClient({ adminName, adminId }: { adminName: string; adminId: string }) {
  const [tab, setTab] = useState("overview");
  const [data, setData] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [userQuery, setUserQuery] = useState("");

  const load = useCallback(async (t: string, q?: string) => {
    setLoading(true);
    try {
      if (t === "carbon") {
        const [c, u] = await Promise.all([fetch("/api/admin/carbon", { cache: "no-store" }).then((r) => r.json()), fetch("/api/admin/users", { cache: "no-store" }).then((r) => r.json())]);
        setData((d) => ({ ...d, carbon: c, carbonUsers: u.user?.message ? [] : u.users }));
      } else if (t === "programmes") {
        const [p, r] = await Promise.all([fetch("/api/admin/programmes", { cache: "no-store" }).then((r) => r.json()), fetch("/api/admin/remittances", { cache: "no-store" }).then((r) => r.json())]);
        setData((d) => ({ ...d, programmes: p, remittanceLiabilities: r.liabilities }));
      } else {
        const url = t === "users" && q ? `/api/admin/users?q=${encodeURIComponent(q)}` : ENDPOINTS[t];
        const res = await fetch(url, { cache: "no-store" });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || "Could not load data");
        setData((prev) => ({ ...prev, [t]: d }));
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setError(""); setMessage("");
    void load(tab, tab === "users" ? userQuery : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, load]);

  async function call(url: string, method: string, body?: Row, successMsg?: string) {
    setBusy(url); setError(""); setMessage("");
    try {
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || d.message || "Request failed");
      setMessage(d.message || successMsg || "Saved");
      await load(tab, tab === "users" ? userQuery : undefined);
      return d;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy("");
    }
  }

  const d = data[tab] || {};

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Admin console</h1>
          <p className="muted mt-1">Platform configuration, operations and oversight. Every action is written to the audit trail. Signed in as {adminName}.</p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => load(tab, tab === "users" ? userQuery : undefined)} disabled={loading}>{loading ? <Spinner /> : <RefreshCw className="h-3.5 w-3.5" />} Refresh</Button>
      </div>

      {error ? <Alert tone="error">{error}</Alert> : null}
      {message ? <Alert tone="success">{message}</Alert> : null}

      <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-white p-2">
        {TABS.map((t) => (
          <button key={t.id} type="button" onClick={() => setTab(t.id)} className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${tab === t.id ? "bg-brand text-brand-fg shadow-sm" : "text-slate-600 hover:bg-slate-100"}`}>{t.label}</button>
        ))}
      </div>

      {tab === "overview" ? <Overview d={d} /> : null}
      {tab === "drivers" ? <Drivers d={d} call={call} busy={busy} /> : null}
      {tab === "users" ? <UsersTab d={d} call={call} busy={busy} adminId={adminId} query={userQuery} setQuery={setUserQuery} search={() => load("users", userQuery)} canEditRoles={true} /> : null}
      {tab === "roles" ? <RolesTab d={d} call={call} busy={busy} /> : null}
      {tab === "fares" ? <FaresTab d={d} call={call} busy={busy} /> : null}
      {tab === "taxes" ? <TaxesTab d={d} call={call} busy={busy} /> : null}
      {tab === "carbon" ? <CarbonTab d={d} call={call} busy={busy} /> : null}
      {tab === "programmes" ? <ProgrammesTab d={d} call={call} busy={busy} /> : null}
      {tab === "payouts" ? <PayoutsTab d={d} call={call} busy={busy} /> : null}
      {tab === "bonuses" ? <BonusesTab d={d} call={call} busy={busy} /> : null}
      {tab === "remittances" ? <RemittancesTab d={d} call={call} busy={busy} adminId={adminId} /> : null}
      {tab === "ledger" ? <LedgerTab d={d} /> : null}
      {tab === "geofences" ? <GeofencesTab d={d} call={call} busy={busy} /> : null}
      {tab === "policy" ? <PolicyTab d={d} call={call} busy={busy} /> : null}
      {tab === "branding" ? <BrandingTab d={d} call={call} busy={busy} /> : null}
      {tab === "integrations" ? <IntegrationsTab d={d} /> : null}
      {tab === "audit" ? <AuditTab d={d} /> : null}
    </div>
  );
}

/* ---------------------------------- Overview ---------------------------------- */
function Overview({ d }: { d: Row }) {
  if (!d.checks) return <Empty title="Loading reconciliation…" />;
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2">
        <Badge tone={d.ok ? "green" : "red"}>{d.ok ? "All critical checks pass" : "Attention needed"}</Badge>
        <span className="text-xs text-slate-500">Generated {new Date(d.generatedAt).toLocaleString()}</span>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {(d.checks || []).map((c: Row) => (
          <div key={c.name} className={`flex items-start gap-3 rounded-xl border p-3.5 ${c.ok ? "border-slate-200 bg-white" : "border-red-200 bg-red-50"}`}>
            {c.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />}
            <div>
              <div className="text-sm font-semibold text-slate-900">{c.name} <Badge tone={c.ok ? "green" : "red"}>{c.ok ? "pass" : "fail"}</Badge></div>
              <div className="mt-0.5 text-xs text-slate-600">{c.detail}</div>
            </div>
          </div>
        ))}
      </div>
      <Card>
        <CardHeader title="Daily settlement reconciliation (last 14 active days)" />
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-2">Day</th><th className="px-5 py-2 text-right">Trips</th><th className="px-5 py-2 text-right">Fares</th><th className="px-5 py-2 text-right">Carbon Credits</th><th className="px-5 py-2 text-right">Cash payable</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {(d.daily || []).map((r: Row) => (
                <tr key={r.day}><td className="px-5 py-2.5">{r.day}</td><td className="px-5 py-2.5 text-right">{r.trips}</td><td className="px-5 py-2.5 text-right">{ngn(r.total_minor)}</td><td className="px-5 py-2.5 text-right text-brand">{ngn(r.carbon_minor)}</td><td className="px-5 py-2.5 text-right">{ngn(r.payable_minor)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

/* ---------------------------------- Drivers ---------------------------------- */
function Drivers({ d, call, busy }: TabProps) {
  if (!d.drivers) return <Empty title="Loading drivers…" />;
  return (
    <Card>
      <CardHeader title="Driver onboarding & status" subtitle="Approve only after licence, guarantor consent and orientation are complete. Suspension removes the driver from availability." />
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-2.5">Driver</th><th className="px-5 py-2.5">Checks</th><th className="px-5 py-2.5">Vehicle</th><th className="px-5 py-2.5">Status</th><th className="px-5 py-2.5 text-right">Actions</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {d.drivers.map((r: Row) => (
              <tr key={r.user_id}>
                <td className="px-5 py-2.5"><div className="font-medium">{r.full_name}</div><div className="text-xs text-slate-500">@{r.username} · {r.phone || "no phone"} · {r.gender || "—"}</div></td>
                <td className="px-5 py-2.5 text-xs">
                  <div>Licence: {r.licence_number ? <span className="font-mono">{r.licence_number}</span> : <span className="text-red-600">missing</span>}</div>
                  <div>Guarantor: {r.guarantor_consented ? "yes" : <span className="text-red-600">no</span>} · Orientation: {r.orientation_completed ? "yes" : <span className="text-red-600">no</span>}</div>
                </td>
                <td className="px-5 py-2.5 text-xs">{r.vehicle_plate || <span className="text-slate-400">none</span>}</td>
                <td className="px-5 py-2.5"><Badge tone={statusTone(r.status)}>{r.status}</Badge></td>
                <td className="px-5 py-2.5">
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {r.status !== "approved" ? <Button size="sm" disabled={busy !== ""} onClick={() => call("/api/admin/drivers", "PATCH", { userId: r.user_id, status: "approved" })}>Approve</Button> : null}
                    {r.status !== "rejected" ? <Button size="sm" variant="ghost" disabled={busy !== ""} onClick={() => call("/api/admin/drivers", "PATCH", { userId: r.user_id, status: "rejected" })}>Reject</Button> : null}
                    {r.status === "approved" ? <Button size="sm" variant="ghost" disabled={busy !== ""} onClick={() => call("/api/admin/drivers", "PATCH", { userId: r.user_id, status: "suspended" })}>Suspend</Button> : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

type TabProps = { d: Row; call: (url: string, method: string, body?: Row, successMsg?: string) => Promise<any>; busy: string };

/* ---------------------------------- Users ---------------------------------- */
const BUILTIN_ROLES = ["passenger", "driver", "fleet_owner", "employer", "safety_desk", "government", "partner", "admin"];

function UsersTab({ d, call, busy, adminId, query, setQuery, search }: TabProps & { adminId: string; query: string; setQuery: (v: string) => void; search: () => void; canEditRoles: boolean }) {
  const [drafts, setDrafts] = useState<Record<string, string[]>>({});
  if (!d.users) return <Empty title="Loading users…" />;
  const allRoles = [...BUILTIN_ROLES, ...((d.customRoles || []) as string[])];
  return (
    <Card>
      <CardHeader title="Users & roles" subtitle="Add or remove capabilities on one account (role-flexible login). Deactivation blocks sign-in immediately." action={
        <div className="flex gap-2">
          <Input className="h-9 w-52 text-sm" placeholder="Search name, username, email" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") search(); }} />
          <Button size="sm" variant="secondary" onClick={search}>Search</Button>
        </div>
      } />
      <div className="max-h-[640px] overflow-auto">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 border-b border-slate-100 bg-white text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-2.5">User</th><th className="px-5 py-2.5">Roles</th><th className="px-5 py-2.5">Status</th><th className="px-5 py-2.5" /></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {d.users.map((u: Row) => {
              const selected = drafts[u.id] ?? u.roles;
              const dirty = JSON.stringify([...selected].sort()) !== JSON.stringify([...u.roles].sort());
              return (
                <tr key={u.id}>
                  <td className="px-5 py-3 align-top"><div className="font-medium">{u.full_name} <span className="text-xs font-normal text-slate-400">@{u.username}</span></div><div className="text-xs text-slate-500">{u.email || u.phone || "—"} · joined {new Date(u.created_at).toLocaleDateString()}</div>{u.women_connect ? <Badge tone="purple">Women Connect</Badge> : null}</td>
                  <td className="px-5 py-3 align-top">
                    <div className="flex max-w-md flex-wrap gap-1.5">
                      {allRoles.map((role) => {
                        const on = selected.includes(role);
                        return (
                          <button key={role} type="button" onClick={() => setDrafts({ ...drafts, [u.id]: on ? selected.filter((r: string) => r !== role) : [...selected, role] })} className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 transition ${on ? "bg-brand text-brand-fg ring-brand" : "bg-white text-slate-500 ring-slate-200 hover:bg-slate-50"}`}>{role}</button>
                        );
                      })}
                    </div>
                    {dirty ? <Button size="sm" className="mt-2" disabled={busy !== ""} onClick={() => { call("/api/admin/users", "PATCH", { userId: u.id, roles: selected }).then(() => setDrafts((x) => { const y = { ...x }; delete y[u.id]; return y; })); }}>Save roles</Button> : null}
                  </td>
                  <td className="px-5 py-3 align-top"><Badge tone={u.is_active ? "green" : "red"}>{u.is_active ? "active" : "deactivated"}</Badge>{u.driver_status ? <div className="mt-1 text-[11px] text-slate-500">driver: {u.driver_status}</div> : null}</td>
                  <td className="px-5 py-3 text-right align-top">
                    {u.id !== adminId ? <Button size="sm" variant={u.is_active ? "ghost" : "outline"} disabled={busy !== ""} onClick={() => call("/api/admin/users", "PATCH", { userId: u.id, isActive: !u.is_active })}>{u.is_active ? "Deactivate" : "Reactivate"}</Button> : <span className="text-[11px] text-slate-400">you</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/* ---------------------------------- Roles ---------------------------------- */
function RolesTab({ d, call, busy }: TabProps) {
  const [form, setForm] = useState({ name: "", description: "", permissions: ["support"] as string[] });
  if (!d.builtIn) return <Empty title="Loading roles…" />;
  const perms: string[] = d.knownPermissions || [];
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Built-in roles" subtitle="Core capabilities stay fixed so the safety model cannot be weakened by accident. Add custom roles for extra teams." />
        <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-4">
          {d.builtIn.map((r: Row) => (
            <div key={r.name} className="rounded-xl border border-slate-200 p-3.5">
              <div className="flex items-center justify-between"><span className="text-sm font-semibold">{r.name}</span><Badge tone="brand">{(d.counts || []).find((c: Row) => c.role === r.name)?.n || 0} users</Badge></div>
              <p className="mt-1 text-xs text-slate-500">{r.description}</p>
              <div className="mt-2 flex flex-wrap gap-1">{r.permissions.map((p: string) => <span key={p} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">{p}</span>)}</div>
            </div>
          ))}
        </div>
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Custom roles" subtitle="Assign them from the Users tab." />
          <div className="space-y-2 p-5">
            {(d.customRoles || []).length === 0 ? <Empty title="No custom roles yet" hint="Example: a support agent role with only the support permission." /> : null}
            {(d.customRoles || []).map((r: Row) => (
              <div key={r.id} className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 p-3">
                <div>
                  <div className="text-sm font-semibold">{r.name} {r.description ? <span className="font-normal text-slate-500">· {r.description}</span> : null}</div>
                  <div className="mt-1 flex flex-wrap gap-1">{(r.permissions || []).map((p: string) => <span key={p} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">{p}</span>)}</div>
                </div>
                <Button size="sm" variant="ghost" disabled={busy !== ""} onClick={() => call(`/api/admin/roles?name=${encodeURIComponent(r.name)}`, "DELETE")}>Delete</Button>
              </div>
            ))}
          </div>
        </Card>
        <Card>
          <CardHeader title="Define a custom role" />
          <form className="space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); call("/api/admin/roles", "POST", form).then((r) => { if (r) setForm({ name: "", description: "", permissions: ["support"] }); }); }}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Role name" hint="lowercase, numbers, dashes"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value.toLowerCase() })} placeholder="support_agent" required /></Field>
              <Field label="Description"><Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="First-line rider support" /></Field>
            </div>
            <div>
              <div className="label">Permissions</div>
              <div className="flex flex-wrap gap-1.5">
                {perms.map((p) => {
                  const on = form.permissions.includes(p);
                  return <button key={p} type="button" onClick={() => setForm({ ...form, permissions: on ? form.permissions.filter((x) => x !== p) : [...form.permissions, p] })} className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ${on ? "bg-brand text-brand-fg ring-brand" : "bg-white text-slate-500 ring-slate-200"}`}>{p}</button>;
                })}
              </div>
            </div>
            <Button type="submit" disabled={busy !== "" || form.permissions.length === 0}>Create role</Button>
          </form>
        </Card>
      </div>
    </div>
  );
}

/* ---------------------------------- Fares ---------------------------------- */
function FaresTab({ d, call, busy }: TabProps) {
  const [f, setF] = useState({ name: "", baseFare: 1200, perKm: 180, perMin: 25, reservationFee: 100, waitingPerMin: 30, demandAdjustmentBps: 0, fuelAdjustmentBps: 0, adjustmentCapBps: 2500, platformShareBps: 1500, sharedDiscountBps: 2000, minDriverPayout: 0 });
  if (!d.policies) return <Empty title="Loading fare policies…" />;
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Fare policy versions" subtitle="Every version is kept for audit. Publishing a new version deactivates the old one for that jurisdiction." />
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-2.5">Ver</th><th className="px-5 py-2.5">Name</th><th className="px-5 py-2.5">Jurisdiction</th><th className="px-5 py-2.5 text-right">Base</th><th className="px-5 py-2.5 text-right">₦/km</th><th className="px-5 py-2.5 text-right">₦/min</th><th className="px-5 py-2.5 text-right">Platform</th><th className="px-5 py-2.5 text-right">Shared disc.</th><th className="px-5 py-2.5">Status</th><th className="px-5 py-2.5" /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {d.policies.map((p: Row) => (
                <tr key={p.id}>
                  <td className="px-5 py-2.5 font-semibold">v{p.version}</td>
                  <td className="px-5 py-2.5">{p.name}</td>
                  <td className="px-5 py-2.5">{p.jurisdiction}</td>
                  <td className="px-5 py-2.5 text-right">{ngn(p.base_fare_minor)}</td>
                  <td className="px-5 py-2.5 text-right">{ngn(p.per_km_minor)}</td>
                  <td className="px-5 py-2.5 text-right">{ngn(p.per_min_minor)}</td>
                  <td className="px-5 py-2.5 text-right">{(p.platform_share_bps / 100).toFixed(2)}%</td>
                  <td className="px-5 py-2.5 text-right">{(p.shared_discount_bps / 100).toFixed(1)}%</td>
                  <td className="px-5 py-2.5"><Badge tone={p.active ? "green" : "slate"}>{p.active ? "active" : "archived"}</Badge></td>
                  <td className="px-5 py-2.5 text-right">{!p.active ? <Button size="sm" variant="secondary" disabled={busy !== ""} onClick={() => call("/api/admin/fare-policies", "PATCH", { id: p.id, active: true })}>Activate</Button> : <span className="text-[11px] text-slate-400">adjustment cap {(p.adjustment_cap_bps / 100).toFixed(0)}%</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card>
        <CardHeader title="Publish a new fare policy version" subtitle="All amounts in naira. Percentages are entered as percent (e.g. 15 = 15%). Category multipliers default to Go 1.0, Share 1.0, Commute 0.95." />
        <form
          className="grid gap-4 p-5 sm:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            call("/api/admin/fare-policies", "POST", {
              name: f.name, jurisdiction: "Lagos", baseFareMinor: minor(f.baseFare), perKmMinor: minor(f.perKm), perMinMinor: minor(f.perMin),
              reservationFeeMinor: minor(f.reservationFee), waitingPerMinMinor: minor(f.waitingPerMin), demandAdjustmentBps: pctBps(f.demandAdjustmentBps), fuelAdjustmentBps: pctBps(f.fuelAdjustmentBps),
              adjustmentCapBps: pctBps(f.adjustmentCapBps), platformShareBps: pctBps(f.platformShareBps), sharedDiscountBps: pctBps(f.sharedDiscountBps), minDriverPayoutMinor: minor(f.minDriverPayout),
            });
          }}
        >
          <Field label="Policy name" className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Lagos EV standard 2027" required minLength={3} /></Field>
          <Field label="Jurisdiction"><Input value="Lagos" readOnly className="bg-slate-50" /></Field>
          <Field label="Base fare (₦)"><Input type="number" min={0} value={f.baseFare} onChange={(e) => setF({ ...f, baseFare: Number(e.target.value) })} /></Field>
          <Field label="Per km (₦)"><Input type="number" min={0} value={f.perKm} onChange={(e) => setF({ ...f, perKm: Number(e.target.value) })} /></Field>
          <Field label="Per minute (₦)"><Input type="number" min={0} value={f.perMin} onChange={(e) => setF({ ...f, perMin: Number(e.target.value) })} /></Field>
          <Field label="Reservation fee (₦)"><Input type="number" min={0} value={f.reservationFee} onChange={(e) => setF({ ...f, reservationFee: Number(e.target.value) })} /></Field>
          <Field label="Waiting per min (₦)"><Input type="number" min={0} value={f.waitingPerMin} onChange={(e) => setF({ ...f, waitingPerMin: Number(e.target.value) })} /></Field>
          <Field label="Platform share (%)"><Input type="number" min={0} max={50} step={0.5} value={f.platformShareBps} onChange={(e) => setF({ ...f, platformShareBps: Number(e.target.value) })} /></Field>
          <Field label="Shared-seat discount (%)"><Input type="number" min={0} max={80} step={1} value={f.sharedDiscountBps} onChange={(e) => setF({ ...f, sharedDiscountBps: Number(e.target.value) })} /></Field>
          <Field label="Adjustment cap (%)"><Input type="number" min={0} max={100} step={1} value={f.adjustmentCapBps} onChange={(e) => setF({ ...f, adjustmentCapBps: Number(e.target.value) })} /></Field>
          <Field label="Demand adj. (%)" hint="+/- allowed, within cap"><Input type="number" min={-50} max={50} value={f.demandAdjustmentBps} onChange={(e) => setF({ ...f, demandAdjustmentBps: Number(e.target.value) })} /></Field>
          <Field label="Energy adj. (%)" hint="+/- allowed, within cap"><Input type="number" min={-50} max={50} value={f.fuelAdjustmentBps} onChange={(e) => setF({ ...f, fuelAdjustmentBps: Number(e.target.value) })} /></Field>
          <Field label="Minimum driver payout (₦)"><Input type="number" min={0} value={f.minDriverPayout} onChange={(e) => setF({ ...f, minDriverPayout: Number(e.target.value) })} /></Field>
          <div className="sm:col-span-4"><Button type="submit" disabled={busy !== ""}>Publish as new active version</Button></div>
        </form>
      </Card>
    </div>
  );
}

/* ---------------------------------- Taxes ---------------------------------- */
function TaxesTab({ d, call, busy }: TabProps) {
  const [f, setF] = useState({ jurisdiction: "Lagos", name: "", taxType: "levy", basis: "percent_of_fare", rate: 0, fixed: 0, cap: "", collectionParty: "", filingCycle: "monthly" });
  if (!d.rules) return <Empty title="Loading tax rules…" />;
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Tax & levy rules" subtitle="Effective-dated liabilities to government. They are never counted as platform revenue." />
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-2.5">Jurisdiction</th><th className="px-5 py-2.5">Rule</th><th className="px-5 py-2.5">Basis</th><th className="px-5 py-2.5 text-right">Rate / amount</th><th className="px-5 py-2.5">Collector</th><th className="px-5 py-2.5">Status</th><th className="px-5 py-2.5" /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {d.rules.map((r: Row) => (
                <tr key={r.id}>
                  <td className="px-5 py-2.5">{r.jurisdiction}</td>
                  <td className="px-5 py-2.5"><div className="font-medium">{r.name}</div><div className="text-xs text-slate-500">{r.tax_type} · {r.filing_cycle || "—"}</div></td>
                  <td className="px-5 py-2.5 text-xs">{String(r.basis).replace(/_/g, " ")}</td>
                  <td className="px-5 py-2.5 text-right text-xs">{r.basis === "fixed_per_trip" ? ngn(r.fixed_minor) : `${(r.rate_bps / 100).toFixed(2)}%`}{r.cap_minor != null && Number(r.cap_minor) > 0 ? <div className="text-slate-400">cap {ngn(r.cap_minor)}</div> : null}</td>
                  <td className="px-5 py-2.5 text-xs text-slate-600">{r.collection_party || "State"}</td>
                  <td className="px-5 py-2.5"><Badge tone={r.active ? "green" : "slate"}>{r.active ? "active" : "inactive"}</Badge></td>
                  <td className="px-5 py-2.5 text-right"><Button size="sm" variant="ghost" disabled={busy !== ""} onClick={() => call("/api/admin/tax-rules", "PATCH", { id: r.id, active: !r.active })}>{r.active ? "Deactivate" : "Activate"}</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card>
        <CardHeader title="Add a tax / levy rule" subtitle="Illustrative configuration only. Confirm the statutory basis, rates and collection authority with legal and tax advisers before go-live." />
        <form
          className="grid gap-4 p-5 sm:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            call("/api/admin/tax-rules", "POST", { jurisdiction: f.jurisdiction, name: f.name, taxType: f.taxType, basis: f.basis, rateBps: pctBps(f.rate), fixedMinor: minor(f.fixed), capMinor: f.cap === "" ? null : minor(f.cap), collectionParty: f.collectionParty, filingCycle: f.filingCycle }).then((r) => { if (r) setF({ ...f, name: "", rate: 0, fixed: 0, cap: "" }); });
          }}
        >
          <Field label="Jurisdiction"><Input value={f.jurisdiction} onChange={(e) => setF({ ...f, jurisdiction: e.target.value })} required /></Field>
          <Field label="Rule name" className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="State transport levy" required minLength={3} /></Field>
          <Field label="Tax type"><Input value={f.taxType} onChange={(e) => setF({ ...f, taxType: e.target.value })} placeholder="levy / vat / withholding" required /></Field>
          <Field label="Basis">
            <Select value={f.basis} onChange={(e) => setF({ ...f, basis: e.target.value })}>
              <option value="percent_of_fare">Percent of fare</option>
              <option value="fixed_per_trip">Fixed per trip</option>
              <option value="percent_of_service_fee">Percent of service fee</option>
            </Select>
          </Field>
          {f.basis === "fixed_per_trip" ? <Field label="Fixed amount (₦)"><Input type="number" min={0} value={f.fixed} onChange={(e) => setF({ ...f, fixed: Number(e.target.value) })} /></Field> : <Field label="Rate (%)"><Input type="number" min={0} max={100} step={0.05} value={f.rate} onChange={(e) => setF({ ...f, rate: Number(e.target.value) })} /></Field>}
          <Field label="Cap (₦, optional)"><Input type="number" min={0} value={f.cap} onChange={(e) => setF({ ...f, cap: e.target.value })} placeholder="No cap" /></Field>
          <Field label="Collection party"><Input value={f.collectionParty} onChange={(e) => setF({ ...f, collectionParty: e.target.value })} placeholder="Lagos State Government" /></Field>
          <div className="sm:col-span-4"><Button type="submit" disabled={busy !== ""}>Add tax rule</Button></div>
        </form>
      </Card>
    </div>
  );
}

/* ---------------------------------- Carbon ---------------------------------- */
function CarbonTab({ d, call, busy }: TabProps) {
  const [rule, setRule] = useState({ percent: 5, maxPerRide: 500, maxPerUserDaily: 1000, categories: ["Go", "Share", "Commute"] as string[], corridors: "" });
  const [grant, setGrant] = useState({ userId: "", amount: 500, reason: "Goodwill grant" });
  const cats = ["Go", "Share", "Commute", "Circle", "Plus", "Access", "Business", "Reserve"];
  if (!d.rules) return <Empty title="Loading Carbon Credits…" />;
  const users: Row[] = dataUsers(d);
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Restricted credit pool" value={ngn(d.poolBalanceMinor)} hint="Backs all issued Carbon Credits. Never convertible to cash." tone="brand" icon={<Gift className="h-5 w-5" />} />
        <Stat label="Rule versions" value={(d.rules || []).length} hint="Only one rule is active at a time" />
        <Stat label="User balances" value={(d.balances || []).length} hint="Top holders" tone="amber" />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Carbon Credit rules" subtitle="Restricted loyalty credits calculated from fare paid, within per-ride and daily caps." />
          <div className="space-y-2 p-5">
            {(d.rules || []).map((r: Row) => (
              <div key={r.id} className="rounded-xl border border-slate-200 p-3 text-sm">
                <div className="flex items-center justify-between"><span className="font-semibold">v{r.version} <Badge tone={r.active ? "green" : "slate"}>{r.active ? "active" : "archived"}</Badge></span><span className="text-xs text-slate-500">{new Date(r.effective_from).toLocaleDateString()}</span></div>
                <div className="mt-1 text-xs text-slate-600">{(r.percent_bps / 100).toFixed(1)}% of fare · max {ngn(r.max_per_ride_minor)}/ride · max {ngn(r.max_per_user_daily_minor)}/user/day</div>
                <div className="mt-1 text-xs text-slate-500">Categories: {(r.eligible_categories || []).join(", ")}{(r.eligible_corridors || []).length ? ` · Corridors: ${(r.eligible_corridors || []).join(", ")}` : ""}</div>
              </div>
            ))}
          </div>
        </Card>
        <Card>
          <CardHeader title="Publish a new rule version" />
          <form className="space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); call("/api/admin/carbon", "POST", { type: "rule", percentBps: pctBps(rule.percent), maxPerRideMinor: minor(rule.maxPerRide), maxPerUserDailyMinor: minor(rule.maxPerUserDaily), eligibleCategories: rule.categories, eligibleCorridors: rule.corridors.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean) }); }}>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Credit rate (% of fare)"><Input type="number" min={0} max={50} step={0.5} value={rule.percent} onChange={(e) => setRule({ ...rule, percent: Number(e.target.value) })} /></Field>
              <Field label="Max per ride (₦)"><Input type="number" min={0} value={rule.maxPerRide} onChange={(e) => setRule({ ...rule, maxPerRide: Number(e.target.value) })} /></Field>
              <Field label="Max per user per day (₦)"><Input type="number" min={0} value={rule.maxPerUserDaily} onChange={(e) => setRule({ ...rule, maxPerUserDaily: Number(e.target.value) })} /></Field>
            </div>
            <div>
              <div className="label">Eligible categories</div>
              <div className="flex flex-wrap gap-1.5">{cats.map((c) => { const on = rule.categories.includes(c); return <button key={c} type="button" onClick={() => setRule({ ...rule, categories: on ? rule.categories.filter((x) => x !== c) : [...rule.categories, c] })} className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ${on ? "bg-brand text-brand-fg ring-brand" : "bg-white text-slate-500 ring-slate-200"}`}>{c}</button>; })}</div>
            </div>
            <Field label="Eligible corridor codes (optional, comma separated)" hint="Leave empty to allow all corridors"><Input value={rule.corridors} onChange={(e) => setRule({ ...rule, corridors: e.target.value })} placeholder="IKEJA-LEKKI, YABA-VI" /></Field>
            <Button type="submit" disabled={busy !== "" || rule.categories.length === 0}>Publish rule version</Button>
          </form>
        </Card>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Grant restricted Carbon Credits" subtitle="Backed by the pool. Non-withdrawable, non-transferable, expire after 12 months." />
          <form className="grid gap-3 p-5 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); call("/api/admin/carbon", "POST", { type: "grant", userId: grant.userId, amountMinor: minor(grant.amount), reason: grant.reason }); }}>
            <Field label="User" className="sm:col-span-2"><Select value={grant.userId} onChange={(e) => setGrant({ ...grant, userId: e.target.value })} required><option value="">Select user…</option>{users.map((u: Row) => <option key={u.id} value={u.id}>{u.full_name} (@{u.username})</option>)}</Select></Field>
            <Field label="Amount (₦)"><Input type="number" min={1} value={grant.amount} onChange={(e) => setGrant({ ...grant, amount: Number(e.target.value) })} /></Field>
            <Field label="Reason" className="sm:col-span-2"><Input value={grant.reason} onChange={(e) => setGrant({ ...grant, reason: e.target.value })} /></Field>
            <div className="sm:col-span-3"><Button type="submit" disabled={busy !== "" || !grant.userId}>Grant credits</Button></div>
          </form>
        </Card>
        <Card>
          <CardHeader title="Top Carbon Credit balances" />
          <div className="max-h-72 overflow-y-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-2">User</th><th className="px-5 py-2 text-right">Balance</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {(d.balances || []).map((b: Row) => <tr key={b.user_id}><td className="px-5 py-2">{b.full_name} <span className="text-xs text-slate-400">@{b.username}</span></td><td className="px-5 py-2 text-right font-medium">{ngn(b.balance_minor)}</td></tr>)}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
}
function dataUsers(d: Row): Row[] { return d.carbonUsers || []; }

/* ---------------------------------- Programmes ---------------------------------- */
function ProgrammesTab({ d, call, busy }: TabProps) {
  const [f, setF] = useState({ name: "", type: "passenger_subsidy", sponsor: "Lagos State Government", jurisdiction: "Lagos", budget: 1_000_000, perRide: 500, fundNow: true, notes: "" });
  const [tops, setTops] = useState<Record<string, number>>({});
  if (!d.programmes) return <Empty title="Loading programmes…" />;
  return (
    <div className="space-y-5">
      <div className="grid gap-4 md:grid-cols-2">
        {(d.programmes || []).map((p: Row) => {
          const avail = Number(p.budget_minor) - Number(p.reserved_minor) - Number(p.spent_minor);
          return (
            <Card key={p.id} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold">{p.name}</div>
                  <div className="text-xs text-slate-500">{p.sponsor} · {p.jurisdiction} · <Badge tone={p.type === "passenger_subsidy" ? "brand" : "amber"}>{p.type === "passenger_subsidy" ? "Passenger subsidy" : "Driver incentive"}</Badge></div>
                </div>
                <Badge tone={p.active ? "green" : "slate"}>{p.active ? "active" : "inactive"}</Badge>
              </div>
              <div className="mt-3 grid grid-cols-4 gap-2 text-center text-xs">
                <div className="rounded-lg bg-slate-50 p-2"><div className="text-slate-500">Budget</div><div className="font-semibold">{ngn(p.budget_minor)}</div></div>
                <div className="rounded-lg bg-slate-50 p-2"><div className="text-slate-500">Reserved</div><div className="font-semibold">{ngn(p.reserved_minor)}</div></div>
                <div className="rounded-lg bg-slate-50 p-2"><div className="text-slate-500">Spent</div><div className="font-semibold">{ngn(p.spent_minor)}</div></div>
                <div className="rounded-lg bg-brand-soft p-2"><div className="text-brand">Available</div><div className="font-semibold text-brand">{ngn(avail)}</div></div>
              </div>
              <div className="mt-2 text-xs text-slate-500">Per-ride cap {ngn((p.rules || {}).per_ride_minor)} · ends {p.ends_at ? new Date(p.ends_at).toLocaleDateString() : "open"}</div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button size="sm" variant="secondary" disabled={busy !== ""} onClick={() => call("/api/admin/programmes", "PATCH", { id: p.id, active: !p.active })}>{p.active ? "Deactivate" : "Activate"}</Button>
                <Input type="number" min={100} step={100} className="h-8 w-32 text-xs" placeholder="Top-up ₦" value={tops[p.id] ?? ""} onChange={(e) => setTops({ ...tops, [p.id]: Number(e.target.value) })} />
                <Button size="sm" variant="outline" disabled={busy !== "" || !tops[p.id]} onClick={() => call("/api/admin/programmes", "PATCH", { id: p.id, topUpMinor: minor(tops[p.id]) }).then((r) => { if (r) setTops({ ...tops, [p.id]: 0 }); })}><Wallet className="h-3.5 w-3.5" /> Add funds</Button>
              </div>
            </Card>
          );
        })}
        {(d.programmes || []).length === 0 ? <Empty title="No programmes yet" hint="Create a funded programme below. Funds are restricted and every reservation is atomic." /> : null}
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Create a sponsor programme" subtitle="Budget is capped and cannot be overspent. Funds are posted to a restricted programme account." />
          <form className="grid gap-4 p-5 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); call("/api/admin/programmes", "POST", { ...f, budgetMinor: minor(f.budget), perRideMinor: minor(f.perRide) }).then((r) => { if (r) setF({ ...f, name: "", notes: "" }); }); }}>
            <Field label="Programme name" className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Student commute support 2027" required minLength={3} /></Field>
            <Field label="Type"><Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}><option value="passenger_subsidy">Passenger subsidy</option><option value="driver_incentive">Driver incentive</option></Select></Field>
            <Field label="Sponsor"><Input value={f.sponsor} onChange={(e) => setF({ ...f, sponsor: e.target.value })} required /></Field>
            <Field label="Budget (₦)"><Input type="number" min={100} value={f.budget} onChange={(e) => setF({ ...f, budget: Number(e.target.value) })} /></Field>
            <Field label="Per-ride cap (₦)"><Input type="number" min={1} value={f.perRide} onChange={(e) => setF({ ...f, perRide: Number(e.target.value) })} /></Field>
            <Field label="Notes" className="sm:col-span-2"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Eligibility notes for the programme" /></Field>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={f.fundNow} onChange={(e) => setF({ ...f, fundNow: e.target.checked })} className="h-4 w-4 rounded border-slate-300" /> Post sponsor funding to the restricted account now (sandbox)</label>
            <div className="sm:col-span-2"><Button type="submit" disabled={busy !== ""}>Create programme</Button></div>
          </form>
        </Card>
        <Card>
          <CardHeader title="Recent budget reservations" />
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-2">Programme / user</th><th className="px-5 py-2 text-right">Amount</th><th className="px-5 py-2">Status</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {(d.reservations || []).map((r: Row) => <tr key={r.id}><td className="px-5 py-2 text-xs">@{r.username || "—"}<div className="text-slate-400">{new Date(r.created_at).toLocaleString()}</div></td><td className="px-5 py-2 text-right">{ngn(r.amount_minor)}</td><td className="px-5 py-2"><Badge tone={statusTone(r.status)}>{r.status}</Badge></td></tr>)}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
}

/* ---------------------------------- Payouts ---------------------------------- */
function PayoutsTab({ d, call, busy }: TabProps) {
  if (!d.payables) return <Empty title="Loading payouts…" />;
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Driver payable balances" subtitle="Pay out only cleared driver payable balances. Payouts post to the ledger and the payments table." />
        {(d.payables || []).length === 0 ? <div className="p-5 text-sm text-slate-400">No driver payables yet.</div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-2.5">Driver</th><th className="px-5 py-2.5 text-right">Cleared payable</th><th className="px-5 py-2.5 text-right" /></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {d.payables.map((p: Row) => (
                  <tr key={p.user_id}><td className="px-5 py-2.5 font-medium">{p.full_name} <span className="text-xs font-normal text-slate-400">@{p.username}</span></td><td className="px-5 py-2.5 text-right font-medium">{ngn(p.payable_minor)}</td><td className="px-5 py-2.5 text-right"><Button size="sm" disabled={busy !== "" || p.payable_minor <= 0} onClick={() => call("/api/admin/payouts", "POST", { driverUserId: p.user_id, amountMinor: Number(p.payable_minor) })}><Banknote className="h-3.5 w-3.5" /> Pay full balance</Button></td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card>
        <CardHeader title="Payout history" />
        {(d.payouts || []).length === 0 ? <div className="p-5 text-sm text-slate-400">No payouts recorded.</div> : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-2.5">Date</th><th className="px-5 py-2.5">Driver</th><th className="px-5 py-2.5">Reference</th><th className="px-5 py-2.5 text-right">Amount</th><th className="px-5 py-2.5">Status</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {d.payouts.map((p: Row) => <tr key={p.id}><td className="px-5 py-2.5 text-xs">{new Date(p.created_at).toLocaleString()}</td><td className="px-5 py-2.5">{p.full_name}</td><td className="px-5 py-2.5 font-mono text-xs">{p.provider_ref}</td><td className="px-5 py-2.5 text-right">{ngn(p.amount_minor)}</td><td className="px-5 py-2.5"><Badge tone={statusTone(p.status)}>{p.status}</Badge></td></tr>)}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

/* ---------------------------------- Bonuses ---------------------------------- */
function BonusesTab({ d, call, busy }: TabProps) {
  const now = new Date();
  const [f, setF] = useState({ title: "", description: "", eligibleArea: "Ikeja", rideCount: 10, value: 5000, cap: 50_000, fundingSource: "Platform marketing", verificationRule: "Completed EV trips verified by trip settlement", startsAt: now.toISOString().slice(0, 16), endsAt: new Date(now.getTime() + 30 * 86400000).toISOString().slice(0, 16) });
  if (!d.bonuses) return <Empty title="Loading bonuses…" />;
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Driver bonuses" subtitle="Published before opt-in. Every claim is verified against settled trips." />
        {(d.bonuses || []).length === 0 ? <div className="p-5 text-sm text-slate-400">No bonuses yet.</div> : (
          <div className="grid gap-3 p-5 md:grid-cols-2">
            {d.bonuses.map((b: Row) => (
              <div key={b.id} className="rounded-xl border border-slate-200 p-3.5 text-sm">
                <div className="flex items-start justify-between gap-2"><div><div className="font-semibold">{b.title}</div><div className="text-xs text-slate-500">{b.description}</div></div><Badge tone={b.active ? "green" : "slate"}>{b.active ? "active" : "paused"}</Badge></div>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600"><span>{b.ride_count} rides</span><span>Value {ngn(b.value_minor)}</span><span>Cap {ngn(b.cap_minor)}</span><span>{b.eligible_area || "All areas"}</span></div>
                <div className="mt-1 text-[11px] text-slate-500">{new Date(b.starts_at).toLocaleDateString()} – {new Date(b.ends_at).toLocaleDateString()} · {b.funding_source}</div>
                <Button size="sm" variant="secondary" className="mt-2" disabled={busy !== ""} onClick={() => call("/api/admin/bonuses", "PATCH", { id: b.id, active: !b.active })}>{b.active ? "Pause" : "Activate"}</Button>
              </div>
            ))}
          </div>
        )}
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Publish a driver bonus" />
          <form className="grid gap-3 p-5 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); call("/api/admin/bonuses", "POST", { title: f.title, description: f.description, eligibleArea: f.eligibleArea, startsAt: new Date(f.startsAt).toISOString(), endsAt: new Date(f.endsAt).toISOString(), rideCount: Number(f.rideCount), valueMinor: minor(f.value), capMinor: minor(f.cap), fundingSource: f.fundingSource, verificationRule: f.verificationRule }).then((r) => { if (r) setF({ ...f, title: "", description: "" }); }); }}>
            <Field label="Title" className="sm:col-span-2"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Weekend EV champion" required minLength={3} /></Field>
            <Field label="Description" className="sm:col-span-2"><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="What the driver must do" required minLength={5} /></Field>
            <Field label="Eligible area"><Input value={f.eligibleArea} onChange={(e) => setF({ ...f, eligibleArea: e.target.value })} /></Field>
            <Field label="Rides needed"><Input type="number" min={1} value={f.rideCount} onChange={(e) => setF({ ...f, rideCount: Number(e.target.value) })} /></Field>
            <Field label="Starts"><Input type="datetime-local" value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} required /></Field>
            <Field label="Ends"><Input type="datetime-local" value={f.endsAt} onChange={(e) => setF({ ...f, endsAt: e.target.value })} required /></Field>
            <Field label="Bonus value (₦)"><Input type="number" min={1} value={f.value} onChange={(e) => setF({ ...f, value: Number(e.target.value) })} /></Field>
            <Field label="Total cap (₦)"><Input type="number" min={1} value={f.cap} onChange={(e) => setF({ ...f, cap: Number(e.target.value) })} /></Field>
            <Field label="Funding source"><Input value={f.fundingSource} onChange={(e) => setF({ ...f, fundingSource: e.target.value })} /></Field>
            <Field label="Verification rule"><Input value={f.verificationRule} onChange={(e) => setF({ ...f, verificationRule: e.target.value })} /></Field>
            <div className="sm:col-span-2"><Button type="submit" disabled={busy !== ""}>Publish bonus</Button></div>
          </form>
        </Card>
        <Card>
          <CardHeader title="Claims" />
          <div className="max-h-96 overflow-y-auto">
            {(d.claims || []).length === 0 ? <div className="p-5 text-sm text-slate-400">No claims yet.</div> : (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-2">Driver / bonus</th><th className="px-5 py-2 text-right">Value</th><th className="px-5 py-2">Status</th></tr></thead>
                <tbody className="divide-y divide-slate-100">{(d.claims || []).map((c: Row) => <tr key={c.id}><td className="px-5 py-2 text-xs">{c.driver_name}<div className="text-slate-400">{c.title}</div></td><td className="px-5 py-2 text-right">{ngn(c.value_minor)}</td><td className="px-5 py-2"><Badge tone={statusTone(c.status)}>{c.status}</Badge></td></tr>)}</tbody>
              </table>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}

/* ---------------------------------- Remittances ---------------------------------- */
function RemittancesTab({ d, call, busy, adminId }: TabProps & { adminId: string }) {
  const today = new Date().toISOString().slice(0, 10);
  const first = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10);
  const [f, setF] = useState({ jurisdiction: "Lagos", periodStart: first, periodEnd: today, amount: 0 });
  const [refs, setRefs] = useState<Record<string, string>>({});
  if (!d.remittances) return <Empty title="Loading remittances…" />;
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Outstanding government liabilities" subtitle="Remittances need maker-checker approval and a bank confirmation reference before they post to the ledger." />
        <div className="flex flex-wrap gap-3 p-5">
          {(d.liabilities || []).map((l: Row) => <div key={l.jurisdiction} className="rounded-xl border border-slate-200 px-4 py-3 text-sm"><span className="text-slate-500">{l.jurisdiction}: </span><b>{ngn(l.balance)}</b></div>)}
          {(d.liabilities || []).length === 0 ? <span className="text-sm text-slate-400">No liabilities yet.</span> : null}
        </div>
      </Card>
      <Card>
        <CardHeader title="Prepare a remittance (maker)" />
        <form className="grid gap-3 p-5 sm:grid-cols-5" onSubmit={(e) => { e.preventDefault(); call("/api/admin/remittances", "POST", { jurisdiction: f.jurisdiction, periodStart: f.periodStart, periodEnd: f.periodEnd, amountMinor: minor(f.amount) }); }}>
          <Field label="Jurisdiction"><Input value={f.jurisdiction} onChange={(e) => setF({ ...f, jurisdiction: e.target.value })} /></Field>
          <Field label="Period start"><Input type="date" value={f.periodStart} onChange={(e) => setF({ ...f, periodStart: e.target.value })} /></Field>
          <Field label="Period end"><Input type="date" value={f.periodEnd} onChange={(e) => setF({ ...f, periodEnd: e.target.value })} /></Field>
          <Field label="Amount (₦)"><Input type="number" min={10} value={f.amount} onChange={(e) => setF({ ...f, amount: Number(e.target.value) })} /></Field>
          <div className="flex items-end"><Button type="submit" disabled={busy !== "" || f.amount <= 0}>Prepare</Button></div>
        </form>
      </Card>
      <Card>
        <CardHeader title="Remittance register" subtitle="Maker-checker: a different admin must approve. Only approved remittances can be marked paid." />
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-2.5">Period</th><th className="px-5 py-2.5">Jurisdiction</th><th className="px-5 py-2.5 text-right">Amount</th><th className="px-5 py-2.5">Status</th><th className="px-5 py-2.5">Maker / checker</th><th className="px-5 py-2.5">Bank ref / action</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {(d.remittances || []).map((r: Row) => (
                <tr key={r.id}>
                  <td className="px-5 py-2.5 text-xs">{new Date(r.period_start).toLocaleDateString()} – {new Date(r.period_end).toLocaleDateString()}</td>
                  <td className="px-5 py-2.5">{r.jurisdiction}</td>
                  <td className="px-5 py-2.5 text-right font-medium">{ngn(r.amount_minor)}</td>
                  <td className="px-5 py-2.5"><Badge tone={statusTone(r.status)}>{r.status}</Badge></td>
                  <td className="px-5 py-2.5 text-xs">{r.created_by_username || "—"} / {r.approved_by_username || "—"}</td>
                  <td className="px-5 py-2.5">
                    {r.status === "pending" ? (
                      <div className="flex gap-1.5">
                        <Button size="sm" disabled={busy !== "" || r.created_by === adminId} title={r.created_by === adminId ? "A second admin must approve (maker-checker)" : undefined} onClick={() => call("/api/admin/remittances", "PATCH", { id: r.id, action: "approve" })}>Approve</Button>
                        <Button size="sm" variant="ghost" disabled={busy !== ""} onClick={() => call("/api/admin/remittances", "PATCH", { id: r.id, action: "reject" })}>Reject</Button>
                      </div>
                    ) : r.status === "approved" ? (
                      <div className="flex gap-1.5">
                        <Input className="h-8 w-36 text-xs" placeholder="Bank ref" value={refs[r.id] || ""} onChange={(e) => setRefs({ ...refs, [r.id]: e.target.value })} />
                        <Button size="sm" disabled={busy !== "" || !refs[r.id]} onClick={() => call("/api/admin/remittances", "PATCH", { id: r.id, action: "mark_paid", bankRef: refs[r.id] })}>Mark paid</Button>
                      </div>
                    ) : <span className="font-mono text-xs text-slate-500">{r.bank_ref || "—"}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {(d.remittances || []).length === 0 ? <div className="p-5 text-sm text-slate-400">No remittances yet.</div> : null}
      </Card>
    </div>
  );
}

/* ---------------------------------- Ledger ---------------------------------- */
function LedgerTab({ d }: { d: Row }) {
  if (!d.accounts) return <Empty title="Loading ledger…" />;
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-4">
        <Stat label="Total debits" value={ngn(d.trialBalance.debitsMinor)} tone="brand" icon={<ScrollText className="h-5 w-5" />} />
        <Stat label="Total credits" value={ngn(d.trialBalance.creditsMinor)} icon={<ScrollText className="h-5 w-5" />} />
        <Stat label="Transactions" value={d.trialBalance.transactions} hint="Immutable, idempotent postings" />
        <Stat label="Trial balance" value={d.trialBalance.balanced ? "Balanced" : "UNBALANCED"} tone={d.trialBalance.balanced ? "brand" : "red"} icon={<CheckCircle2 className="h-5 w-5" />} />
      </div>
      <Card>
        <CardHeader title="Chart of accounts" subtitle="Safeguarded wallet funds, restricted programme funds, government liabilities and driver payables are segregated." />
        <div className="max-h-96 overflow-auto">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 border-b border-slate-100 bg-white text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-2">Account</th><th className="px-5 py-2">Code</th><th className="px-5 py-2">Type</th><th className="px-5 py-2 text-right">Debits</th><th className="px-5 py-2 text-right">Credits</th><th className="px-5 py-2 text-right">Balance</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {d.accounts.map((a: Row) => (
                <tr key={a.id}>
                  <td className="px-5 py-2">{a.name} {a.restricted ? <Badge tone="amber">restricted</Badge> : null}{a.jurisdiction ? <span className="ml-1 text-xs text-slate-400">{a.jurisdiction}</span> : null}</td>
                  <td className="px-5 py-2 font-mono text-xs">{a.code}</td>
                  <td className="px-5 py-2 text-xs">{a.type}</td>
                  <td className="px-5 py-2 text-right text-xs">{ngn(a.debits)}</td>
                  <td className="px-5 py-2 text-right text-xs">{ngn(a.credits)}</td>
                  <td className="px-5 py-2 text-right font-medium">{ngn(a.balanceMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card>
        <CardHeader title="Recent ledger entries (latest 120)" subtitle="Entries are append-only. The database blocks updates and deletes." />
        <div className="max-h-[480px] overflow-auto">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 border-b border-slate-100 bg-white text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-2">When</th><th className="px-5 py-2">Account</th><th className="px-5 py-2">Direction</th><th className="px-5 py-2 text-right">Amount</th><th className="px-5 py-2">Memo / key</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {d.entries.map((e: Row) => (
                <tr key={e.id}>
                  <td className="whitespace-nowrap px-5 py-2 text-xs">{new Date(e.created_at).toLocaleString()}</td>
                  <td className="px-5 py-2 text-xs"><span className="font-mono">{e.account_code}</span><div className="text-slate-400">{e.account_name}</div></td>
                  <td className="px-5 py-2"><Badge tone={e.direction === "debit" ? "blue" : "green"}>{e.direction}</Badge></td>
                  <td className="whitespace-nowrap px-5 py-2 text-right font-medium">{ngn(e.amount_minor)}</td>
                  <td className="px-5 py-2 text-xs">{e.memo}<div className="font-mono text-[10px] text-slate-400">{e.idempotency_key}</div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

/* ---------------------------------- Geofences ---------------------------------- */
function GeofencesTab({ d, call, busy }: TabProps) {
  const [f, setF] = useState({ name: "", class: "service_area", jurisdiction: "Lagos", polygon: "[[3.30,6.60],[3.45,6.60],[3.45,6.50],[3.30,6.50]]", rules: "{}" });
  if (!d.geofences) return <Empty title="Loading geofences…" />;
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Geofences" subtitle="Every boundary change increments the version. Hysteresis avoids GPS-border flapping." />
        <div className="max-h-[420px] overflow-auto">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 border-b border-slate-100 bg-white text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-2.5">Name</th><th className="px-5 py-2.5">Class</th><th className="px-5 py-2.5">Jurisdiction</th><th className="px-5 py-2.5">Ver</th><th className="px-5 py-2.5">Points</th><th className="px-5 py-2.5">Status</th><th className="px-5 py-2.5" /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {d.geofences.map((g: Row) => (
                <tr key={g.id}>
                  <td className="px-5 py-2.5 font-medium">{g.name}<div className="max-w-xs truncate font-mono text-[10px] text-slate-400">{JSON.stringify(g.rules)}</div></td>
                  <td className="px-5 py-2.5"><Badge tone={g.class === "restricted" || g.class === "safety_sensitive" ? "red" : g.class === "state" ? "purple" : "brand"}>{g.class.replace(/_/g, " ")}</Badge></td>
                  <td className="px-5 py-2.5 text-xs">{g.jurisdiction}</td>
                  <td className="px-5 py-2.5 text-xs">v{g.version}</td>
                  <td className="px-5 py-2.5 text-xs">{Array.isArray(g.polygon) ? g.polygon.length : 0}</td>
                  <td className="px-5 py-2.5"><Badge tone={g.active ? "green" : "slate"}>{g.active ? "active" : "inactive"}</Badge></td>
                  <td className="px-5 py-2.5 text-right"><Button size="sm" variant="ghost" disabled={busy !== ""} onClick={() => call("/api/admin/geofences", "PATCH", { id: g.id, active: !g.active })}>{g.active ? "Deactivate" : "Activate"}</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card>
        <CardHeader title="Create or update a geofence" subtitle="Polygon is an array of [longitude, latitude] pairs. Rules is a JSON object (e.g. {&quot;forbiddenModes&quot;:[&quot;Share&quot;]})." />
        <form
          className="grid gap-4 p-5 sm:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            let polygon: unknown; let rules: unknown;
            try { polygon = JSON.parse(f.polygon); rules = JSON.parse(f.rules); } catch { call("", "", undefined); setErrorLocal("Polygon and rules must be valid JSON"); return; }
            call("/api/admin/geofences", "POST", { name: f.name, class: f.class, jurisdiction: f.jurisdiction, polygon, rules }).then((r) => { if (r) setF({ ...f, name: "" }); });
          }}
        >
          <Field label="Name" className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Lekki Phase 1 service area" required minLength={3} /></Field>
          <Field label="Class">
            <Select value={f.class} onChange={(e) => setF({ ...f, class: e.target.value })}>
              {["state", "service_area", "pickup_zone", "dropoff_zone", "restricted", "safety_sensitive", "incentive", "availability"].map((c) => <option key={c} value={c}>{c.replace(/_/g, " ")}</option>)}
            </Select>
          </Field>
          <Field label="Jurisdiction"><Input value={f.jurisdiction} onChange={(e) => setF({ ...f, jurisdiction: e.target.value })} /></Field>
          <Field label="Polygon JSON ([lng, lat] pairs)" className="sm:col-span-2"><Textarea value={f.polygon} onChange={(e) => setF({ ...f, polygon: e.target.value })} className="font-mono text-xs" required /></Field>
          <Field label="Rules JSON" className="sm:col-span-2"><Textarea value={f.rules} onChange={(e) => setF({ ...f, rules: e.target.value })} className="font-mono text-xs" /></Field>
          <div className="sm:col-span-4"><Button type="submit" disabled={busy !== ""}>Save geofence</Button></div>
        </form>
      </Card>
    </div>
  );
}
function setErrorLocal(msg: string) { window.alert(msg); }

/* ---------------------------------- Policy packs ---------------------------------- */
function PolicyTab({ d, call, busy }: TabProps) {
  const [f, setF] = useState({ state: "Lagos", evOnly: true, geofences: "Lagos State, Ikeja Service Area, Lekki Service Area", licence: "{}", notes: "" });
  if (!d.packs) return <Empty title="Loading policy packs…" />;
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="State policy packs" subtitle="Versioned, effective-dated rules per state so expansion needs configuration, not a rebuild." />
        <div className="space-y-2 p-5">
          {(d.packs || []).length === 0 ? <div className="text-sm text-slate-400">No packs yet.</div> : null}
          {(d.packs || []).map((p: Row) => (
            <div key={p.id} className="rounded-xl border border-slate-200 p-3.5 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold">{p.state} <Badge tone={p.active ? "green" : "slate"}>v{p.version} {p.active ? "· active" : ""}</Badge></span><span className="text-xs text-slate-500">from {new Date(p.effective_from).toLocaleDateString()}{p.effective_to ? ` to ${new Date(p.effective_to).toLocaleDateString()}` : ""}</span></div>
              <div className="mt-1 text-xs text-slate-600">EV only: {p.ev_only ? "yes" : "no"} · Permitted geofences: {(p.permitted_geofence_names || []).join(", ") || "—"}</div>
              <div className="mt-1 font-mono text-[11px] text-slate-500">Licence requirements: {JSON.stringify(p.licence_requirements)}</div>
              {p.notes ? <div className="mt-1 text-xs text-slate-500">{p.notes}</div> : null}
            </div>
          ))}
        </div>
      </Card>
      <Card>
        <CardHeader title="Publish a new policy pack version" />
        <form
          className="grid gap-4 p-5 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            let licence: unknown;
            try { licence = JSON.parse(f.licence); } catch { alert("Licence requirements must be valid JSON"); return; }
            call("/api/admin/policy-packs", "POST", { state: f.state, evOnly: f.evOnly, licenceRequirements: licence, permittedGeofenceNames: f.geofences.split(",").map((x) => x.trim()).filter(Boolean), notes: f.notes });
          }}
        >
          <Field label="State"><Input value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })} required /></Field>
          <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" checked={f.evOnly} onChange={(e) => setF({ ...f, evOnly: e.target.checked })} className="h-4 w-4 rounded border-slate-300" /> EV-only operations</label>
          <Field label="Permitted geofence names (comma separated)" className="sm:col-span-2"><Input value={f.geofences} onChange={(e) => setF({ ...f, geofences: e.target.value })} /></Field>
          <Field label="Licence requirements JSON" className="sm:col-span-2"><Textarea value={f.licence} onChange={(e) => setF({ ...f, licence: e.target.value })} className="font-mono text-xs" placeholder='{"driver":"valid licence + guarantor"}' /></Field>
          <Field label="Notes" className="sm:col-span-2"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
          <div className="sm:col-span-2"><Button type="submit" disabled={busy !== ""}>Publish pack version</Button></div>
        </form>
      </Card>
    </div>
  );
}

/* ---------------------------------- Branding ---------------------------------- */
function BrandingTab({ d, call, busy }: TabProps) {
  const [f, setF] = useState<Row | null>(null);
  if (!d.branding) return <Empty title="Loading branding…" />;
  const cur: Row = f || d.branding;
  const set = (k: string, v: unknown) => setF({ ...cur, [k]: v });
  const colors: Array<[string, string]> = [["primary", "Primary"], ["primaryFg", "Primary text"], ["secondary", "Secondary"], ["soft", "Soft tint"]];
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card>
        <CardHeader title="Branding" subtitle="Rebrand without code changes. Colours use RGB triplets, e.g. 15 118 110 for teal." />
        <form className="grid gap-4 p-5 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); call("/api/admin/branding", "PUT", { name: cur.name, tagline: cur.tagline, legalEntity: cur.legalEntity, primary: cur.primary, primaryFg: cur.primaryFg, secondary: cur.secondary, soft: cur.soft, logoUrl: cur.logoUrl || "" }); }}>
          <Field label="Brand name"><Input value={cur.name} onChange={(e) => set("name", e.target.value)} required /></Field>
          <Field label="Legal entity"><Input value={cur.legalEntity} onChange={(e) => set("legalEntity", e.target.value)} required /></Field>
          <Field label="Tagline" className="sm:col-span-2"><Input value={cur.tagline} onChange={(e) => set("tagline", e.target.value)} required /></Field>
          {colors.map(([k, label]) => (
            <Field key={k} label={`${label} (R G B)`}>
              <div className="flex items-center gap-2">
                <input type="color" className="h-10 w-12 cursor-pointer rounded border border-slate-200" value={`#${String(cur[k]).split(" ").map((n: string) => Number(n).toString(16).padStart(2, "0")).join("")}`} onChange={(e) => { const hex = e.target.value; set(k, [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(" ")); }} />
                <Input value={cur[k]} onChange={(e) => set(k, e.target.value)} placeholder="15 118 110" />
              </div>
            </Field>
          ))}
          <Field label="Logo URL (optional)" className="sm:col-span-2"><Input value={cur.logoUrl || ""} onChange={(e) => set("logoUrl", e.target.value)} placeholder="https://…" /></Field>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <Button type="submit" disabled={busy !== ""}>Save branding</Button>
            <Button type="button" variant="ghost" disabled={busy !== ""} onClick={() => call("/api/admin/branding", "DELETE").then(() => setF(null))}>Reset to defaults</Button>
          </div>
        </form>
      </Card>
      <Card>
        <CardHeader title="Preview" />
        <div className="space-y-3 p-5">
          <div className="rounded-xl border border-slate-200 p-4">
            <div className="flex items-center gap-2.5">
              {cur.logoUrl ? <img src={cur.logoUrl} alt="" className="h-9 w-9 rounded-lg object-cover" /> : <span className="flex h-9 w-9 items-center justify-center rounded-lg font-black" style={{ background: `rgb(${cur.primary})`, color: `rgb(${cur.primaryFg})` }}>{String(cur.name).slice(0, 1).toUpperCase()}</span>}
              <div><div className="font-bold">{cur.name}</div><div className="text-xs text-slate-500">{cur.tagline}</div></div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="rounded-lg px-3 py-1.5 text-sm font-medium" style={{ background: `rgb(${cur.primary})`, color: `rgb(${cur.primaryFg})` }}>Book a ride</span>
              <span className="rounded-lg px-3 py-1.5 text-sm font-medium" style={{ background: `rgb(${cur.soft})`, color: `rgb(${cur.primary})` }}>Soft badge</span>
              <span className="rounded-lg px-3 py-1.5 text-sm font-medium text-white" style={{ background: `rgb(${cur.secondary})` }}>Secondary</span>
            </div>
            <div className="mt-4 text-[11px] text-slate-400">{cur.legalEntity}</div>
          </div>
          <p className="text-xs text-slate-500">Defaults: {JSON.stringify(d.defaults)}</p>
        </div>
      </Card>
    </div>
  );
}

/* ---------------------------------- Integrations ---------------------------------- */
function IntegrationsTab({ d }: { d: Row }) {
  if (!d.smartSos) return <Empty title="Loading integrations…" />;
  const Row = ({ ok, title, icon, children }: { ok: boolean; title: string; icon: React.ReactNode; children: React.ReactNode }) => (
    <div className="rounded-xl border border-slate-200 p-4"><div className="flex items-center justify-between"><span className="flex items-center gap-2 font-semibold">{icon} {title}</span><Badge tone={ok ? "green" : "amber"}>{ok ? "ready" : "fallback / not configured"}</Badge></div><div className="mt-2 space-y-1 text-xs text-slate-600">{children}</div></div>
  );
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Row ok={d.smartSos.ok} title="Smart SOS" icon={<Activity className="h-4 w-4 text-brand" />}>
        <div>Mode: <b>{d.smartSos.mode}</b> · enabled: {String(d.smartSos.enabled)} · mock: {String(d.smartSos.mock)} · configured: {String(d.smartSos.configured)}</div>
        <div>Webhook path: <span className="font-mono">{d.smartSos.webhookPath}</span></div>
        {d.smartSos.callbackUrl ? <div>Callback URL: <span className="break-all font-mono">{d.smartSos.callbackUrl}</span></div> : null}
        <div>Post-end upload window: {d.smartSos.postEndUploadWindowMinutes} min · timeout {d.smartSos.timeoutMs} ms</div>
        {d.smartSos.detail ? <div className="text-slate-500">{d.smartSos.detail}</div> : null}
        <div className="text-slate-500">Without Smart SOS, SOS still creates a local incident with live location and staffed response.</div>
      </Row>
      <Row ok={d.payments.provider !== "mock"} title="Payments" icon={<CreditCard className="h-4 w-4 text-brand" />}>
        <div>Active provider: <b>{d.payments.provider}</b> (configured: {d.payments.configuredProvider})</div>
        <div>Paystack keys: {d.payments.paystackKeys ? "set" : "missing"} · Flutterwave keys: {d.payments.flutterwaveKeys ? "set" : "missing"}</div>
        <div className="text-slate-500">Mock provider captures and authorises instantly in sandbox. Switch with PAYMENTS_PROVIDER.</div>
      </Row>
      <Row ok={d.maps.mapbox} title="Maps & geocoding" icon={<MapIcon className="h-4 w-4 text-brand" />}>
        <div>Mapbox: {d.maps.mapbox ? "set" : "not set"} · Fallback: {d.maps.fallback}</div>
        <div className="text-slate-500">Rendering uses Leaflet + OpenStreetMap tiles (no key required).</div>
      </Row>
      <Row ok={d.redis.ok} title="Redis" icon={<Layers className="h-4 w-4 text-brand" />}>
        <div>{d.redis.detail || (d.redis.ok ? "Connected" : "Not reachable — rate limits fail open")}</div>
      </Row>
      <Row ok={d.googleOAuth} title="Google sign-in" icon={<Users className="h-4 w-4 text-brand" />}>
        <div>{d.googleOAuth ? "OAuth client configured" : "Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to enable"}</div>
      </Row>
      <Row ok={d.ai.replicate} title="Address snap (Replicate)" icon={<Settings2 className="h-4 w-4 text-brand" />}>
        <div>{d.ai.replicate ? "Replicate token set" : "Optional. Without it, address snap uses the local gazetteer and geocoders."}</div>
      </Row>
      <div className="md:col-span-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
        <div className="flex items-center gap-2 font-semibold text-slate-800"><Building2 className="h-4 w-4" /> Environment & secrets</div>
        Secrets are read from environment variables only and are never returned by the API. Configure them in Coolify / Docker environment settings.
      </div>
    </div>
  );
}

/* ---------------------------------- Audit ---------------------------------- */
function AuditTab({ d }: { d: Row }) {
  if (!d.events) return <Empty title="Loading audit trail…" />;
  return (
    <Card>
      <CardHeader title="Audit trail" subtitle="Append-only record of privileged actions. Latest 120 events." />
      <div className="max-h-[620px] overflow-auto">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 border-b border-slate-100 bg-white text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-2">When</th><th className="px-5 py-2">Actor</th><th className="px-5 py-2">Action</th><th className="px-5 py-2">Entity</th><th className="px-5 py-2">Details</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {(d.events || []).map((e: Row) => (
              <tr key={e.id}>
                <td className="whitespace-nowrap px-5 py-2 text-xs">{new Date(e.created_at).toLocaleString()}</td>
                <td className="px-5 py-2 text-xs">{e.actor_username || "system"}</td>
                <td className="px-5 py-2 font-mono text-xs">{e.action}</td>
                <td className="px-5 py-2 text-xs">{e.entity_type}<div className="font-mono text-[10px] text-slate-400">{e.entity_id}</div></td>
                <td className="max-w-md break-words px-5 py-2 font-mono text-[10px] text-slate-500">{JSON.stringify(e.details)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

void [BadgeCheck, Car, Landmark, ListChecks, Percent, ReceiptText];

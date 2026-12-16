import { redirect } from "next/navigation";
import { getAuthUser, hasRole } from "@/lib/auth";
import { many, query, one } from "@/lib/db";
import { formatNaira } from "@/lib/money";
import { Badge, Card, CardHeader, Empty, Stat, statusTone } from "@/components/ui";
import { Building2, Landmark, Leaf, ReceiptText, Users } from "lucide-react";

export const dynamic = "force-dynamic";
export const metadata = { title: "Government portal" };

export default async function GovernmentPage() {
  const user = await getAuthUser();
  if (!user) redirect("/login");
  if (!hasRole(user, "government")) {
    return (
      <div className="card p-8 text-center">
        <h1 className="text-xl font-bold">Government access required</h1>
        <p className="muted mt-2">This permission-limited portal is for participating state authorities. It never exposes a general-purpose tracking console.</p>
      </div>
    );
  }

  const [liabilities, rules, revenueDaily, programmes, remittances, tripsDaily, aggregate, carbon] = await Promise.all([
    many<{ jurisdiction: string; balance: string }>(
      `SELECT la.jurisdiction, (COALESCE(SUM(CASE WHEN le.direction='credit' THEN le.amount_minor ELSE -le.amount_minor END),0)) AS balance
       FROM ledger_accounts la LEFT JOIN ledger_entries le ON le.account_id = la.id WHERE la.code LIKE 'govt_tax:%' GROUP BY la.jurisdiction, la.id ORDER BY la.jurisdiction`
    ),
    many<{ jurisdiction: string; name: string; tax_type: string; basis: string; rate_bps: number; fixed_minor: number; cap_minor: number | null; collection_party: string | null; filing_cycle: string | null; active: boolean; policy_version: number }>(
      "SELECT * FROM tax_rules ORDER BY jurisdiction, name"
    ),
    many<{ day: string; amount: string }>(
      `SELECT to_char(le.created_at, 'YYYY-MM-DD') AS day, SUM(CASE WHEN le.direction='credit' THEN le.amount_minor ELSE -le.amount_minor END) AS amount
       FROM ledger_entries le JOIN ledger_accounts la ON la.id = le.account_id
       WHERE la.code LIKE 'govt_tax:%' GROUP BY 1 ORDER BY 1 DESC LIMIT 14`
    ),
    many<{ id: string; name: string; type: string; sponsor: string; jurisdiction: string; budget_minor: string; reserved_minor: string; spent_minor: string; active: boolean; rules: Record<string, unknown> }>(
      "SELECT id, name, type, sponsor, jurisdiction, budget_minor, reserved_minor, spent_minor, active, rules FROM programmes ORDER BY type, name"
    ),
    many<{ id: string; jurisdiction: string; period_start: string; period_end: string; amount_minor: string; status: string; bank_ref: string | null; created_at: string }>(
      "SELECT id, jurisdiction, period_start, period_end, amount_minor, status, bank_ref, created_at FROM govt_remittances ORDER BY created_at DESC LIMIT 20"
    ),
    many<{ day: string; trips: string; gross: string; carbon: string; benefit: string }>(
      `SELECT to_char(COALESCE(t.completed_at, b.created_at), 'YYYY-MM-DD') AS day, COUNT(*) AS trips,
              COALESCE(SUM(b.total_minor),0) AS gross, COALESCE(SUM(b.carbon_applied_minor),0) AS carbon, COALESCE(SUM(b.payable_minor),0) AS benefit
       FROM bookings b JOIN trips t ON t.id = b.trip_id
       WHERE b.status = 'settled' AND t.completed_at IS NOT NULL GROUP BY 1 ORDER BY 1 DESC LIMIT 14`
    ),
    one<{ trips: string; drivers: string; passengers: string; vehicles: string; carbon_used: string }>(
      `SELECT (SELECT COUNT(*) FROM bookings WHERE status = 'settled') AS trips,
              (SELECT COUNT(DISTINCT driver_user_id) FROM trips WHERE status IN ('completed','settled')) AS drivers,
              (SELECT COUNT(DISTINCT sponsor_user_id) FROM bookings WHERE status = 'settled') AS passengers,
              (SELECT COUNT(*) FROM vehicles WHERE is_ev = TRUE) AS vehicles,
              (SELECT COALESCE(SUM(-delta_minor),0) FROM carbon_ledger WHERE reason = 'applied') AS carbon_used`
    ),
    many<{ day: string; amount: string }>(
      `SELECT to_char(created_at, 'YYYY-MM-DD') AS day, SUM(-delta_minor) AS amount FROM carbon_ledger WHERE reason = 'applied' GROUP BY 1 ORDER BY 1 DESC LIMIT 14`
    ),
  ]);
  const totalLiability = liabilities.reduce((s, l) => s + Number(l.balance), 0);
  const totalBudget = programmes.reduce((s, p) => s + Number(p.budget_minor), 0);
  const totalSpent = programmes.reduce((s, p) => s + Number(p.spent_minor), 0);
  const totalReserved = programmes.reduce((s, p) => s + Number(p.reserved_minor), 0);
  void query; void carbon;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Government portal</h1>
          <p className="muted mt-1">Permission-limited oversight: revenue by jurisdiction, incentive budgets, remittances and aggregate trip evidence. No individual tracking.</p>
        </div>
        <Badge tone="brand"><Landmark className="h-3 w-3" /> {user.fullName}</Badge>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Outstanding tax & levy liabilities" value={formatNaira(totalLiability)} hint="Segregated by jurisdiction in the ledger" tone="brand" icon={<ReceiptText className="h-5 w-5" />} />
        <Stat label="Settled trips" value={Number(aggregate?.trips || 0)} hint={`${aggregate?.passengers || 0} passengers · ${aggregate?.drivers || 0} drivers`} icon={<Users className="h-5 w-5" />} />
        <Stat label="EVs registered" value={Number(aggregate?.vehicles || 0)} hint="EV-only registry" tone="brand" icon={<Leaf className="h-5 w-5" />} />
        <Stat label="Carbon Credits applied" value={formatNaira(Number(aggregate?.carbon_used || 0))} hint="Restricted credits used against fares" tone="amber" icon={<Leaf className="h-5 w-5" />} />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Revenue liabilities by jurisdiction" subtitle="Taxes and levies are liabilities, not platform revenue. Remittances require maker-checker approval." />
          <div className="space-y-3 p-5">
            {liabilities.length === 0 ? <Empty title="No tax liabilities yet" hint="They appear as soon as trips settle." /> : liabilities.map((l) => (
              <div key={l.jurisdiction} className="flex items-center justify-between rounded-xl border border-slate-200 p-3.5">
                <div className="flex items-center gap-2 text-sm font-medium"><Building2 className="h-4 w-4 text-brand" /> {l.jurisdiction}</div>
                <div className="text-lg font-bold">{formatNaira(Number(l.balance))}</div>
              </div>
            ))}
            <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
              <div className="font-semibold text-slate-800">Active tax & levy rules (effective-dated)</div>
              {rules.filter((r) => r.active).map((r) => (
                <div key={`${r.jurisdiction}-${r.name}`} className="mt-1 flex flex-wrap justify-between gap-2 border-b border-slate-200 pb-1">
                  <span>{r.jurisdiction} · {r.name} <span className="text-slate-400">({r.basis.replace(/_/g, " ")})</span></span>
                  <span className="font-medium">{r.basis === "fixed_per_trip" ? formatNaira(r.fixed_minor) : `${(r.rate_bps / 100).toFixed(2)}%${r.cap_minor != null ? ` · cap ${formatNaira(r.cap_minor)}` : ""}`}</span>
                </div>
              ))}
              <p className="mt-2 text-[11px] text-slate-400">Illustrative pilot configuration. Confirm statutory basis, rates and collection authority with legal and tax advisers.</p>
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader title="Tax revenue posted by day" subtitle="Credits to government tax liability accounts from settled trips." />
          {revenueDaily.length === 0 ? <div className="p-5 text-sm text-slate-400">No revenue posted yet.</div> : (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-2">Day</th><th className="px-5 py-2 text-right">Levies posted</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {revenueDaily.map((r) => <tr key={r.day}><td className="px-5 py-2.5">{r.day}</td><td className="px-5 py-2.5 text-right font-medium">{formatNaira(Number(r.amount))}</td></tr>)}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      <Card>
        <CardHeader title="Public incentive programmes" subtitle={`Approved budgets ${formatNaira(totalBudget)} · reserved ${formatNaira(totalReserved)} · spent ${formatNaira(totalSpent)}. No programme can spend beyond its approved budget.`} />
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-5 py-2.5">Programme</th><th className="px-5 py-2.5">Side</th><th className="px-5 py-2.5">Sponsor</th><th className="px-5 py-2.5 text-right">Budget</th><th className="px-5 py-2.5 text-right">Reserved</th><th className="px-5 py-2.5 text-right">Spent</th><th className="px-5 py-2.5 text-right">Available</th><th className="px-5 py-2.5">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {programmes.map((p) => {
                const available = Number(p.budget_minor) - Number(p.reserved_minor) - Number(p.spent_minor);
                return (
                  <tr key={p.id}>
                    <td className="px-5 py-2.5 font-medium">{p.name}<div className="text-xs text-slate-500">Per ride cap {formatNaira(Number((p.rules as { per_ride_minor?: number }).per_ride_minor ?? 0))} · {p.jurisdiction}</div></td>
                    <td className="px-5 py-2.5"><Badge tone={p.type === "passenger_subsidy" ? "brand" : "amber"}>{p.type === "passenger_subsidy" ? "Passenger" : "Driver"}</Badge></td>
                    <td className="px-5 py-2.5 text-xs text-slate-600">{p.sponsor}</td>
                    <td className="whitespace-nowrap px-5 py-2.5 text-right">{formatNaira(Number(p.budget_minor))}</td>
                    <td className="whitespace-nowrap px-5 py-2.5 text-right text-slate-500">{formatNaira(Number(p.reserved_minor))}</td>
                    <td className="whitespace-nowrap px-5 py-2.5 text-right text-slate-500">{formatNaira(Number(p.spent_minor))}</td>
                    <td className="whitespace-nowrap px-5 py-2.5 text-right font-semibold">{formatNaira(available)}</td>
                    <td className="px-5 py-2.5"><Badge tone={p.active ? "green" : "slate"}>{p.active ? "active" : "inactive"}</Badge></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Remittances" subtitle="Maker-checker approved and bank-confirmed payments to government accounts." />
          {remittances.length === 0 ? <div className="p-5 text-sm text-slate-400">No remittances prepared yet. Finance admins prepare and approve remittances from the Admin console.</div> : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-2">Period</th><th className="px-5 py-2">Jurisdiction</th><th className="px-5 py-2 text-right">Amount</th><th className="px-5 py-2">Status</th><th className="px-5 py-2">Bank ref</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {remittances.map((r) => (
                    <tr key={r.id}>
                      <td className="whitespace-nowrap px-5 py-2.5 text-xs">{new Date(r.period_start).toLocaleDateString()} – {new Date(r.period_end).toLocaleDateString()}</td>
                      <td className="px-5 py-2.5">{r.jurisdiction}</td>
                      <td className="whitespace-nowrap px-5 py-2.5 text-right font-medium">{formatNaira(Number(r.amount_minor))}</td>
                      <td className="px-5 py-2.5"><Badge tone={statusTone(r.status)}>{r.status}</Badge></td>
                      <td className="px-5 py-2.5 font-mono text-xs text-slate-500">{r.bank_ref || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card>
          <CardHeader title="Aggregate trip settlement (last 14 active days)" subtitle="No personal addresses, names or live locations are exposed in this portal." />
          {tripsDaily.length === 0 ? <div className="p-5 text-sm text-slate-400">No settled trips yet.</div> : (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-2">Day</th><th className="px-5 py-2 text-right">Trips</th><th className="px-5 py-2 text-right">Service value</th><th className="px-5 py-2 text-right">Carbon Credits</th><th className="px-5 py-2 text-right">Cash payable</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {tripsDaily.map((t) => (
                  <tr key={t.day}>
                    <td className="px-5 py-2.5">{t.day}</td>
                    <td className="px-5 py-2.5 text-right">{t.trips}</td>
                    <td className="whitespace-nowrap px-5 py-2.5 text-right">{formatNaira(Number(t.gross))}</td>
                    <td className="whitespace-nowrap px-5 py-2.5 text-right text-brand">{formatNaira(Number(t.carbon))}</td>
                    <td className="whitespace-nowrap px-5 py-2.5 text-right">{formatNaira(Number(t.benefit))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </div>
  );
}

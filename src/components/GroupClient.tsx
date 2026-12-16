"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Plus, UserPlus, Users, Wallet, X } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Select, Spinner, Stat, statusTone } from "./ui";
import { formatNaira } from "@/lib/money";

type Group = { id: string; name: string; type: string; owner_id: string; budget_minor: number; balance_minor: number; active: boolean; my_role: string; member_count: number; invited_count: number };
type Member = { group_id: string; user_id: string | null; full_name: string | null; username: string | null; role: string; status: string; joined_at: string };
type Invitation = { group_id: string; group_name: string; group_type: string; invited_by: string };

export default function GroupClient({ groups, invitations, members, userId, isAdmin }: { groups: Group[]; invitations: Invitation[]; members: Member[]; userId: string; isAdmin: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [showCreate, setShowCreate] = useState(groups.length === 0);
  const [gform, setGform] = useState({ name: "", type: "employer" });
  const [inviteInput, setInviteInput] = useState<Record<string, string>>({});
  const [fundInput, setFundInput] = useState<Record<string, number>>({});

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

  async function respond(groupId: string, action: "accept" | "decline") {
    await call("/api/group-invitations", "POST", { groupId, action });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Groups &amp; commute</h1>
          <p className="muted mt-1">Named groups with mutual consent, authorised members, commute budgets and private circles.</p>
        </div>
        <Button onClick={() => setShowCreate((s) => !s)}><Plus className="h-4 w-4" /> {showCreate ? "Close" : "New group"}</Button>
      </div>

      {error ? <Alert tone="error">{error}</Alert> : null}
      {message ? <Alert tone="success">{message}</Alert> : null}

      {invitations.length > 0 ? (
        <Card>
          <CardHeader title="Waiting for your consent" subtitle="Private circle invitations need your acceptance before you join." />
          <div className="space-y-2 p-5">
            {invitations.map((i) => (
              <div key={i.group_id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3.5 text-sm">
                <div>
                  <div className="font-semibold text-slate-900">{i.group_name} <Badge tone="brand">{i.group_type.replace("_", " ")}</Badge></div>
                  <div className="text-xs text-slate-500">Invited by {i.invited_by}</div>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => respond(i.group_id, "accept")} disabled={busy !== ""}><Check className="h-3.5 w-3.5" /> Accept</Button>
                  <Button size="sm" variant="secondary" onClick={() => respond(i.group_id, "decline")} disabled={busy !== ""}><X className="h-3.5 w-3.5" /> Decline</Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {showCreate ? (
        <Card>
          <CardHeader title="Create a group" subtitle="Private circles need mutual consent. Employer and community groups can have a funded commute budget." />
          <form
            className="grid gap-4 p-5 sm:grid-cols-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const d = await call("/api/groups", "POST", gform);
              if (d) { setShowCreate(false); setGform({ name: "", type: "employer" }); }
            }}
          >
            <Field label="Group name" className="sm:col-span-2"><Input value={gform.name} onChange={(e) => setGform({ ...gform, name: e.target.value })} placeholder="Luminary Tech Commute" required minLength={3} /></Field>
            <Field label="Type">
              <Select value={gform.type} onChange={(e) => setGform({ ...gform, type: e.target.value })}>
                <option value="employer">Employer</option>
                <option value="community">Community</option>
                <option value="private_circle">Private circle</option>
              </Select>
            </Field>
            <div className="sm:col-span-3"><Button type="submit" disabled={busy !== ""}>{busy === "/api/groups" ? <Spinner /> : <Users className="h-4 w-4" />} Create group</Button></div>
          </form>
        </Card>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="My groups" value={groups.length} icon={<Users className="h-5 w-5" />} tone="brand" />
        <Stat label="Funded commute budgets" value={formatNaira(groups.reduce((s, g) => s + (g.type === "private_circle" ? 0 : g.balance_minor), 0))} hint="Spendable employer / community balance" tone="amber" icon={<Wallet className="h-5 w-5" />} />
        <Stat label="Pending invitations" value={invitations.length} hint="Mutual consent required" />
      </div>

      {groups.length === 0 ? <Card className="p-8 text-center text-sm text-slate-500">You are not in any group yet. Create one or accept an invitation.</Card> : null}

      <div className="space-y-4">
        {groups.map((g) => {
          const canManage = g.my_role === "admin" || g.owner_id === userId || isAdmin;
          const isCircle = g.type === "private_circle";
          const ms = members.filter((m) => m.group_id === g.id);
          return (
            <Card key={g.id} className="overflow-hidden">
              <div className="flex flex-wrap items-start justify-between gap-3 p-5">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900">{g.name}</span>
                    <Badge tone="brand">{g.type.replace("_", " ")}</Badge>
                    <Badge tone={g.my_role === "admin" ? "amber" : "slate"}>{g.my_role}</Badge>
                  </div>
                  <div className="mt-1 text-xs text-slate-500">{g.member_count} active member{g.member_count === 1 ? "" : "s"}{g.invited_count > 0 ? ` · ${g.invited_count} invited` : ""}</div>
                </div>
                {!isCircle ? (
                  <div className="text-right">
                    <div className="text-xs text-slate-500">Budget balance</div>
                    <div className="text-xl font-bold text-slate-900">{formatNaira(g.balance_minor)}</div>
                    <div className="text-[11px] text-slate-400">Total funded {formatNaira(g.budget_minor)}</div>
                  </div>
                ) : null}
              </div>

              {(canManage || ms.length > 0) ? (
                <div className="border-t border-slate-100 px-5 py-3">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Members</div>
                  {ms.length === 0 ? <div className="mt-1 text-xs text-slate-400">Only you are in this group.</div> : (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {ms.map((m) => (
                        <span key={`${m.user_id}-${m.status}`} className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700">
                          {m.full_name || "Member"} <span className="text-slate-400">@{m.username}</span>
                          {m.role === "admin" ? <Badge tone="amber">admin</Badge> : null}
                          {m.status !== "active" ? <Badge tone={statusTone(m.status)}>{m.status}</Badge> : null}
                          {canManage && m.user_id !== g.owner_id ? (
                            <button type="button" onClick={() => call(`/api/groups/${g.id}/members?userId=${m.user_id}`, "DELETE")} className="text-slate-400 hover:text-red-600" aria-label="Remove member"><X className="h-3 w-3" /></button>
                          ) : null}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}

              {canManage ? (
                <div className="grid gap-4 border-t border-slate-100 bg-slate-50/50 p-5 sm:grid-cols-2">
                  <form
                    className="flex flex-wrap items-end gap-2"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const ident = (inviteInput[g.id] || "").trim();
                      if (!ident) return;
                      const d = await call(`/api/groups/${g.id}/members`, "POST", { identifier: ident });
                      if (d) setInviteInput({ ...inviteInput, [g.id]: "" });
                    }}
                  >
                    <Field label={isCircle ? "Invite member (they must accept)" : "Add authorised member"} className="min-w-[200px] flex-1">
                      <Input value={inviteInput[g.id] || ""} onChange={(e) => setInviteInput({ ...inviteInput, [g.id]: e.target.value })} placeholder="username, email or phone" className="h-9 text-sm" />
                    </Field>
                    <Button type="submit" size="sm" variant="outline" disabled={!inviteInput[g.id] || busy !== ""}><UserPlus className="h-3.5 w-3.5" /> {isCircle ? "Invite" : "Add"}</Button>
                  </form>
                  {!isCircle ? (
                    <form
                      className="flex flex-wrap items-end gap-2"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const amount = Number(fundInput[g.id] || 0);
                        if (amount < 100) { setError("Minimum budget top-up is ₦100"); return; }
                        const d = await call(`/api/groups/${g.id}/budget`, "POST", { amountMinor: Math.round(amount * 100) });
                        if (d) setFundInput({ ...fundInput, [g.id]: 0 });
                      }}
                    >
                      <Field label="Fund budget (₦, sandbox capture)" className="min-w-[200px] flex-1">
                        <Input type="number" min={100} step={100} value={fundInput[g.id] || ""} onChange={(e) => setFundInput({ ...fundInput, [g.id]: Number(e.target.value) })} placeholder="100000" className="h-9 text-sm" />
                      </Field>
                      <Button type="submit" size="sm" variant="outline" disabled={busy !== ""}><Wallet className="h-3.5 w-3.5" /> Fund</Button>
                    </form>
                  ) : null}
                </div>
              ) : null}
            </Card>
          );
        })}
      </div>
    </div>
  );
}

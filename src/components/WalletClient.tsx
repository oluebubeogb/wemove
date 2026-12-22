"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDownLeft, Gift, Leaf, Share2, Wallet } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Select, Spinner, Stat, statusTone } from "./ui";
import { formatNaira } from "@/lib/money";

type Payment = { id: string; provider: string; method: string; purpose: string; amount_minor: string | number; status: string; provider_ref: string | null; created_at: string };
type CarbonRow = { id: number; delta_minor: string | number; reason: string; reference: string | null; created_at: string };
type Reward = { id: string; type: string; amount_minor: string | number; points: number; description: string; status: string; created_at: string };

type Props = {
  walletMinor: number;
  carbonMinor: number;
  carbonRule: { version: number; percent_bps: number; max_per_ride_minor: number; max_per_user_daily_minor: number; eligible_categories: string[] } | null;
  payments: Payment[];
  carbonLedger: CarbonRow[];
  rewards: Reward[];
  referral: { code: string; rewardMinor: number; invited: Array<{ username: string; full_name: string; status: string; reward_minor: string | number }> };
  paymentsMock: boolean;
};

const PRESETS = [1000, 2000, 5000, 10000];

export default function WalletClient(props: Props) {
  const router = useRouter();
  const [walletMinor, setWalletMinor] = useState(props.walletMinor);
  const [amount, setAmount] = useState(5000);
  const [method, setMethod] = useState("card");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState(false);
  const [checking, setChecking] = useState(false);

  // After the payment provider sends the user back to the wallet, confirm the payment and credit the wallet.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const reference = params.get("paymentReference") || params.get("reference") || params.get("trxref");
    if (!reference) return;
    let cancelled = false;
    setChecking(true);
    (async () => {
      try {
        const res = await fetch("/api/wallet/topup/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reference }) });
        const d = await res.json();
        if (cancelled) return;
        if (d.walletMinor != null) setWalletMinor(Number(d.walletMinor));
        if (res.ok && d.credited) {
          setMessage("Wallet topped up.");
          router.refresh();
        } else if (res.ok) {
          setMessage("Your payment is not confirmed yet. Refresh this page in a moment.");
        } else {
          setError(d.error || "Could not check the payment.");
        }
      } catch {
        if (!cancelled) setError("Could not check the payment.");
      } finally {
        if (!cancelled) {
          setChecking(false);
          window.history.replaceState({}, "", "/app/wallet");
        }
      }
    })();
    return () => { cancelled = true; };
  }, [router]);

  async function topUp(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/wallet/topup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amountMinor: Math.round(amount * 100), method }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Top-up failed");
      if (d.walletMinor != null) setWalletMinor(Number(d.walletMinor));
      setMessage(d.message || "Wallet topped up");
      if (d.authorizationUrl) window.location.href = d.authorizationUrl;
      router.refresh();
    } catch (e2) {
      setError((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight"><Wallet className="h-6 w-6 text-brand" /> Wallet &amp; Carbon Credits</h1>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="WeMove wallet" value={formatNaira(walletMinor)} tone="brand" icon={<Wallet className="h-5 w-5" />} />
        <Stat label="Carbon Credits" value={formatNaira(props.carbonMinor)} tone="brand" icon={<Leaf className="h-5 w-5" />} />
        <Stat label="Rewards" value={`${props.rewards.filter((r) => r.status === "granted").length}`} tone="amber" icon={<Gift className="h-5 w-5" />} />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Top up your wallet" subtitle={props.paymentsMock ? undefined : "You will be redirected to the payment provider to complete the top-up."} />
          <form onSubmit={topUp} className="space-y-4 p-5">
            {checking ? <Alert tone="info">Checking your payment…</Alert> : null}
            {error ? <Alert tone="error">{error}</Alert> : null}
            {message ? <Alert tone="success">{message}</Alert> : null}
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <button key={p} type="button" onClick={() => setAmount(p)} className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${amount === p ? "border-brand bg-brand text-brand-fg" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>{formatNaira(p * 100)}</button>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Amount (₦)"><Input type="number" min={100} max={500000} step={50} value={amount} onChange={(e) => setAmount(Number(e.target.value))} required /></Field>
              <Field label="Payment method">
                <Select value={method} onChange={(e) => setMethod(e.target.value)}>
                  <option value="card">Debit / credit card</option>
                  <option value="transfer">Bank transfer / virtual account</option>
                  <option value="ussd">USSD</option>
                  <option value="contactless">Contactless card</option>
                </Select>
              </Field>
            </div>
            <Button type="submit" disabled={busy || amount < 100}>{busy ? <Spinner /> : <ArrowDownLeft className="h-4 w-4" />} Top up {formatNaira(Math.round(amount * 100))}</Button>
          </form>
        </Card>

        <Card>
          <CardHeader title="Carbon Credits" />
          <div className="space-y-3 p-5 text-sm">
            {props.carbonRule ? (
              <div className="rounded-xl bg-brand-soft/60 p-3 text-xs text-slate-700">
                Active rule v{props.carbonRule.version}: up to <b>{(props.carbonRule.percent_bps / 100).toFixed(0)}%</b> of the fare · max <b>{formatNaira(props.carbonRule.max_per_ride_minor)}</b> per ride · max <b>{formatNaira(props.carbonRule.max_per_user_daily_minor)}</b> per day · categories: {props.carbonRule.eligible_categories.join(", ")}.
              </div>
            ) : <Alert tone="warning">No active Carbon Credit rule. Admin can publish one in the Admin console.</Alert>}
            <div className="max-h-52 space-y-1.5 overflow-y-auto text-xs">
              {props.carbonLedger.length === 0 ? <div className="text-slate-400">No Carbon Credit activity yet.</div> : null}
              {props.carbonLedger.map((c) => (
                <div key={c.id} className="flex justify-between gap-2 border-b border-slate-100 pb-1.5">
                  <span className="capitalize text-slate-600">{c.reason} <span className="text-slate-400">· {new Date(c.created_at).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span></span>
                  <span className={Number(c.delta_minor) >= 0 ? "font-medium text-emerald-700" : "font-medium text-slate-700"}>{Number(c.delta_minor) >= 0 ? "+" : "−"}{formatNaira(Math.abs(Number(c.delta_minor)))}</span>
                </div>
              ))}
            </div>
          </div>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Refer a friend" />
          <div className="space-y-3 p-5">
            <div className="flex flex-wrap items-center gap-2">
              <code className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-semibold tracking-wide text-slate-800">{props.referral.code}</code>
              <Button variant="secondary" size="sm" onClick={() => { navigator.clipboard?.writeText(props.referral.code); setCopied(true); setTimeout(() => setCopied(false), 1500); }}><Share2 className="h-3.5 w-3.5" /> {copied ? "Copied" : "Copy code"}</Button>
              <span className="text-xs text-slate-500">Reward: {formatNaira(props.referral.rewardMinor)}</span>
            </div>
            <div className="space-y-1.5 text-xs">
              {props.referral.invited.length === 0 ? <div className="text-slate-400">No one has used your code yet.</div> : null}
              {props.referral.invited.map((i) => (
                <div key={i.username} className="flex items-center justify-between">
                  <span className="text-slate-600">{i.full_name} <span className="text-slate-400">@{i.username}</span></span>
                  <Badge tone={statusTone(i.status)}>{i.status}</Badge>
                </div>
              ))}
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader title="Rewards" />
          <div className="max-h-60 space-y-2 overflow-y-auto p-5 text-xs">
            {props.rewards.length === 0 ? <div className="text-slate-400">No rewards yet. Complete a ride to earn loyalty points.</div> : null}
            {props.rewards.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-3 border-b border-slate-100 pb-2">
                <div>
                  <div className="font-medium text-slate-700">{r.description}</div>
                  <div className="text-slate-400">{r.type.replace("_", " ")} · {new Date(r.created_at).toLocaleDateString()}</div>
                </div>
                <div className="text-right">
                  {r.points > 0 ? <div className="font-semibold text-amber-600">{r.points} pts</div> : null}
                  {Number(r.amount_minor) > 0 ? <div className="font-semibold text-emerald-700">+{formatNaira(Number(r.amount_minor))}</div> : null}
                  <Badge tone={statusTone(r.status)}>{r.status}</Badge>
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader title="Payment history" />
        {props.payments.length === 0 ? <div className="p-5 text-sm text-slate-400">No payments yet.</div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="px-5 py-2.5">Date</th><th className="px-5 py-2.5">Purpose</th><th className="px-5 py-2.5">Method</th><th className="px-5 py-2.5">Provider</th><th className="px-5 py-2.5 text-right">Amount</th><th className="px-5 py-2.5">Status</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {props.payments.map((p) => (
                  <tr key={p.id}>
                    <td className="whitespace-nowrap px-5 py-2.5 text-xs text-slate-500">{new Date(p.created_at).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                    <td className="px-5 py-2.5 capitalize">{p.purpose.replace("_", " ")}</td>
                    <td className="px-5 py-2.5 capitalize">{p.method}</td>
                    <td className="px-5 py-2.5 text-xs text-slate-500">{p.provider}{p.provider_ref ? ` · ${p.provider_ref.slice(0, 18)}` : ""}</td>
                    <td className="whitespace-nowrap px-5 py-2.5 text-right font-medium">{formatNaira(Number(p.amount_minor))}</td>
                    <td className="px-5 py-2.5"><Badge tone={statusTone(p.status)}>{p.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

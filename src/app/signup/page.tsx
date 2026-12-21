"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowRight, Loader2, UserPlus } from "lucide-react";
import { Alert, Button, Field, Input, Select } from "@/components/ui";
import PasswordInput from "@/components/PasswordInput";

export default function SignupPage() {
  const router = useRouter();
  const [form, setForm] = useState({ fullName: "", username: "", email: "", phone: "", password: "", intent: "passenger", referralCode: "", gender: "" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: form.fullName, username: form.username, email: form.email || undefined, phone: form.phone || undefined,
          password: form.password, intent: form.intent, referralCode: form.referralCode || undefined, gender: form.gender || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const detail = Array.isArray(data.details) ? ` (${data.details.map((d: { message: string }) => d.message).join(", ")})` : "";
        throw new Error((data.error || "Sign up failed") + detail);
      }
      router.push(data.redirect || "/app");
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-lg">
        <Link href="/" className="flex items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="WeMove" className="h-11 w-auto object-contain" />
          <span className="text-lg font-bold tracking-tight">WeMove</span>
        </Link>
        <h1 className="mt-8 flex items-center gap-2 text-2xl font-bold tracking-tight">
          <UserPlus className="h-6 w-6 text-brand" /> Create your WeMove account
        </h1>
        {error ? <Alert tone="error" className="mt-4">{error}</Alert> : null}
        <form onSubmit={submit} className="card mt-6 space-y-4 p-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name"><Input value={form.fullName} onChange={(e) => set("fullName", e.target.value)} required placeholder="Ada Obi" /></Field>
            <Field label="Username"><Input value={form.username} onChange={(e) => set("username", e.target.value)} required placeholder="ada" /></Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Email"><Input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} placeholder="ada@example.com" /></Field>
            <Field label="Phone"><Input value={form.phone} onChange={(e) => set("phone", e.target.value)} placeholder="+2348030000000" /></Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Password" hint="At least 8 characters"><PasswordInput value={form.password} onChange={(e) => set("password", e.target.value)} required minLength={8} /></Field>
            <Field label="I mainly want to">
              <Select value={form.intent} onChange={(e) => set("intent", e.target.value)}>
                <option value="passenger">Book rides (Passenger)</option>
                <option value="driver">Drive on WeMove (Driver)</option>
                <option value="fleet_owner">Add my EV / fleet (Fleet owner)</option>
                <option value="employer">Manage a group or employer commute</option>
              </Select>
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Gender (optional)" hint="Female unlocks Women Connect. You can change this later only if you choose Prefer not to say.">
              <Select value={form.gender} onChange={(e) => set("gender", e.target.value)}>
                <option value="">Prefer not to say</option>
                <option value="female">Female</option>
                <option value="male">Male</option>
              </Select>
            </Field>
            <Field label="Referral code (optional)"><Input value={form.referralCode} onChange={(e) => set("referralCode", e.target.value)} placeholder="ADA-REF-XXXX" /></Field>
          </div>
          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Create account <ArrowRight className="h-4 w-4" />
          </Button>
          <p className="text-center text-xs text-slate-500">By creating an account you accept the terms and privacy notice (version 2026-12).</p>
        </form>
        <p className="mt-5 text-center text-sm text-slate-600">
          Already have an account? <Link href="/login" className="font-semibold text-brand hover:underline">Sign in</Link>
        </p>
      </div>
    </div>
  );
}

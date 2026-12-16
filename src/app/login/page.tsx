"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { ArrowRight, Loader2 } from "lucide-react";
import { Alert, Button, Field, Input } from "@/components/ui";

const ERRORS: Record<string, string> = {
  google_not_configured: "Google sign-in is not configured on this deployment. Use username and password, or ask the admin to set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.",
  google_state: "Google sign-in expired. Please try again.",
  google_token: "Google sign-in failed. Please try again.",
  google_profile: "Google did not share an email address.",
  google_failed: "Google sign-in failed. Please try again.",
  inactive: "This account is inactive. Contact support.",
};

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(ERRORS[params.get("error") || ""] || "");
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ identifier, password }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Sign in failed");
      router.push(data.redirect || "/app");
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand text-lg font-black text-brand-fg">W</span>
            <span className="text-lg font-bold tracking-tight">WeMove</span>
          </Link>
          <h1 className="mt-8 text-2xl font-bold tracking-tight">Welcome back</h1>
          <p className="muted mt-1">One login for every role: passenger, driver, fleet, employer, safety, government, partner and admin.</p>
          {error ? <Alert tone="error" className="mt-4">{error}</Alert> : null}
          <form onSubmit={submit} className="mt-6 space-y-4">
            <Field label="Username, email or phone">
              <Input value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" placeholder="ada" required />
            </Field>
            <Field label="Password">
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" placeholder="••••••••" required />
            </Field>
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Sign in <ArrowRight className="h-4 w-4" />
            </Button>
          </form>
          <div className="my-5 flex items-center gap-3 text-xs text-slate-400"><span className="h-px flex-1 bg-slate-200" />or<span className="h-px flex-1 bg-slate-200" /></div>
          <a href="/api/auth/google" className="flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50">
            <span className="text-base font-bold text-[#4285F4]">G</span> Continue with Google
          </a>
          <p className="mt-6 text-center text-sm text-slate-600">
            New to WeMove? <Link href="/signup" className="font-semibold text-brand hover:underline">Create an account</Link>
          </p>
        </div>
      </div>
      <div className="hidden flex-col justify-between bg-brand p-10 text-brand-fg lg:flex">
        <div>
          <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">Lagos pilot · EV-only</span>
          <h2 className="mt-6 text-4xl font-extrabold leading-tight">Safer journeys.<br />Shared value.</h2>
          <p className="mt-4 max-w-md text-brand-fg/85">Corridor-based shared rides, verified boarding, Smart SOS live media and a shared-value ledger that separates every naira.</p>
        </div>
        <div className="rounded-2xl bg-white/10 p-5 text-sm">
          <div className="font-semibold">Demo accounts — password: Password123!</div>
          <div className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 text-brand-fg/90">
            <span>Passenger: <b>ada</b> / <b>tunde</b></span>
            <span>Driver: <b>musa</b> / <b>ngozi</b></span>
            <span>Fleet: <b>fleet</b> / <b>investor</b></span>
            <span>Employer: <b>hr</b></span>
            <span>Safety desk: <b>safety</b></span>
            <span>Government: <b>lagosgov</b></span>
            <span>Partner: <b>greencharge</b></span>
            <span>Admin: <b>admin</b></span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}

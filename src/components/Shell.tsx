"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import {
  Building2, Car, Handshake, History, Landmark, LayoutDashboard, LogOut, Menu, Navigation, Settings2, ShieldAlert, UserCircle, Users, Wallet, X,
} from "lucide-react";
import type { AuthUser } from "@/lib/auth";
import type { Branding } from "@/lib/config";
import { cn } from "./ui";

type NavItem = { href: string; label: string; icon: React.ReactNode; roles: string[]; exact?: boolean };

const NAV: Array<{ section: string; items: NavItem[] }> = [
  {
    section: "Travel",
    items: [
      { href: "/app", label: "Book a ride", icon: <Car className="h-4 w-4" />, roles: ["passenger"], exact: true },
      { href: "/app/trips", label: "My trips", icon: <History className="h-4 w-4" />, roles: ["passenger"] },
      { href: "/app/wallet", label: "Wallet & credits", icon: <Wallet className="h-4 w-4" />, roles: ["passenger"] },
      { href: "/app/profile", label: "Profile", icon: <UserCircle className="h-4 w-4" />, roles: ["passenger"] },
    ],
  },
  {
    section: "Work",
    items: [
      { href: "/driver", label: "Driver", icon: <Navigation className="h-4 w-4" />, roles: ["driver"] },
      { href: "/fleet", label: "Fleet & vehicles", icon: <Car className="h-4 w-4" />, roles: ["fleet_owner"] },
      { href: "/group", label: "Groups & commute", icon: <Users className="h-4 w-4" />, roles: ["employer"] },
      { href: "/partner", label: "Partner", icon: <Handshake className="h-4 w-4" />, roles: ["partner"] },
    ],
  },
  {
    section: "Oversight",
    items: [
      { href: "/safety", label: "Safety desk", icon: <ShieldAlert className="h-4 w-4" />, roles: ["safety_desk"] },
      { href: "/government", label: "Government", icon: <Landmark className="h-4 w-4" />, roles: ["government"] },
      { href: "/admin", label: "Admin console", icon: <Settings2 className="h-4 w-4" />, roles: ["admin"] },
    ],
  },
];

export default function Shell({ user, branding, children }: { user: AuthUser; branding: Branding; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const isAdmin = user.roles.includes("admin");

  const sections = NAV.map((s) => ({
    ...s,
    items: s.items.filter((i) => isAdmin || i.roles.some((r) => user.roles.includes(r))),
  })).filter((s) => s.items.length > 0);

  const allItems = sections.flatMap((s) => s.items);
  const current = [...allItems].sort((a, b) => b.href.length - a.href.length).find((i) => (i.exact ? pathname === i.href : pathname === i.href || pathname.startsWith(i.href + "/")));

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <div className="flex min-h-screen bg-slate-50">
      {open ? <div className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden" onClick={() => setOpen(false)} /> : null}
      <aside className={cn("fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200 bg-white transition-transform lg:static lg:translate-x-0", open ? "translate-x-0" : "-translate-x-full")}>
        <div className="flex h-16 items-center justify-between border-b border-slate-100 px-5">
          <Link href="/" className="flex items-center gap-2.5">
            {branding.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={branding.logoUrl} alt={branding.name} className="h-8 w-8 rounded-lg object-cover" />
            ) : (
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-base font-black text-brand-fg">{branding.name.slice(0, 1).toUpperCase()}</span>
            )}
            <span className="font-bold tracking-tight">{branding.name}</span>
          </Link>
          <button className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu"><X className="h-4 w-4" /></button>
        </div>
        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          {sections.map((s) => (
            <div key={s.section}>
              <div className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-widest text-slate-400">{s.section}</div>
              <div className="space-y-0.5">
                {s.items.map((i) => {
                  const active = i.exact ? pathname === i.href : pathname === i.href || pathname.startsWith(i.href + "/");
                  return (
                    <Link key={i.href} href={i.href} onClick={() => setOpen(false)} className={cn("flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium", active ? "bg-brand-soft text-brand" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900")}>
                      {i.icon} {i.label}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
        <div className="border-t border-slate-100 p-3">
          <div className="flex items-center gap-3 rounded-lg px-2 py-2">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-bold text-brand">{user.fullName.slice(0, 1).toUpperCase()}</span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-slate-800">{user.fullName}</div>
              <div className="truncate text-[11px] text-slate-500">{user.roles.join(" · ")}</div>
            </div>
            <button onClick={logout} title="Sign out" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><LogOut className="h-4 w-4" /></button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-3">
            <button className="rounded-lg border border-slate-200 p-2 text-slate-600 lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Menu className="h-4 w-4" /></button>
            <div className="flex items-center gap-2 text-sm">
              <LayoutDashboard className="hidden h-4 w-4 text-slate-400 sm:block" />
              <span className="font-semibold text-slate-800">{current?.label || "Dashboard"}</span>
              <span className="hidden text-slate-400 sm:inline">· {branding.tagline}</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {user.roles.includes("admin") ? <span className="rounded-full bg-slate-900 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">Admin</span> : null}
            <Link href="/" className="hidden rounded-lg px-3 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 sm:block">Public site</Link>
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">{children}</main>
        <footer className="px-6 pb-6 text-center text-[11px] text-slate-400">{branding.name} · {branding.legalEntity} · Pilot build</footer>
      </div>
    </div>
  );
}

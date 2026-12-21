"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Building2, Car, MapPin, Search, Settings2, User, Users, X } from "lucide-react";
import { Spinner } from "./ui";

type Result = {
  id: string;
  type: "page" | "person" | "trip" | "group" | "place" | "admin";
  title: string;
  subtitle?: string;
  href: string;
};

const TYPE_LABEL: Record<Result["type"], string> = {
  page: "Pages",
  admin: "Admin console",
  person: "People",
  trip: "Trips & rides",
  group: "Groups",
  place: "Places to go",
};

const TYPE_ORDER: Result["type"][] = ["page", "admin", "trip", "person", "group", "place"];

function iconFor(type: Result["type"]) {
  switch (type) {
    case "person": return <User className="h-4 w-4" />;
    case "trip": return <Car className="h-4 w-4" />;
    case "group": return <Users className="h-4 w-4" />;
    case "place": return <MapPin className="h-4 w-4" />;
    case "admin": return <Settings2 className="h-4 w-4" />;
    case "page": return <Building2 className="h-4 w-4" />;
  }
}

export default function GlobalSearch() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const reqId = useRef(0);

  const close = useCallback(() => {
    setOpen(false);
    setQ("");
    setResults([]);
    setActive(0);
  }, []);

  // Keyboard shortcut: Ctrl/Cmd + K opens search.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(true);
      }
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (open) {
      const t = setTimeout(() => inputRef.current?.focus(), 30);
      return () => clearTimeout(t);
    }
  }, [open]);

  // Debounced autosuggest from the gate-aware search API.
  useEffect(() => {
    if (!open) return;
    const id = ++reqId.current;
    setLoading(true);
    const handle = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q.trim())}`, { cache: "no-store" });
        const data = await res.json();
        if (id !== reqId.current) return;
        setResults(res.ok ? data.results || [] : []);
        setActive(0);
      } catch {
        if (id === reqId.current) setResults([]);
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    }, q.trim() ? 180 : 0);
    return () => clearTimeout(handle);
  }, [q, open]);

  const grouped = useMemo(() => {
    return TYPE_ORDER.map((type) => ({ type, items: results.filter((r) => r.type === type) })).filter((g) => g.items.length > 0);
  }, [results]);

  const flat = useMemo(() => grouped.flatMap((g) => g.items), [grouped]);

  function go(r: Result) {
    close();
    router.push(r.href);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => (flat.length ? (a + 1) % flat.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (flat.length ? (a - 1 + flat.length) % flat.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const pick = flat[active];
      if (pick) go(pick);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="group flex h-10 w-40 items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3.5 text-left text-sm text-slate-500 transition hover:border-brand/40 hover:bg-white hover:text-slate-700 sm:w-64 lg:w-80"
        aria-label="Search"
      >
        <Search className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-brand" />
        <span className="hidden flex-1 truncate sm:inline">Search trips, people, places…</span>
        <span className="ml-auto hidden items-center gap-0.5 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-400 sm:inline-flex">Ctrl K</span>
      </button>

      {open ? (
        <div className="fixed inset-0 z-[100] flex items-start justify-center bg-slate-900/40 px-3 pt-[8vh] backdrop-blur-sm sm:pt-[12vh]" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
          <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl" role="dialog" aria-modal="true" aria-label="Search">
            <div className="flex items-center gap-3 border-b border-slate-100 px-4">
              <Search className="h-5 w-5 shrink-0 text-brand" />
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder="Search trips, people, groups, places or pages…"
                className="h-14 flex-1 bg-transparent text-base text-slate-900 placeholder:text-slate-400 focus:outline-none"
                autoComplete="off"
                spellCheck={false}
              />
              {loading ? <Spinner className="text-slate-400" /> : null}
              <button type="button" onClick={close} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Close search"><X className="h-4 w-4" /></button>
            </div>

            <div className="max-h-[60vh] overflow-y-auto p-2">
              {flat.length === 0 && !loading ? (
                <div className="px-4 py-10 text-center text-sm text-slate-500">
                  {q.trim() ? `No results for “${q.trim()}”.` : "Start typing to search."}
                </div>
              ) : null}
              {grouped.map((g) => (
                <div key={g.type} className="mb-1">
                  <div className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-widest text-slate-400">{TYPE_LABEL[g.type]}</div>
                  {g.items.map((r) => {
                    const idx = flat.findIndex((x) => x.id === r.id);
                    const isActive = idx === active;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onMouseEnter={() => setActive(idx)}
                        onClick={() => go(r)}
                        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${isActive ? "bg-brand-soft text-brand" : "text-slate-700 hover:bg-slate-50"}`}
                      >
                        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${isActive ? "bg-white text-brand" : "bg-slate-100 text-slate-500"}`}>{iconFor(r.type)}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-slate-900">{r.title}</span>
                          {r.subtitle ? <span className="block truncate text-xs text-slate-500">{r.subtitle}</span> : null}
                        </span>
                        <ArrowRight className={`h-4 w-4 shrink-0 ${isActive ? "text-brand" : "text-slate-300"}`} />
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/70 px-4 py-2 text-[11px] text-slate-400">
              <span>↑ ↓ to move · Enter to open · Esc to close</span>
              <span>Results follow your access</span>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

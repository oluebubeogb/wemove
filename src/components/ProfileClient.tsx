"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BadgeCheck, Car, Building2, MapPin, Phone, Plus, Save, ShieldCheck, Trash2, UserCircle, Users } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Select, Spinner, Textarea } from "./ui";
import { PILOT_PLACES } from "@/lib/address";

type Contact = { name: string; phone: string; relation?: string };
type SavedPlace = { id: string; label: string; address: string; lat: number; lng: number };

type Props = {
  user: { id: string; username: string; fullName: string; email: string | null; phone: string | null; roles: string[]; gender: string | null; womenConnect: boolean; accessibilityNeeds: string | null; preferredLanguage: string; phoneVerified: boolean };
  contacts: Contact[];
  places: SavedPlace[];
};

export default function ProfileClient({ user, contacts: initialContacts, places: initialPlaces }: Props) {
  const router = useRouter();
  const [fullName, setFullName] = useState(user.fullName);
  const [womenConnect, setWomenConnect] = useState(user.womenConnect);
  const [gender, setGender] = useState(user.gender || "");
  const [genderLocked, setGenderLocked] = useState(!!user.gender);
  const [accessibility, setAccessibility] = useState(user.accessibilityNeeds || "");
  const [language, setLanguage] = useState(user.preferredLanguage);
  const [contacts, setContacts] = useState<Contact[]>(initialContacts);
  const [newContact, setNewContact] = useState<Contact>({ name: "", phone: "", relation: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [otpStage, setOtpStage] = useState<"idle" | "sent" | "verified">(user.phoneVerified ? "verified" : "idle");
  const [otpCode, setOtpCode] = useState("");
  const [devCode, setDevCode] = useState("");
  const [places, setPlaces] = useState<SavedPlace[]>(initialPlaces);
  const [placeLabel, setPlaceLabel] = useState("");
  const [placePick, setPlacePick] = useState(PILOT_PLACES[0].label);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(""); setMessage("");
    try {
      const payload: Record<string, unknown> = { fullName, womenConnect: gender === "female" ? womenConnect : false, accessibilityNeeds: accessibility || null, preferredLanguage: language, emergencyContacts: contacts };
      if (!genderLocked && gender) payload.gender = gender;
      const res = await fetch("/api/profile", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Could not save profile");
      if (!genderLocked && gender) setGenderLocked(true);
      setMessage(d.message || "Profile saved");
      router.refresh();
    } catch (e2) { setError((e2 as Error).message); } finally { setBusy(false); }
  }

  async function requestOtp() {
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/auth/otp/request", { method: "POST" });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Could not send code");
      setDevCode(d.devCode || "");
      setOtpStage("sent");
      setMessage(d.message || "OTP sent");
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  async function verifyOtp() {
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/auth/otp/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: otpCode }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Invalid code");
      setOtpStage("verified");
      setMessage("Phone verified");
      router.refresh();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  async function optIn(role: string) {
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/roles/opt-in", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Could not add capability");
      setMessage(d.message);
      if (d.redirect) router.push(d.redirect);
      router.refresh();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  async function addPlace(e: React.FormEvent) {
    e.preventDefault();
    const p = PILOT_PLACES.find((x) => x.label === placePick);
    if (!p || !placeLabel.trim()) return;
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/saved-places", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ label: placeLabel.trim(), address: p.address, lat: p.lat, lng: p.lng }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Could not save place");
      setPlaces((cur) => [...cur, d.place]);
      setPlaceLabel("");
    } catch (e2) { setError((e2 as Error).message); } finally { setBusy(false); }
  }

  async function removePlace(id: string) {
    await fetch(`/api/saved-places?id=${id}`, { method: "DELETE" });
    setPlaces((cur) => cur.filter((p) => p.id !== id));
  }

  const has = (r: string) => user.roles.includes(r) || user.roles.includes("admin");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight"><UserCircle className="h-6 w-6 text-brand" /> Profile &amp; preferences</h1>
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {message ? <Alert tone="success">{message}</Alert> : null}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Account" subtitle="Username is permanent. One login, capabilities vary by role." />
          <div className="space-y-4 p-5">
            <div className="grid gap-3 sm:grid-cols-2 text-sm">
              <div><div className="label">Username</div><div className="font-medium">{user.username}</div></div>
              <div><div className="label">Roles</div><div className="flex flex-wrap gap-1">{user.roles.map((r) => <Badge key={r} tone="brand">{r.replace("_", " ")}</Badge>)}</div></div>
              <div><div className="label">Email</div><div>{user.email || "—"}</div></div>
              <div><div className="label">Phone</div><div className="flex items-center gap-2">{user.phone || "—"} {otpStage === "verified" ? <Badge tone="green"><BadgeCheck className="h-3 w-3" /> verified</Badge> : otpStage === "sent" ? <Badge tone="amber">code sent</Badge> : <Badge tone="slate">unverified</Badge>}</div></div>
            </div>
            {otpStage !== "verified" && user.phone ? (
              <div className="rounded-xl border border-slate-200 p-3">
                <div className="flex items-center gap-1.5 text-sm font-medium"><Phone className="h-4 w-4 text-brand" /> Verify your phone</div>
                {otpStage === "idle" ? (
                  <Button size="sm" className="mt-2" onClick={requestOtp} disabled={busy}>{busy ? <Spinner /> : null} Send OTP</Button>
                ) : (
                  <div className="mt-2 space-y-2">
                    {devCode ? <Alert tone="info" className="text-xs">Your code is <b className="font-mono tracking-widest">{devCode}</b>.</Alert> : <div className="text-xs text-slate-500">Enter the 6-digit code sent to your phone.</div>}
                    <div className="flex gap-2">
                      <Input value={otpCode} onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="123456" className="w-36 text-center tracking-widest" />
                      <Button size="sm" onClick={verifyOtp} disabled={busy || otpCode.length !== 6}>Verify</Button>
                    </div>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </Card>

        <Card>
          <CardHeader title="Preferences & safety" subtitle="Used for matching, accessibility and emergency response." />
          <form onSubmit={saveProfile} className="space-y-3 p-5">
            <Field label="Full name"><Input value={fullName} onChange={(e) => setFullName(e.target.value)} required /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Preferred language">
                <Select value={language} onChange={(e) => setLanguage(e.target.value)}>
                  <option value="en">English</option><option value="pcm">Nigerian Pidgin</option><option value="yo">Yoruba</option><option value="ig">Igbo</option><option value="ha">Hausa</option>
                </Select>
              </Field>
              {genderLocked && gender ? (
                <Field label="Gender" hint="This can no longer be changed.">
                  <div className="flex h-10 items-center rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm capitalize">{gender}</div>
                </Field>
              ) : (
                <Field label="Gender" hint="You can set this only once. Choose Female to use Women Connect.">
                  <Select value={gender} onChange={(e) => { setGender(e.target.value); if (e.target.value !== "female") setWomenConnect(false); }}>
                    <option value="">Prefer not to say</option>
                    <option value="female">Female</option>
                    <option value="male">Male</option>
                  </Select>
                </Field>
              )}
            </div>
            {gender === "female" ? (
              <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 p-3 text-sm">
                <input type="checkbox" className="mt-1" checked={womenConnect} onChange={(e) => setWomenConnect(e.target.checked)} />
                <span><b>Women Connect</b><div className="text-[11px] text-slate-500">Prefer female drivers where available. We tell you if one cannot be found.</div></span>
              </label>
            ) : null}
            <Field label="Accessibility needs" hint="Step-free pickup, wheelchair space, low-vision assistance…">
              <Textarea value={accessibility} onChange={(e) => setAccessibility(e.target.value)} maxLength={500} className="min-h-[60px] text-sm" />
            </Field>
            <div>
              <div className="label">Emergency contacts</div>
              <div className="space-y-2">
                {contacts.map((c, i) => (
                  <div key={i} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                    <span>{c.name} · {c.phone} {c.relation ? <span className="text-slate-400">({c.relation})</span> : null}</span>
                    <button type="button" onClick={() => setContacts((cur) => cur.filter((_, idx) => idx !== i))} className="text-slate-400 hover:text-red-600" aria-label="Remove contact"><Trash2 className="h-3.5 w-3.5" /></button>
                  </div>
                ))}
                {contacts.length < 5 ? (
                  <div className="grid gap-2 sm:grid-cols-[1fr_1fr_0.7fr_auto]">
                    <Input placeholder="Name" value={newContact.name} onChange={(e) => setNewContact({ ...newContact, name: e.target.value })} className="h-9 text-sm" />
                    <Input placeholder="Phone" value={newContact.phone} onChange={(e) => setNewContact({ ...newContact, phone: e.target.value })} className="h-9 text-sm" />
                    <Input placeholder="Relation" value={newContact.relation} onChange={(e) => setNewContact({ ...newContact, relation: e.target.value })} className="h-9 text-sm" />
                    <Button type="button" variant="secondary" size="sm" className="h-9" disabled={!newContact.name || newContact.phone.length < 7} onClick={() => { setContacts((c) => [...c, newContact]); setNewContact({ name: "", phone: "", relation: "" }); }}><Plus className="h-3.5 w-3.5" /></Button>
                  </div>
                ) : null}
              </div>
            </div>
            <Button type="submit" disabled={busy}>{busy ? <Spinner /> : <Save className="h-4 w-4" />} Save profile</Button>
          </form>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Add a capability to this login" subtitle="No second account needed. Approval and vehicle requirements still apply." />
          <div className="grid gap-3 p-5 sm:grid-cols-3">
            {[
              { role: "driver", icon: <Car className="h-4 w-4" />, title: "Driver", text: "Onboard, add an EV and accept trips.", active: has("driver") },
              { role: "fleet_owner", icon: <Building2 className="h-4 w-4" />, title: "Own a ride / fleet", text: "Register EVs as individual, investor or cooperative.", active: has("fleet_owner") },
              { role: "employer", icon: <Users className="h-4 w-4" />, title: "Group organiser", text: "Create circles, employer groups and budgets.", active: has("employer") },
            ].map((c) => (
              <div key={c.role} className="rounded-xl border border-slate-200 p-3">
                <div className="flex items-center gap-1.5 text-sm font-semibold">{c.icon} {c.title}</div>
                <p className="mt-1 text-[11px] text-slate-500">{c.text}</p>
                {c.active ? <Badge tone="green" className="mt-2"><ShieldCheck className="h-3 w-3" /> Enabled</Badge> : <Button size="sm" variant="outline" className="mt-2" disabled={busy} onClick={() => optIn(c.role)}>Enable</Button>}
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <CardHeader title="Saved places" subtitle="Quick pickup and drop-off points." />
          <div className="space-y-3 p-5">
            {places.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                <span className="flex items-center gap-2"><MapPin className="h-3.5 w-3.5 text-brand" /> <b>{p.label}</b> <span className="text-xs text-slate-500">{p.address}</span></span>
                <button type="button" onClick={() => removePlace(p.id)} className="text-slate-400 hover:text-red-600" aria-label="Remove place"><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
            ))}
            <form onSubmit={addPlace} className="grid gap-2 sm:grid-cols-[0.8fr_1.2fr_auto]">
              <Input placeholder="Label (Home, Work)" value={placeLabel} onChange={(e) => setPlaceLabel(e.target.value)} className="h-9 text-sm" />
              <Select value={placePick} onChange={(e) => setPlacePick(e.target.value)} className="h-9 text-sm">
                {PILOT_PLACES.map((p) => <option key={p.label} value={p.label}>{p.label}</option>)}
              </Select>
              <Button type="submit" variant="secondary" size="sm" className="h-9" disabled={!placeLabel.trim() || busy}><Plus className="h-3.5 w-3.5" /> Add</Button>
            </form>
          </div>
        </Card>
      </div>
    </div>
  );
}

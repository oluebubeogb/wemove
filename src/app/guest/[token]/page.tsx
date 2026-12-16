"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import QRCode from "qrcode";
import { Camera, CheckCircle2, MapPin, ShieldCheck } from "lucide-react";
import { Alert, Badge, Button, Spinner, statusTone } from "@/components/ui";
import MapView from "@/components/MapView";
import { formatNaira } from "@/lib/money";
import { stateLabel } from "@/lib/trip-state";

type GuestData = {
  guest: {
    ref: string; guestName: string | null; category: string; status: string;
    origin: { label?: string; address?: string; lat: number; lng: number };
    destination: { label?: string; address?: string; lat: number; lng: number };
    departureAt: string; verified: boolean; verifiedAt: string | null;
    boardingPin: string | null; qrCode: string | null; tripStatus: string | null;
  };
  message: string;
};

export default function GuestPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token;
  const [data, setData] = useState<GuestData | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [qr, setQr] = useState("");
  const [photoNote, setPhotoNote] = useState("");

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch(`/api/guest/${token}`, { cache: "no-store" });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "This guest link is not valid");
      setData(d);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [token]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!data?.guest.verified) return;
    const t = setInterval(load, 25000);
    return () => clearInterval(t);
  }, [data?.guest.verified, load]);
  useEffect(() => {
    if (!data?.guest.qrCode) { setQr(""); return; }
    QRCode.toDataURL(data.guest.qrCode, { margin: 1, width: 168 }).then(setQr).catch(() => setQr(""));
  }, [data?.guest.qrCode]);

  async function verify(method: "photo" | "accessible", photoUrl?: string) {
    if (!token) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/guest/${token}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ method, photoUrl }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Verification failed");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function onFile(file: File | null) {
    if (!file) return;
    if (file.size > 900_000) { setPhotoNote("Photo is too large. Choose a photo under 900 KB."); return; }
    const reader = new FileReader();
    reader.onload = () => {
      setPhotoNote("");
      void verify("photo", String(reader.result));
    };
    reader.readAsDataURL(file);
  }

  const g = data?.guest;

  return (
    <main className="mx-auto min-h-screen max-w-2xl px-4 py-8">
      <div className="mb-5 flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand text-lg font-black text-brand-fg">W</span>
        <div>
          <div className="font-bold tracking-tight">WeMove Guest</div>
          <div className="text-xs text-slate-500">A ride booked and paid for you. Safer journeys. Shared value.</div>
        </div>
      </div>

      {error ? <Alert tone="error" className="mb-4">{error}</Alert> : null}
      {!g && !error ? <div className="card flex items-center gap-2 p-6 text-sm text-slate-500"><Spinner /> Loading your journey…</div> : null}

      {g ? (
        <div className="space-y-4">
          <div className="card overflow-hidden">
            <div className="flex items-center justify-between bg-brand px-5 py-4 text-brand-fg">
              <div>
                <div className="text-xs uppercase tracking-wide opacity-80">Guest journey {g.ref}</div>
                <div className="text-lg font-semibold">{g.guestName || "Traveller"}</div>
              </div>
              <Badge tone={statusTone(g.tripStatus || g.status)}>{stateLabel(g.tripStatus || g.status)}</Badge>
            </div>
            <div className="space-y-3 p-5 text-sm">
              <div className="flex items-start gap-2"><MapPin className="mt-0.5 h-4 w-4 text-brand" /><div><div className="font-medium">{g.origin.label}</div><div className="text-xs text-slate-500">{g.origin.address}</div></div></div>
              <div className="flex items-start gap-2"><MapPin className="mt-0.5 h-4 w-4 text-amber-500" /><div><div className="font-medium">{g.destination.label}</div><div className="text-xs text-slate-500">{g.destination.address}</div></div></div>
              <MapView className="h-52 w-full overflow-hidden rounded-xl border border-slate-200" origin={g.origin} destination={g.destination} />
              <div className="text-xs text-slate-500">Category {g.category} · Departure {new Date(g.departureAt).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</div>
            </div>
          </div>

          <div className="card p-5">
            {!g.verified ? (
              <>
                <h1 className="text-lg font-semibold tracking-tight">Confirm it&apos;s you</h1>
                <p className="muted mt-1 text-sm">Your sponsor paid for this ride. Take a quick photo (kept only for this trip) or verify without a photo. Then you will see your boarding PIN and QR code.</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <label className={`inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg bg-brand px-4 text-sm font-medium text-brand-fg ${busy ? "pointer-events-none opacity-50" : ""}`}>
                    {busy ? <Spinner /> : <Camera className="h-4 w-4" />} Take / upload photo
                    <input type="file" accept="image/*" capture="user" className="hidden" onChange={(e) => onFile(e.target.files?.[0] || null)} />
                  </label>
                  <Button variant="secondary" onClick={() => verify("accessible")} disabled={busy}>Verify with an accessible alternative</Button>
                </div>
                {photoNote ? <Alert tone="warning" className="mt-3">{photoNote}</Alert> : null}
                <p className="mt-3 text-[11px] text-slate-400">Minors need a separate safeguarding process. If you did not expect this ride, do not verify — contact the person who booked it.</p>
              </>
            ) : (
              <>
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Identity confirmed</div>
                <div className="mt-4 flex flex-wrap items-center gap-5">
                  {qr ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={qr} alt="Boarding QR code" className="h-[140px] w-[140px] rounded-xl border border-slate-200 bg-white p-1.5" />
                  ) : null}
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-brand"><ShieldCheck className="h-4 w-4" /> Your boarding PIN</div>
                    <div className="mt-1 text-4xl font-black tracking-[0.3em] text-slate-900">{g.boardingPin}</div>
                    <p className="mt-2 max-w-xs text-xs text-slate-500">Show this to the driver only after you check the driver name, EV colour, plate and signed vehicle code. The QR rotates about every 30 seconds.</p>
                  </div>
                </div>
              </>
            )}
          </div>
          <p className="px-1 text-[11px] text-slate-400">Fare paid by sponsor. {g.verified ? `Verified ${new Date(g.verifiedAt as string).toLocaleString()}.` : ""} Emergency help is available from the driver and WeMove safety desk during the trip.</p>
        </div>
      ) : null}
    </main>
  );
}

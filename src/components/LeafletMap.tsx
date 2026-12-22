"use client";

import { useEffect, useMemo, useState } from "react";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { MapContainer, TileLayer, Marker, Polygon, Polyline, useMap, useMapEvents } from "react-leaflet";
import type { MapViewProps } from "./MapView";

function dotIcon(color: string, label: string) {
  return L.divIcon({
    className: "",
    html: `<div style="position:relative;width:26px;height:34px;transform:translate(-13px,-34px)">
      <div style="position:absolute;left:3px;top:4px;width:20px;height:20px;border-radius:9999px;background:${color};border:3px solid white;box-shadow:0 2px 6px rgba(15,23,42,.35)"></div>
      <div style="position:absolute;left:7px;top:31px;width:12px;height:3px;border-radius:9999px;background:rgba(15,23,42,.25)"></div>
      <div style="position:absolute;left:0;top:-14px;width:26px;text-align:center;font-size:9px;font-weight:700;color:#334155">${label}</div>
    </div>`,
    iconSize: [26, 34],
    iconAnchor: [13, 34],
  });
}

function meIcon() {
  return L.divIcon({
    className: "",
    html: `<div style="position:relative;width:22px;height:22px;transform:translate(-11px,-11px)">
      <div style="position:absolute;inset:0;border-radius:9999px;background:rgba(59,130,246,.25);animation:wm-pulse 1.6s ease-out infinite"></div>
      <div style="position:absolute;left:5px;top:5px;width:12px;height:12px;border-radius:9999px;background:#2563eb;border:2px solid white;box-shadow:0 1px 4px rgba(15,23,42,.4)"></div>
    </div>
    <style>@keyframes wm-pulse{0%{transform:scale(.8);opacity:.9}100%{transform:scale(2.2);opacity:0}}</style>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

function ClickHandler({ onPick }: { onPick?: (lat: number, lng: number) => void }) {
  useMapEvents({
    click(e) {
      if (onPick) onPick(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6)));
    },
  });
  return null;
}

function Recenter({ points, pickMode }: { points: [number, number][]; pickMode?: string | null }) {
  const map = useMap();
  useEffect(() => {
    if (pickMode) return;
    if (points.length === 0) return;
    if (points.length === 1) {
      map.setView(points[0], 13, { animate: true });
      return;
    }
    const bounds = L.latLngBounds(points.map((p) => [p[1], p[0]] as [number, number]));
    map.fitBounds(bounds.pad(0.25), { animate: true, maxZoom: 14 });
  }, [map, pickMode, points.map((p) => `${p[0].toFixed(4)},${p[1].toFixed(4)}`).join("|")]);
  void points;
  return null;
}

function Focus({ focus }: { focus?: MapViewProps["focus"] }) {
  const map = useMap();
  useEffect(() => {
    if (!focus) return;
    map.flyTo([focus.lat, focus.lng], focus.zoom ?? 15, { animate: true, duration: 0.9 });
  }, [map, focus?.lat, focus?.lng, focus?.zoom, focus?.key]);
  return null;
}

export default function LeafletMap({ origin, destination, route, driver, sos, serviceAreas, pickMode, onPick, focus, className }: MapViewProps) {
  const [showAreas, setShowAreas] = useState(true);
  const [me, setMe] = useState<{ lat: number; lng: number } | null>(null);
  const [myFocus, setMyFocus] = useState<{ lat: number; lng: number; zoom?: number; key?: number } | null>(null);
  const [locNote, setLocNote] = useState("");

  const points = useMemo(() => {
    const pts: [number, number][] = [];
    if (route && route.length > 0) pts.push(...route);
    else {
      if (origin) pts.push([origin.lng, origin.lat]);
      if (destination) pts.push([destination.lng, destination.lat]);
    }
    if (driver) pts.push([driver.lng, driver.lat]);
    if (sos) pts.push([sos.lng, sos.lat]);
    return pts;
  }, [origin, destination, route, driver, sos]);

  const center: [number, number] = origin ? [origin.lat, origin.lng] : destination ? [destination.lat, destination.lng] : [6.5244, 3.3792];

  function locate() {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setLocNote("Location is not supported on this device.");
      return;
    }
    setLocNote("Finding your location…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setMe({ lat, lng });
        setMyFocus({ lat, lng, zoom: 16, key: Date.now() });
        setLocNote("");
      },
      () => setLocNote("Location is off. Turn it on to use your location."),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
    );
  }

  return (
    <div className={`relative ${className || "h-72 w-full overflow-hidden rounded-xl border border-slate-200"}`}>
      <MapContainer center={center} zoom={12} scrollWheelZoom className="h-full w-full" attributionControl={false}>
        <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        {showAreas && serviceAreas
          ? serviceAreas.map((poly, i) =>
              poly.length >= 3 ? (
                <Polygon
                  key={i}
                  positions={poly.map((p) => [p[1], p[0]] as [number, number])}
                  pathOptions={{ color: "#16a34a", weight: 2, fillColor: "#86efac", fillOpacity: 0.3 }}
                />
              ) : null
            )
          : null}
        {route && route.length > 1 ? <Polyline positions={route.map((p) => [p[1], p[0]] as [number, number])} pathOptions={{ color: "#0f766e", weight: 5, opacity: 0.85 }} /> : null}
        {origin ? <Marker position={[origin.lat, origin.lng]} icon={dotIcon("#0f766e", "PICKUP")} /> : null}
        {destination ? <Marker position={[destination.lat, destination.lng]} icon={dotIcon("#f59e0b", "DROP-OFF")} /> : null}
        {driver ? <Marker position={[driver.lat, driver.lng]} icon={dotIcon("#2563eb", "DRIVER")} /> : null}
        {sos ? <Marker position={[sos.lat, sos.lng]} icon={dotIcon("#dc2626", "SOS")} /> : null}
        {me ? <Marker position={[me.lat, me.lng]} icon={meIcon()} /> : null}
        <ClickHandler onPick={onPick} />
        <Recenter points={points} pickMode={pickMode} />
        <Focus focus={focus} />
        <Focus focus={myFocus} />
      </MapContainer>
      <div className="pointer-events-none absolute right-2 top-2 z-[1000] flex flex-col items-end gap-1.5">
        <button
          type="button"
          onClick={locate}
          className="pointer-events-auto rounded-lg border border-slate-200 bg-white/95 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 shadow-sm hover:border-brand hover:text-brand"
          title="Zoom the map to your current device location"
        >
          Use my location
        </button>
        {serviceAreas && serviceAreas.length > 0 ? (
          <label className="pointer-events-auto flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white/95 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 shadow-sm">
            <input type="checkbox" checked={showAreas} onChange={(e) => setShowAreas(e.target.checked)} className="accent-green-600" />
            Service areas
          </label>
        ) : null}
        {locNote ? (
          <div className="pointer-events-auto max-w-[200px] rounded-lg bg-slate-900/85 px-2 py-1 text-[10px] text-white shadow-sm">{locNote}</div>
        ) : null}
      </div>
    </div>
  );
}

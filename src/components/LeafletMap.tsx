"use client";

import { useEffect, useMemo } from "react";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { MapContainer, TileLayer, Marker, Polyline, useMap, useMapEvents } from "react-leaflet";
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

export default function LeafletMap({ origin, destination, route, driver, sos, pickMode, onPick, focus, className }: MapViewProps) {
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

  return (
    <div className={className || "h-72 w-full overflow-hidden rounded-xl border border-slate-200"}>
      <MapContainer center={center} zoom={12} scrollWheelZoom className="h-full w-full" attributionControl={false}>
        <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        {route && route.length > 1 ? <Polyline positions={route.map((p) => [p[1], p[0]] as [number, number])} pathOptions={{ color: "#0f766e", weight: 5, opacity: 0.85 }} /> : null}
        {origin ? <Marker position={[origin.lat, origin.lng]} icon={dotIcon("#0f766e", "PICKUP")} /> : null}
        {destination ? <Marker position={[destination.lat, destination.lng]} icon={dotIcon("#f59e0b", "DROP-OFF")} /> : null}
        {driver ? <Marker position={[driver.lat, driver.lng]} icon={dotIcon("#2563eb", "DRIVER")} /> : null}
        {sos ? <Marker position={[sos.lat, sos.lng]} icon={dotIcon("#dc2626", "SOS")} /> : null}
        <ClickHandler onPick={onPick} />
        <Recenter points={points} pickMode={pickMode} />
        <Focus focus={focus} />
      </MapContainer>
    </div>
  );
}

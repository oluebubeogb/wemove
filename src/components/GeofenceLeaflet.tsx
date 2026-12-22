"use client";

import { useEffect } from "react";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { MapContainer, TileLayer, Polygon, Polyline, Marker, useMap, useMapEvents } from "react-leaflet";

type Point = [number, number]; // [lng, lat]

function vertexIcon(n: number) {
  return L.divIcon({
    className: "",
    html: `<div style="display:flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:9999px;background:#0f766e;color:#fff;font-size:10px;font-weight:700;border:2px solid #fff;box-shadow:0 1px 4px rgba(15,23,42,.35)">${n}</div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

function ClickCapture({ drawing, onAdd }: { drawing: boolean; onAdd: (lng: number, lat: number) => void }) {
  useMapEvents({
    click(e) {
      if (drawing) onAdd(Number(e.latlng.lng.toFixed(6)), Number(e.latlng.lat.toFixed(6)));
    },
  });
  return null;
}

function Fit({ points, fitKey }: { points: Point[]; fitKey: number }) {
  const map = useMap();
  useEffect(() => {
    if (points.length === 0) return;
    if (points.length === 1) {
      map.flyTo([points[0][1], points[0][0]], 14, { duration: 0.6 });
      return;
    }
    const bounds = L.latLngBounds(points.map((p) => [p[1], p[0]] as [number, number]));
    map.fitBounds(bounds.pad(0.25), { animate: true, maxZoom: 15 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);
  return null;
}

export default function GeofenceLeaflet({
  points,
  drawing,
  onAdd,
  onMove,
  fitKey,
  shape = "polygon",
}: {
  points: Point[];
  drawing: boolean;
  onAdd: (lng: number, lat: number) => void;
  onMove: (index: number, lng: number, lat: number) => void;
  fitKey: number;
  shape?: "polygon" | "path";
}) {
  const center: [number, number] = points.length > 0 ? [points[0][1], points[0][0]] : [6.5244, 3.3792];
  return (
    <div className="h-[360px] w-full overflow-hidden rounded-xl border border-slate-200">
      <MapContainer center={center} zoom={11} scrollWheelZoom className="h-full w-full" attributionControl={false}>
        <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        {shape === "path" && points.length >= 2 ? (
          <Polyline positions={points.map((p) => [p[1], p[0]] as [number, number])} pathOptions={{ color: "#0f766e", weight: 4 }} />
        ) : null}
        {shape !== "path" && points.length >= 3 ? (
          <Polygon positions={points.map((p) => [p[1], p[0]] as [number, number])} pathOptions={{ color: "#0f766e", weight: 3, fillColor: "#0f766e", fillOpacity: 0.18 }} />
        ) : null}
        {shape !== "path" && points.length >= 2 && points.length < 3 ? (
          <Polygon positions={points.map((p) => [p[1], p[0]] as [number, number])} pathOptions={{ color: "#0f766e", weight: 2, dashArray: "4 6", fill: false }} />
        ) : null}
        {points.map((p, i) => (
          <Marker
            key={`${i}-${p[0]}-${p[1]}`}
            position={[p[1], p[0]]}
            icon={vertexIcon(i + 1)}
            draggable
            eventHandlers={{
              dragend: (e) => {
                const ll = (e.target as L.Marker).getLatLng();
                onMove(i, Number(ll.lng.toFixed(6)), Number(ll.lat.toFixed(6)));
              },
            }}
          />
        ))}
        <ClickCapture drawing={drawing} onAdd={onAdd} />
        <Fit points={points} fitKey={fitKey} />
      </MapContainer>
    </div>
  );
}

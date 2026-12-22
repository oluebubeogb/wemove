"use client";

import dynamic from "next/dynamic";

const LeafletMap = dynamic(() => import("./LeafletMap"), {
  ssr: false,
  loading: () => <div className="flex h-full min-h-[220px] w-full items-center justify-center rounded-xl bg-slate-100 text-xs text-slate-500">Loading map…</div>,
});

export type MapFocus = { lat: number; lng: number; zoom?: number; key?: number };

export type MapViewProps = {
  origin?: { lat: number; lng: number } | null;
  destination?: { lat: number; lng: number } | null;
  route?: [number, number][] | null;
  driver?: { lat: number; lng: number } | null;
  sos?: { lat: number; lng: number } | null;
  /** Service area polygons as [lng, lat] points. */
  serviceAreas?: [number, number][][];
  pickMode?: "origin" | "destination" | null;
  onPick?: (lat: number, lng: number) => void;
  focus?: MapFocus | null;
  className?: string;
};

export default function MapView(props: MapViewProps) {
  return <LeafletMap {...props} />;
}

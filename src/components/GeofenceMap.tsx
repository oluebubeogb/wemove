"use client";

import dynamic from "next/dynamic";

const GeofenceLeaflet = dynamic(() => import("./GeofenceLeaflet"), {
  ssr: false,
  loading: () => <div className="flex h-[360px] w-full items-center justify-center rounded-xl bg-slate-100 text-xs text-slate-500">Loading map…</div>,
});

export type GeofenceMapProps = {
  points: [number, number][];
  drawing: boolean;
  onAdd: (lng: number, lat: number) => void;
  onMove: (index: number, lng: number, lat: number) => void;
  fitKey: number;
  shape?: "polygon" | "path";
};

export default function GeofenceMap(props: GeofenceMapProps) {
  return <GeofenceLeaflet {...props} />;
}

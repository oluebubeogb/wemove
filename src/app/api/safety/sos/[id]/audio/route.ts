import { NextResponse, type NextRequest } from "next/server";
import { badRequest, errorResponse, forbidden, notFound } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { smartSosConfig } from "@/lib/config";
import { one } from "@/lib/db";
import { logSosMedia } from "@/lib/safety";
import { pushSosMedia } from "@/lib/smart-sos";
import type { SafetyIncidentRow } from "@/lib/types";

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST /api/safety/sos/:id/audio - upload an audio chunk (raw body or multipart).
 * Bytes are forwarded to Smart SOS with the server-side API key; nothing is retained by WeMove.
 */
export async function POST(req: NextRequest, ctx: Ctx) {
  try {
    const user = await requireUser();
    const { id } = await ctx.params;
    const incident = await one<SafetyIncidentRow>("SELECT * FROM safety_incidents WHERE id = $1", [id]);
    if (!incident) throw notFound("Incident not found");
    if (incident.user_id !== user.id) throw forbidden();
    if (incident.status !== "active" && incident.status !== "active_local") throw badRequest("SOS is not active");
    const contentType = req.headers.get("content-type") || "application/octet-stream";
    let body: BodyInit;
    let size = 0;
    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file") || form.get("audio") || form.get("chunk");
      if (!(file instanceof Blob)) throw badRequest("Multipart upload needs a file field");
      const buf = Buffer.from(await file.arrayBuffer());
      size = buf.byteLength;
      body = new Blob([buf], { type: file.type || "audio/webm" });
    } else if (contentType.includes("application/json")) {
      const json = (await req.json()) as { chunkBase64?: string; mimeType?: string };
      if (!json.chunkBase64) throw badRequest("chunkBase64 is required");
      const buf = Buffer.from(json.chunkBase64, "base64");
      size = buf.byteLength;
      body = new Blob([buf], { type: json.mimeType || "audio/webm" });
    } else {
      const buf = Buffer.from(await req.arrayBuffer());
      size = buf.byteLength;
      body = buf;
    }
    if (size === 0) throw badRequest("Empty audio chunk");
    if (size > 6 * 1024 * 1024) throw badRequest("Audio chunk is too large");
    if (!incident.smart_sos_session_id) {
      return NextResponse.json({ ok: true, forwarded: false, fallback: true, message: "Smart SOS is unavailable; audio was not forwarded." });
    }
    // Upload only while active or inside the post-end window.
    if (incident.status !== "active") {
      const windowMin = smartSosConfig().postEndUploadWindowMinutes;
      const ended = incident.ended_at ? new Date(incident.ended_at).getTime() : Date.now();
      if (Date.now() - ended > windowMin * 60_000) throw badRequest("SOS ended and the post-end upload window has closed");
    }
    try {
      await pushSosMedia(incident.smart_sos_session_id, "audio", body, contentType.includes("multipart") ? "multipart/form-data" : contentType);
      await logSosMedia(id, "audio", size, user);
      return NextResponse.json({ ok: true, forwarded: true, bytes: size });
    } catch (err) {
      return NextResponse.json({ ok: true, forwarded: false, fallback: true, message: (err as Error).message }, { status: 200 });
    }
  } catch (err) {
    return errorResponse(err);
  }
}

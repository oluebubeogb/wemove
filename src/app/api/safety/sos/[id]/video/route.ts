import { NextResponse, type NextRequest } from "next/server";
import { badRequest, errorResponse, forbidden, notFound } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { logSosMedia } from "@/lib/safety";
import { pushSosMedia } from "@/lib/smart-sos";
import type { SafetyIncidentRow } from "@/lib/types";

type Ctx = { params: Promise<{ id: string }> };

const MAX_VIDEO_BYTES = 40 * 1024 * 1024;

/**
 * POST /api/safety/sos/:id/video?seq=N&cam=rear - relay path for one complete video clip.
 * The browser normally uploads clips directly to Smart SOS with the upload token. This route is the
 * fallback when Smart SOS mock mode is on or no upload token is available. Smart SOS keeps the clip.
 */
export async function POST(req: NextRequest, ctx: Ctx) {
  try {
    const user = await requireUser();
    const { id } = await ctx.params;
    const incident = await one<SafetyIncidentRow>("SELECT * FROM safety_incidents WHERE id = $1", [id]);
    if (!incident) throw notFound("Incident not found");
    if (incident.user_id !== user.id) throw forbidden();
    if (incident.status !== "active" && incident.status !== "active_local") throw badRequest("SOS is not active");

    const contentType = (req.headers.get("content-type") || "video/webm").split(";")[0].trim().toLowerCase();
    let buf: Buffer;
    let mime = contentType;
    if (contentType === "multipart/form-data") {
      const form = await req.formData();
      const file = Array.from(form.values()).find((v): v is File => typeof v !== "string");
      if (!file) throw badRequest("Multipart upload needs one file field");
      buf = Buffer.from(await file.arrayBuffer());
      mime = file.type || "video/webm";
    } else if (contentType === "application/json") {
      const json = (await req.json()) as { chunkBase64?: string; mimeType?: string };
      if (!json.chunkBase64) throw badRequest("chunkBase64 is required");
      buf = Buffer.from(json.chunkBase64, "base64");
      mime = json.mimeType || "video/webm";
    } else {
      buf = Buffer.from(await req.arrayBuffer());
    }
    if (buf.byteLength === 0) throw badRequest("Empty video clip");
    if (buf.byteLength > MAX_VIDEO_BYTES) throw badRequest("Video clip is too large (max 40 MB)");
    if (!incident.smart_sos_session_id) {
      return NextResponse.json({ ok: true, forwarded: false, fallback: true, message: "Smart SOS is unavailable; video was not forwarded." });
    }

    const seqRaw = req.nextUrl.searchParams.get("seq");
    const seq = seqRaw && /^\d{1,9}$/.test(seqRaw) ? parseInt(seqRaw, 10) : undefined;
    const camRaw = req.nextUrl.searchParams.get("cam") || req.headers.get("x-sos-cam") || "cam";
    const cam = camRaw.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 24) || "cam";
    const idempotencyKey = req.headers.get("idempotency-key") || undefined;
    try {
      const out = await pushSosMedia(incident.smart_sos_session_id, "video", buf, mime, { seq, idempotencyKey, cam });
      await logSosMedia(id, "video", buf.byteLength, user);
      return NextResponse.json({ ok: true, forwarded: true, bytes: buf.byteLength, ...out });
    } catch (err) {
      return NextResponse.json({ ok: true, forwarded: false, fallback: true, message: (err as Error).message }, { status: 200 });
    }
  } catch (err) {
    return errorResponse(err);
  }
}

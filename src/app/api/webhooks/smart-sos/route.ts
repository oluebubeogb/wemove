import { NextResponse, type NextRequest } from "next/server";
import { query, withTransaction } from "@/lib/db";
import { sha256 } from "@/lib/ids";
import { applySmartSosWebhook } from "@/lib/safety";
import { verifyWebhookSignature } from "@/lib/smart-sos";

/**
 * POST /api/webhooks/smart-sos
 * Smart SOS Partner webhooks. The HMAC-SHA256 signature in X-SSOS-Signature is
 * verified against the raw body before any processing. Duplicate deliveries
 * are ignored.
 */
export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const signature = req.headers.get("x-ssos-signature");
  if (!verifyWebhookSignature(rawBody, signature)) {
    return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
  }
  let event: Record<string, unknown>;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const eventId = String(event.id || event.eventId || sha256(rawBody).slice(0, 32));
  const inserted = await withTransaction(async (tx) => {
    const res = await tx.query(
      `INSERT INTO webhook_events (provider, event_id, payload) VALUES ('smart_sos', $1, $2)
       ON CONFLICT (provider, event_id) DO NOTHING RETURNING id`,
      [eventId, JSON.stringify(event)]
    );
    return res.rows.length > 0;
  });
  if (!inserted) {
    return NextResponse.json({ received: true, duplicate: true });
  }
  try {
    const outcome = await applySmartSosWebhook(event);
    await query("INSERT INTO audit_events (actor_id, action, entity_type, details) VALUES (NULL,'webhook.smart_sos','safety_incident',$1)", [
      JSON.stringify({ type: event.type || event.event || null, eventId, ...outcome }),
    ]);
    return NextResponse.json({ received: true, ...outcome });
  } catch (err) {
    console.error("[smart-sos webhook] handler failed", err);
    // Return 200 after signature verification + persistence to avoid endless retries on logic errors.
    return NextResponse.json({ received: true, handled: false });
  }
}

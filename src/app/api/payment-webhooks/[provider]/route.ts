import { NextResponse, type NextRequest } from "next/server";
import { handlePaymentWebhook } from "@/lib/payments";

type Ctx = { params: Promise<{ provider: string }> };

/** Signed payment provider callbacks (Paystack, Flutterwave, Monnify, or test mock). Idempotent. */
export async function POST(req: NextRequest, ctx: Ctx) {
  const { provider } = await ctx.params;
  if (!["paystack", "flutterwave", "monnify", "mock"].includes(provider)) {
    return NextResponse.json({ error: "Unknown provider" }, { status: 404 });
  }
  const rawBody = await req.text();
  try {
    const outcome = await handlePaymentWebhook(provider as "paystack" | "flutterwave" | "monnify" | "mock", rawBody, {
      paystackSignature: req.headers.get("x-paystack-signature"),
      flutterwaveHash: req.headers.get("verif-hash"),
      monnifySignature: req.headers.get("monnify-signature"),
      mockSignature: req.headers.get("x-mock-signature"),
    });
    return NextResponse.json(outcome);
  } catch (err) {
    const message = (err as Error).message || "Webhook rejected";
    const status = /signature/i.test(message) ? 401 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

import { api } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { paymentsConfig, smartSosConfig } from "@/lib/config";
import { pingRedis } from "@/lib/redis";
import { pingSmartSos } from "@/lib/smart-sos";
import { activeProvider } from "@/lib/payments";

/** GET /api/admin/integrations - health of external integrations. Never returns secrets. */
export const GET = api(async () => {
  await requireRole("admin");
  const sos = await pingSmartSos();
  const cfg = smartSosConfig();
  const pay = paymentsConfig();
  return {
    smartSos: {
      ...sos,
      enabled: cfg.enabled,
      mock: cfg.mock,
      configured: !!(cfg.baseUrl && cfg.apiKey && cfg.webhookSecret),
      webhookPath: cfg.webhookPath,
      callbackUrl: cfg.callbackUrl,
      publicBaseUrl: cfg.publicBaseUrl,
      postEndUploadWindowMinutes: cfg.postEndUploadWindowMinutes,
      timeoutMs: cfg.timeoutMs,
    },
    payments: { provider: activeProvider(), configuredProvider: pay.provider, paystackKeys: !!pay.paystackSecret, flutterwaveKeys: !!pay.flutterwaveSecret && !!pay.flutterwaveHash, monnifyKeys: !!pay.monnifyApiKey && !!pay.monnifySecretKey && !!pay.monnifyContractCode },
    maps: { mapbox: !!process.env.MAPBOX_TOKEN, fallback: "OpenStreetMap Nominatim + local gazetteer" },
    ai: { replicate: !!process.env.REPLICATE_API_TOKEN },
    googleOAuth: !!process.env.GOOGLE_CLIENT_ID && !!process.env.GOOGLE_CLIENT_SECRET,
    redis: await pingRedis(),
  };
});

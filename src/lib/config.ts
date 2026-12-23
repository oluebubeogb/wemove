import { one } from "./db";

export type Branding = {
  name: string;
  tagline: string;
  legalEntity: string;
  primary: string; // "R G B"
  primaryFg: string;
  secondary: string;
  soft: string;
  logoUrl: string;
};

export const DEFAULT_BRANDING: Branding = {
  name: process.env.BRAND_NAME || "WeMove",
  tagline: process.env.BRAND_TAGLINE || "Safer journeys. Shared value.",
  legalEntity: process.env.BRAND_LEGAL_ENTITY || "WeMove Mobility Ltd",
  primary: process.env.BRAND_PRIMARY || "15 118 110",
  primaryFg: process.env.BRAND_PRIMARY_FG || "255 255 255",
  secondary: process.env.BRAND_SECONDARY || "245 158 11",
  soft: process.env.BRAND_SOFT || "236 253 245",
  logoUrl: process.env.BRAND_LOGO_URL || "",
};

export async function getBranding(): Promise<Branding> {
  try {
    const row = await one<{ value: Partial<Branding> }>(
      "SELECT value FROM app_config WHERE key = 'branding'"
    );
    if (row?.value) return { ...DEFAULT_BRANDING, ...row.value };
  } catch {
    // Database may not be ready yet (e.g. during build). Fall back to env.
  }
  return DEFAULT_BRANDING;
}

export function brandCssVars(b: Branding): string {
  return `--brand-primary:${b.primary};--brand-primary-fg:${b.primaryFg};--brand-secondary:${b.secondary};--brand-soft:${b.soft};`;
}

export const SERVICE_BRANDS = [
  { code: "Go", name: "Go", description: "On-demand electric rides" },
  { code: "Share", name: "Share", description: "Same-route shared seats" },
  { code: "Commute", name: "Commute", description: "Scheduled recurring journeys" },
  { code: "Circle", name: "Circle", description: "Private groups" },
  { code: "Plus", name: "Plus", description: "Premium electric vehicles" },
  { code: "Access", name: "Access", description: "Accessible rides" },
  { code: "Business", name: "Business", description: "Employer travel" },
  { code: "Reserve", name: "Reserve", description: "Advance booking" },
] as const;

export const LAUNCH_CATEGORIES = ["Go", "Share", "Commute"] as const;

export const PAYMENT_METHODS = [
  { code: "wallet", label: "WeMove wallet" },
  { code: "card", label: "Debit / credit card" },
  { code: "transfer", label: "Bank transfer / virtual account" },
  { code: "ussd", label: "USSD" },
  { code: "contactless", label: "Contactless card" },
  { code: "employer", label: "Employer / group balance" },
] as const;

export const PILOT_STATE = process.env.PILOT_STATE || "Lagos";

export function adminAllowList(): string[] {
  return (process.env.ADMIN_USERNAMES || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function isAdminAllowListed(username: string, email?: string | null): boolean {
  const list = adminAllowList();
  if (list.length === 0) return false;
  const u = username.toLowerCase();
  const e = (email || "").toLowerCase();
  return list.includes(u) || (!!e && list.includes(e));
}

export function smartSosConfig() {
  const baseUrl = (process.env.SMART_SOS_BASE_URL || "").replace(/\/+$/, "");
  return {
    baseUrl,
    // Browser-reachable Smart SOS origin for direct clip uploads. Defaults to the API base URL.
    publicBaseUrl: (process.env.SMART_SOS_PUBLIC_URL || baseUrl).replace(/\/+$/, ""),
    apiKey: process.env.SMART_SOS_API_KEY || "",
    webhookSecret: process.env.SMART_SOS_WEBHOOK_SECRET || "",
    webhookPath: process.env.SMART_SOS_WEBHOOK_PATH || "/api/webhooks/smart-sos",
    appId: process.env.SMART_SOS_APP_ID || "wemove",
    appName: process.env.BRAND_NAME || "WeMove",
    callbackUrl:
      process.env.SMART_SOS_DEFAULT_CALLBACK_URL ||
      `${process.env.APP_URL || "http://localhost:3000"}/api/webhooks/smart-sos`,
    enabled: process.env.SMART_SOS_ENABLED === "true",
    mock: process.env.SMART_SOS_MOCK === "true",
    timeoutMs: Number(process.env.SMART_SOS_TIMEOUT_MS || 8000),
    postEndUploadWindowMinutes: Number(process.env.SMART_SOS_POST_END_UPLOAD_WINDOW_MINUTES || 15),
  };
}

export function paymentsConfig() {
  return {
    provider: (process.env.PAYMENTS_PROVIDER || "mock").toLowerCase(),
    paystackSecret: process.env.PAYSTACK_SECRET_KEY || "",
    paystackBase: process.env.PAYSTACK_BASE_URL || "https://api.paystack.co",
    flutterwaveSecret: process.env.FLUTTERWAVE_SECRET_KEY || "",
    flutterwaveHash: process.env.FLUTTERWAVE_WEBHOOK_HASH || "",
    flutterwaveBase: process.env.FLUTTERWAVE_BASE_URL || "https://api.flutterwave.com/v3",
    monnifyApiKey: process.env.MONNIFY_API_KEY || "",
    monnifySecretKey: process.env.MONNIFY_SECRET_KEY || "",
    monnifyContractCode: process.env.MONNIFY_CONTRACT_CODE || "",
    monnifyBase: (process.env.MONNIFY_BASE_URL || "https://api.monnify.com").replace(/\/+$/, ""),
  };
}

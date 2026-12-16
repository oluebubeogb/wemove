import { z } from "zod";
import { api, badRequest, clientIp, readJson } from "@/lib/api";
import { audit, requireRole } from "@/lib/auth";
import { DEFAULT_BRANDING, getBranding, type Branding } from "@/lib/config";
import { query } from "@/lib/db";

const rgb = z.string().regex(/^\d{1,3} \d{1,3} \d{1,3}$/, "Use three numbers 0-255 separated by spaces, e.g. 15 118 110").refine((v) => v.split(" ").every((n) => Number(n) >= 0 && Number(n) <= 255), "RGB values must be 0-255");

const schema = z.object({
  name: z.string().min(2).max(40),
  tagline: z.string().max(120),
  legalEntity: z.string().max(120),
  primary: rgb,
  primaryFg: rgb,
  secondary: rgb,
  soft: rgb,
  logoUrl: z.string().max(500).optional().default(""),
});

export const GET = api(async () => {
  await requireRole("admin");
  return { branding: await getBranding(), defaults: DEFAULT_BRANDING };
});

/** PUT /api/admin/branding - rebrand without code changes (stored in app_config). */
export const PUT = api(async (req) => {
  const admin = await requireRole("admin");
  const body = await readJson(req);
  const input = schema.parse(body);
  const branding: Branding = { ...input, logoUrl: input.logoUrl || "" };
  await query(
    `INSERT INTO app_config (key, value, updated_at, updated_by) VALUES ('branding', $1, now(), $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [JSON.stringify(branding), admin.id]
  );
  await audit(admin.id, "admin.branding_updated", "app_config", "branding", { name: branding.name }, clientIp(req));
  return { branding, message: "Branding saved. Reload to see the new brand." };
});

export const DELETE = api(async (req) => {
  const admin = await requireRole("admin");
  await query("DELETE FROM app_config WHERE key = 'branding'");
  await audit(admin.id, "admin.branding_reset", "app_config", "branding", {}, clientIp(req));
  return { branding: DEFAULT_BRANDING, message: "Branding reset to environment defaults" };
});

void badRequest;

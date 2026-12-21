import { z } from "zod";
import { api, badRequest, clientIp, readJson } from "@/lib/api";
import { audit, requireRole } from "@/lib/auth";
import { many, one, query } from "@/lib/db";

export const GET = api(async () => {
  await requireRole("admin");
  return { rules: await many("SELECT * FROM tax_rules ORDER BY jurisdiction, name") };
});

const basisEnum = z.enum(["percent_of_fare", "fixed_per_trip", "percent_of_service_fee"]);

const schema = z.object({
  jurisdiction: z.string().min(2).max(40),
  name: z.string().min(3).max(80),
  taxType: z.string().min(2).max(40),
  basis: basisEnum,
  rateBps: z.number().int().min(0).max(10000).default(0),
  fixedMinor: z.number().int().min(0).max(100_000_000).default(0),
  capMinor: z.number().int().min(0).max(100_000_000).nullable().optional(),
  collectionParty: z.string().max(120).optional(),
  filingCycle: z.string().max(30).optional(),
  policyVersion: z.number().int().min(1).max(1000).default(1),
});

/** POST /api/admin/tax-rules - add an effective-dated government tax / levy liability rule. */
export const POST = api(async (req) => {
  const admin = await requireRole("admin");
  const input = schema.parse(await readJson(req));
  if (input.basis !== "fixed_per_trip" && input.rateBps === 0) throw badRequest("Enter a rate above zero");
  if (input.basis === "fixed_per_trip" && input.fixedMinor === 0) throw badRequest("Enter a fixed amount above zero");
  const res = await query(
    `INSERT INTO tax_rules (jurisdiction, name, tax_type, basis, rate_bps, fixed_minor, cap_minor, collection_party, filing_cycle, policy_version)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [input.jurisdiction, input.name, input.taxType, input.basis, input.rateBps, input.fixedMinor, input.capMinor ?? null, input.collectionParty ?? null, input.filingCycle ?? "monthly", input.policyVersion]
  );
  await audit(admin.id, "admin.tax_rule_created", "tax_rule", res.rows[0].id, { name: input.name, jurisdiction: input.jurisdiction }, clientIp(req));
  return { rule: res.rows[0], message: "Tax rule added. Confirm statutory basis with advisers before activation." };
});

type TaxRuleRow = {
  id: string; jurisdiction: string; name: string; tax_type: string; basis: string; rate_bps: number;
  fixed_minor: number; cap_minor: number | null; collection_party: string | null; filing_cycle: string | null;
  active: boolean; policy_version: number;
};

const patchSchema = z.object({
  id: z.string().uuid(),
  active: z.boolean().optional(),
  jurisdiction: z.string().min(2).max(40).optional(),
  name: z.string().min(3).max(80).optional(),
  taxType: z.string().min(2).max(40).optional(),
  basis: basisEnum.optional(),
  rateBps: z.number().int().min(0).max(10000).optional(),
  fixedMinor: z.number().int().min(0).max(100_000_000).optional(),
  capMinor: z.number().int().min(0).max(100_000_000).nullable().optional(),
  collectionParty: z.string().max(120).nullable().optional(),
  filingCycle: z.string().max(30).optional(),
});

export const PATCH = api(async (req) => {
  const admin = await requireRole("admin");
  const input = patchSchema.parse(await readJson(req));
  const rule = await one<TaxRuleRow>("SELECT * FROM tax_rules WHERE id = $1", [input.id]);
  if (!rule) throw badRequest("Tax rule not found");

  const isEdit = ["jurisdiction", "name", "taxType", "basis", "rateBps", "fixedMinor", "capMinor", "collectionParty", "filingCycle"].some((k) => (input as Record<string, unknown>)[k] !== undefined);

  if (!isEdit) {
    await query("UPDATE tax_rules SET active = $2 WHERE id = $1", [input.id, input.active ?? rule.active]);
    await audit(admin.id, "admin.tax_rule_toggled", "tax_rule", input.id, { active: input.active }, clientIp(req));
    return { ok: true, message: input.active ? "Tax rule activated" : "Tax rule deactivated" };
  }

  const basis = input.basis ?? rule.basis;
  const rateBps = input.rateBps ?? rule.rate_bps;
  const fixedMinor = input.fixedMinor ?? rule.fixed_minor;
  if (basis !== "fixed_per_trip" && rateBps === 0) throw badRequest("Enter a rate above zero");
  if (basis === "fixed_per_trip" && fixedMinor === 0) throw badRequest("Enter a fixed amount above zero");
  const capMinor = input.capMinor !== undefined ? input.capMinor : rule.cap_minor;
  const active = input.active ?? rule.active;
  const res = await query(
    `UPDATE tax_rules SET jurisdiction = $2, name = $3, tax_type = $4, basis = $5, rate_bps = $6, fixed_minor = $7,
       cap_minor = $8, collection_party = $9, filing_cycle = $10, active = $11 WHERE id = $1 RETURNING *`,
    [
      input.id,
      input.jurisdiction ?? rule.jurisdiction,
      input.name ?? rule.name,
      input.taxType ?? rule.tax_type,
      basis,
      rateBps,
      fixedMinor,
      capMinor ?? null,
      input.collectionParty !== undefined ? input.collectionParty : rule.collection_party,
      input.filingCycle ?? rule.filing_cycle ?? "monthly",
      active,
    ]
  );
  await audit(admin.id, "admin.tax_rule_updated", "tax_rule", input.id, { name: res.rows[0].name, jurisdiction: res.rows[0].jurisdiction, rateBps, fixedMinor, active }, clientIp(req));
  return { rule: res.rows[0], message: "Tax rule updated" };
});

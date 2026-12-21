import { z } from "zod";
import { api, badRequest, clientIp, readJson } from "@/lib/api";
import { audit, requireRole } from "@/lib/auth";
import { many, query, withTransaction } from "@/lib/db";
import { Accounts, postTransaction } from "@/lib/ledger";

export const GET = api(async () => {
  await requireRole("admin");
  const programmes = await many("SELECT * FROM programmes ORDER BY created_at DESC");
  const reservations = await many(
    `SELECT br.*, u.username FROM budget_reservations br LEFT JOIN users u ON u.id = br.user_id ORDER BY br.created_at DESC LIMIT 50`
  );
  return { programmes, reservations };
});

const schema = z.object({
  name: z.string().min(3).max(100),
  type: z.enum(["passenger_subsidy", "driver_incentive"]),
  sponsor: z.string().min(2).max(120),
  jurisdiction: z.string().min(2).max(40).default("Lagos"),
  budgetMinor: z.number().int().min(10000).max(100_000_000_000),
  perRideMinor: z.number().int().min(100).max(10_000_000).default(50000),
  fundNow: z.boolean().default(true),
  notes: z.string().max(500).optional(),
});

/** POST /api/admin/programmes - create a government / sponsor programme and fund it (restricted funds). */
export const POST = api(async (req) => {
  const admin = await requireRole("admin");
  const input = schema.parse(await readJson(req));
  const programme = await withTransaction(async (tx) => {
    const res = await tx.query<{ id: string; name: string; jurisdiction: string }>(
      `INSERT INTO programmes (name, type, sponsor, jurisdiction, budget_minor, rules, active, ends_at)
       VALUES ($1,$2,$3,$4,$5,$6,TRUE, now() + interval '180 days') RETURNING *`,
      [input.name, input.type, input.sponsor, input.jurisdiction, input.budgetMinor, JSON.stringify({ per_ride_minor: input.perRideMinor, notes: input.notes ?? null })]
    );
    const p = res.rows[0];
    if (input.fundNow) {
      await postTransaction(tx, {
        idempotencyKey: `programme-funding:${p.id}:initial`,
        programmeId: p.id,
        memo: `Sponsor funding for ${p.name}`,
        entries: [
          { account: Accounts.providerClearing(), direction: "debit", amountMinor: input.budgetMinor, beneficiary: input.sponsor, memo: "Programme funding received" },
          { account: Accounts.programmeFunds(p.id, p.name, input.jurisdiction), direction: "credit", amountMinor: input.budgetMinor, beneficiary: input.sponsor, memo: "Restricted programme funds" },
        ],
      });
    }
    return p;
  });
  await audit(admin.id, "admin.programme_created", "programme", programme.id, { name: input.name, budgetMinor: input.budgetMinor }, clientIp(req));
  return { programme, message: "Programme created. Its funds are restricted and every reservation is atomic." };
});

const patchSchema = z.object({
  id: z.string().uuid(),
  active: z.boolean().optional(),
  topUpMinor: z.number().int().min(10000).max(100_000_000_000).optional(),
  name: z.string().min(3).max(100).optional(),
  sponsor: z.string().min(2).max(120).optional(),
  jurisdiction: z.string().min(2).max(40).optional(),
  perRideMinor: z.number().int().min(100).max(10_000_000).optional(),
  notes: z.string().max(500).nullable().optional(),
  endsAt: z.string().nullable().optional(),
});

/** PATCH /api/admin/programmes - edit programme details, activate/deactivate or add sponsor funding. */
export const PATCH = api(async (req) => {
  const admin = await requireRole("admin");
  const input = patchSchema.parse(await readJson(req));
  const rows = await many<{ id: string; name: string; sponsor: string; jurisdiction: string; budget_minor: string; rules: Record<string, unknown>; ends_at: string | null }>("SELECT * FROM programmes WHERE id = $1", [input.id]);
  const p = rows[0];
  if (!p) throw badRequest("Programme not found");
  let endsAt: string | null | undefined = undefined;
  if (input.endsAt !== undefined) {
    if (input.endsAt === null || input.endsAt === "") endsAt = null;
    else {
      const d = new Date(input.endsAt);
      if (Number.isNaN(d.getTime())) throw badRequest("Invalid end date");
      endsAt = d.toISOString();
    }
  }
  await withTransaction(async (tx) => {
    if (typeof input.active === "boolean") await tx.query("UPDATE programmes SET active = $2 WHERE id = $1", [input.id, input.active]);
    const edits = input.name !== undefined || input.sponsor !== undefined || input.jurisdiction !== undefined || input.perRideMinor !== undefined || input.notes !== undefined || endsAt !== undefined;
    if (edits) {
      const mergedRules = { ...(p.rules || {}) } as Record<string, unknown>;
      if (input.perRideMinor !== undefined) mergedRules.per_ride_minor = input.perRideMinor;
      if (input.notes !== undefined) mergedRules.notes = input.notes ?? null;
      await tx.query(
        `UPDATE programmes SET name = $2, sponsor = $3, jurisdiction = $4, rules = $5, ends_at = $6 WHERE id = $1`,
        [
          input.id,
          input.name ?? p.name,
          input.sponsor ?? p.sponsor,
          input.jurisdiction ?? p.jurisdiction,
          JSON.stringify(mergedRules),
          endsAt !== undefined ? endsAt : p.ends_at,
        ]
      );
    }
    if (input.topUpMinor) {
      await postTransaction(tx, {
        idempotencyKey: `programme-funding:${input.id}:${Date.now()}`,
        programmeId: input.id,
        memo: `Additional sponsor funding for ${p.name}`,
        entries: [
          { account: Accounts.providerClearing(), direction: "debit", amountMinor: input.topUpMinor, beneficiary: "sponsor", memo: "Programme funding received" },
          { account: Accounts.programmeFunds(p.id, p.name, p.jurisdiction), direction: "credit", amountMinor: input.topUpMinor, beneficiary: "sponsor", memo: "Restricted programme funds" },
        ],
      });
      await tx.query("UPDATE programmes SET budget_minor = budget_minor + $2 WHERE id = $1", [input.id, input.topUpMinor]);
    }
  });
  await audit(admin.id, "admin.programme_updated", "programme", input.id, { active: input.active, topUpMinor: input.topUpMinor, edited: input.name !== undefined }, clientIp(req));
  return { programme: await query("SELECT * FROM programmes WHERE id = $1", [input.id]).then((r) => r.rows[0]), message: "Programme updated" };
});

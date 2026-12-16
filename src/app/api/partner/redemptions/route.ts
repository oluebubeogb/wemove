import { z } from "zod";
import { api, badRequest, clientIp, conflict, forbidden, readJson } from "@/lib/api";
import { audit, requireRole } from "@/lib/auth";
import { many, one, withTransaction } from "@/lib/db";
import { Accounts, postTransaction } from "@/lib/ledger";

async function getPartner(userId: string, isAdmin: boolean) {
  const p = await one<{ id: string; name: string; type: string }>(
    isAdmin ? "SELECT id, name, type FROM partners WHERE active = TRUE ORDER BY created_at LIMIT 1" : "SELECT id, name, type FROM partners WHERE user_id = $1 AND active = TRUE",
    isAdmin ? [] : [userId]
  );
  if (!p) throw forbidden("No active partner account is linked to this login");
  return p;
}

export const GET = api(async () => {
  const user = await requireRole("partner");
  const isAdmin = user.roles.includes("admin");
  const partner = await getPartner(user.id, isAdmin);
  const redemptions = await many(
    `SELECT r.*, u.full_name AS driver_name, v.plate, p.name AS programme_name
     FROM redemptions r JOIN users u ON u.id = r.driver_user_id JOIN vehicles v ON v.id = r.vehicle_id
     LEFT JOIN programmes p ON p.id = r.programme_id
     WHERE ($1::boolean OR r.partner_id = $2) ORDER BY r.created_at DESC LIMIT 80`,
    [isAdmin, partner.id]
  );
  const programmes = await many("SELECT id, name, budget_minor, reserved_minor, spent_minor, active FROM programmes WHERE type = 'driver_incentive' ORDER BY created_at");
  return { partner, redemptions, programmes };
});

const schema = z.object({
  driverUsername: z.string().min(2).max(40),
  vehiclePlate: z.string().min(4).max(16),
  programmeId: z.string().uuid(),
  amountMinor: z.number().int().min(100).max(10_000_000),
  reference: z.string().min(4).max(80),
  service: z.string().max(80).optional(),
});

/** POST /api/partner/redemptions - confirm a charging/fuel redemption. Replays are refused. */
export const POST = api(async (req) => {
  const user = await requireRole("partner");
  const isAdmin = user.roles.includes("admin");
  const partner = await getPartner(user.id, isAdmin);
  const input = schema.parse(await readJson(req));

  const driver = await one<{ id: string; full_name: string }>("SELECT id, full_name FROM users WHERE lower(username) = $1 AND 'driver' = ANY(roles)", [input.driverUsername.toLowerCase()]);
  if (!driver) throw badRequest("Driver not found");
  const vehicle = await one<{ id: string; plate: string; is_ev: boolean; inspection_expires_at: string | null }>("SELECT id, plate, is_ev, inspection_expires_at FROM vehicles WHERE plate = $1", [input.vehiclePlate.toUpperCase()]);
  if (!vehicle) throw badRequest("Vehicle not found");
  if (!vehicle.is_ev) throw badRequest("Only EV charging is eligible");
  const assigned = await one(
    "SELECT 1 FROM fleet_assignments WHERE driver_user_id = $1 AND vehicle_id = $2 AND active = TRUE AND (to_date IS NULL OR to_date >= CURRENT_DATE) LIMIT 1",
    [driver.id, vehicle.id]
  );
  if (!assigned) throw badRequest("Vehicle is not currently assigned to this driver");
  const dup = await one("SELECT 1 FROM redemptions WHERE reference = $1", [input.reference]);
  if (dup) throw conflict("Duplicate redemption reference refused");

  const redemption = await withTransaction(async (tx) => {
    const prog = await tx.query<{ id: string; name: string; jurisdiction: string; type: string }>("SELECT id, name, jurisdiction, type FROM programmes WHERE id = $1 FOR UPDATE", [input.programmeId]);
    const p = prog.rows[0];
    if (!p || p.type !== "driver_incentive") throw badRequest("Choose an active driver incentive programme");
    const upd = await tx.query(
      "UPDATE programmes SET spent_minor = spent_minor + $2 WHERE id = $1 AND active = TRUE AND budget_minor - reserved_minor - spent_minor >= $2 RETURNING id",
      [p.id, input.amountMinor]
    );
    if (upd.rows.length === 0) throw badRequest("Programme budget is fully committed");
    await postTransaction(tx, {
      idempotencyKey: `redemption:${input.reference}`,
      externalRef: input.reference,
      programmeId: p.id,
      jurisdiction: p.jurisdiction,
      memo: `${partner.name} redemption for ${driver.full_name} (${vehicle.plate})`,
      entries: [
        { account: Accounts.programmeFunds(p.id, p.name, p.jurisdiction), direction: "debit", amountMinor: input.amountMinor, beneficiary: "driver", memo: `${input.service || "Charging"} support` },
        { account: Accounts.partnerPayable(partner.id), direction: "credit", amountMinor: input.amountMinor, beneficiary: partner.name, memo: `Redemption ${input.reference}` },
      ],
    });
    const res = await tx.query(
      "INSERT INTO redemptions (partner_id, driver_user_id, vehicle_id, programme_id, amount_minor, reference, status) VALUES ($1,$2,$3,$4,$5,$6,'confirmed') RETURNING *",
      [partner.id, driver.id, vehicle.id, p.id, input.amountMinor, input.reference]
    );
    return res.rows[0];
  });
  await audit(user.id, "partner.redemption_confirmed", "redemption", redemption.id, { reference: input.reference, amountMinor: input.amountMinor }, clientIp(req));
  return { redemption, message: "Redemption confirmed and posted to the programme ledger" };
});

const patchSchema = z.object({ id: z.string().uuid(), status: z.enum(["reconciled"]) });

export const PATCH = api(async (req) => {
  const user = await requireRole("partner");
  const isAdmin = user.roles.includes("admin");
  const partner = await getPartner(user.id, isAdmin);
  const input = patchSchema.parse(await readJson(req));
  const r = await one<{ id: string; partner_id: string }>("SELECT id, partner_id FROM redemptions WHERE id = $1", [input.id]);
  if (!r) throw badRequest("Redemption not found");
  if (r.partner_id !== partner.id && !isAdmin) throw forbidden();
  await withTransaction(async (tx) => {
    await tx.query("UPDATE redemptions SET status = 'reconciled' WHERE id = $1", [r.id]);
    const amount = (await tx.query<{ amount_minor: string; programme_id: string }>("SELECT amount_minor, programme_id FROM redemptions WHERE id = $1", [r.id])).rows[0];
    if (amount?.programme_id) {
      const p = (await tx.query<{ id: string; name: string; jurisdiction: string }>("SELECT id, name, jurisdiction FROM programmes WHERE id = $1", [amount.programme_id])).rows[0];
      if (p) {
        await postTransaction(tx, {
          idempotencyKey: `redemption-settle:${r.id}`,
          externalRef: r.id,
          programmeId: p.id,
          memo: "Partner redemption reconciled",
          entries: [
            { account: Accounts.partnerPayable(partner.id), direction: "debit", amountMinor: Number(amount.amount_minor), beneficiary: partner.name, memo: "Partner payable settled" },
            { account: Accounts.providerClearing(), direction: "credit", amountMinor: Number(amount.amount_minor), beneficiary: partner.name, memo: "Partner settlement" },
          ],
        });
      }
    }
  });
  await audit(user.id, "partner.redemption_reconciled", "redemption", r.id, {}, clientIp(req));
  return { ok: true, message: "Redemption reconciled and partner payable settled" };
});

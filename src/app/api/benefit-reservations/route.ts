import { z } from "zod";
import { api, badRequest, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { one, query, withTransaction } from "@/lib/db";
import { randomUUID } from "node:crypto";

const schema = z.object({
  programmeId: z.string().uuid(),
  bookingId: z.string().uuid().optional(),
  amountMinor: z.number().int().min(1),
  idempotencyKey: z.string().min(6).max(120).optional(),
});

/**
 * POST /api/benefit-reservations - atomically reserve programme budget.
 * Concurrent requests can never overspend the approved budget.
 */
export const POST = api(async (req) => {
  const user = await requireUser();
  const input = schema.parse(await readJson(req));
  const idem = input.idempotencyKey || `benefit-manual:${randomUUID()}`;

  const result = await withTransaction(async (tx) => {
    const existing = await tx.query("SELECT * FROM budget_reservations WHERE idempotency_key = $1", [idem]);
    if (existing.rows[0]) return { reservation: existing.rows[0], duplicate: true };
    const p = await tx.query<{ id: string; name: string; type: string; jurisdiction: string; budget_minor: string; reserved_minor: string; spent_minor: string; active: boolean; rules: Record<string, unknown>; ends_at: string | null }>(
      "SELECT * FROM programmes WHERE id = $1", [input.programmeId]
    );
    const prog = p.rows[0];
    if (!prog || !prog.active) throw badRequest("Programme is not active");
    if (prog.type !== "passenger_subsidy") throw badRequest("Only passenger subsidy programmes can be reserved for journeys");
    if (prog.ends_at && new Date(prog.ends_at).getTime() < Date.now()) throw badRequest("Programme has ended");
    const cap = Number((prog.rules as { per_ride_minor?: number }).per_ride_minor ?? input.amountMinor);
    const amount = Math.min(input.amountMinor, cap);
    const upd = await tx.query(
      `UPDATE programmes SET reserved_minor = reserved_minor + $2
       WHERE id = $1 AND active = TRUE AND budget_minor - reserved_minor - spent_minor >= $2
       RETURNING id, reserved_minor, spent_minor, budget_minor`,
      [prog.id, amount]
    );
    if (upd.rows.length === 0) throw badRequest("Programme budget is fully committed");
    const ins = await tx.query(
      `INSERT INTO budget_reservations (programme_id, user_id, booking_id, amount_minor, status, idempotency_key)
       VALUES ($1,$2,$3,$4,'reserved',$5) RETURNING *`,
      [prog.id, user.id, input.bookingId ?? null, amount, idem]
    );
    return { reservation: ins.rows[0], duplicate: false, programme: prog };
  });
  const reserved = await one<{ reserved_minor: string; spent_minor: string; budget_minor: string }>("SELECT reserved_minor, spent_minor, budget_minor FROM programmes WHERE id = $1", [input.programmeId]);
  await query("SELECT 1");
  return {
    reservation: result.reservation,
    duplicate: result.duplicate,
    budget: reserved ? { budgetMinor: Number(reserved.budget_minor), reservedMinor: Number(reserved.reserved_minor), spentMinor: Number(reserved.spent_minor), availableMinor: Number(reserved.budget_minor) - Number(reserved.reserved_minor) - Number(reserved.spent_minor) } : null,
  };
});

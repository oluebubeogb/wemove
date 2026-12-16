import { api } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getTripForUser } from "@/lib/trips";

type Ctx = { params: Promise<{ id: string }> };

export const GET = api<Ctx>(async (_req, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const data = await getTripForUser(id, user);
  return data;
});

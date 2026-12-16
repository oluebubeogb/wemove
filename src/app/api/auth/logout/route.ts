import { api } from "@/lib/api";
import { clearSessionCookie } from "@/lib/auth";

export const POST = api(async () => {
  await clearSessionCookie();
  return { ok: true };
});

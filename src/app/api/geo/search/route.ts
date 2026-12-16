import { api } from "@/lib/api";
import { searchPlaces } from "@/lib/address";

export const GET = api(async (req) => {
  const q = new URL(req.url).searchParams.get("q") || "";
  const results = await searchPlaces(q);
  return { results };
});

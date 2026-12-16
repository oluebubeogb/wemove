import { z } from "zod";
import { api, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { searchPlaces, snapAddressWithReplicate } from "@/lib/address";

const schema = z.object({ text: z.string().min(3).max(400) });

/** AI address snap / import: normalise messy landmarks, then geocode. */
export const POST = api(async (req) => {
  await requireUser();
  const { text } = schema.parse(await readJson(req));
  const snapped = await snapAddressWithReplicate(text);
  const queryText = snapped?.suggestion || text;
  const results = await searchPlaces(queryText);
  return { original: text, suggestion: snapped?.suggestion || null, source: snapped?.source || "none", results };
});

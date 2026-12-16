import { api, readJson } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { previewQuote, validateBookingInput, type BookingInput } from "@/lib/bookings";

/** POST /api/quotes - preview a fare with full breakdown, Carbon Credits and programme eligibility. */
export const POST = api(async (req) => {
  const user = await requireUser();
  const body = (await readJson(req)) as unknown as BookingInput;
  const input: BookingInput = {
    ...body,
    partySize: Number(body.partySize || 1),
    category: String(body.category || "Go"),
    paymentMethod: body.paymentMethod || "wallet",
  };
  validateBookingInput(input);
  const quote = await previewQuote(user, input);
  return { quote };
});

export const CURRENCY = process.env.PILOT_CURRENCY || "NGN";

/** All amounts are stored as integer minor units (kobo for NGN). */
export function formatMoney(minor: number | bigint | string, currency = CURRENCY): string {
  const value = Number(minor) / 100;
  try {
    return new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency,
      maximumFractionDigits: value % 1 === 0 ? 0 : 2,
      minimumFractionDigits: 0,
    }).format(value);
  } catch {
    return `${currency} ${value.toLocaleString("en-NG")}`;
  }
}

export function formatNaira(minor: number | bigint | string): string {
  return formatMoney(minor, "NGN");
}

export function toMinor(naira: number): number {
  return Math.round(naira * 100);
}

export function bps(amount: number, rateBps: number): number {
  return Math.round((amount * rateBps) / 10_000);
}

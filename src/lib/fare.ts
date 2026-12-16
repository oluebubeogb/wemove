import { bps, CURRENCY } from "./money";

export type FarePolicy = {
  version: number;
  jurisdiction: string;
  currency: string;
  base_fare_minor: number;
  per_km_minor: number;
  per_min_minor: number;
  reservation_fee_minor: number;
  waiting_per_min_minor: number;
  demand_adjustment_bps: number;
  fuel_adjustment_bps: number;
  adjustment_cap_bps: number;
  category_multipliers: Record<string, number>;
  platform_share_bps: number;
  min_driver_payout_minor: number;
  shared_discount_bps: number;
};

export type TaxRule = {
  id?: string;
  jurisdiction: string;
  name: string;
  tax_type: string;
  basis: "percent_of_fare" | "fixed_per_trip" | "percent_of_service_fee";
  rate_bps: number;
  fixed_minor: number;
  cap_minor: number | null;
};

export type CarbonRule = {
  version: number;
  percent_bps: number;
  max_per_ride_minor: number;
  max_per_user_daily_minor: number;
  eligible_categories: string[];
  eligible_corridors: string[];
};

export type FareInput = {
  category: string;
  distanceKm: number;
  durationMin: number;
  partySize?: number;
  waitingMin?: number;
  pooled?: boolean;
  paymentMethod?: string;
  corridorCode?: string | null;
  carbon?: {
    rule: CarbonRule | null;
    balanceMinor: number;
    usedTodayMinor: number;
  };
  /** Programme benefit requested by a reservation (already reserved). */
  benefitMinor?: number;
};

export type FareLine = {
  key: string;
  label: string;
  amountMinor: number;
  kind: "charge" | "discount" | "tax" | "credit" | "total";
  note?: string;
};

export type TaxLine = { name: string; taxType: string; amountMinor: number };

export type FareBreakdown = {
  currency: string;
  farePolicyVersion: number;
  taxPolicyVersion: number;
  lines: FareLine[];
  baseMinor: number;
  rideMinor: number;
  adjustmentsMinor: number;
  reservationMinor: number;
  waitingMinor: number;
  sharedDiscountMinor: number;
  taxes: TaxLine[];
  taxesMinor: number;
  totalMinor: number;
  benefitMinor: number;
  carbonEligibleMinor: number;
  carbonAppliedMinor: number;
  payableMinor: number;
  driverGrossMinor: number;
  platformRevenueMinor: number;
  /** True when shared price still gives the passenger a visible saving. */
  sharedSavingMinor: number;
  settlement: {
    driverGrossMinor: number;
    platformRevenueMinor: number;
    taxesMinor: number;
    carbonAppliedMinor: number;
    benefitMinor: number;
    cashMinor: number;
  };
};

export function calculateFare(policy: FarePolicy, taxRules: TaxRule[], input: FareInput): FareBreakdown {
  const currency = policy.currency || CURRENCY;
  const distanceKm = Math.max(0, input.distanceKm);
  const durationMin = Math.max(0, input.durationMin);
  const waitingMin = Math.max(0, input.waitingMin ?? 0);

  const base = Math.round(policy.base_fare_minor + distanceKm * policy.per_km_minor + durationMin * policy.per_min_minor);
  const multiplier = Number(policy.category_multipliers?.[input.category] ?? 1);
  const categoryFare = Math.round(base * multiplier);

  const rawAdjBps = policy.demand_adjustment_bps + policy.fuel_adjustment_bps;
  const adjBps = Math.max(-policy.adjustment_cap_bps, Math.min(policy.adjustment_cap_bps, rawAdjBps));
  const adjustmentsMinor = bps(categoryFare, adjBps);
  const rideMinor = Math.max(0, categoryFare + adjustmentsMinor);

  const reservationMinor = policy.reservation_fee_minor;
  const waitingMinor = Math.round(waitingMin * policy.waiting_per_min_minor);

  const sharedDiscountMinor = input.pooled ? bps(rideMinor, policy.shared_discount_bps) : 0;
  const discountedRide = Math.max(0, rideMinor - sharedDiscountMinor);
  const taxableBase = discountedRide + reservationMinor + waitingMinor;

  const serviceFeeBase = bps(discountedRide, policy.platform_share_bps) + reservationMinor;

  const taxes: TaxLine[] = [];
  for (const rule of taxRules) {
    let amount = 0;
    if (rule.basis === "percent_of_fare") amount = bps(taxableBase, rule.rate_bps);
    else if (rule.basis === "fixed_per_trip") amount = rule.fixed_minor;
    else if (rule.basis === "percent_of_service_fee") amount = bps(serviceFeeBase, rule.rate_bps);
    if (rule.cap_minor != null && rule.cap_minor >= 0) amount = Math.min(amount, rule.cap_minor);
    amount = Math.max(0, Math.round(amount));
    if (amount > 0) taxes.push({ name: rule.name, taxType: rule.tax_type, amountMinor: amount });
  }
  const taxesMinor = taxes.reduce((s, t) => s + t.amountMinor, 0);

  const totalMinor = taxableBase + taxesMinor;
  const benefitMinor = Math.min(Math.max(0, Math.round(input.benefitMinor ?? 0)), totalMinor);

  // Carbon Credits: restricted, admin-configurable, applied at booking time.
  let carbonEligibleMinor = 0;
  const c = input.carbon;
  if (c?.rule && c.rule.percent_bps > 0 && totalMinor > 0) {
    const catOk = c.rule.eligible_categories.length === 0 || c.rule.eligible_categories.includes(input.category);
    const corridorOk =
      c.rule.eligible_corridors.length === 0 ||
      (!!input.corridorCode && c.rule.eligible_corridors.includes(input.corridorCode));
    if (catOk && corridorOk) {
      const remainingDaily = Math.max(0, c.rule.max_per_user_daily_minor - Math.max(0, c.usedTodayMinor));
      carbonEligibleMinor = Math.max(
        0,
        Math.min(
          bps(totalMinor, c.rule.percent_bps),
          c.rule.max_per_ride_minor,
          remainingDaily,
          Math.max(0, Math.round(c.balanceMinor))
        )
      );
    }
  }
  const afterBenefit = totalMinor - benefitMinor;
  const carbonAppliedMinor = Math.min(carbonEligibleMinor, afterBenefit);
  const payableMinor = totalMinor - benefitMinor - carbonAppliedMinor;

  // Driver / platform split on the discounted ride value.
  let platformShare = bps(discountedRide, policy.platform_share_bps);
  let driverGross = discountedRide - platformShare + waitingMinor;
  if (driverGross < policy.min_driver_payout_minor) {
    driverGross = Math.min(discountedRide + waitingMinor, policy.min_driver_payout_minor);
    platformShare = discountedRide + waitingMinor - driverGross;
  }
  const platformRevenueMinor = platformShare + reservationMinor;

  const lines: FareLine[] = [
    { key: "base", label: `Base fare + distance (${distanceKm.toFixed(1)} km) + time (${durationMin} min)`, amountMinor: base, kind: "charge" },
  ];
  if (categoryFare !== base) {
    lines.push({ key: "category", label: `${input.category} category`, amountMinor: categoryFare - base, kind: "charge" });
  }
  if (adjustmentsMinor !== 0) {
    lines.push({
      key: "adjustment",
      label: `Approved demand / energy adjustment (${(adjBps / 100).toFixed(2)}%, capped)`,
      amountMinor: adjustmentsMinor,
      kind: "charge",
    });
  }
  if (reservationMinor > 0) lines.push({ key: "reservation", label: "Reservation fee", amountMinor: reservationMinor, kind: "charge" });
  if (waitingMinor > 0) lines.push({ key: "waiting", label: `Waiting (${waitingMin} min)`, amountMinor: waitingMinor, kind: "charge" });
  if (sharedDiscountMinor > 0) {
    lines.push({ key: "shared_discount", label: "Shared-ride discount", amountMinor: -sharedDiscountMinor, kind: "discount" });
  }
  for (const t of taxes) {
    lines.push({ key: `tax_${t.taxType}`, label: `${t.name} (government levy)`, amountMinor: t.amountMinor, kind: "tax" });
  }
  lines.push({ key: "total", label: "Total fare", amountMinor: totalMinor, kind: "total" });
  if (benefitMinor > 0) lines.push({ key: "benefit", label: "Government / programme benefit", amountMinor: -benefitMinor, kind: "discount" });
  if (carbonEligibleMinor > 0) {
    lines.push({
      key: "carbon_available",
      label: "Carbon Credits available for this ride",
      amountMinor: carbonEligibleMinor,
      kind: "credit",
    });
  }
  if (carbonAppliedMinor > 0) lines.push({ key: "carbon_applied", label: "Carbon Credits applied", amountMinor: -carbonAppliedMinor, kind: "credit" });
  lines.push({ key: "payable", label: "Payable now", amountMinor: payableMinor, kind: "total" });

  return {
    currency,
    farePolicyVersion: policy.version,
    taxPolicyVersion: taxRules[0]?.id ? 1 : 1,
    lines,
    baseMinor: base,
    rideMinor,
    adjustmentsMinor,
    reservationMinor,
    waitingMinor,
    sharedDiscountMinor,
    taxes,
    taxesMinor,
    totalMinor,
    benefitMinor,
    carbonEligibleMinor,
    carbonAppliedMinor,
    payableMinor,
    driverGrossMinor: driverGross,
    platformRevenueMinor,
    sharedSavingMinor: sharedDiscountMinor,
    settlement: {
      driverGrossMinor: driverGross,
      platformRevenueMinor,
      taxesMinor,
      carbonAppliedMinor,
      benefitMinor,
      cashMinor: payableMinor,
    },
  };
}

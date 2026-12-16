export const TRIP_STATES = [
  "draft",
  "quoted",
  "payment_authorised",
  "searching",
  "assigned",
  "driver_arriving",
  "arrived",
  "boarding_verified",
  "in_progress",
  "completed",
  "settled",
] as const;

export type TripState = (typeof TRIP_STATES)[number];

export const ALTERNATE_STATES = [
  "cancelled",
  "no_driver",
  "payment_failed",
  "expired",
  "driver_cancelled",
  "vehicle_failure",
  "safety_hold",
] as const;

export type AlternateState = (typeof ALTERNATE_STATES)[number];

export const ALL_STATES = [...TRIP_STATES, ...ALTERNATE_STATES] as const;
export type AnyTripState = (typeof ALL_STATES)[number];

const TRANSITIONS: Record<string, string[]> = {
  draft: ["quoted", "cancelled", "expired"],
  quoted: ["payment_authorised", "cancelled", "expired", "payment_failed"],
  payment_authorised: ["searching", "cancelled", "no_driver", "payment_failed"],
  searching: ["assigned", "cancelled", "no_driver", "expired"],
  assigned: ["driver_arriving", "cancelled", "driver_cancelled", "vehicle_failure", "safety_hold"],
  driver_arriving: ["arrived", "cancelled", "driver_cancelled", "vehicle_failure", "safety_hold"],
  arrived: ["boarding_verified", "cancelled", "driver_cancelled", "vehicle_failure", "safety_hold"],
  boarding_verified: ["in_progress", "cancelled", "vehicle_failure", "safety_hold"],
  in_progress: ["completed", "vehicle_failure", "safety_hold"],
  completed: ["settled"],
  settled: [],
  cancelled: [],
  no_driver: [],
  payment_failed: [],
  expired: [],
  driver_cancelled: [],
  vehicle_failure: [],
  safety_hold: ["in_progress", "completed", "cancelled"],
};

export function canTransition(from: string, to: string): boolean {
  return (TRANSITIONS[from] || []).includes(to);
}

export function assertTransition(from: string, to: string) {
  if (!canTransition(from, to)) {
    throw new Error(`Invalid trip state transition: ${from} -> ${to}`);
  }
}

export const STATE_LABELS: Record<string, string> = {
  draft: "Draft",
  quoted: "Quoted",
  payment_authorised: "Payment authorised",
  searching: "Finding a driver",
  assigned: "Driver assigned",
  driver_arriving: "Driver on the way",
  arrived: "Driver arrived",
  boarding_verified: "Boarding verified",
  in_progress: "Trip in progress",
  completed: "Completed",
  settled: "Settled",
  cancelled: "Cancelled",
  no_driver: "No driver found",
  payment_failed: "Payment failed",
  expired: "Expired",
  driver_cancelled: "Driver cancelled",
  vehicle_failure: "Vehicle failure",
  safety_hold: "Safety hold",
};

export function stateLabel(state: string): string {
  return STATE_LABELS[state] || state;
}

export const ACTIVE_TRIP_STATES = [
  "searching",
  "assigned",
  "driver_arriving",
  "arrived",
  "boarding_verified",
  "in_progress",
];

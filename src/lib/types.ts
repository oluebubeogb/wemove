import type { FareBreakdown } from "./fare";
import type { LatLng, Point } from "./geo";

export type PlaceInput = LatLng & { label?: string; address?: string };

export type QuoteRow = {
  id: string;
  user_id: string | null;
  category: string;
  origin: PlaceInput;
  destination: PlaceInput;
  distance_km: string | number;
  duration_min: number;
  party_size: number;
  departure_at: string;
  corridor_id: string | null;
  corridor_code: string | null;
  jurisdiction: string;
  geofence_version: number;
  fare_policy_version: number;
  tax_policy_version: number;
  breakdown: FareBreakdown;
  total_minor: number;
  carbon_applied_minor: number;
  payable_minor: number;
  payment_method: string;
  women_connect: boolean;
  pool_preference: Record<string, unknown>;
  expires_at: string;
  created_at: string;
};

export type BookingRow = {
  id: string;
  ref: string;
  sponsor_user_id: string;
  traveller_user_id: string | null;
  guest_name: string | null;
  guest_phone: string | null;
  is_guest: boolean;
  guest_verified_at: string | null;
  guest_photo_url: string | null;
  guest_access_token: string | null;
  category: string;
  quote_id: string | null;
  trip_id: string | null;
  group_id: string | null;
  status: string;
  seats: number;
  origin: PlaceInput;
  destination: PlaceInput;
  departure_at: string;
  payment_method: string;
  payment_ref: string | null;
  total_minor: number;
  carbon_applied_minor: number;
  payable_minor: number;
  women_connect: boolean;
  pool_consent: Record<string, unknown>;
  boarding_pin: string;
  boarding_qr_secret: string;
  pickup_walk_m: number | null;
  fare_breakdown: FareBreakdown;
  notes: string | null;
  cancelled_reason: string | null;
  created_at: string;
  updated_at: string;
};

export type TripRow = {
  id: string;
  ref: string;
  driver_user_id: string | null;
  vehicle_id: string | null;
  category: string;
  status: string;
  corridor_id: string | null;
  corridor_code: string | null;
  jurisdiction: string;
  geofence_version: number;
  fare_policy_version: number;
  tax_policy_version: number;
  seats_total: number;
  seats_used: number;
  manifest: TripStop[];
  route_path: Point[];
  distance_km: string | number;
  duration_min: number;
  actual_distance_km: string | number | null;
  actual_duration_min: number | null;
  scheduled_departure_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  settled_at: string | null;
  created_at: string;
  updated_at: string;
};

export type TripStop = {
  bookingId: string;
  type: "pickup" | "dropoff";
  lat: number;
  lng: number;
  label?: string;
  partySize: number;
  status: "pending" | "arrived" | "done" | "skipped";
  seq: number;
};

export type VehicleRow = {
  id: string;
  owner_user_id: string;
  ownership_type: "individual" | "investor" | "cooperative";
  cooperative_name: string | null;
  make: string;
  model: string;
  year: number | null;
  colour: string;
  plate: string;
  vin: string | null;
  capacity: number;
  is_ev: boolean;
  energy_type: string;
  public_identifier: string;
  status: string;
  inspection_expires_at: string | null;
  created_at: string;
};

export type DriverProfileRow = {
  id: string;
  user_id: string;
  licence_number: string | null;
  licence_expiry: string | null;
  status: "pending" | "approved" | "suspended" | "rejected";
  guarantor_name: string | null;
  guarantor_phone: string | null;
  guarantor_consented: boolean;
  orientation_completed: boolean;
  rating: string | number;
  completed_trips: number;
};

export type ProgrammeRow = {
  id: string;
  name: string;
  type: "passenger_subsidy" | "driver_incentive";
  sponsor: string;
  jurisdiction: string;
  budget_minor: string | number;
  reserved_minor: string | number;
  spent_minor: string | number;
  rules: Record<string, unknown>;
  active: boolean;
  starts_at: string;
  ends_at: string | null;
};

export type SafetyIncidentRow = {
  id: string;
  trip_id: string | null;
  user_id: string;
  role: "passenger" | "driver";
  smart_sos_session_id: string | null;
  external_ref: string | null;
  status: string;
  started_at: string;
  ended_at: string | null;
  ended_by: string | null;
  last_location: { lat: number; lng: number; accuracy?: number; ts?: string } | null;
  livekit_room: string | null;
  smart_sos_upload_token?: string | null;
  smart_sos_upload_expires_at?: string | null;
  recording_file?: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
};

export type PoolConsent = {
  accepted: boolean;
  maxExtraStops?: number;
  maxAddedMinutes?: number;
  acceptedAt?: string;
};

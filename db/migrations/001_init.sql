-- WeMove initial schema
-- PostgreSQL 14+ (PostGIS optional; geofence point-in-polygon is also done in the app layer)

DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS postgis;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'PostGIS extension not available, continuing without it: %', SQLERRM;
END $$;

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================
-- Identity & access
-- ============================================================
CREATE TABLE users (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username        TEXT NOT NULL UNIQUE,
  email           TEXT UNIQUE,
  phone           TEXT,
  password_hash   TEXT,
  google_id       TEXT UNIQUE,
  full_name       TEXT NOT NULL,
  gender          TEXT,
  roles           TEXT[] NOT NULL DEFAULT ARRAY['passenger'],
  phone_verified  BOOLEAN NOT NULL DEFAULT FALSE,
  email_verified  BOOLEAN NOT NULL DEFAULT FALSE,
  preferred_language TEXT NOT NULL DEFAULT 'en',
  women_connect   BOOLEAN NOT NULL DEFAULT FALSE,
  accessibility_needs TEXT,
  emergency_contacts JSONB NOT NULL DEFAULT '[]',
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX users_roles_idx ON users USING GIN (roles);

CREATE TABLE custom_roles (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL UNIQUE,
  description TEXT,
  permissions TEXT[] NOT NULL DEFAULT '{}',
  created_by  UUID REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE otp_codes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     TEXT NOT NULL DEFAULT 'phone',
  code_hash   TEXT NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE consent_records (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  version    TEXT NOT NULL,
  granted    BOOLEAN NOT NULL DEFAULT TRUE,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, type, version)
);

CREATE TABLE saved_places (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label      TEXT NOT NULL,
  address    TEXT NOT NULL,
  lat        DOUBLE PRECISION NOT NULL,
  lng        DOUBLE PRECISION NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- Driver, fleet & EV registry
-- ============================================================
CREATE TABLE driver_profiles (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  licence_number      TEXT,
  licence_expiry      DATE,
  status              TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','suspended','rejected')),
  guarantor_name      TEXT,
  guarantor_phone     TEXT,
  guarantor_consented BOOLEAN NOT NULL DEFAULT FALSE,
  orientation_completed BOOLEAN NOT NULL DEFAULT FALSE,
  rating              NUMERIC(3,2) NOT NULL DEFAULT 5.00,
  completed_trips     INTEGER NOT NULL DEFAULT 0,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER driver_profiles_updated_at BEFORE UPDATE ON driver_profiles FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE vehicles (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id      UUID NOT NULL REFERENCES users(id),
  ownership_type     TEXT NOT NULL DEFAULT 'individual' CHECK (ownership_type IN ('individual','investor','cooperative')),
  cooperative_name   TEXT,
  make               TEXT NOT NULL,
  model              TEXT NOT NULL,
  year               INTEGER,
  colour             TEXT NOT NULL,
  plate              TEXT NOT NULL UNIQUE,
  vin                TEXT,
  capacity           INTEGER NOT NULL DEFAULT 4 CHECK (capacity BETWEEN 1 AND 8),
  is_ev              BOOLEAN NOT NULL DEFAULT TRUE,
  energy_type        TEXT NOT NULL DEFAULT 'electric' CHECK (energy_type IN ('electric')),
  public_identifier  TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','retired','stolen')),
  inspection_expires_at DATE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER vehicles_updated_at BEFORE UPDATE ON vehicles FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE inspections (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id   UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  centre       TEXT NOT NULL,
  passed       BOOLEAN NOT NULL,
  notes        TEXT,
  evidence_url TEXT,
  inspected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  created_by   UUID REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE fleet_assignments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id      UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  driver_user_id  UUID NOT NULL REFERENCES users(id),
  assigned_by     UUID REFERENCES users(id),
  from_date       DATE NOT NULL DEFAULT CURRENT_DATE,
  to_date         DATE,
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE driver_availability (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  corridor_id  UUID,
  lat          DOUBLE PRECISION,
  lng          DOUBLE PRECISION,
  heading      DOUBLE PRECISION,
  available    BOOLEAN NOT NULL DEFAULT FALSE,
  radius_km    NUMERIC(6,2) NOT NULL DEFAULT 15,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- Corridors, geofences & state policy packs
-- ============================================================
CREATE TABLE corridors (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  state       TEXT NOT NULL,
  description TEXT,
  path        JSONB NOT NULL DEFAULT '[]',   -- array of [lng, lat] road-aligned points
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE geofences (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name           TEXT NOT NULL,
  class          TEXT NOT NULL CHECK (class IN ('state','service_area','pickup_zone','dropoff_zone','restricted','safety_sensitive','incentive','availability')),
  jurisdiction   TEXT NOT NULL DEFAULT 'Lagos',
  polygon        JSONB NOT NULL,             -- array of [lng, lat]
  version        INTEGER NOT NULL DEFAULT 1,
  active         BOOLEAN NOT NULL DEFAULT TRUE,
  rules          JSONB NOT NULL DEFAULT '{}',
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE state_policy_packs (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  state                TEXT NOT NULL,
  version              INTEGER NOT NULL DEFAULT 1,
  active               BOOLEAN NOT NULL DEFAULT TRUE,
  ev_only              BOOLEAN NOT NULL DEFAULT TRUE,
  licence_requirements JSONB NOT NULL DEFAULT '{}',
  permitted_geofence_names JSONB NOT NULL DEFAULT '[]',
  notes                TEXT,
  effective_from       TIMESTAMPTZ NOT NULL DEFAULT now(),
  effective_to         TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (state, version)
);

-- ============================================================
-- Pricing, fares, taxes & Carbon Credits
-- ============================================================
CREATE TABLE fare_policies (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version               INTEGER NOT NULL,
  name                  TEXT NOT NULL,
  jurisdiction          TEXT NOT NULL DEFAULT 'Lagos',
  currency              TEXT NOT NULL DEFAULT 'NGN',
  base_fare_minor       INTEGER NOT NULL,
  per_km_minor          INTEGER NOT NULL,
  per_min_minor         INTEGER NOT NULL,
  reservation_fee_minor INTEGER NOT NULL DEFAULT 0,
  waiting_per_min_minor INTEGER NOT NULL DEFAULT 0,
  demand_adjustment_bps INTEGER NOT NULL DEFAULT 0,
  fuel_adjustment_bps   INTEGER NOT NULL DEFAULT 0,
  adjustment_cap_bps    INTEGER NOT NULL DEFAULT 2500,
  category_multipliers  JSONB NOT NULL DEFAULT '{"Go":1,"Share":1,"Commute":1}',
  platform_share_bps    INTEGER NOT NULL DEFAULT 1500,
  min_driver_payout_minor INTEGER NOT NULL DEFAULT 0,
  shared_discount_bps   INTEGER NOT NULL DEFAULT 2000,
  cancellation_rules    JSONB NOT NULL DEFAULT '{}',
  active                BOOLEAN NOT NULL DEFAULT TRUE,
  effective_from        TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (version)
);

CREATE TABLE tax_rules (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  jurisdiction     TEXT NOT NULL,
  name             TEXT NOT NULL,
  tax_type         TEXT NOT NULL,
  basis            TEXT NOT NULL CHECK (basis IN ('percent_of_fare','fixed_per_trip','percent_of_service_fee')),
  rate_bps         INTEGER NOT NULL DEFAULT 0,
  fixed_minor      INTEGER NOT NULL DEFAULT 0,
  cap_minor        INTEGER,
  collection_party TEXT,
  filing_cycle     TEXT DEFAULT 'monthly',
  beneficiary_account TEXT,
  active           BOOLEAN NOT NULL DEFAULT TRUE,
  effective_from   TIMESTAMPTZ NOT NULL DEFAULT now(),
  policy_version   INTEGER NOT NULL DEFAULT 1,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE carbon_rules (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version                   INTEGER NOT NULL,
  active                    BOOLEAN NOT NULL DEFAULT TRUE,
  percent_bps               INTEGER NOT NULL DEFAULT 1000,
  max_per_ride_minor        INTEGER NOT NULL DEFAULT 50000,
  max_per_user_daily_minor  INTEGER NOT NULL DEFAULT 100000,
  eligible_categories       TEXT[] NOT NULL DEFAULT ARRAY['Go','Share','Commute'],
  eligible_corridors        TEXT[] NOT NULL DEFAULT '{}',
  effective_from            TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (version)
);

CREATE TABLE carbon_balances (
  user_id       UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  balance_minor BIGINT NOT NULL DEFAULT 0 CHECK (balance_minor >= 0),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE carbon_ledger (
  id          BIGSERIAL PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delta_minor BIGINT NOT NULL,
  reason      TEXT NOT NULL,
  trip_id     UUID,
  reference   TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX carbon_ledger_user_idx ON carbon_ledger (user_id, created_at);

-- ============================================================
-- Booking, trips & manifests
-- ============================================================
CREATE TABLE quotes (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               UUID REFERENCES users(id) ON DELETE SET NULL,
  category              TEXT NOT NULL CHECK (category IN ('Go','Share','Commute','Circle','Plus','Access','Business','Reserve')),
  origin                JSONB NOT NULL,
  destination           JSONB NOT NULL,
  distance_km           NUMERIC(8,2) NOT NULL,
  duration_min          INTEGER NOT NULL,
  party_size            INTEGER NOT NULL DEFAULT 1,
  departure_at          TIMESTAMPTZ NOT NULL,
  corridor_id           UUID REFERENCES corridors(id),
  corridor_code         TEXT,
  jurisdiction          TEXT NOT NULL DEFAULT 'Lagos',
  geofence_version      INTEGER NOT NULL DEFAULT 1,
  fare_policy_version   INTEGER NOT NULL,
  tax_policy_version    INTEGER NOT NULL DEFAULT 1,
  breakdown             JSONB NOT NULL,
  total_minor           INTEGER NOT NULL,
  carbon_applied_minor  INTEGER NOT NULL DEFAULT 0,
  payable_minor         INTEGER NOT NULL,
  payment_method        TEXT NOT NULL DEFAULT 'wallet',
  women_connect         BOOLEAN NOT NULL DEFAULT FALSE,
  pool_preference       JSONB NOT NULL DEFAULT '{}',
  expires_at            TIMESTAMPTZ NOT NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE trips (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ref                   TEXT NOT NULL UNIQUE,
  driver_user_id        UUID REFERENCES users(id),
  vehicle_id            UUID REFERENCES vehicles(id),
  category              TEXT NOT NULL DEFAULT 'Go',
  status                TEXT NOT NULL DEFAULT 'searching',
  corridor_id           UUID REFERENCES corridors(id),
  corridor_code         TEXT,
  jurisdiction          TEXT NOT NULL DEFAULT 'Lagos',
  geofence_version      INTEGER NOT NULL DEFAULT 1,
  fare_policy_version   INTEGER NOT NULL DEFAULT 1,
  tax_policy_version    INTEGER NOT NULL DEFAULT 1,
  seats_total           INTEGER NOT NULL DEFAULT 4,
  seats_used            INTEGER NOT NULL DEFAULT 0,
  manifest              JSONB NOT NULL DEFAULT '[]',
  route_path            JSONB NOT NULL DEFAULT '[]',
  distance_km           NUMERIC(8,2) NOT NULL DEFAULT 0,
  duration_min          INTEGER NOT NULL DEFAULT 0,
  actual_distance_km    NUMERIC(8,2),
  actual_duration_min   INTEGER,
  scheduled_departure_at TIMESTAMPTZ,
  started_at            TIMESTAMPTZ,
  completed_at          TIMESTAMPTZ,
  settled_at            TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER trips_updated_at BEFORE UPDATE ON trips FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX trips_status_idx ON trips (status);
CREATE INDEX trips_driver_idx ON trips (driver_user_id, status);

CREATE TABLE bookings (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ref                TEXT NOT NULL UNIQUE,
  sponsor_user_id    UUID NOT NULL REFERENCES users(id),
  traveller_user_id  UUID REFERENCES users(id),
  guest_name         TEXT,
  guest_phone        TEXT,
  is_guest           BOOLEAN NOT NULL DEFAULT FALSE,
  guest_verified_at  TIMESTAMPTZ,
  guest_photo_url    TEXT,
  guest_access_token TEXT,
  category           TEXT NOT NULL DEFAULT 'Go',
  quote_id           UUID REFERENCES quotes(id),
  trip_id            UUID REFERENCES trips(id),
  group_id           UUID,
  status             TEXT NOT NULL DEFAULT 'quoted'
    CHECK (status IN ('draft','quoted','payment_authorised','searching','assigned','driver_arriving','arrived','boarding_verified','in_progress','completed','settled','cancelled','no_driver','payment_failed','expired')),
  seats              INTEGER NOT NULL DEFAULT 1,
  origin             JSONB NOT NULL,
  destination        JSONB NOT NULL,
  departure_at       TIMESTAMPTZ NOT NULL,
  payment_method     TEXT NOT NULL DEFAULT 'wallet',
  payment_ref        TEXT,
  total_minor        INTEGER NOT NULL,
  carbon_applied_minor INTEGER NOT NULL DEFAULT 0,
  payable_minor      INTEGER NOT NULL,
  women_connect      BOOLEAN NOT NULL DEFAULT FALSE,
  pool_consent       JSONB NOT NULL DEFAULT '{}',
  boarding_pin       TEXT NOT NULL,
  boarding_qr_secret TEXT NOT NULL,
  pickup_walk_m      INTEGER,
  fare_breakdown     JSONB NOT NULL DEFAULT '{}',
  notes              TEXT,
  cancelled_reason   TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER bookings_updated_at BEFORE UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX bookings_sponsor_idx ON bookings (sponsor_user_id, created_at DESC);
CREATE INDEX bookings_trip_idx ON bookings (trip_id);

CREATE TABLE seat_reservations (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id    UUID NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  seats      INTEGER NOT NULL DEFAULT 1,
  status     TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','released','completed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  released_at TIMESTAMPTZ,
  UNIQUE (trip_id, booking_id)
);

CREATE TABLE trip_events (
  id         BIGSERIAL PRIMARY KEY,
  trip_id    UUID REFERENCES trips(id) ON DELETE CASCADE,   -- NULL for booking-level events before a trip exists
  booking_id UUID REFERENCES bookings(id),
  type       TEXT NOT NULL,
  actor_id   UUID REFERENCES users(id),
  actor_role TEXT,
  payload    JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX trip_events_trip_idx ON trip_events (trip_id, created_at);

CREATE TABLE boarding_events (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id    UUID NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  method     TEXT NOT NULL CHECK (method IN ('pin','qr','manual')),
  verified   BOOLEAN NOT NULL,
  actor_id   UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE trip_telemetry (
  id          BIGSERIAL PRIMARY KEY,
  trip_id     UUID NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  lat         DOUBLE PRECISION NOT NULL,
  lng         DOUBLE PRECISION NOT NULL,
  speed_kmh   DOUBLE PRECISION,
  accuracy_m  DOUBLE PRECISION,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX trip_telemetry_trip_idx ON trip_telemetry (trip_id, recorded_at DESC);

CREATE TABLE route_exceptions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id    UUID NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  severity   TEXT NOT NULL DEFAULT 'low' CHECK (severity IN ('low','medium','high')),
  details    JSONB NOT NULL DEFAULT '{}',
  status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewing','resolved','dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  resolved_by UUID REFERENCES users(id)
);

CREATE TABLE chat_messages (
  id         BIGSERIAL PRIMARY KEY,
  trip_id    UUID NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  sender_id  UUID NOT NULL REFERENCES users(id),
  sender_role TEXT NOT NULL,
  alias      TEXT NOT NULL,
  body       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- Safety (Smart SOS)
-- ============================================================
CREATE TABLE safety_incidents (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id              UUID REFERENCES trips(id),
  user_id              UUID NOT NULL REFERENCES users(id),
  role                 TEXT NOT NULL CHECK (role IN ('passenger','driver')),
  smart_sos_session_id TEXT,
  external_ref         TEXT UNIQUE,
  status               TEXT NOT NULL DEFAULT 'active',
  started_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at             TIMESTAMPTZ,
  ended_by             TEXT,
  last_location        JSONB,
  livekit_room         TEXT,
  metadata             JSONB NOT NULL DEFAULT '{}',
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX safety_incidents_trip_idx ON safety_incidents (trip_id);
CREATE INDEX safety_incidents_session_idx ON safety_incidents (smart_sos_session_id);
CREATE INDEX safety_incidents_active_idx ON safety_incidents (status) WHERE status = 'active';

CREATE TABLE safety_locations (
  id          BIGSERIAL PRIMARY KEY,
  incident_id UUID NOT NULL REFERENCES safety_incidents(id) ON DELETE CASCADE,
  ts          TIMESTAMPTZ NOT NULL DEFAULT now(),
  lat         DOUBLE PRECISION NOT NULL,
  lng         DOUBLE PRECISION NOT NULL,
  accuracy    DOUBLE PRECISION,
  speed       DOUBLE PRECISION
);
CREATE INDEX safety_locations_incident_idx ON safety_locations (incident_id, ts DESC);

-- ============================================================
-- Shared-value ledger
-- ============================================================
CREATE TABLE ledger_accounts (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code         TEXT NOT NULL UNIQUE,
  name         TEXT NOT NULL,
  type         TEXT NOT NULL CHECK (type IN ('asset','liability','equity','revenue','expense')),
  owner_type   TEXT,
  owner_id     TEXT,
  jurisdiction TEXT,
  restricted   BOOLEAN NOT NULL DEFAULT FALSE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ledger_entries (
  id                 BIGSERIAL PRIMARY KEY,
  tx_id              UUID NOT NULL,
  account_id         UUID NOT NULL REFERENCES ledger_accounts(id),
  direction          TEXT NOT NULL CHECK (direction IN ('debit','credit')),
  amount_minor       BIGINT NOT NULL CHECK (amount_minor > 0),
  currency           TEXT NOT NULL DEFAULT 'NGN',
  trip_id            UUID,
  beneficiary        TEXT,
  jurisdiction       TEXT,
  fare_policy_version INTEGER,
  tax_policy_version INTEGER,
  programme_id       UUID,
  external_ref       TEXT,
  idempotency_key    TEXT,
  memo               TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ledger_entries_account_idx ON ledger_entries (account_id);
CREATE INDEX ledger_entries_tx_idx ON ledger_entries (tx_id);
CREATE INDEX ledger_entries_trip_idx ON ledger_entries (trip_id);
CREATE INDEX ledger_entries_idem_idx ON ledger_entries (idempotency_key);

CREATE OR REPLACE FUNCTION ledger_entries_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Posted ledger entries are immutable; post a reversal instead';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER ledger_entries_no_update BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_entries_immutable();

-- ============================================================
-- Payments & webhooks
-- ============================================================
CREATE TABLE payments (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID REFERENCES users(id),
  booking_id       UUID REFERENCES bookings(id),
  provider         TEXT NOT NULL DEFAULT 'wallet',
  provider_ref     TEXT,
  method           TEXT NOT NULL DEFAULT 'wallet',
  purpose          TEXT NOT NULL DEFAULT 'trip' CHECK (purpose IN ('trip','wallet_topup','payout','refund')),
  amount_minor     BIGINT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','authorised','captured','failed','refunded','receivable')),
  idempotency_key  TEXT UNIQUE,
  metadata         JSONB NOT NULL DEFAULT '{}',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER payments_updated_at BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX payments_user_idx ON payments (user_id, created_at DESC);

CREATE TABLE webhook_events (
  id          BIGSERIAL PRIMARY KEY,
  provider    TEXT NOT NULL,
  event_id    TEXT NOT NULL,
  payload     JSONB NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, event_id)
);

-- ============================================================
-- Groups, programmes, rewards & partners
-- ============================================================
CREATE TABLE groups (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  type          TEXT NOT NULL DEFAULT 'private_circle' CHECK (type IN ('private_circle','employer','community')),
  owner_id      UUID NOT NULL REFERENCES users(id),
  budget_minor  BIGINT NOT NULL DEFAULT 0,
  balance_minor BIGINT NOT NULL DEFAULT 0 CHECK (balance_minor >= 0),
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE group_members (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id   UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id    UUID REFERENCES users(id) ON DELETE CASCADE,
  invite_email TEXT,
  role       TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','revoked')),
  joined_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (group_id, user_id)
);

-- bookings is created before groups, so its group budget link is added here.
ALTER TABLE bookings ADD CONSTRAINT bookings_group_id_fkey FOREIGN KEY (group_id) REFERENCES groups(id);

CREATE TABLE programmes (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name           TEXT NOT NULL,
  type           TEXT NOT NULL CHECK (type IN ('passenger_subsidy','driver_incentive')),
  sponsor        TEXT NOT NULL,
  jurisdiction   TEXT NOT NULL DEFAULT 'Lagos',
  budget_minor   BIGINT NOT NULL CHECK (budget_minor >= 0),
  reserved_minor BIGINT NOT NULL DEFAULT 0,
  spent_minor    BIGINT NOT NULL DEFAULT 0,
  rules          JSONB NOT NULL DEFAULT '{}',
  active         BOOLEAN NOT NULL DEFAULT TRUE,
  starts_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at        TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (reserved_minor + spent_minor <= budget_minor)
);

CREATE TABLE budget_reservations (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  programme_id   UUID NOT NULL REFERENCES programmes(id),
  user_id        UUID REFERENCES users(id),
  booking_id     UUID REFERENCES bookings(id),
  amount_minor   BIGINT NOT NULL CHECK (amount_minor > 0),
  status         TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','captured','released')),
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE rewards (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type         TEXT NOT NULL CHECK (type IN ('referral','loyalty','streak','shared_credit','driver_bonus')),
  amount_minor BIGINT NOT NULL DEFAULT 0,
  points       INTEGER NOT NULL DEFAULT 0,
  description  TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'granted' CHECK (status IN ('pending','granted','redeemed','expired','revoked')),
  expires_at   TIMESTAMPTZ,
  metadata     JSONB NOT NULL DEFAULT '{}',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE driver_bonuses (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title            TEXT NOT NULL,
  description      TEXT NOT NULL,
  eligible_area    TEXT,
  starts_at        TIMESTAMPTZ NOT NULL,
  ends_at          TIMESTAMPTZ NOT NULL,
  ride_count       INTEGER NOT NULL DEFAULT 1,
  value_minor      BIGINT NOT NULL CHECK (value_minor > 0),
  cap_minor        BIGINT NOT NULL,
  funding_source   TEXT NOT NULL,
  verification_rule TEXT NOT NULL,
  active           BOOLEAN NOT NULL DEFAULT TRUE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE bonus_claims (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bonus_id    UUID NOT NULL REFERENCES driver_bonuses(id) ON DELETE CASCADE,
  driver_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trip_id     UUID REFERENCES trips(id),
  amount_minor BIGINT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','paid','rejected')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE referrals (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  referee_id     UUID UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  code           TEXT NOT NULL UNIQUE,
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','qualified','rewarded')),
  reward_minor   BIGINT NOT NULL DEFAULT 50000,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  qualified_at   TIMESTAMPTZ
);

CREATE TABLE partners (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL,
  type       TEXT NOT NULL CHECK (type IN ('charging','inspection','tracking','insurance','fuel')),
  contact_email TEXT,
  user_id    UUID REFERENCES users(id),
  active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE redemptions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id     UUID NOT NULL REFERENCES partners(id),
  driver_user_id UUID NOT NULL REFERENCES users(id),
  vehicle_id     UUID NOT NULL REFERENCES vehicles(id),
  programme_id   UUID REFERENCES programmes(id),
  amount_minor   BIGINT NOT NULL CHECK (amount_minor > 0),
  reference      TEXT NOT NULL UNIQUE,
  status         TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','reconciled','refused')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE govt_remittances (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  jurisdiction  TEXT NOT NULL,
  period_start  DATE NOT NULL,
  period_end    DATE NOT NULL,
  amount_minor  BIGINT NOT NULL CHECK (amount_minor > 0),
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','paid')),
  created_by    UUID REFERENCES users(id),
  approved_by   UUID REFERENCES users(id),
  bank_ref      TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_at   TIMESTAMPTZ
);

CREATE TABLE support_cases (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES users(id),
  trip_id        UUID REFERENCES trips(id),
  booking_id     UUID REFERENCES bookings(id),
  kind           TEXT NOT NULL DEFAULT 'general',
  subject        TEXT NOT NULL,
  description    TEXT NOT NULL,
  attachment_url TEXT,
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_review','resolved','closed')),
  resolution     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER support_cases_updated_at BEFORE UPDATE ON support_cases FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE reviews (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id    UUID REFERENCES trips(id),
  booking_id UUID REFERENCES bookings(id),
  from_user  UUID NOT NULL REFERENCES users(id),
  to_user    UUID REFERENCES users(id),
  rating     INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  tags       TEXT[] NOT NULL DEFAULT '{}',
  comment    TEXT CHECK (char_length(comment) <= 5000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE pairing_blocks (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, blocked_user_id)
);

CREATE TABLE audit_events (
  id          BIGSERIAL PRIMARY KEY,
  actor_id    UUID REFERENCES users(id),
  action      TEXT NOT NULL,
  entity_type TEXT,
  entity_id   TEXT,
  details     JSONB NOT NULL DEFAULT '{}',
  ip          TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_created_idx ON audit_events (created_at DESC);

CREATE TABLE app_config (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES users(id)
);

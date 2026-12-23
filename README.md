# WeMove

Cashless, security-led, EV-only mobility platform for a single-state Nigerian pilot (Lagos). One Next.js app provides the API-first backend, the PWA front-end and every role portal.

- **Passengers**: on-demand EV rides (`Go`), same-route shared seats (`Share`, `Commute`), pooling consent, Women Connect, Carbon Credits, wallet, guest booking links, in-trip SOS, chat and reviews.
- **Drivers**: onboarding (licence, guarantor, orientation), availability, trip board, boarding verification (rotating QR + 4-digit PIN), telemetry, safety alerts, earnings.
- **Fleet owners** (individual / investor / cooperative): EV registry, inspections (hard gate), dated driver assignments.
- **Employers / groups**: members, private circles (mutual consent), funded commute budgets.
- **Safety desk**: staffed console for Smart SOS (live location, LiveKit viewer tokens, local fallback), route exceptions, support cases.
- **Government**: permission-limited aggregates — tax/levy liabilities by jurisdiction, programme budgets, remittances.
- **Partners**: charging / inspection redemptions against incentive programmes.
- **Admin**: users, custom roles, branding, fare policies, tax rules, Carbon Credits, programmes, payouts, bonuses, remittances (maker-checker), ledger, geofences, policy packs, integrations, audit trail.

Everything in the money layer is integer kobo in an append-only, double-entry ledger. Government levies are liabilities, never platform revenue. Programme budgets cannot be overspent. Carbon Credits are restricted (no cash-out, no transfers).

## Quick start (Docker Compose)

```bash
cp .env.example .env   # optional: change AUTH_SECRET and other secrets
docker compose up --build
```

Open http://localhost:3000. The app container runs migrations at boot and seeds demo data when `SEED_ON_START=true` (default). Services:

| Service | Image | Purpose |
| --- | --- | --- |
| `app` | built from `Dockerfile` | Next.js standalone server on port 3000 |
| `db` | `postgis/postgis:16-3.4` | PostgreSQL with PostGIS |
| `redis` | `redis:7-alpine` | optional rate limiting / cache (fails open) |

## Deploy on Coolify (from your Git repo)

1. Push this repo to GitHub/GitLab/Gitea. `.freebuff/` and `.cloud-attachments/` are in `.gitignore`, so they are never committed or pushed.
2. In Coolify: **New Resource → Docker Compose** (or **Public Repository / GitHub App**) and pick the repo, branch `main`, compose file `docker-compose.yml`.
3. Set environment variables in Coolify (at minimum `AUTH_SECRET`, `ADMIN_USERNAMES`, `APP_URL`, `POSTGRES_PASSWORD`, and your Smart SOS / payments keys). Do not commit `.env`.
4. For a single-service deploy instead, build with the `Dockerfile` and attach a managed PostgreSQL + Redis; set `DATABASE_URL` and `REDIS_URL`.
5. Deploy. Migrations run automatically on every boot; set `SEED_ON_START=false` after the first deploy if you do not want demo data on fresh volumes.

Smart SOS webhook URL to register in the Smart SOS dashboard: `https://<your-domain>/api/webhooks/smart-sos` (HMAC-SHA256 signature verified against `SMART_SOS_WEBHOOK_SECRET`).

## Local development

```bash
npm install
cp .env.example .env
docker compose up -d db redis     # or point DATABASE_URL at any PostgreSQL 14+
npm run db:setup                  # migrate + seed
npm run dev                       # http://127.0.0.1:3000
```

Useful scripts: `npm run typecheck`, `npm test`, `npm run build`, `npm run db:migrate`, `npm run db:seed` (set `FORCE_SEED=true` to re-seed), `node scripts/gen-icons.mjs` (regenerate PWA PNG icons).

## Demo accounts (password for all: `Password123!`)

| Role | Usernames |
| --- | --- |
| Passenger | `ada`, `tunde` |
| Driver | `musa`, `ngozi` (`tobi` has an expired inspection by design) |
| Fleet owner | `fleet`, `investor` |
| Employer | `hr` |
| Safety desk | `safety` |
| Government | `lagosgov` |
| Partner | `greencharge` |
| Admin | `admin` |

Login is role-flexible: one account can hold several roles, and extra capabilities (for example "Own a ride / fleet") can be enabled from the Profile page. `ADMIN_USERNAMES` is an extra allow-list that grants admin to listed usernames on signup/login.

## Configuration

All secrets are environment variables (see `.env.example`). Nothing secret is returned by the API.

- **Auth**: `AUTH_SECRET`, `ADMIN_USERNAMES`, optional `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`. Sessions are JWT httpOnly cookies; passwords use scrypt; OTP is sandboxed unless an SMS provider is wired.
- **Smart SOS**: `SMART_SOS_ENABLED`, `SMART_SOS_MOCK` (emulator, default true), `SMART_SOS_BASE_URL`, `SMART_SOS_PUBLIC_URL` (browser-reachable origin for direct clip uploads, defaults to the base URL; add the WeMove origin to the API key's Allowed origins), `SMART_SOS_API_KEY`, `SMART_SOS_WEBHOOK_SECRET`. Audio is recorded as separate complete clips (about 60 s each, no timeslice) and uploaded straight to Smart SOS with the short-lived `uploadToken` as `X-Session-Token`; when SOS ends, WeMove asks Smart SOS to join the clips into one recording. If Smart SOS is disabled or unreachable, SOS still works: a local incident (`active_local`) is created with live location and a staffed support case. Live audio/video is unavailable in that mode.
- **Payments**: `PAYMENTS_PROVIDER=mock|paystack|flutterwave|monnify` plus the matching keys (`PAYSTACK_SECRET_KEY`, `PAYSTACK_BASE_URL`, or `MONNIFY_API_KEY`, `MONNIFY_SECRET_KEY`, `MONNIFY_CONTRACT_CODE`). Mock mode confirms payments instantly for testing. Webhooks: `/api/payment-webhooks/[provider]` (use `/api/payment-webhooks/paystack` for Paystack and `/api/payment-webhooks/monnify` for Monnify). For the dev bank set `PAYMENTS_PROVIDER=paystack`, `PAYSTACK_BASE_URL=https://bannk.beuden.com.ng` and `PAYSTACK_SECRET_KEY=sk_test_...`. The wallet page also verifies the payment when the provider sends the user back, so a missing webhook still credits the wallet.
- **Maps**: Leaflet + OpenStreetMap tiles need no key. `MAPBOX_TOKEN` enables Mapbox directions/geocoding; otherwise the app falls back to Nominatim and a local Lagos gazetteer. `REPLICATE_API_TOKEN` is optional for address snap.
- **Branding**: `BRAND_*` env defaults, overridable at runtime from Admin → Branding.
- **Pilot**: `PILOT_STATE` (default `Lagos`), `PILOT_CURRENCY=NGN`, `SEED_ON_START`.

## Architecture

- `db/migrations/001_init.sql` — complete schema, constraints, indexes and the ledger immutability trigger.
- `src/lib/` — domain logic: `fare.ts` (versioned fare policy, taxes, caps, Carbon Credits), `ledger.ts` (double-entry postings, idempotency keys), `bookings.ts` (quote, book, corridor pooling, dispatch, cancel/refund), `trips.ts` (driver actions, boarding verification, settlement, telemetry, exceptions), `safety.ts` + `smart-sos.ts` (SOS, webhook, viewer tokens), `payments.ts`, `policy.ts`, `geo.ts`, `corridor.ts`, `auth.ts`.
- `src/app/api/` — REST endpoints (auth, geo, quotes, bookings, pool-consents, boarding-verifications, trip-events, trips, wallet, carbon, referrals, driver, fleet, groups, partner, safety, government, admin, webhooks, health).
- `src/app/(portal)/` — authenticated portals: `app`, `driver`, `fleet`, `group`, `partner`, `safety`, `government`, `admin`.
- `public/sw.js` — service worker with an offline fallback page; `src/app/manifest.ts` — PWA manifest.

## Tests

- `tests/domain.test.ts` — pure domain tests (fare, Carbon Credit caps, shared discount, corridor matching, geofence hysteresis, trip state machine, webhook signature).
- `tests/integration.test.ts` — runs the real migration and the full booking → dispatch → SOS → boarding → settlement → ledger → cancellation → webhook flow against PGlite (PostgreSQL WASM), including ledger immutability and reconciliation checks.

## Pilot compliance notes

Tax and levy rules seeded or shown in the UI are illustrative. Confirm the statutory basis, rates, collection authority and remittance process with legal and tax advisers before go-live. Vehicle inspections, driver onboarding and insurance requirements must be validated against Lagos State rules. Carbon Credits are restricted loyalty credits only and are never convertible to cash.

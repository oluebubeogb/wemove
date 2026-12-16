import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { hashPassword } from "../src/lib/password";
import { calculateFare, type FarePolicy } from "../src/lib/fare";
import { Accounts, postTransaction, settleTripLedger } from "../src/lib/ledger";

if (existsSync(".env")) {
  try {
    process.loadEnvFile(".env");
  } catch {
    // ignore
  }
}

const DEMO_PASSWORD = "Password123!";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const q = async <T extends pg.QueryResultRow = pg.QueryResultRow>(sql: string, params: unknown[] = []) =>
    client.query<T>(sql, params);

  try {
    const existing = await q<{ n: string }>("SELECT COUNT(*) AS n FROM users");
    if (Number(existing.rows[0].n) > 0 && process.env.FORCE_SEED !== "true") {
      console.log("[seed] database already has users; skipping seed (set FORCE_SEED=true to add demo data again)");
      return;
    }

    console.log("[seed] creating WeMove pilot data...");
    const now = new Date();
    const days = (n: number) => new Date(now.getTime() + n * 86400_000).toISOString();
    const pw = hashPassword(DEMO_PASSWORD);

    // ---------------- Branding config ----------------
    const branding = {
      name: process.env.BRAND_NAME || "WeMove",
      tagline: process.env.BRAND_TAGLINE || "Safer journeys. Shared value.",
      legalEntity: process.env.BRAND_LEGAL_ENTITY || "WeMove Mobility Ltd",
      primary: process.env.BRAND_PRIMARY || "15 118 110",
      primaryFg: process.env.BRAND_PRIMARY_FG || "255 255 255",
      secondary: process.env.BRAND_SECONDARY || "245 158 11",
      soft: process.env.BRAND_SOFT || "236 253 245",
      logoUrl: process.env.BRAND_LOGO_URL || "",
    };
    await q("INSERT INTO app_config (key, value) VALUES ('branding', $1) ON CONFLICT (key) DO NOTHING", [JSON.stringify(branding)]);

    // ---------------- Geofences ----------------
    const lagosState = [[2.70, 6.30], [4.10, 6.30], [4.10, 6.80], [2.70, 6.80]];
    const pilotArea = [[3.24, 6.39], [3.63, 6.39], [3.63, 6.66], [3.24, 6.66]];
    const airportApron = [[3.313, 6.573], [3.331, 6.573], [3.331, 6.583], [3.313, 6.583]];
    const ikejaPickupBay = [[3.3565, 6.6100], [3.3610, 6.6100], [3.3610, 6.6125], [3.3565, 6.6125]];
    const bridgeZone = [[3.375, 6.455], [3.400, 6.455], [3.400, 6.500], [3.375, 6.500]];
    const incentiveZone = [[3.30, 6.55], [3.42, 6.55], [3.42, 6.65], [3.30, 6.65]];
    const fences: Array<[string, string, string, unknown, number, unknown]> = [
      ["Lagos State boundary", "state", "Lagos", lagosState, 2, {}],
      ["Lagos Island & Mainland pilot zone", "service_area", "Lagos", pilotArea, 2, { pilot: true }],
      ["Murtala Muhammed Airport restricted apron", "restricted", "Lagos", airportApron, 1, { reason: "No pickup or drop-off on the restricted apron" }],
      ["Ikeja City Mall pickup bay", "pickup_zone", "Lagos", ikejaPickupBay, 1, { instructions: "Use the designated ride-hailing bay near the main gate" }],
      ["Third Mainland Bridge safety zone", "safety_sensitive", "Lagos", bridgeZone, 1, { advisory: "No stopping except emergencies" }],
      ["Ikeja EV incentive zone", "incentive", "Lagos", incentiveZone, 1, { driver_bonus: "peak" }],
    ];
    for (const [name, cls, jurisdiction, polygon, version, rules] of fences) {
      await q("INSERT INTO geofences (name, class, jurisdiction, polygon, version, rules) VALUES ($1,$2,$3,$4,$5,$6)", [
        name, cls, jurisdiction, JSON.stringify(polygon), version, JSON.stringify(rules),
      ]);
    }

    // ---------------- State policy pack ----------------
    await q(
      `INSERT INTO state_policy_packs (state, version, active, ev_only, licence_requirements, permitted_geofence_names, notes)
       VALUES ('Lagos', 1, TRUE, TRUE, $1, $2, $3)`,
      [
        JSON.stringify({
          driver_licence: true,
          ev_permit: true,
          vehicle_inspection_valid: true,
          orientation_completed: true,
          insurance: "Valid comprehensive motor insurance required",
          tax_advice: "Confirm permit, levy and tax treatment with Lagos State transport and tax advisers before go-live.",
        }),
        JSON.stringify(["Lagos Island & Mainland pilot zone"]),
        "Single-state pilot policy pack. All rates and requirements require validation.",
      ]
    );

    // ---------------- Fare policy & taxes ----------------
    const policyRes = await q<{ id: string } & FarePolicy>(
      `INSERT INTO fare_policies (version, name, jurisdiction, currency, base_fare_minor, per_km_minor, per_min_minor,
         reservation_fee_minor, waiting_per_min_minor, demand_adjustment_bps, fuel_adjustment_bps, adjustment_cap_bps,
         category_multipliers, platform_share_bps, min_driver_payout_minor, shared_discount_bps, cancellation_rules, active)
       VALUES (1, 'Lagos pilot fare policy v1', 'Lagos', 'NGN', 80000, 18500, 3500, 20000, 5000, 0, 500, 2500,
         $1, 1500, 120000, 2000, $2, TRUE)
       RETURNING *`,
      [JSON.stringify({ Go: 1, Share: 1, Commute: 0.95 }), JSON.stringify({ free_cancel_before_min: 5, no_show_fee_minor: 50000 })]
    );

    const taxRulesSeed = [
      { name: "Lagos State passenger levy", tax_type: "passenger_levy", basis: "percent_of_fare", rate_bps: 500, fixed_minor: 0, cap_minor: 100000, collection_party: "Lagos State Government", filing_cycle: "monthly" },
      { name: "Transport permit charge", tax_type: "transport_permit", basis: "fixed_per_trip", rate_bps: 0, fixed_minor: 10000, cap_minor: null, collection_party: "Lagos State Government", filing_cycle: "monthly" },
    ];
    for (const t of taxRulesSeed) {
      await q(
        `INSERT INTO tax_rules (jurisdiction, name, tax_type, basis, rate_bps, fixed_minor, cap_minor, collection_party, filing_cycle, policy_version)
         VALUES ('Lagos', $1,$2,$3,$4,$5,$6,$7,$8,1)`,
        [t.name, t.tax_type, t.basis, t.rate_bps, t.fixed_minor, t.cap_minor, t.collection_party, t.filing_cycle]
      );
    }

    // ---------------- Carbon Credit rules & liability backing ----------------
    await q(
      `INSERT INTO carbon_rules (version, active, percent_bps, max_per_ride_minor, max_per_user_daily_minor, eligible_categories, eligible_corridors)
       VALUES (1, TRUE, 1000, 50000, 100000, $1, '{}')`,
      [["Go", "Share", "Commute"]]
    );
    // Back the restricted Carbon Credit liability with platform funding (demo).
    await postTransaction(client, {
      idempotencyKey: "seed-carbon-funding",
      memo: "Seed: pre-fund restricted Carbon Credit liability",
      entries: [
        { account: Accounts.providerClearing(), direction: "debit", amountMinor: 500000, beneficiary: "platform", memo: "Carbon credit funding" },
        { account: Accounts.carbonLiability(), direction: "credit", amountMinor: 500000, beneficiary: "passenger", memo: "Carbon credit pool" },
      ],
    });

    // ---------------- Corridors (both directions) ----------------
    const corridorDefs: Array<{ code: string; name: string; points: [number, number][] }> = [
      { code: "LAG-IKE-CBD", name: "Ikeja -> Lagos Island (CBD)", points: [[3.3587, 6.6112], [3.3686, 6.5713], [3.3775, 6.5158], [3.3937, 6.4491]] },
      { code: "LAG-CBD-IKE", name: "Lagos Island (CBD) -> Ikeja", points: [[3.3937, 6.4491], [3.3775, 6.5158], [3.3686, 6.5713], [3.3587, 6.6112]] },
      { code: "LAG-LEK-VI", name: "Ajah -> Lekki -> Victoria Island", points: [[3.5667, 6.4667], [3.4708, 6.4415], [3.4219, 6.4281]] },
      { code: "LAG-VI-LEK", name: "Victoria Island -> Lekki -> Ajah", points: [[3.4219, 6.4281], [3.4708, 6.4415], [3.5667, 6.4667]] },
      { code: "LAG-YAB-CBD", name: "Yaba -> Lagos Island (CBD)", points: [[3.3775, 6.5158], [3.3850, 6.4800], [3.3937, 6.4491]] },
    ];
    const corridors: Record<string, { id: string; path: [number, number][] }> = {};
    for (const c of corridorDefs) {
      const res = await q<{ id: string }>(
        "INSERT INTO corridors (code, name, state, description, path) VALUES ($1,$2,'Lagos',$3,$4) RETURNING id",
        [c.code, c.name, `Pilot corridor: ${c.name}`, JSON.stringify(c.points)]
      );
      corridors[c.code] = { id: res.rows[0].id, path: c.points };
    }

    // ---------------- Programmes ----------------
    const progDefs = [
      { id: randomUUID(), name: "Lagos Commuter Subsidy", type: "passenger_subsidy", sponsor: "Lagos State Ministry of Transportation", budget: 500_000_000, rules: { per_ride_minor: 50000 }, funded: true },
      { id: randomUUID(), name: "Essential Worker Access Fund", type: "passenger_subsidy", sponsor: "Lagos State Government", budget: 200_000_000, rules: { per_ride_minor: 100000 }, funded: true },
      { id: randomUUID(), name: "Female Driver Participation Grant", type: "driver_incentive", sponsor: "Lagos State Government", budget: 300_000_000, rules: { per_ride_minor: 100000 }, funded: false },
      { id: randomUUID(), name: "EV Charging Support (Pilot)", type: "driver_incentive", sponsor: "Lagos State EV Fund", budget: 150_000_000, rules: { per_ride_minor: 50000 }, funded: false },
    ];
    for (const p of progDefs) {
      await q(
        `INSERT INTO programmes (id, name, type, sponsor, jurisdiction, budget_minor, rules, active, starts_at, ends_at)
         VALUES ($1,$2,$3,$4,'Lagos',$5,$6,TRUE,$7,$8)`,
        [p.id, p.name, p.type, p.sponsor, p.budget, JSON.stringify(p.rules), days(-7), days(180)]
      );
      if (p.funded) {
        await postTransaction(client, {
          idempotencyKey: `seed-programme-funding:${p.id}`,
          programmeId: p.id,
          memo: `Seed: sponsor funding for ${p.name}`,
          entries: [
            { account: Accounts.providerClearing(), direction: "debit", amountMinor: p.budget, beneficiary: p.sponsor, memo: "Sponsor funding received" },
            { account: Accounts.programmeFunds(p.id, p.name, "Lagos"), direction: "credit", amountMinor: p.budget, beneficiary: p.sponsor, memo: "Restricted programme funds" },
          ],
        });
      }
    }

    // ---------------- Driver bonuses ----------------
    const bonus1 = (await q<{ id: string }>(
      `INSERT INTO driver_bonuses (title, description, eligible_area, starts_at, ends_at, ride_count, value_minor, cap_minor, funding_source, verification_rule, active)
       VALUES ('Ikeja-CBD corridor starter bonus', 'Complete 1 trip on the Ikeja-CBD corridor to earn a funded bonus. Published before opt-in.', 'LAG-IKE-CBD', $1, $2, 1, 50000, 5000000, 'Platform promo', 'One completed trip on LAG-IKE-CBD within the bonus window', TRUE) RETURNING id`,
      [days(-2), days(30)]
    )).rows[0];
    void bonus1;
    await q(
      `INSERT INTO driver_bonuses (title, description, eligible_area, starts_at, ends_at, ride_count, value_minor, cap_minor, funding_source, verification_rule, active)
       VALUES ('Commute block bonus (3 rides)', 'Complete 3 trips in the window to earn a bonus. No reward for speed or unsafe hours.', NULL, $1, $2, 3, 100000, 10000000, 'Lagos State EV Fund', 'Three completed trips within the bonus window', TRUE)`,
      [days(-2), days(30)]
    );
    // Fund promotional liability for bonuses/referrals in the demo.
    await postTransaction(client, {
      idempotencyKey: "seed-promo-funding",
      memo: "Seed: fund promotional rewards liability",
      entries: [
        { account: Accounts.providerClearing(), direction: "debit", amountMinor: 20_000_000, beneficiary: "platform", memo: "Promo funding" },
        { account: Accounts.promoLiability(), direction: "credit", amountMinor: 20_000_000, beneficiary: "platform", memo: "Promotional rewards pool" },
      ],
    });
    await postTransaction(client, {
      idempotencyKey: "seed-platform-revenue-funding",
      memo: "Seed: opening platform revenue reserve",
      entries: [
        { account: Accounts.providerClearing(), direction: "debit", amountMinor: 50_000_000, beneficiary: "platform", memo: "Operating float" },
        { account: Accounts.platformRevenue(), direction: "credit", amountMinor: 50_000_000, beneficiary: "platform", memo: "Opening reserve (demo only)" },
      ],
    });

    // ---------------- Users ----------------
    async function createUser(u: {
      username: string; email: string; phone: string; fullName: string; roles: string[]; gender?: string;
      womenConnect?: boolean; walletMinor?: number; carbonMinor?: number;
    }): Promise<string> {
      const res = await q<{ id: string }>(
        `INSERT INTO users (username, email, phone, password_hash, full_name, gender, roles, phone_verified, email_verified, women_connect)
         VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE,TRUE,$8) RETURNING id`,
        [u.username, u.email, u.phone, pw, u.fullName, u.gender ?? null, u.roles, u.womenConnect ?? false]
      );
      const id = res.rows[0].id;
      if (u.walletMinor) {
        await postTransaction(client, {
          idempotencyKey: `seed-wallet-topup:${id}`,
          externalRef: `seed-topup-${u.username}`,
          memo: "Seed wallet top-up (demo funds)",
          entries: [
            { account: Accounts.providerClearing(), direction: "debit", amountMinor: u.walletMinor, beneficiary: "platform", memo: "Demo top-up" },
            { account: Accounts.wallet(id), direction: "credit", amountMinor: u.walletMinor, beneficiary: "passenger", memo: "Demo wallet balance" },
          ],
        });
      }
      if (u.carbonMinor) {
        await q("INSERT INTO carbon_balances (user_id, balance_minor) VALUES ($1,$2)", [id, u.carbonMinor]);
        await q("INSERT INTO carbon_ledger (user_id, delta_minor, reason) VALUES ($1,$2,'grant')", [id, u.carbonMinor]);
      }
      return id;
    }

    const adminId = await createUser({ username: "admin", email: "admin@wemove.test", phone: "+2348000000001", fullName: "WeMove Admin", roles: ["admin", "passenger"] });
    const safetyId = await createUser({ username: "safety", email: "safety@wemove.test", phone: "+2348000000002", fullName: "Safety Desk", roles: ["safety_desk"] });
    const govId = await createUser({ username: "lagosgov", email: "transport@lagos.gov.test", phone: "+2348000000003", fullName: "Lagos Transport Authority", roles: ["government"] });
    const adaId = await createUser({ username: "ada", email: "ada@wemove.test", phone: "+2348030000001", fullName: "Ada Obi", roles: ["passenger"], gender: "female", walletMinor: 2_500_000, carbonMinor: 300_000 });
    const tundeId = await createUser({ username: "tunde", email: "tunde@wemove.test", phone: "+2348030000002", fullName: "Tunde Bello", roles: ["passenger"], gender: "male", walletMinor: 800_000, carbonMinor: 100_000 });
    const hrId = await createUser({ username: "hr", email: "hr@luminary.test", phone: "+2348030000003", fullName: "Luminary Tech HR", roles: ["employer", "passenger"], walletMinor: 500_000 });
    const fleetId = await createUser({ username: "fleet", email: "fleet@wemove.test", phone: "+2348030000004", fullName: "Ikeja EV Fleet Owners", roles: ["fleet_owner", "passenger"] });
    const musaId = await createUser({ username: "musa", email: "musa@wemove.test", phone: "+2348030000010", fullName: "Musa Ibrahim", roles: ["driver", "passenger"], gender: "male", walletMinor: 200_000 });
    const ngoziId = await createUser({ username: "ngozi", email: "ngozi@wemove.test", phone: "+2348030000011", fullName: "Ngozi Eze", roles: ["driver", "passenger"], gender: "female", walletMinor: 200_000 });
    const tobiId = await createUser({ username: "tobi", email: "tobi@wemove.test", phone: "+2348030000012", fullName: "Tobi Adeyemi", roles: ["driver", "passenger"], gender: "male" });
    const partnerUserId = await createUser({ username: "greencharge", email: "ops@greencharge.test", phone: "+2348030000020", fullName: "GreenCharge Stations", roles: ["partner"] });
    const investorId = await createUser({ username: "investor", email: "investor@wemove.test", phone: "+2348030000021", fullName: "Kemi Investor", roles: ["fleet_owner", "passenger"], gender: "female" });

    // Admin allow-list hint: even if ADMIN_USERNAMES is changed later, admin exists in seed.
    void adminId; void safetyId; void govId;

    // ---------------- Emergency contacts ----------------
    await q("UPDATE users SET emergency_contacts = $2 WHERE id = $1", [adaId, JSON.stringify([{ name: "Chika Obi", phone: "+2348039990001", relation: "Sister" }])]);

    // ---------------- Driver profiles ----------------
    async function createDriver(userId: string, status: string, licence: string, guarantor: string, guarantorPhone: string, genderApproved = true) {
      await q(
        `INSERT INTO driver_profiles (user_id, licence_number, licence_expiry, status, guarantor_name, guarantor_phone, guarantor_consented, orientation_completed, rating, completed_trips)
         VALUES ($1,$2,CURRENT_DATE + 365,$3,$4,$5,TRUE,$6,$7,$8)`,
        [userId, licence, status, guarantor, guarantorPhone, status === "approved", status === "approved" ? 4.9 : 5.0, 0]
      );
      void genderApproved;
    }
    await createDriver(musaId, "approved", "LAG-DL-204118", "Aisha Ibrahim", "+2348038880001");
    await createDriver(ngoziId, "approved", "LAG-DL-204119", "Emeka Eze", "+2348038880002");
    await createDriver(tobiId, "approved", "LAG-DL-204120", "Bola Adeyemi", "+2348038880003");
    await createUser({ username: "kola", email: "kola@wemove.test", phone: "+2348030000013", fullName: "Kola Pending", roles: ["driver", "passenger"], gender: "male" }).then((id) =>
      createDriver(id, "pending", "LAG-DL-204121", "Femi Pending", "+2348038880004")
    );

    // ---------------- Vehicles (EV only) ----------------
    const publicId = (plate: string) => `WMV-${Buffer.from(plate).toString("hex").slice(0, 6).toUpperCase()}`;
    const vehicles: Array<{ id: string; plate: string }> = [];
    async function createVehicle(v: {
      owner: string; ownership: string; cooperative?: string; make: string; model: string; year: number; colour: string; plate: string;
      capacity: number; expiresDays: number;
    }) {
      const res = await q<{ id: string }>(
        `INSERT INTO vehicles (owner_user_id, ownership_type, cooperative_name, make, model, year, colour, plate, vin, capacity, is_ev, energy_type, public_identifier, status, inspection_expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE,'electric',$11,'active',$12) RETURNING id`,
        [v.owner, v.ownership, v.cooperative ?? null, v.make, v.model, v.year, v.colour, v.plate, `VIN${v.plate.replace(/[^A-Z0-9]/g, "")}2026`, v.capacity, publicId(v.plate), days(v.expiresDays)]
      );
      const id = res.rows[0].id;
      vehicles.push({ id, plate: v.plate });
      await q(
        "INSERT INTO inspections (vehicle_id, centre, passed, notes, inspected_at, expires_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)",
        [id, "Lagos EV Inspection Centre, Ikeja", v.expiresDays > 0, v.expiresDays > 0 ? "Passed EV safety and battery inspection" : "Failed - brake and tyre check. Renewal requires approved evidence.", days(v.expiresDays - 180), days(v.expiresDays), adminId]
      );
      return id;
    }
    const v1 = await createVehicle({ owner: fleetId, ownership: "cooperative", cooperative: "Ikeja EV Cooperative Society", make: "Nissan", model: "Leaf", year: 2021, colour: "Pearl White", plate: "LSD-482EV", capacity: 4, expiresDays: 180 });
    const v2 = await createVehicle({ owner: investorId, ownership: "investor", make: "BYD", model: "Atto 3", year: 2023, colour: "Surf Blue", plate: "EKY-337EV", capacity: 4, expiresDays: 180 });
    const v3 = await createVehicle({ owner: fleetId, ownership: "cooperative", cooperative: "Ikeja EV Cooperative Society", make: "Hyundai", model: "Kona Electric", year: 2022, colour: "Cyber Silver", plate: "IKJ-905EV", capacity: 4, expiresDays: 150 });
    const v4 = await createVehicle({ owner: fleetId, ownership: "individual", make: "JAC", model: "E-JS4", year: 2023, colour: "Forest Green", plate: "GGE-512EV", capacity: 4, expiresDays: -2 });

    // Fleet assignments: owner/driver -> vehicle
    await q("INSERT INTO fleet_assignments (vehicle_id, driver_user_id, assigned_by, active) VALUES ($1,$2,$3,TRUE)", [v1, musaId, fleetId]);
    await q("INSERT INTO fleet_assignments (vehicle_id, driver_user_id, assigned_by, active) VALUES ($1,$2,$3,TRUE)", [v2, ngoziId, investorId]);
    await q("INSERT INTO fleet_assignments (vehicle_id, driver_user_id, assigned_by, active) VALUES ($1,$2,$3,TRUE)", [v4, tobiId, fleetId]);
    void v3;

    // ---------------- Driver availability ----------------
    await q(
      "INSERT INTO driver_availability (driver_user_id, corridor_id, lat, lng, heading, available, radius_km) VALUES ($1,$2,$3,$4,120,TRUE,18)",
      [musaId, corridors["LAG-IKE-CBD"].id, 6.601, 3.352]
    );
    await q(
      "INSERT INTO driver_availability (driver_user_id, corridor_id, lat, lng, heading, available, radius_km) VALUES ($1,$2,$3,$4,120,TRUE,18)",
      [ngoziId, corridors["LAG-IKE-CBD"].id, 6.594, 3.354]
    );
    await q(
      "INSERT INTO driver_availability (driver_user_id, corridor_id, lat, lng, heading, available, radius_km) VALUES ($1,$2,$3,$4,120,TRUE,15)",
      [tobiId, corridors["LAG-IKE-CBD"].id, 6.590, 3.350]
    );

    // ---------------- Groups ----------------
    const groupId = randomUUID();
    await q(
      "INSERT INTO groups (id, name, type, owner_id, budget_minor, balance_minor, active) VALUES ($1,'Luminary Tech Commute','employer',$2,100000000,0,TRUE)",
      [groupId, hrId]
    );
    await q("INSERT INTO group_members (group_id, user_id, role, status) VALUES ($1,$2,'admin','active')", [groupId, hrId]);
    await q("INSERT INTO group_members (group_id, user_id, role, status) VALUES ($1,$2,'member','active')", [groupId, adaId]);
    await q("INSERT INTO group_members (group_id, user_id, role, status) VALUES ($1,$2,'member','active')", [groupId, tundeId]);
    await postTransaction(client, {
      idempotencyKey: "seed-employer-funding",
      externalRef: groupId,
      memo: "Seed: employer commute budget top-up",
      entries: [
        { account: Accounts.providerClearing(), direction: "debit", amountMinor: 100_000_000, beneficiary: "employer", memo: "Employer funding received" },
        { account: Accounts.employerBudget(groupId, "Luminary Tech Commute"), direction: "credit", amountMinor: 100_000_000, beneficiary: "employer", memo: "Restricted commute budget" },
      ],
    });
    await q("UPDATE groups SET balance_minor = 100000000 WHERE id = $1", [groupId]);

    const circleId = randomUUID();
    await q("INSERT INTO groups (id, name, type, owner_id) VALUES ($1,'Ada''s Circle','private_circle',$2)", [circleId, adaId]);
    await q("INSERT INTO group_members (group_id, user_id, role, status) VALUES ($1,$2,'admin','active')", [circleId, adaId]);
    await q("INSERT INTO group_members (group_id, user_id, role, status) VALUES ($1,$2,'member','active')", [circleId, tundeId]);

    // ---------------- Partners & redemptions ----------------
    // Not linked to a single user: partner portal user
    await q("UPDATE users SET roles = ARRAY['partner'] WHERE id = $1 AND NOT ('partner' = ANY(roles))", [partnerUserId]);
    const partnerRes = await q<{ id: string }>(
      "INSERT INTO partners (name, type, contact_email, user_id, active) VALUES ('GreenCharge Stations','charging','ops@greencharge.test',$1,TRUE) RETURNING id",
      [partnerUserId]
    );
    const partnerId = partnerRes.rows[0].id;
    const grantProgramme = progDefs.find((p) => p.name === "EV Charging Support (Pilot)")!;
    await postTransaction(client, {
      idempotencyKey: "seed-charging-programme-funding",
      programmeId: grantProgramme.id,
      memo: "Seed: EV charging support funding",
      entries: [
        { account: Accounts.providerClearing(), direction: "debit", amountMinor: grantProgramme.budget, beneficiary: "Lagos State EV Fund", memo: "Programme funding" },
        { account: Accounts.programmeFunds(grantProgramme.id, grantProgramme.name, "Lagos"), direction: "credit", amountMinor: grantProgramme.budget, beneficiary: "Lagos State EV Fund", memo: "Restricted programme funds" },
      ],
    });
    await q(
      "INSERT INTO redemptions (partner_id, driver_user_id, vehicle_id, programme_id, amount_minor, reference, status) VALUES ($1,$2,$3,$4,750000,$5,'reconciled')",
      [partnerId, musaId, v1, grantProgramme.id, "GC-2026-0001"]
    );

    // ---------------- Referral ----------------
    await q(
      "INSERT INTO referrals (referrer_id, referee_id, code, status, reward_minor) VALUES ($1,$2,$3,'pending',50000)",
      [adaId, tundeId, "ADA-REF-TUNDE"]
    );

    // ---------------- Saved places ----------------
    await q("INSERT INTO saved_places (user_id, label, address, lat, lng) VALUES ($1,'Home','Ikeja GRA, Lagos',6.6018,3.3515)", [adaId]);
    await q("INSERT INTO saved_places (user_id, label, address, lat, lng) VALUES ($1,'Work','Marina, Lagos Island',6.4491,3.3937)", [adaId]);
    await q("INSERT INTO saved_places (user_id, label, address, lat, lng) VALUES ($1,'Home','Maryland, Lagos',6.5713,3.3686)", [tundeId]);

    // ---------------- Historical settled trips (consistent ledger) ----------------
    const farePolicy = policyRes.rows[0];
    const taxRes = await q("SELECT * FROM tax_rules WHERE jurisdiction = 'Lagos' AND active = TRUE");
    const taxRules = taxRes.rows.map((r) => ({
      id: r.id, jurisdiction: r.jurisdiction, name: r.name, tax_type: r.tax_type, basis: r.basis as "percent_of_fare" | "fixed_per_trip" | "percent_of_service_fee", rate_bps: r.rate_bps, fixed_minor: r.fixed_minor, cap_minor: r.cap_minor,
    }));

    async function seedCompletedTrip(opts: {
      sponsorId: string; driverId: string; vehicleId: string; driverPayableFirst: boolean; category: "Go" | "Share" | "Commute";
      origin: { lat: number; lng: number; label: string; address: string }; destination: { lat: number; lng: number; label: string; address: string };
      distanceKm: number; durationMin: number; method: "wallet" | "card"; daysAgo: number; pooled?: boolean;
    }) {
      const breakdown = calculateFare(farePolicy, taxRules, {
        category: opts.category, distanceKm: opts.distanceKm, durationMin: opts.durationMin, pooled: opts.pooled ?? (opts.category !== "Go"), paymentMethod: opts.method,
      });
      const when = new Date(now.getTime() - opts.daysAgo * 86400_000).toISOString();
      const tripId = randomUUID();
      const bookingId = randomUUID();
      const quoteId = randomUUID();
      const corridorId = corridors["LAG-IKE-CBD"].id;
      await q(
        `INSERT INTO quotes (id, user_id, category, origin, destination, distance_km, duration_min, party_size, departure_at, corridor_id, corridor_code, jurisdiction, geofence_version, fare_policy_version, tax_policy_version, breakdown, total_minor, carbon_applied_minor, payable_minor, payment_method, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,1,$8,$9,'LAG-IKE-CBD','Lagos',2,1,1,$10,$11,0,$12,$13,$8)`,
        [quoteId, opts.sponsorId, opts.category, JSON.stringify(opts.origin), JSON.stringify(opts.destination), opts.distanceKm, opts.durationMin, when, corridorId, JSON.stringify(breakdown), breakdown.totalMinor, breakdown.payableMinor, opts.method]
      );
      await q(
        `INSERT INTO trips (id, ref, driver_user_id, vehicle_id, category, status, corridor_id, corridor_code, jurisdiction, geofence_version, fare_policy_version, tax_policy_version, seats_total, seats_used, manifest, route_path, distance_km, duration_min, actual_distance_km, actual_duration_min, scheduled_departure_at, started_at, completed_at, settled_at, created_at)
         VALUES ($1,$2,$3,$4,$5,'settled',$6,'LAG-IKE-CBD','Lagos',2,1,1,4,1,$7,$8,$9,$10,$9,$10,$11,$11,$11,$11,$11)`,
        [tripId, `TR-SEED-${tripId.slice(0, 4).toUpperCase()}`, opts.driverId, opts.vehicleId, opts.category, corridorId,
          JSON.stringify([{ bookingId, type: "pickup", lat: opts.origin.lat, lng: opts.origin.lng, partySize: 1, status: "done", seq: 0 }, { bookingId, type: "dropoff", lat: opts.destination.lat, lng: opts.destination.lng, partySize: 1, status: "done", seq: 1 }]),
          JSON.stringify(corridors["LAG-IKE-CBD"].path), opts.distanceKm, opts.durationMin, when]
      );
      await q(
        `INSERT INTO bookings (id, ref, sponsor_user_id, traveller_user_id, category, quote_id, trip_id, status, seats, origin, destination, departure_at, payment_method, total_minor, payable_minor, boarding_pin, boarding_qr_secret, fare_breakdown, created_at)
         VALUES ($1,$2,$3,$3,$4,$5,$6,'settled',1,$7,$8,$9,$10,$11,$11,'0000','seed',$12,$9)`,
        [bookingId, `WM-SEED-${bookingId.slice(0, 4).toUpperCase()}`, opts.sponsorId, opts.category, quoteId, tripId, JSON.stringify(opts.origin), JSON.stringify(opts.destination), when, opts.method, breakdown.totalMinor, JSON.stringify(breakdown)]
      );
      await q("INSERT INTO seat_reservations (trip_id, booking_id, seats, status) VALUES ($1,$2,1,'completed')", [tripId, bookingId]);
      if (opts.method === "wallet") {
        await postTransaction(client, {
          idempotencyKey: `payment-authorise:${bookingId}`,
          externalRef: bookingId,
          memo: "Seed: trip payment authorisation",
          entries: [
            { account: Accounts.wallet(opts.sponsorId), direction: "debit", amountMinor: breakdown.payableMinor, beneficiary: "passenger", memo: "Trip payment reserved" },
            { account: Accounts.refundableAuth(), direction: "credit", amountMinor: breakdown.payableMinor, beneficiary: "platform", memo: "Refundable authorisation" },
          ],
        });
      }
      await settleTripLedger(client, {
        tripId, bookingId, sponsorUserId: opts.sponsorId, driverUserId: opts.driverId, jurisdiction: "Lagos",
        farePolicyVersion: 1, taxPolicyVersion: 1, paymentMethod: opts.method, breakdown, benefit: null,
      });
    }

    await seedCompletedTrip({
      sponsorId: adaId, driverId: musaId, vehicleId: v1, driverPayableFirst: true, category: "Share",
      origin: { lat: 6.6112, lng: 3.3587, label: "Ikeja City Mall", address: "Obafemi Awolowo Way, Ikeja, Lagos" },
      destination: { lat: 6.4491, lng: 3.3937, label: "Lagos Island (Marina)", address: "Marina Road, Lagos Island, Lagos" },
      distanceKm: 18.6, durationMin: 46, method: "wallet", daysAgo: 3, pooled: true,
    });
    await seedCompletedTrip({
      sponsorId: tundeId, driverId: ngoziId, vehicleId: v2, driverPayableFirst: false, category: "Go",
      origin: { lat: 6.5713, lng: 3.3686, label: "Maryland", address: "Ikorodu Road, Maryland, Lagos" },
      destination: { lat: 6.4281, lng: 3.4219, label: "Victoria Island (Adeola Odeku)", address: "Adeola Odeku Street, Victoria Island, Lagos" },
      distanceKm: 16.2, durationMin: 41, method: "card", daysAgo: 1,
    });
    await q("UPDATE driver_profiles SET completed_trips = 2 WHERE user_id = $1", [musaId]);
    await q("UPDATE driver_profiles SET completed_trips = 1 WHERE user_id = $1", [ngoziId]);
    await q("UPDATE driver_availability SET available = TRUE WHERE driver_user_id IN ($1,$2)", [musaId, ngoziId]);

    // ---------------- Welcome audit ----------------
    await q("INSERT INTO audit_events (actor_id, action, entity_type, details) VALUES ($1,'seed.completed','system',$2)", [adminId, JSON.stringify({ users: 15, corridors: corridorDefs.length })]);

    console.log("[seed] done.");
    console.log("------------------------------------------------------------");
    console.log("Demo accounts (password for all: Password123!)");
    console.log("  Passenger : ada / tunde");
    console.log("  Driver    : musa / ngozi (tobi has an expired inspection)");
    console.log("  Fleet     : fleet / investor");
    console.log("  Employer  : hr");
    console.log("  Safety    : safety");
    console.log("  Government: lagosgov");
    console.log("  Partner   : greencharge");
    console.log("  Admin     : admin");
    console.log("------------------------------------------------------------");
    console.log(`Seeded users with password ${DEMO_PASSWORD}`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("[seed] failed:", err);
  process.exit(1);
});

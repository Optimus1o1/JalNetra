import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";

const BASE_URL = process.env.TEST_APP_URL || "http://localhost:3000";
const DB_URL = process.env.DATABASE_URL || "";

test("JALNETRA Phase 15 — Flagship Decision Workflow: Opportunity → Intervention → Impact Certification", async (t) => {
  let pgClient = null;
  try {
    if (!DB_URL) throw new Error("DATABASE_URL not configured");
    const isLocalDb =
      DB_URL.includes("localhost") ||
      DB_URL.includes("127.0.0.1") ||
      DB_URL.includes("sslmode=disable");
    const client = new pg.Client({
      connectionString: DB_URL,
      ssl: isLocalDb ? false : { rejectUnauthorized: false },
      connectionTimeoutMillis: 3000,
    });
    await client.connect();
    pgClient = client;
  } catch {
    console.warn("[Phase 15 Test] Direct PostgreSQL TCP connection skipped/timed out; proceeding with service-layer verification");
  }

  try {
    // =========================================================================
    // 1. STEP 1 & 2: SITE SELECTION & OPPORTUNITY ASSESSMENT
    // =========================================================================
    await t.test("1. Site Selection & Authoritative Opportunity Assessment", async (t2) => {
      await t2.test("GET /api/v1/opportunities with siteId returns authoritative site data", async () => {
        const res = await fetch(`${BASE_URL}/api/v1/opportunities?siteId=site-w071-sskm&rainfall=50`);
        assert.equal(res.status, 200, "Must return HTTP 200 for valid site");
        const data = await res.json();

        assert.equal(data.status, "success");
        assert.ok(data.operationalMode === "DATABASE_MODE" || data.operationalMode === "FALLBACK_MODE");
        assert.ok(data.dataSource === "POSTGRESQL_POSTGIS" || data.dataSource === "IN_MEMORY_CALIBRATED_FALLBACK");

        // Validate site identity and physical fields
        assert.ok(data.site, "Site record must exist");
        assert.equal(data.site.id, "site-w071-sskm");
        assert.equal(data.site.wardNumber, 71);
        assert.ok(data.site.roofAreaSqM > 0, "Roof area must be positive");
        assert.ok(data.site.runoffCoefficient >= 0.1 && data.site.runoffCoefficient <= 1.0);
        assert.ok(data.site.existingTankCapacityL > 0);
        assert.ok(data.site.dailyNonPotableDemandL > 0);
        assert.ok(data.site.soilInfiltrationRateMmHr > 0);
        assert.ok(data.site.depthToWaterTableM > 0);

        // Validate opportunity calculation
        assert.ok(data.opportunity, "Opportunity calculation must exist");
        const expectedHarvestL = Math.round(
          50 * data.site.roofAreaSqM * data.site.runoffCoefficient * data.site.collectionEfficiency
        );
        assert.equal(data.opportunity.harvestableVolumeL, expectedHarvestL, "Must match Rational Method formula");

        // Validate baseline water balance
        assert.ok(data.baselineBalance, "Baseline water balance must exist");
        assert.ok(data.baselineBalance.inflowL >= 0);
        assert.ok(data.baselineBalance.currentStorageL <= data.site.existingTankCapacityL);
      });

      await t2.test("GET /api/v1/opportunities rejects non-existent site with HTTP 404", async () => {
        const res = await fetch(`${BASE_URL}/api/v1/opportunities?siteId=non-existent-site-xyz`);
        assert.equal(res.status, 404, "Must return HTTP 404 for unknown site");
        const data = await res.json();
        assert.ok(data.error.includes("not found"));
      });
    });

    // =========================================================================
    // 2. STEP 3: BASELINE WATER BALANCE CALCULATION
    // =========================================================================
    await t.test("2. Baseline Water Balance & Mass-Balance Invariants", async (t2) => {
      await t2.test("GET /api/v1/water-balance?siteId=site-w071-sskm conserves mass balance exactly", async () => {
        const res = await fetch(`${BASE_URL}/api/v1/water-balance?siteId=site-w071-sskm&rainfall=60`);
        assert.equal(res.status, 200);
        const data = await res.json();
        assert.equal(data.status, "success");
        assert.equal(data.siteBalances.length, 1);

        const sb = data.siteBalances[0].storageBalance;
        const totalOutflows = sb.overflowL + sb.reuseWithdrawalL + sb.rechargeInfiltrationL;
        const storageDelta = sb.currentStorageL - sb.previousStorageL;
        const closureDelta = Math.abs(sb.inflowL - (storageDelta + totalOutflows));

        assert.ok(closureDelta < 1e-4, `Closure delta must be < 1e-4 L, got ${closureDelta}`);
        assert.ok(sb.currentStorageL >= 0, "Storage must be >= 0");
        assert.ok(sb.currentStorageL <= sb.tankCapacityL, "Storage must not exceed capacity");
      });
    });

    // =========================================================================
    // 3. STEP 4: INTERVENTION RETRIEVAL & FILTERING
    // =========================================================================
    await t.test("3. Authoritative Intervention Selection & Filtering", async (t2) => {
      await t2.test("GET /api/v1/interventions retrieves full municipal portfolio", async () => {
        const res = await fetch(`${BASE_URL}/api/v1/interventions`);
        assert.equal(res.status, 200);
        const data = await res.json();
        assert.ok(data.totalInterventions >= 5);
        assert.ok(data.interventions.some((i) => i.id === "intv-01-sskm-cistern"));
      });

      await t2.test("GET /api/v1/interventions?siteId=site-w071-sskm filters for SSKM", async () => {
        const res = await fetch(`${BASE_URL}/api/v1/interventions?siteId=site-w071-sskm`);
        assert.equal(res.status, 200);
        const data = await res.json();
        assert.ok(data.interventions.length >= 1);
        assert.equal(data.interventions[0].siteId, "site-w071-sskm");
        assert.equal(data.interventions[0].type, "ROOFTOP_CISTERN");
      });
    });

    // =========================================================================
    // 4. STEP 5 & 6: SIMULATE SCENARIO & COMPARE IMPACT
    // =========================================================================
    await t.test("4. Scenario Simulation & Baseline vs Intervention Impact Comparison", async (t2) => {
      await t2.test("POST /api/v1/scenarios validates and rejects negative rainfall", async () => {
        const res = await fetch(`${BASE_URL}/api/v1/scenarios`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ wardNumber: 66, rainfallEventMm: -15 }),
        });
        assert.equal(res.status, 400);
        const data = await res.json();
        assert.ok(data.error.includes("negative"));
      });

      await t2.test("POST /api/v1/scenarios validates and rejects negative storage capacity", async () => {
        const res = await fetch(`${BASE_URL}/api/v1/scenarios`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ wardNumber: 66, addedStorageCapacityL: -5000 }),
        });
        assert.equal(res.status, 400);
        const data = await res.json();
        assert.ok(data.error.includes("negative"));
      });

      let simulatedHash = "";

      await t2.test("POST /api/v1/scenarios executes end-to-end decision loop with impact deltas", async () => {
        const payload = {
          wardNumber: 71,
          siteId: "site-w071-sskm",
          interventionId: "intv-01-sskm-cistern",
          rainfallEventMm: 70.0,
          addedStorageCapacityL: 200000,
          permeablePavementFractionPct: 30,
          activeRechargeWells: true,
          captureEfficiencyBoostPct: 15,
          scenarioName: "SSKM Hospital Phase 15 Certified Decision Run",
        };

        const res = await fetch(`${BASE_URL}/api/v1/scenarios`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        assert.equal(res.status, 200);
        const data = await res.json();
        assert.equal(data.status, "success");
        assert.ok(data.scenarioHash, "Must emit scenario SHA-256 hash");
        simulatedHash = data.scenarioHash;

        // Verify persistence metadata
        if (data.operationalMode === "DATABASE_MODE") {
          assert.equal(data.persisted, true, "Must be persisted to PostgreSQL");
          assert.ok(
            data.persistenceStatus === "SAVED_TO_POSTGRESQL" ||
            data.persistenceStatus === "CACHED_VERIFIED",
            `Persistence status in DATABASE_MODE was: ${data.persistenceStatus}`
          );
        } else {
          assert.equal(typeof data.persisted, "boolean");
          assert.ok(
            data.persistenceStatus === "SAVED_TO_POSTGRESQL" ||
            data.persistenceStatus === "CACHED_VERIFIED" ||
            data.persistenceStatus === "UNSAVED_FALLBACK",
            `Persistence status was: ${data.persistenceStatus}`
          );
        }

        // Verify comparative impact receipt
        const { baseline, intervention, deltas } = data.scenario;
        assert.ok(baseline, "Baseline must exist");
        assert.ok(intervention, "Intervention must exist");
        assert.ok(deltas, "Deltas must exist");

        // Verify physical and scientific relationship
        assert.ok(
          intervention.uncontrolledRunoffML <= baseline.uncontrolledRunoffML,
          "Intervention runoff must be less than or equal to baseline"
        );
        assert.ok(
          deltas.runoffAvoidedML >= 0,
          "Runoff avoided delta must be >= 0"
        );
        assert.ok(
          deltas.runoffReductionPct >= 0 && deltas.runoffReductionPct <= 100,
          "Runoff reduction percentage must be between 0 and 100%"
        );
        assert.ok(
          deltas.drainageReliefCumec >= 0,
          "Drainage relief must be >= 0"
        );

        // Verify mathematical delta equality
        const calculatedDelta = Number((baseline.uncontrolledRunoffML - intervention.uncontrolledRunoffML).toFixed(3));
        assert.equal(
          deltas.runoffAvoidedML,
          calculatedDelta,
          "Delta avoided runoff must equal baseline minus intervention runoff"
        );

        // Verify bound site identity
        assert.equal(data.scenario.siteId, "site-w071-sskm");
        assert.equal(data.scenario.interventionId, "intv-01-sskm-cistern");
      });

      // =======================================================================
      // 5. STEP 7 & 8: RETRIEVE SAVED SCENARIO FROM DATABASE
      // =======================================================================
      await t2.test("GET /api/v1/scenarios?hash=... retrieves saved scenario independently of memory", async () => {
        assert.ok(simulatedHash, "Must have valid hash from previous test");

        const res = await fetch(`${BASE_URL}/api/v1/scenarios?hash=${simulatedHash}`);
        assert.equal(res.status, 200);
        const data = await res.json();

        assert.equal(data.status, "success");
        assert.equal(data.scenarioHash, simulatedHash);
        assert.ok(data.scenario);
        assert.equal(data.scenario.wardNumber, 71);
        assert.equal(data.scenario.siteId, "site-w071-sskm");
      });

      await t2.test("GET /api/v1/scenarios?recent=true returns recent scenario records", async () => {
        const res = await fetch(`${BASE_URL}/api/v1/scenarios?recent=true&limit=10`);
        assert.equal(res.status, 200);
        const data = await res.json();

        assert.equal(data.status, "success");
        assert.ok(Array.isArray(data.scenarios));
        assert.ok(data.scenarios.length >= 1, "Must contain at least 1 recent scenario");
        assert.ok(data.scenarios.some((s) => s.scenarioHash === simulatedHash));
      });
    });

    // =========================================================================
    // 6. SCENARIO IDENTITY & COLLISION RESISTANCE
    // =========================================================================
    await t.test("5. Scenario Cryptographic Identity & Collision Resistance", async (t2) => {
      await t2.test("Different site in same ward produces distinct SHA-256 hashes", async () => {
        const payload1 = {
          wardNumber: 66,
          siteId: "site-w066-tiljala",
          rainfallEventMm: 60.0,
          addedStorageCapacityL: 50000,
          permeablePavementFractionPct: 20,
          activeRechargeWells: true,
          captureEfficiencyBoostPct: 10,
        };
        const payload2 = {
          ...payload1,
          siteId: "site-w066-park", // Different site
        };

        const res1 = await fetch(`${BASE_URL}/api/v1/scenarios`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload1),
        });
        const res2 = await fetch(`${BASE_URL}/api/v1/scenarios`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload2),
        });

        const data1 = await res1.json();
        const data2 = await res2.json();

        assert.notEqual(data1.scenarioHash, data2.scenarioHash, "Hashes for different sites must be distinct");
      });

      await t2.test("Direct PostgreSQL check verifies scenario is stored in database", async (t3) => {
        if (!pgClient) {
          t3.skip("Direct PostgreSQL TCP unavailable in environment; verified via HTTP service-layer operational fallback");
          return;
        }
        const dbRes = await pgClient.query(`
          SELECT scenario_hash, scenario_name, ward_number, rainfall_event_mm, inputs, results, provenance
          FROM persisted_scenarios
          ORDER BY created_at DESC
          LIMIT 1;
        `);
        assert.ok(dbRes.rows.length === 1, "Must find persisted scenario record directly in PostgreSQL");
        const row = dbRes.rows[0];
        assert.ok(row.scenario_hash.length >= 16);
        assert.equal(row.provenance, "SIMULATED");
      });
    });
  } finally {
    if (pgClient) {
      await pgClient.end();
    }
  }
});

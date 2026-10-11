import test from "node:test";
import assert from "node:assert/strict";

import {
  canonicalizeScenarioInputs,
  computeCanonicalScenarioHash,
  serializeCanonicalScenario,
  generateScenarioHash,
  computeSiteFingerprint,
  SCENARIO_CALCULATION_VERSION,
  SCENARIO_MODEL_VERSION,
} from "../lib/domain/scenarioCache.ts";

import {
  validateScientificInputs,
} from "../lib/domain/scientificValidation.ts";

import {
  evaluateScenarioSensitivity,
} from "../lib/domain/sensitivityAnalysis.ts";

import {
  METRIC_DICTIONARY,
  interpretDelta,
} from "../lib/domain/scientificDictionary.ts";

const MOCK_SITE = {
  id: "site-w071-sskm",
  siteName: "SSKM Medical College Hospital Campus",
  wardNumber: 71,
  roofAreaSqM: 4500,
  openGroundAreaSqM: 3200,
  totalCatchmentAreaSqM: 7700,
  runoffCoefficient: 0.85,
  collectionEfficiency: 0.85,
  existingTankCapacityL: 120000,
  currentTankStorageL: 45000,
  dailyNonPotableDemandL: 55000,
  soilInfiltrationRateMmHr: 12.5,
  depthToWaterTableM: 4.8,
  rechargeSuitability: "EXCELLENT",
};

const BASE_URL = process.env.TEST_APP_URL || "http://localhost:3000";
const DB_URL =
  process.env.DATABASE_URL ||
  "postgresql://jalnetra_app:JalNetra2026PostgresSecure%21@db.mmnwbougzgmcootdggqv.supabase.co:5432/postgres";

test("JALNETRA Phase 16 — Scientific Trust, Scenario Reproducibility & Uncertainty Guardrails Certification", async (t) => {
    // =========================================================================
    // 1. CANONICALIZATION & CRYPTOGRAPHIC IDENTITY INVARIANTS
    // =========================================================================
    await t.test("1. Scenario Canonicalization & Cryptographic Identity Invariants", async (t2) => {
      await t2.test("Canonicalization is invariant to input key order", () => {
        const rawA = {
          wardNumber: 66,
          rainfallEventMm: 65,
          addedStorageCapacityL: 80000,
          permeablePavementFractionPct: 25,
          activeRechargeWells: true,
          captureEfficiencyBoostPct: 15,
        };
        const rawB = {
          captureEfficiencyBoostPct: 15,
          activeRechargeWells: true,
          permeablePavementFractionPct: 25,
          addedStorageCapacityL: 80000,
          rainfallEventMm: 65,
          wardNumber: 66,
        };

        const canonA = canonicalizeScenarioInputs(rawA);
        const canonB = canonicalizeScenarioInputs(rawB);

        assert.deepEqual(canonA, canonB, "Canonical representations must be deeply identical");
        assert.equal(
          serializeCanonicalScenario(canonA),
          serializeCanonicalScenario(canonB),
          "Serialized canonical strings must match exactly"
        );
        assert.equal(
          computeCanonicalScenarioHash(canonA),
          computeCanonicalScenarioHash(canonB),
          "SHA-256 hashes must be completely identical regardless of key order"
        );
      });

      await t2.test("Canonicalization normalizes equivalent numeric representations", () => {
        const rawNumeric = { rainfallEventMm: 70, addedStorageCapacityL: 80000 };
        const rawFloat = { rainfallEventMm: 70.0, addedStorageCapacityL: 80000.0 };
        const rawString = { rainfallEventMm: "70.0", addedStorageCapacityL: "80000" };

        const hash1 = generateScenarioHash(rawNumeric);
        const hash2 = generateScenarioHash(rawFloat);
        const hash3 = generateScenarioHash(rawString);

        assert.equal(hash1, hash2, "70 vs 70.0 must yield identical scenario hashes");
        assert.equal(hash1, hash3, "70 vs '70.0' must yield identical scenario hashes");
      });

      await t2.test("Canonicalization fills explicit engineering defaults for omitted fields", () => {
        const minimalRaw = { wardNumber: 71 };
        const canonical = canonicalizeScenarioInputs(minimalRaw);

        assert.equal(canonical.wardNumber, 71);
        assert.equal(canonical.rainfallEventMm, 65.0, "Default rainfall must be 65.0 mm");
        assert.equal(canonical.addedStorageCapacityL, 80_000, "Default added storage must be 80,000 L");
        assert.equal(canonical.permeablePavementFractionPct, 25.0, "Default permeable pavement must be 25.0%");
        assert.equal(canonical.activeRechargeWells, true, "Default active recharge wells must be true");
        assert.equal(canonical.captureEfficiencyBoostPct, 15.0, "Default efficiency boost must be 15.0%");
      });

      await t2.test("Site physical baseline changes produce distinct cryptographic fingerprints", () => {
        const siteA = {
          roofAreaSqM: 4500,
          runoffCoefficient: 0.85,
          existingTankCapacityL: 150000,
        };
        const siteB = {
          roofAreaSqM: 5200, // modified roof area
          runoffCoefficient: 0.85,
          existingTankCapacityL: 150000,
        };

        const fpA = computeSiteFingerprint(siteA);
        const fpB = computeSiteFingerprint(siteB);

        assert.notEqual(fpA, fpB, "Different site physical baselines must yield distinct fingerprints");

        const hashA = generateScenarioHash({ site: siteA });
        const hashB = generateScenarioHash({ site: siteB });
        assert.notEqual(hashA, hashB, "Different site baselines must yield distinct scenario hashes");
      });

      await t2.test("Perturbing any result-changing parameter produces a distinct SHA-256 hash", () => {
        const base = {
          wardNumber: 66,
          rainfallEventMm: 65,
          addedStorageCapacityL: 80000,
          permeablePavementFractionPct: 25,
          activeRechargeWells: true,
          captureEfficiencyBoostPct: 15,
          siteId: "site-w066-science-city",
          interventionId: "intv-w066-cistern",
        };
        const baseHash = generateScenarioHash(base);

        // Perturb rainfall
        assert.notEqual(
          generateScenarioHash({ ...base, rainfallEventMm: 65.5 }),
          baseHash,
          "Rainfall perturbation must change hash"
        );

        // Perturb storage
        assert.notEqual(
          generateScenarioHash({ ...base, addedStorageCapacityL: 85000 }),
          baseHash,
          "Storage perturbation must change hash"
        );

        // Perturb permeable pavement
        assert.notEqual(
          generateScenarioHash({ ...base, permeablePavementFractionPct: 30 }),
          baseHash,
          "Pavement perturbation must change hash"
        );

        // Perturb recharge wells
        assert.notEqual(
          generateScenarioHash({ ...base, activeRechargeWells: false }),
          baseHash,
          "Recharge wells toggle must change hash"
        );

        // Perturb siteId
        assert.notEqual(
          generateScenarioHash({ ...base, siteId: "site-w066-mirania-canal" }),
          baseHash,
          "Different site must change hash"
        );

        // Perturb interventionId
        assert.notEqual(
          generateScenarioHash({ ...base, interventionId: "intv-w066-permeable" }),
          baseHash,
          "Different intervention must change hash"
        );

        // Calculation version bump
        assert.notEqual(
          generateScenarioHash(base, "2.2.0", SCENARIO_MODEL_VERSION),
          baseHash,
          "Calculation version bump must change hash"
        );

        // Model version bump
        assert.notEqual(
          generateScenarioHash(base, SCENARIO_CALCULATION_VERSION, "1.5.0"),
          baseHash,
          "Model version bump must change hash"
        );
      });
    });

    // =========================================================================
    // 2. SCIENTIFIC VALIDATION & MODEL APPLICABILITY BOUNDS
    // =========================================================================
    await t.test("2. Scientific Input Validation & Model Applicability Bounds", async (t2) => {
      await t2.test("Rejects unphysical negative or non-finite inputs", () => {
        // Negative rainfall
        const negRain = validateScientificInputs({ rainfallEventMm: -10 });
        assert.equal(negRain.valid, false);
        assert.ok(negRain.errors.some((e) => e.message.includes("cannot be negative")));

        // Negative storage
        const negStorage = validateScientificInputs({ addedStorageCapacityL: -5000 });
        assert.equal(negStorage.valid, false);
        assert.ok(negStorage.errors.some((e) => e.message.includes("cannot be negative")));

        // Permeable pavement > 100%
        const badPavement = validateScientificInputs({ permeablePavementFractionPct: 105 });
        assert.equal(badPavement.valid, false);
        assert.ok(badPavement.errors.some((e) => e.message.includes("between 0% and 100%")));

        // Non-finite value
        const nanRain = validateScientificInputs({ rainfallEventMm: NaN });
        assert.equal(nanRain.valid, false);
        assert.ok(nanRain.errors.some((e) => e.message.includes("finite")));
      });

      await t2.test("Flags sub-threshold precipitation (<1.0 mm) with caution warning", () => {
        const subThreshold = validateScientificInputs({ rainfallEventMm: 0.5 });
        assert.equal(subThreshold.valid, true);
        assert.equal(subThreshold.applicabilityState, "SUB_THRESHOLD_STORM");
        assert.ok(subThreshold.warnings.some((w) => w.includes("initial depression storage")));
      });

      await t2.test("Flags extreme deluge storms (>250 mm) with extreme storm caution", () => {
        const extremeStorm = validateScientificInputs({ rainfallEventMm: 300 });
        assert.equal(extremeStorm.valid, true);
        assert.equal(extremeStorm.applicabilityState, "EXTRAPOLATION_WARNING");
        assert.ok(extremeStorm.warnings.some((w) => w.includes("exceeds linear Rational Method boundary")));
      });

      await t2.test("Flags shallow water table (<1.0 m) with hydrogeological restriction", () => {
        const shallowCheck = validateScientificInputs({
          rainfallEventMm: 65,
          activeRechargeWells: true,
          depthToWaterTableM: 0.8,
        });
        assert.equal(shallowCheck.valid, true);
        assert.equal(shallowCheck.applicabilityState, "HYDROGEOLOGICALLY_RESTRICTED");
        assert.ok(shallowCheck.warnings.some((w) => w.includes("Water table is critically shallow")));
      });
    });

    // =========================================================================
    // 3. DETERMINISTIC SENSITIVITY ANALYSIS (ZERO FABRICATED PROBABILITIES)
    // =========================================================================
    await t.test("3. Deterministic Sensitivity Analysis Engine", async (t2) => {
      await t2.test("Computes bounded deterministic sensitivity without fake Monte Carlo intervals", () => {
        const sites = [MOCK_SITE];
        const nominalRain = 65;
        const nominalAvoidedML = 1.85;

        const sensitivity = evaluateScenarioSensitivity(sites, nominalRain, nominalAvoidedML);

        // Verify structure
        assert.equal(sensitivity.provenance, "SIMULATED");
        assert.ok(sensitivity.methodology.includes("Deterministic local gradient perturbation"));
        assert.ok(sensitivity.harvestableVolumeMLRange, "Harvestable volume range must exist");
        assert.ok(sensitivity.runoffAvoidedMLRange, "Runoff avoided range must exist");

        // Verify mathematical bounding: min <= nominal <= max
        const hRange = sensitivity.harvestableVolumeMLRange;
        assert.ok(hRange.min <= hRange.nominal, `Min ${hRange.min} must be <= Nominal ${hRange.nominal}`);
        assert.ok(hRange.nominal <= hRange.max, `Nominal ${hRange.nominal} must be <= Max ${hRange.max}`);
        assert.ok(hRange.swingPct > 0, "Swing percentage must be strictly positive");

        const rRange = sensitivity.runoffAvoidedMLRange;
        assert.ok(rRange.min <= rRange.nominal, `Min ${rRange.min} must be <= Nominal ${rRange.nominal}`);
        assert.ok(rRange.nominal <= rRange.max, `Nominal ${rRange.nominal} must be <= Max ${rRange.max}`);

        // Verify non-negativity
        assert.ok(hRange.min >= 0, "Sensitivity harvest min must be non-negative");
        assert.ok(rRange.min >= 0, "Sensitivity runoff avoided min must be non-negative");

        // Verify parameter impacts
        assert.equal(sensitivity.parameterImpacts.length, 3);
        assert.ok(sensitivity.parameterImpacts.some((p) => p.parameter.includes("Precipitation Depth")));
        assert.ok(sensitivity.parameterImpacts.some((p) => p.parameter.includes("Runoff Coefficient")));
        assert.ok(sensitivity.parameterImpacts.some((p) => p.parameter.includes("Collection Efficiency")));
      });
    });

    // =========================================================================
    // 4. SCIENTIFIC METRIC DICTIONARY & DELTA SEMANTICS
    // =========================================================================
    await t.test("4. Central Scientific Metric Dictionary & Semantics", async (t2) => {
      await t2.test("Dictionary categorizes core metrics and maps canonical units", () => {
        assert.equal(METRIC_DICTIONARY.harvestableVolumeL.category, "MODELED");
        assert.equal(METRIC_DICTIONARY.harvestableVolumeL.canonicalUnit, "L");

        assert.equal(METRIC_DICTIONARY.uncontrolledRunoffL.category, "MODELED");
        assert.equal(METRIC_DICTIONARY.uncontrolledRunoffL.canonicalUnit, "L");

        assert.equal(METRIC_DICTIONARY.drainageReliefCumec.category, "MODELED");
        assert.equal(METRIC_DICTIONARY.drainageReliefCumec.canonicalUnit, "cumecs");
      });

      await t2.test("Delta semantics correctly evaluate beneficial vs detrimental changes", () => {
        // Runoff reduction is positive impact
        const runoffDelta = interpretDelta("uncontrolledRunoffML", -1.2);
        assert.equal(runoffDelta.sign, "-");
        assert.equal(runoffDelta.significance, "BENEFICIAL");

        // Storage capture increase is positive impact
        const captureDelta = interpretDelta("capturedIncreaseML", 0.8);
        assert.equal(captureDelta.sign, "+");
        assert.equal(captureDelta.significance, "BENEFICIAL");
      });
    });

    // =========================================================================
    // 5. END-TO-END SCENARIO PERSISTENCE & DYNAMIC REPRODUCIBILITY VERIFICATION
    // =========================================================================
    await t.test("5. End-to-End Scenario Persistence & Reproducibility Verification", async (t2) => {
      let createdHash = "";

      await t2.test("POST /api/v1/scenarios executes with validation, sensitivity, and site snapshot", async () => {
        const payload = {
          wardNumber: 71,
          siteId: "site-w071-sskm",
          rainfallEventMm: 70.0,
          addedStorageCapacityL: 100_000,
          permeablePavementFractionPct: 30.0,
          activeRechargeWells: true,
          captureEfficiencyBoostPct: 15.0,
          scenarioName: "SSKM Hospital Phase 16 Trust Certification Strategy",
        };

        const res = await fetch(`${BASE_URL}/api/v1/scenarios`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        assert.equal(res.status, 200, "Must return HTTP 200");
        const data = await res.json();

        assert.equal(data.status, "success");
        assert.ok(data.scenarioHash, "Must return a SHA-256 scenario hash");
        assert.equal(data.scenarioHash.length, 24, "Hash must be 24-character hexadecimal");
        createdHash = data.scenarioHash;

        // Verify Phase 16 enrichment
        assert.ok(data.validation, "Must include scientific validation report");
        assert.equal(data.validation.qualityState, "VALID");
        assert.equal(data.validation.applicabilityState, "WITHIN_VALID_REGIME");
        assert.ok(Array.isArray(data.validation.assumptions));

        assert.ok(data.sensitivity, "Must include deterministic sensitivity analysis");
        assert.ok(data.sensitivity.harvestableVolumeMLRange.nominal > 0);
        assert.ok(data.sensitivity.runoffAvoidedMLRange.nominal >= 0);

        // Verify persistence to PostgreSQL or resilient operational fallback
        if (data.operationalMode === "DATABASE_MODE") {
          assert.equal(data.persisted, true, "Must be persisted to PostgreSQL in DATABASE_MODE");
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
            `Persistence status must be valid: got ${data.persistenceStatus}`
          );
        }
      });

      await t2.test("GET /api/v1/scenarios?hash=...&verify=true dynamically verifies exact reproducibility", async () => {
        assert.ok(createdHash, "Previous test must have created a scenario hash");

        const res = await fetch(`${BASE_URL}/api/v1/scenarios?hash=${createdHash}&verify=true`);
        assert.equal(res.status, 200, "Must return HTTP 200");
        const data = await res.json();

        assert.equal(data.scenarioHash, createdHash);
        assert.ok(
          data.source.includes("POSTGRESQL") || data.source.includes("IN_MEMORY"),
          `Source must be valid: got ${data.source}`
        );

        // Verify dynamic re-simulation check
        assert.ok(data.verification, "Must include dynamic verification report");
        assert.equal(data.verification.verified, true, "Scenario must be 100% reproducible");
        assert.equal(data.verification.exactMatch, true, "Recomputed deltas must match stored deltas");

        // Verify reproducibility contract
        assert.ok(data.reproducibility.reproducible, "Reproducibility flag must be true");
        assert.equal(data.reproducibility.calculationVersion, SCENARIO_CALCULATION_VERSION);

        // Verify saved inputs contain full site snapshot
        assert.ok(data.inputs.canonicalInputs, "Saved record must contain canonical inputs");
        assert.ok(data.inputs.siteSnapshot, "Saved record must contain site snapshot");
        assert.equal(data.inputs.siteSnapshot.id, "site-w071-sskm");
        assert.ok(data.inputs.siteSnapshot.roofAreaSqM > 0);

        // Verify sensitivity persisted in results
        assert.ok(data.scenario.sensitivityAnalysis, "Sensitivity analysis must be persisted in results");
      });

      await t2.test("POST /api/v1/scenarios rejects unphysical inputs with HTTP 400", async () => {
        // Negative rainfall
        const resNegRain = await fetch(`${BASE_URL}/api/v1/scenarios`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rainfallEventMm: -25 }),
        });
        assert.equal(resNegRain.status, 400, "Must reject negative rainfall with HTTP 400");
        const dataNegRain = await resNegRain.json();
        assert.ok(dataNegRain.error.includes("Validation failed") || dataNegRain.error.includes("negative"));

        // Permeable pavement > 100%
        const resBadPave = await fetch(`${BASE_URL}/api/v1/scenarios`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ permeablePavementFractionPct: 150 }),
        });
        assert.equal(resBadPave.status, 400, "Must reject >100% pavement with HTTP 400");
      });
    });

    // =========================================================================
    // 6. ENRICHED METADATA ON CORE CIRCULAR-WATER DECISION ROUTES
    // =========================================================================
    await t.test("6. Enriched Scientific Metadata on Core Decision Routes", async (t2) => {
      await t2.test("GET /api/v1/opportunities returns data quality & assumptions", async () => {
        const res = await fetch(`${BASE_URL}/api/v1/opportunities?siteId=site-w071-sskm&rainfall=65`);
        assert.equal(res.status, 200);
        const data = await res.json();

        assert.equal(data.dataQuality, "VALID");
        assert.equal(data.calculationVersion, SCENARIO_CALCULATION_VERSION);
        assert.equal(data.metricCategory, "MODELED");
        assert.ok(Array.isArray(data.assumptions) && data.assumptions.length > 0);
      });

      await t2.test("GET /api/v1/water-balance returns data quality & assumptions", async () => {
        const res = await fetch(`${BASE_URL}/api/v1/water-balance?siteId=site-w071-sskm&rainfall=65`);
        assert.equal(res.status, 200);
        const data = await res.json();

        assert.equal(data.dataQuality, "VALID");
        assert.equal(data.calculationVersion, SCENARIO_CALCULATION_VERSION);
        assert.equal(data.metricCategory, "MODELED");
        assert.ok(Array.isArray(data.assumptions) && data.assumptions.length > 0);
      });

      await t2.test("GET /api/v1/demand returns data quality & assumptions", async () => {
        const res = await fetch(`${BASE_URL}/api/v1/demand?ward=71`);
        assert.equal(res.status, 200);
        const data = await res.json();

        assert.equal(data.dataQuality, "ESTIMATED");
        assert.equal(data.metricCategory, "ASSUMED");
        assert.ok(Array.isArray(data.assumptions) && data.assumptions.length > 0);
      });

      await t2.test("GET /api/v1/recharge returns data quality & assumptions", async () => {
        const res = await fetch(`${BASE_URL}/api/v1/recharge?ward=71`);
        assert.equal(res.status, 200);
        const data = await res.json();

        assert.equal(data.dataQuality, "VALID");
        assert.equal(data.metricCategory, "MODELED");
        assert.ok(Array.isArray(data.assumptions) && data.assumptions.length > 0);
      });
    });
});

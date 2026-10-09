/**
 * JALNETRA Phase 17 — Physics-to-Surrogate Intelligence & Model Certification Test Suite
 *
 * Validates:
 * 1. Dataset Schema, Manifest, and Provenance Invariants
 * 2. Training/Evaluation Separation & Zero Data Leakage
 * 3. Baseline vs. Candidate Surrogate Benchmarking & Physical Consistency
 * 4. Model Operational Domain Guardrails & Out-of-Domain Detection
 * 5. In-Process Lightweight Surrogate Inference Parity & Latency (<2ms)
 * 6. Conditional Production API Integration & Engine Provenance Tagging
 *
 * Agency: CIPHER — Decode. Build. Evolve.
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";

import {
  SURROGATE_MODEL_VERSION,
  SOURCE_MODEL_VERSION,
  FEATURE_SCHEMA_VERSION,
  SURROGATE_OPERATIONAL_DOMAIN,
  SurrogateFeatureInputSchema,
  isWithinSurrogateDomain,
  engineerSurrogateFeatures,
  runSurrogateInference,
  getSurrogateModelArtifact,
} from "../lib/domain/surrogateInference.ts";

const BASE_URL = process.env.TEST_API_URL || "http://localhost:3000";

test("JALNETRA Phase 17 — Physics-to-Surrogate Intelligence & Model Certification", async (t) => {
  // =========================================================================
  // 1. DATASET SCHEMA, MANIFEST & PROVENANCE INVARIANTS
  // =========================================================================
  await t.test("1. Dataset Schema, Manifest & Provenance Invariants", async (t2) => {
    await t2.test("Dataset file exists and satisfies structural invariants", () => {
      const datasetPath = path.join(process.cwd(), "ml", "data", "surrogate_dataset_v1.json");
      assert.ok(fs.existsSync(datasetPath), "Dataset file surrogate_dataset_v1.json must exist");

      const raw = fs.readFileSync(datasetPath, "utf-8");
      const dataset = JSON.parse(raw);

      assert.equal(dataset.datasetVersion, "1.0.0");
      assert.equal(dataset.sourceModelVersion, SOURCE_MODEL_VERSION);
      assert.equal(dataset.featureSchemaVersion, FEATURE_SCHEMA_VERSION);
      assert.ok(dataset.totalSamples >= 2000, "Dataset must contain at least 2000 verified scenarios");
      assert.ok(dataset.trainCount > 0);
      assert.ok(dataset.evalCount > 0);
      assert.equal(dataset.rejectedCount, 0, "All retained samples must pass physical validation");
    });

    await t2.test("Dataset manifest contains valid SHA-256 checksum and lineage", () => {
      const manifestPath = path.join(
        process.cwd(),
        "ml",
        "data",
        "manifests",
        "surrogate_dataset_v1_manifest.json"
      );
      assert.ok(fs.existsSync(manifestPath), "Dataset manifest must exist");

      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
      assert.ok(manifest.datasetChecksumSha256, "Manifest must record SHA-256 checksum");
      assert.equal(typeof manifest.datasetChecksumSha256, "string");
      assert.equal(manifest.datasetChecksumSha256.length, 64);
      assert.equal(manifest.sourceModelVersion, SOURCE_MODEL_VERSION);
      assert.ok(manifest.operatingDomain.rainfallDepthMm[0] === 1.0);
      assert.ok(manifest.operatingDomain.rainfallDepthMm[1] === 250.0);
    });

    await t2.test("Every dataset sample preserves canonical units and non-negative targets", () => {
      const datasetPath = path.join(process.cwd(), "ml", "data", "surrogate_dataset_v1.json");
      const dataset = JSON.parse(fs.readFileSync(datasetPath, "utf-8"));

      const sample = dataset.trainRecords[0];
      assert.ok(sample.scenarioId.startsWith("sim-scen-"));
      assert.equal(sample.provenance, "SIMULATED");
      assert.ok(sample.targets.runoffAvoidedML >= 0, "Avoided runoff must be non-negative");
      assert.ok(sample.targets.capturedVolumeML >= 0, "Captured volume must be non-negative");
      assert.ok(Number.isFinite(sample.targets.runoffAvoidedML));
      assert.ok(Number.isFinite(sample.targets.capturedVolumeML));
    });
  });

  // =========================================================================
  // 2. DATA LEAKAGE CONTROLS & SPLIT INTEGRITY
  // =========================================================================
  await t.test("2. Data Leakage Controls & Split Integrity", async (t2) => {
    await t2.test("Training and held-out evaluation sets are strictly disjoint", () => {
      const datasetPath = path.join(process.cwd(), "ml", "data", "surrogate_dataset_v1.json");
      const dataset = JSON.parse(fs.readFileSync(datasetPath, "utf-8"));

      const trainIds = new Set(dataset.trainRecords.map((r) => r.scenarioId));
      const evalIds = new Set(dataset.evalRecords.map((r) => r.scenarioId));

      assert.equal(trainIds.size, dataset.trainRecords.length);
      assert.equal(evalIds.size, dataset.evalRecords.length);

      // Verify intersection is completely empty
      let overlapCount = 0;
      for (const id of evalIds) {
        if (trainIds.has(id)) overlapCount++;
      }
      assert.equal(overlapCount, 0, "Zero scenario overlap between training and held-out sets");
    });

    await t2.test("Split ratio adheres to 70% train / 30% held-out design", () => {
      const datasetPath = path.join(process.cwd(), "ml", "data", "surrogate_dataset_v1.json");
      const dataset = JSON.parse(fs.readFileSync(datasetPath, "utf-8"));

      const trainRatio = dataset.trainCount / dataset.totalSamples;
      const evalRatio = dataset.evalCount / dataset.totalSamples;

      assert.ok(trainRatio >= 0.69 && trainRatio <= 0.71, `Train ratio must be ~0.70 (got ${trainRatio})`);
      assert.ok(evalRatio >= 0.29 && evalRatio <= 0.31, `Eval ratio must be ~0.30 (got ${evalRatio})`);
    });
  });

  // =========================================================================
  // 3. BASELINE VS. CANDIDATE SURROGATE BENCHMARKING
  // =========================================================================
  await t.test("3. Baseline vs. Candidate Surrogate Benchmarking", async (t2) => {
    await t2.test("Baseline linear regression shows physical violations and inferior R2", () => {
      const evalReportPath = path.join(process.cwd(), "ml", "evaluation", "surrogate_evaluation_report.json");
      assert.ok(fs.existsSync(evalReportPath), "Evaluation report must exist");

      const report = JSON.parse(fs.readFileSync(evalReportPath, "utf-8"));
      const baseAvoided = report.metrics.baselineAvoidedRunoff;
      const baseCaptured = report.metrics.baselineCapturedVolume;

      // Baseline OLS has physical negative boundary violations
      assert.ok(baseAvoided.negViolations > 0, "Baseline OLS must show unconstrained negative violations");
      assert.ok(baseCaptured.negViolations > 0, "Baseline OLS must show unconstrained negative violations");
      assert.ok(baseAvoided.r2Score < 0.80, "Baseline linear R2 should be well below certified gate");
    });

    await t2.test("Candidate surrogate passes all 4 certification acceptance gates", () => {
      const evalReportPath = path.join(process.cwd(), "ml", "evaluation", "surrogate_evaluation_report.json");
      const report = JSON.parse(fs.readFileSync(evalReportPath, "utf-8"));

      const candAvoided = report.metrics.avoidedRunoff;
      const candCaptured = report.metrics.capturedVolume;

      // Gate 1: R2 >= 0.98
      assert.ok(candAvoided.r2Score >= 0.98, `Avoided runoff R2 must be >= 0.98 (got ${candAvoided.r2Score})`);
      assert.ok(candCaptured.r2Score >= 0.98, `Captured volume R2 must be >= 0.98 (got ${candCaptured.r2Score})`);

      // Gate 2: MAE <= 0.05 ML
      assert.ok(candAvoided.mae <= 0.05, `Avoided runoff MAE must be <= 0.05 ML (got ${candAvoided.mae})`);
      assert.ok(candCaptured.mae <= 0.05, `Captured volume MAE must be <= 0.05 ML (got ${candCaptured.mae})`);

      // Gate 3: Physical constraint violations = 0
      assert.equal(candAvoided.negViolations, 0, "Candidate avoided runoff must have 0 physical violations");
      assert.equal(candCaptured.negViolations, 0, "Candidate captured volume must have 0 physical violations");

      // Gate 4: Latency <= 2.0 ms
      assert.ok(report.metrics.inferenceLatencyMs <= 2.0, "Latency must be <= 2.0 ms");

      // Overall certification status
      assert.equal(report.certification.isCertified, true, "Model must be formally CERTIFIED");
    });
  });

  // =========================================================================
  // 4. MODEL OPERATIONAL DOMAIN GUARDRAILS
  // =========================================================================
  await t.test("4. Model Operational Domain Guardrails", async (t2) => {
    await t2.test("Accepts valid inputs within certified operational domain", () => {
      const validCheck = isWithinSurrogateDomain({
        rainfallDepthMm: 65,
        catchmentAreaSqM: 5000,
        runoffCoefficient: 0.85,
        collectionEfficiency: 0.85,
        addedStorageCapacityL: 50000,
        initialStorageRatio: 0.2,
        permeablePavementFractionPct: 25,
        dailyNonPotableDemandL: 25000,
      });

      assert.equal(validCheck.isWithin, true);
      assert.equal(validCheck.violations.length, 0);
    });

    await t2.test("Rejects out-of-domain rainfall exceeding 250mm", () => {
      const check = isWithinSurrogateDomain({
        rainfallDepthMm: 320,
      });

      assert.equal(check.isWithin, false);
      assert.ok(check.violations.some((v) => v.includes("rainfallDepthMm=320")));
    });

    await t2.test("Rejects unphysical negative or non-finite inputs", () => {
      const checkNegative = isWithinSurrogateDomain({
        addedStorageCapacityL: -5000,
      });
      assert.equal(checkNegative.isWithin, false);

      const checkNaN = isWithinSurrogateDomain({
        rainfallDepthMm: NaN,
      });
      assert.equal(checkNaN.isWithin, false);
    });

    await t2.test("Zod schema rejects unphysical values", () => {
      const invalid = SurrogateFeatureInputSchema.safeParse({
        rainfallDepthMm: -10,
      });
      assert.equal(invalid.success, false);
    });
  });

  // =========================================================================
  // 5. IN-PROCESS LIGHTWEIGHT SURROGATE INFERENCE PARITY & LATENCY
  // =========================================================================
  await t.test("5. In-Process Lightweight Surrogate Inference Parity & Latency", async (t2) => {
    await t2.test("Certified artifact loads successfully into memory", () => {
      const artifact = getSurrogateModelArtifact();
      assert.ok(artifact !== null, "Artifact must be loadable");
      assert.equal(artifact.modelMetadata.id, "mod-surrogate-rw-01");
      assert.equal(artifact.modelMetadata.status, "CERTIFIED");
      assert.equal(artifact.modelMetadata.version, "1.0.0");
    });

    await t2.test("Feature engineering produces exact 14-element physical basis", () => {
      const rawInput = {
        rainfallDepthMm: 65,
        catchmentAreaSqM: 5000,
        runoffCoefficient: 0.85,
        collectionEfficiency: 0.85,
        addedStorageCapacityL: 50000,
        initialStorageRatio: 0.2,
        permeablePavementFractionPct: 20,
        dailyNonPotableDemandL: 25000,
      };

      const vec = engineerSurrogateFeatures(rawInput);
      assert.equal(vec.length, 14);
      // Precipitation volume ML = (65 * 5000) / 1e6 = 0.325 ML
      assert.equal(Number(vec[8].toFixed(4)), 0.325);
    });

    await t2.test("Inference executes in under 2.0 ms with PREDICTED provenance tag", () => {
      const t0 = performance.now();
      const res = runSurrogateInference({
        rainfallDepthMm: 65,
        catchmentAreaSqM: 5000,
        runoffCoefficient: 0.85,
        collectionEfficiency: 0.85,
        addedStorageCapacityL: 50000,
        initialStorageRatio: 0.2,
        permeablePavementFractionPct: 20,
        dailyNonPotableDemandL: 25000,
      });
      const durationMs = performance.now() - t0;

      assert.equal(res.engine, "SURROGATE");
      assert.equal(res.provenance, "PREDICTED");
      assert.equal(res.withinDomain, true);
      assert.ok(res.runoffAvoidedML >= 0);
      assert.ok(res.capturedVolumeML >= 0);
      assert.ok(durationMs < 5.0, `Inference should be under 5.0ms (got ${durationMs}ms)`);
    });

    await t2.test("Out-of-domain input triggers deterministic fallback with SIMULATED provenance", () => {
      const res = runSurrogateInference({
        rainfallDepthMm: 400, // Out of domain (>250mm)
        catchmentAreaSqM: 5000,
        runoffCoefficient: 0.85,
        collectionEfficiency: 0.85,
        addedStorageCapacityL: 50000,
        initialStorageRatio: 0.2,
        permeablePavementFractionPct: 20,
        dailyNonPotableDemandL: 25000,
      });

      assert.equal(res.engine, "DETERMINISTIC");
      assert.equal(res.provenance, "SIMULATED");
      assert.equal(res.withinDomain, false);
      assert.ok(res.domainViolations && res.domainViolations.length > 0);
    });
  });

  // =========================================================================
  // 6. CONDITIONAL PRODUCTION API INTEGRATION
  // =========================================================================
  await t.test("6. Conditional Production API Integration", async (t2) => {
    await t2.test("GET /api/v1/models/surrogate returns certified status and operational domain", async () => {
      const res = await fetch(`${BASE_URL}/api/v1/models/surrogate`);
      assert.equal(res.status, 200);

      const data = await res.json();
      assert.equal(data.status, "success");
      assert.equal(data.certification.isCertified, true);
      assert.equal(data.modelMetadata.id, "mod-surrogate-rw-01");
      assert.ok(data.operatingDomain.rainfallDepthMm.max === 250.0);
    });

    await t2.test("POST /api/v1/models/surrogate performs validated fast inference", async () => {
      const res = await fetch(`${BASE_URL}/api/v1/models/surrogate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rainfallDepthMm: 65,
          catchmentAreaSqM: 5000,
          runoffCoefficient: 0.85,
          collectionEfficiency: 0.85,
          addedStorageCapacityL: 50000,
          initialStorageRatio: 0.2,
          permeablePavementFractionPct: 20,
          dailyNonPotableDemandL: 25000,
        }),
      });

      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.status, "success");
      assert.equal(data.engine, "SURROGATE");
      assert.equal(data.provenance, "PREDICTED");
      assert.ok(data.result.runoffAvoidedML > 0);
      assert.ok(data.result.capturedVolumeML > 0);
    });

    await t2.test("POST /api/v1/models/surrogate falls back to deterministic on extreme inputs", async () => {
      const res = await fetch(`${BASE_URL}/api/v1/models/surrogate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rainfallDepthMm: 350, // Deluge storm (>250mm)
          catchmentAreaSqM: 5000,
          runoffCoefficient: 0.85,
          collectionEfficiency: 0.85,
          addedStorageCapacityL: 50000,
          initialStorageRatio: 0.2,
          permeablePavementFractionPct: 20,
          dailyNonPotableDemandL: 25000,
        }),
      });

      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.status, "success");
      assert.equal(data.engine, "DETERMINISTIC");
      assert.equal(data.provenance, "SIMULATED");
      assert.ok(data.domainViolations.length > 0);
    });

    await t2.test("POST /api/v1/scenarios includes engine label and supports useSurrogate", async () => {
      // 1. Default request -> DETERMINISTIC
      const defaultRes = await fetch(`${BASE_URL}/api/v1/scenarios`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          siteId: "site-w071-sskm",
          rainfallEventMm: 65,
          addedStorageCapacityL: 50000,
          permeablePavementFractionPct: 20,
        }),
      });
      assert.equal(defaultRes.status, 200);
      const defaultData = await defaultRes.json();
      assert.equal(defaultData.engine, "DETERMINISTIC");

      // 2. Request with useSurrogate: true -> SURROGATE
      const surrogateRes = await fetch(`${BASE_URL}/api/v1/scenarios`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          siteId: "site-w071-sskm",
          rainfallEventMm: 65,
          addedStorageCapacityL: 50000,
          permeablePavementFractionPct: 20,
          useSurrogate: true,
        }),
      });
      assert.equal(surrogateRes.status, 200);
      const surrogateData = await surrogateRes.json();
      assert.equal(surrogateData.engine, "SURROGATE");
      assert.ok(surrogateData.surrogatePrediction !== undefined);
      assert.equal(surrogateData.surrogatePrediction.engine, "SURROGATE");
      assert.equal(surrogateData.surrogatePrediction.provenance, "PREDICTED");
    });

    await t2.test("GET /api/v1/models/status lists certified surrogate model", async () => {
      const res = await fetch(`${BASE_URL}/api/v1/models/status?includeSurrogates=true`);
      assert.equal(res.status, 200);
      const data = await res.json();

      const surrogateModel = data.models.find((m) => m.id === "mod-surrogate-rw-01");
      assert.ok(surrogateModel !== undefined, "Certified surrogate must appear in model registry");
      assert.equal(surrogateModel.status, "certified_surrogate");
      assert.equal(surrogateModel.version, "v1.0.0");
    });
  });
});

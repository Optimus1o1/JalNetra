/**
 * JALNETRA Phase 18 — Surrogate Production Hardening, Shadow Evaluation & Intelligent Rollout Test Suite
 *
 * Validates:
 * 1. Cryptographic Artifact Integrity & Checksum Verification
 * 2. Production Model-Selection Policy Manager & Emergency Kill-Switch Rollback
 * 3. Shadow Evaluation Diagnostics, Tolerance Gates & Memory Bounding
 * 4. Fault Isolation: Zero Disruption to Authoritative Primary Solvers
 * 5. Physical Invariant Output Validation & Fallback Reason Taxonomy
 * 6. Live API Endpoint Telemetry, Scenario Routing & Rollback Verification
 *
 * Agency: CIPHER — Decode. Build. Evolve.
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";

import {
  EXPECTED_CERTIFIED_CHECKSUM,
  SURROGATE_MODEL_VERSION,
  SOURCE_MODEL_VERSION,
  FEATURE_SCHEMA_VERSION,
  SURROGATE_OPERATIONAL_DOMAIN,
  verifyArtifactIntegrity,
  getSurrogateModelArtifact,
  setMockSurrogateArtifact,
  resetCachedSurrogateArtifact,
  runSurrogateInference,
} from "../lib/domain/surrogateInference.ts";

import {
  getActiveInferencePolicy,
  isSurrogateEmergencyDisabled,
  shouldExecuteSurrogateAsPrimary,
  shouldExecuteShadowEvaluation,
  setRuntimePolicyOverride,
  setRuntimeKillSwitchOverride,
  resetRuntimePolicyOverrides,
} from "../lib/domain/inferencePolicy.ts";

import {
  surrogateTelemetry,
} from "../lib/domain/surrogateTelemetry.ts";

import {
  evaluateShadowExecution,
  DISAGREEMENT_TOLERANCE_ML,
} from "../lib/domain/shadowEvaluator.ts";

const BASE_URL = process.env.TEST_API_URL || "http://localhost:3000";

test("JALNETRA Phase 18 — Surrogate Production Hardening & Shadow Evaluation", async (t) => {
  // Reset overrides before test run
  resetRuntimePolicyOverrides();
  surrogateTelemetry.reset();

  // =========================================================================
  // 1. ARTIFACT INTEGRITY & CHECKSUM VERIFICATION
  // =========================================================================
  await t.test("1. Cryptographic Artifact Integrity & Version Verification", async (t2) => {
    await t2.test("Certified artifact matches registered SHA-256 checksum exactly", () => {
      const artifact = getSurrogateModelArtifact();
      assert.ok(artifact !== null, "Certified surrogate model artifact must load");
      assert.equal(
        artifact.modelMetadata.checksumSha256,
        EXPECTED_CERTIFIED_CHECKSUM,
        "Artifact checksum must match certified constant"
      );
      assert.equal(artifact.modelMetadata.status, "CERTIFIED");
      assert.equal(artifact.modelMetadata.version, "1.0.0");
    });

    await t2.test("Integrity verification passes for authentic certified artifact", () => {
      const artifact = getSurrogateModelArtifact();
      const integrity = verifyArtifactIntegrity(artifact);
      assert.equal(integrity.isValid, true);
      assert.equal(integrity.error, undefined);
    });

    await t2.test("Tampered checksum is rejected with ARTIFACT_CHECKSUM_MISMATCH", () => {
      const artifact = getSurrogateModelArtifact();
      const tampered = {
        ...artifact,
        modelMetadata: {
          ...artifact.modelMetadata,
          checksumSha256: "0000000000000000000000000000000000000000000000000000000000000000",
        },
      };

      const integrity = verifyArtifactIntegrity(tampered);
      assert.equal(integrity.isValid, false);
      assert.equal(integrity.reason, "ARTIFACT_CHECKSUM_MISMATCH");
    });

    await t2.test("Corrupted tree ensemble count is rejected with ARTIFACT_CHECKSUM_MISMATCH", () => {
      const artifact = getSurrogateModelArtifact();
      const corrupted = {
        ...artifact,
        ensemble: {
          ...artifact.ensemble,
          avoidedRunoff: {
            ...artifact.ensemble.avoidedRunoff,
            trees: artifact.ensemble.avoidedRunoff.trees.slice(0, 20), // Truncated trees
          },
        },
      };

      const integrity = verifyArtifactIntegrity(corrupted);
      assert.equal(integrity.isValid, false);
      assert.equal(integrity.reason, "ARTIFACT_CHECKSUM_MISMATCH");
    });

    await t2.test("Uncertified status is rejected with ARTIFACT_UNAVAILABLE", () => {
      const artifact = getSurrogateModelArtifact();
      const uncertified = {
        ...artifact,
        modelMetadata: {
          ...artifact.modelMetadata,
          status: "EXPERIMENTAL",
        },
      };

      const integrity = verifyArtifactIntegrity(uncertified);
      assert.equal(integrity.isValid, false);
      assert.equal(integrity.reason, "ARTIFACT_UNAVAILABLE");
    });
  });

  // =========================================================================
  // 2. PRODUCTION MODEL-SELECTION POLICY MANAGER
  // =========================================================================
  await t.test("2. Production Model-Selection Policy Manager", async (t2) => {
    t2.afterEach(() => {
      resetRuntimePolicyOverrides();
    });

    await t2.test("Default policy defaults safely to SURROGATE_OPT_IN", () => {
      resetRuntimePolicyOverrides();
      const policy = getActiveInferencePolicy();
      assert.equal(policy, "SURROGATE_OPT_IN");
    });

    await t2.test("DETERMINISTIC_ONLY policy rejects surrogate execution with POLICY_DISABLED", () => {
      setRuntimePolicyOverride("DETERMINISTIC_ONLY");
      const decision = shouldExecuteSurrogateAsPrimary({
        isOptInRequested: true,
        isWithinDomain: true,
      });

      assert.equal(decision.executePrimary, false);
      assert.equal(decision.policy, "DETERMINISTIC_ONLY");
      assert.equal(decision.fallbackReason, "POLICY_DISABLED");
    });

    await t2.test("SHADOW policy maintains deterministic as primary and permits shadow evaluation", () => {
      setRuntimePolicyOverride("SHADOW");
      const primaryDecision = shouldExecuteSurrogateAsPrimary({
        isOptInRequested: true,
        isWithinDomain: true,
      });
      assert.equal(primaryDecision.executePrimary, false, "Primary must remain deterministic");

      const shadowEligible = shouldExecuteShadowEvaluation({ isWithinDomain: true });
      assert.equal(shadowEligible, true, "Shadow evaluation must be eligible in SHADOW mode");

      const shadowOutOfDomain = shouldExecuteShadowEvaluation({ isWithinDomain: false });
      assert.equal(shadowOutOfDomain, false, "Shadow evaluation must reject out-of-domain requests");
    });

    await t2.test("SURROGATE_OPT_IN requires explicit user request and certified domain", () => {
      setRuntimePolicyOverride("SURROGATE_OPT_IN");

      // No opt-in -> deterministic
      const noOpt = shouldExecuteSurrogateAsPrimary({ isOptInRequested: false, isWithinDomain: true });
      assert.equal(noOpt.executePrimary, false);

      // Opt-in + in domain -> surrogate primary
      const withOpt = shouldExecuteSurrogateAsPrimary({ isOptInRequested: true, isWithinDomain: true });
      assert.equal(withOpt.executePrimary, true);

      // Opt-in + out of domain -> fallback with DOMAIN_RESTRICTION
      const outDomain = shouldExecuteSurrogateAsPrimary({ isOptInRequested: true, isWithinDomain: false });
      assert.equal(outDomain.executePrimary, false);
      assert.equal(outDomain.fallbackReason, "DOMAIN_RESTRICTION");
    });

    await t2.test("SURROGATE_PRIMARY automatically routes certified in-domain requests", () => {
      setRuntimePolicyOverride("SURROGATE_PRIMARY");

      const inDomain = shouldExecuteSurrogateAsPrimary({ isOptInRequested: false, isWithinDomain: true });
      assert.equal(inDomain.executePrimary, true);

      const outDomain = shouldExecuteSurrogateAsPrimary({ isOptInRequested: false, isWithinDomain: false });
      assert.equal(outDomain.executePrimary, false);
      assert.equal(outDomain.fallbackReason, "DOMAIN_RESTRICTION");
    });

    await t2.test("Emergency kill-switch instantly forces DETERMINISTIC_ONLY with POLICY_DISABLED", () => {
      setRuntimePolicyOverride("SURROGATE_PRIMARY");
      setRuntimeKillSwitchOverride(true);

      assert.equal(isSurrogateEmergencyDisabled(), true);
      assert.equal(getActiveInferencePolicy(), "DETERMINISTIC_ONLY");

      const decision = shouldExecuteSurrogateAsPrimary({ isOptInRequested: true, isWithinDomain: true });
      assert.equal(decision.executePrimary, false);
      assert.equal(decision.fallbackReason, "POLICY_DISABLED");
    });
  });

  // =========================================================================
  // 3. SHADOW EVALUATION & BOUNDED TELEMETRY
  // =========================================================================
  await t.test("3. Shadow Evaluation Diagnostics & Metric Computation", async (t2) => {
    t2.beforeEach(() => {
      resetRuntimePolicyOverrides();
      surrogateTelemetry.reset();
      setRuntimePolicyOverride("SHADOW");
    });

    t2.afterEach(() => {
      resetRuntimePolicyOverrides();
    });

    await t2.test("Shadow evaluation executes and records absolute divergence correctly", () => {
      const sampleInput = {
        rainfallDepthMm: 65,
        catchmentAreaSqM: 5000,
        runoffCoefficient: 0.85,
        collectionEfficiency: 0.85,
        addedStorageCapacityL: 50000,
        initialStorageRatio: 0.2,
        permeablePavementFractionPct: 20,
        dailyNonPotableDemandL: 25000,
      };

      const deterministicAvoidedML = 0.052;
      const deterministicCapturedML = 0.075;

      const shadowRes = evaluateShadowExecution({
        input: sampleInput,
        deterministicAvoidedML,
        deterministicCapturedML,
        scenarioHash: "scen-test-shadow-hash",
      });

      assert.equal(shadowRes.executed, true);
      assert.ok(shadowRes.comparison !== undefined);
      assert.ok(shadowRes.comparison.avoidedDiffML >= 0);
      assert.ok(shadowRes.comparison.capturedDiffML >= 0);
      assert.equal(typeof shadowRes.comparison.withinTolerance, "boolean");

      const snapshot = surrogateTelemetry.getSnapshot("SHADOW", false);
      assert.equal(snapshot.shadowComparisonCount, 1);
      assert.ok(snapshot.runningAvoidedMAE >= 0);
      assert.ok(snapshot.runningCapturedMAE >= 0);
    });

    await t2.test("Memory protection: ring buffer respects 100-entry ceiling without unbounded leaks", () => {
      const sampleInput = {
        rainfallDepthMm: 65,
        catchmentAreaSqM: 5000,
        runoffCoefficient: 0.85,
        collectionEfficiency: 0.85,
        addedStorageCapacityL: 50000,
        initialStorageRatio: 0.2,
        permeablePavementFractionPct: 20,
        dailyNonPotableDemandL: 25000,
      };

      // Push 120 shadow records to test eviction
      for (let i = 0; i < 120; i++) {
        evaluateShadowExecution({
          input: sampleInput,
          deterministicAvoidedML: 0.05,
          deterministicCapturedML: 0.07,
          scenarioHash: `hash-${i}`,
        });
      }

      const snapshot = surrogateTelemetry.getSnapshot("SHADOW", false);
      assert.equal(snapshot.shadowComparisonCount, 120, "Total counter must record 120 executions");
      assert.equal(snapshot.recentComparisonsCount, 100, "Ring buffer must strictly cap at 100 entries");
      const recents = surrogateTelemetry.getRecentComparisons(200);
      assert.equal(recents.length, 100);
    });

    await t2.test("Shadow failure is isolated and does not disrupt execution", () => {
      // Force mock artifact unavailable
      setMockSurrogateArtifact(null);

      const shadowRes = evaluateShadowExecution({
        input: {
          rainfallDepthMm: 65,
          catchmentAreaSqM: 5000,
          runoffCoefficient: 0.85,
          collectionEfficiency: 0.85,
          addedStorageCapacityL: 50000,
          initialStorageRatio: 0.2,
          permeablePavementFractionPct: 20,
          dailyNonPotableDemandL: 25000,
        },
        deterministicAvoidedML: 0.05,
        deterministicCapturedML: 0.07,
      });

      assert.equal(shadowRes.executed, false);
      const snapshot = surrogateTelemetry.getSnapshot("SHADOW", false);
      assert.equal(snapshot.shadowFailureCount, 1);

      // Restore artifact
      resetCachedSurrogateArtifact();
    });
  });

  // =========================================================================
  // 4. PHYSICAL CONSTRAINTS & OUTPUT VALIDATION
  // =========================================================================
  await t.test("4. Physical Boundary & Output Validation Guardrails", async (t2) => {
    await t2.test("Avoided runoff and captured volume are strictly bounded by gross precipitation", () => {
      const input = {
        rainfallDepthMm: 120,
        catchmentAreaSqM: 10000,
        runoffCoefficient: 0.90,
        collectionEfficiency: 0.85,
        addedStorageCapacityL: 100000,
        initialStorageRatio: 0.1,
        permeablePavementFractionPct: 30,
        dailyNonPotableDemandL: 40000,
      };

      const grossPrecipML = (input.rainfallDepthMm * input.catchmentAreaSqM) / 1_000_000;
      const res = runSurrogateInference(input);

      assert.equal(res.engine, "SURROGATE");
      assert.ok(res.runoffAvoidedML >= 0, "Avoided runoff cannot be negative");
      assert.ok(res.runoffAvoidedML <= grossPrecipML, "Avoided runoff cannot exceed gross rainfall");
      assert.ok(res.capturedVolumeML >= 0, "Captured volume cannot be negative");
      assert.ok(res.capturedVolumeML <= grossPrecipML, "Captured volume cannot exceed gross rainfall");
      assert.equal(res.physicalConstraintsSatisfied, true);
    });

    await t2.test("Extreme storm (>250mm) falls back with DOMAIN_RESTRICTION", () => {
      const res = runSurrogateInference({
        rainfallDepthMm: 350, // Deluge storm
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
      assert.equal(res.fallbackReason, "DOMAIN_RESTRICTION");
    });
  });

  // =========================================================================
  // 5. LIVE API ENDPOINT INTEGRATION & OBSERVABILITY
  // =========================================================================
  await t.test("5. API Route Hardening & Telemetry Exposure", async (t2) => {
    await t2.test("GET /api/v1/models/surrogate returns active policy and artifact integrity", async () => {
      const res = await fetch(`${BASE_URL}/api/v1/models/surrogate`);
      assert.equal(res.status, 200);

      const data = await res.json();
      assert.equal(data.status, "success");
      assert.ok(data.activePolicy !== undefined);
      assert.equal(data.artifactIntegrity.isValid, true);
      assert.equal(data.certification.isCertified, true);
      assert.equal(data.modelMetadata.checksumSha256, EXPECTED_CERTIFIED_CHECKSUM);
    });

    await t2.test("GET /api/v1/models/surrogate?telemetry=true returns live telemetry snapshot", async () => {
      const res = await fetch(`${BASE_URL}/api/v1/models/surrogate?telemetry=true`);
      assert.equal(res.status, 200);

      const data = await res.json();
      assert.ok(data.telemetry !== undefined, "Telemetry object must be returned when requested");
      assert.equal(typeof data.telemetry.totalInferenceRequests, "number");
      assert.equal(typeof data.telemetry.fallbackCount, "number");
      assert.ok(Array.isArray(data.recentComparisons));
    });

    await t2.test("POST /api/v1/scenarios returns activePolicy and engine provenance", async () => {
      // Deterministic request by default
      const res = await fetch(`${BASE_URL}/api/v1/scenarios`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          siteId: "site-w071-sskm",
          rainfallEventMm: 65,
          addedStorageCapacityL: 50000,
          permeablePavementFractionPct: 20,
        }),
      });

      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.engine, "DETERMINISTIC");
      assert.ok(data.activePolicy !== undefined);

      // Explicit opt-in request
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
      assert.equal(surrogateData.surrogatePrediction.provenance, "PREDICTED");
    });
  });
});

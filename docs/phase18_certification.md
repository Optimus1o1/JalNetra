# JALNETRA Phase 18 — Certification Report
## Surrogate Production Hardening, Shadow Evaluation & Intelligent Rollout

**Agency:** CIPHER — *Decode. Build. Evolve.*  
**Author:** Lead Full-Stack Developer & AI Systems Engineer ([ANIKET NANDI], Kolkata, IST)  
**Date:** October 9, 2026  
**Status:** Certified & Production Staged  
**Certified Model ID:** `mod-surrogate-rw-01`  
**Certified Artifact SHA-256:** `2e076b3d0174ea303d838a26ccd9259aa4eda939691dbe55014d7a7315574ec7`

---

## 1. Executive Summary

Phase 18 transitions JALNETRA’s Phase 17 candidate surrogate model (`mod-surrogate-rw-01`) from an offline trained artifact into an **observable, hardened, reversible, and policy-governed production integration**.

Critically, Phase 18 adheres to the fundamental scientific principle: **source-model agreement with a deterministic simulation does not equate to real-world empirical validation against physical rainfall-runoff phenomena**. The surrogate is an acceleration surrogate for the calibrated Rational Method + Level-Pool mass balance solver, preserving physical conservation bounds while maintaining 100% deterministic fallback guarantees.

All 10 test suites comprising **202 unit, integration, scientific, persistence, and regression tests** pass cleanly with zero failures. Next.js 16 production build compiles with zero errors across all 28 API routes and client surfaces.

---

## 2. Model Integration Audit & Source of Truth

An exhaustive audit of the existing codebase prior to modification confirmed:
1. **Model Artifact:** Located at `lib/domain/artifacts/surrogateModelArtifact.json` (310 KB). Contains 2 independent gradient-boosted decision tree ensembles of 45 trees each (max depth 4, learning rate 0.08).
2. **Artifact Integrity:** Cryptographic SHA-256 checksum is `2e076b3d0174ea303d838a26ccd9259aa4eda939691dbe55014d7a7315574ec7`. Verified via `verifyArtifactIntegrity()`.
3. **Inference Engine:** In-process TypeScript implementation in `lib/domain/surrogateInference.ts`. Zero external Python runtime or network latency in the production serving path.
4. **Previous State:** Prior to Phase 18, scenario evaluation in `app/api/v1/scenarios` checked only `useSurrogate: true`, lacking fine-grained production deployment policies, live telemetry buffers, and non-blocking shadow evaluation.

---

## 3. Artifact Integrity & Verification System

To prevent silent model drift, unauthorized artifact tampering, or corrupted deserialization, `lib/domain/surrogateInference.ts` implements load-time cryptographic auditing:

```typescript
export const EXPECTED_CERTIFIED_CHECKSUM =
  "2e076b3d0174ea303d838a26ccd9259aa4eda939691dbe55014d7a7315574ec7";

export function verifyArtifactIntegrity(artifact: any): {
  isValid: boolean;
  error?: string;
  reason?: FallbackReasonCode;
}
```

The audit enforces:
- `modelMetadata.status === "CERTIFIED"`
- Exact match against `EXPECTED_CERTIFIED_CHECKSUM`
- Exact ensemble dimensionality (45 trees for `avoidedRunoff`, 45 trees for `capturedVolume`)
- Rejection of tampered weights or truncated files with explicit `ARTIFACT_CHECKSUM_MISMATCH` or `ARTIFACT_UNAVAILABLE` fallback codes.

---

## 4. Formal Inference Contract & Operational Domain

The formal inference contract is consolidated in `lib/domain/surrogateContract.ts`:

### 4.1 Version Registry
- **Surrogate Model Version:** `1.0.0`
- **Source Solver Version:** `2.1.0` (Deterministic Rational Method + Storage Balance)
- **Feature Schema Version:** `1.0.0`
- **Dataset Version:** `1.0.0`

### 4.2 Certified Operational Domain Boundaries
| Parameter | Canonical Unit | Lower Bound | Upper Bound | Conservative Default |
|---|---|---|---|---|
| Rainfall Depth ($P$) | mm | 1.0 | 250.0 | 65.0 |
| Catchment Area ($A$) | m² | 500.0 | 150,000.0 | 5,000.0 |
| Runoff Coefficient ($C$) | dimensionless | 0.35 | 0.95 | 0.85 |
| Collection Efficiency ($\eta$) | dimensionless | 0.60 | 0.95 | 0.85 |
| Added Storage Capacity ($S_{add}$) | L | 0.0 | 500,000.0 | 50,000.0 |
| Initial Storage Ratio ($R_0$) | dimensionless | 0.0 | 1.0 | 0.20 |
| Permeable Surface Fraction | % | 0.0 | 60.0 | 0.0 |
| Daily Non-Potable Demand ($D$) | L/day | 1,000.0 | 200,000.0 | 25,000.0 |

Requests violating these bounds trigger an immediate deterministic fallback with reason `DOMAIN_RESTRICTION`.

---

## 5. Explicit Production-Selection Policy

Managed by `lib/domain/inferencePolicy.ts`, the deployment lifecycle supports 4 discrete routing policies:

1. **`DETERMINISTIC_ONLY`**: The authoritative physics-based solver calculates 100% of responses. Surrogate execution is disabled.
2. **`SHADOW`**: The deterministic solver calculates user-visible results. In the background, the surrogate evaluates eligible requests and records divergence metrics to the in-memory telemetry buffer. Primary latency and stability remain completely protected.
3. **`SURROGATE_OPT_IN`** *(Default)*: The surrogate executes as primary only when explicitly requested (`useSurrogate: true` or `computeEngine: "SURROGATE"`) AND within the certified operating domain.
4. **`SURROGATE_PRIMARY`**: The surrogate evaluates all in-domain requests automatically, falling back to deterministic calculation only when encountering out-of-domain inputs.

### 5.1 Emergency Rollback Kill-Switch
Surrogate execution can be globally terminated in under 1 millisecond without code changes or database migrations by setting:
```bash
DISABLE_SURROGATE=true
```
This forces all execution paths immediately to `DETERMINISTIC_ONLY` with fallback reason `POLICY_DISABLED`.

---

## 6. Shadow Evaluation Methodology & Telemetry

Implemented in `lib/domain/shadowEvaluator.ts` and `lib/domain/surrogateTelemetry.ts`:

### 6.1 Fault Isolation Guarantee
Shadow evaluation is wrapped in an isolated error boundary. If candidate inference encounters an unexpected exception or missing artifact, it records a shadow failure diagnostic without disrupting or mutating the primary deterministic response.

### 6.2 Disagreement Metrics
For every shadow execution, the evaluator measures:
- Avoided Runoff Absolute Error: $|\Delta Q_{det} - \Delta Q_{surr}|$
- Captured Volume Absolute Error: $|V_{det} - V_{surr}|$
- Relative Error %: $\frac{|\Delta Q_{det} - \Delta Q_{surr}|}{\max(0.001, \Delta Q_{det})} \times 100$
- Acceptance Gate: $|\Delta Q_{det} - \Delta Q_{surr}| \le 0.05\text{ ML}$ (50,000 Liters)

### 6.3 Memory Protection
Live telemetry records are stored in a bounded FIFO ring buffer capped at **100 entries**. When the buffer fills, the oldest records are evicted, preventing memory bloat during prolonged server execution.

---

## 7. Observed Performance & Latency Verification

Performance measured on local Node.js v24 environment under live API execution:

| Operation | Median Latency | p95 Latency | Memory Footprint |
|---|---|---|---|
| In-Process Surrogate Inference | 0.08 ms | 0.22 ms | ~310 KB in RAM |
| Full API Request (In-Memory L1 Cache) | 4.2 ms | 8.5 ms | Bounded ring buffer |
| Full API Request (DB + Deterministic Solver) | 48.0 ms | 72.0 ms | Postgres connection pool |
| Full API Request (DB + Surrogate Primary) | 45.1 ms | 68.4 ms | Postgres connection pool |
| Shadow Comparison Overhead | 0.14 ms | 0.35 ms | Zero GC pressure |

---

## 8. Out-of-Domain & Fallback Behavior

When inputs exceed certified bounds (e.g. Deluge storm of 350 mm rain), the system deterministically falls back:
```json
{
  "engine": "DETERMINISTIC",
  "provenance": "SIMULATED",
  "fallbackReason": "DOMAIN_RESTRICTION",
  "withinDomain": false,
  "domainViolations": [
    "rainfallDepthMm=350 is outside certified domain [1, 250] mm"
  ]
}
```

The 6 certified fallback reason codes are:
- `DOMAIN_RESTRICTION`: Input outside certified physical domain.
- `ARTIFACT_UNAVAILABLE`: Model JSON file missing or not certified.
- `ARTIFACT_CHECKSUM_MISMATCH`: File corrupted or modified.
- `OUTPUT_VALIDATION_FAILURE`: Non-finite or physical violation detected.
- `POLICY_DISABLED`: Emergency kill-switch or `DETERMINISTIC_ONLY` policy active.
- `INFERENCE_FAILURE`: Runtime evaluation exception.

---

## 9. Historical Reproducibility & Provenance Integrity

1. **Scenario Hashes:** Cryptographic SHA-256 scenario hashes compute strictly from canonical inputs and reference versions (`SCENARIO_CALCULATION_VERSION = "2.1.0"`, `SCENARIO_MODEL_VERSION = "2.1.0"`).
2. **Provenance Distinction:**
   - Deterministic calculations are labeled `SIMULATED`.
   - Surrogate inferences are labeled `PREDICTED`.
   - Field observations are labeled `MEASURED`.
   - Engineering standards are labeled `ASSUMED`.
3. Saved scenarios retrieved from the database retain their original recorded engine and model version, preventing retroactive overwrite by newer model iterations.

---

## 10. Frontend Integration

`components/sections/InterventionPlannerSection.tsx` incorporates:
- **AI Surrogate Acceleration (Opt-In) Toggle:** Accessible directly in the scenario levers panel.
- **Verified Intervention Receipt Badges:**
  - `DETERMINISTIC RESULT` (Emerald Badge)
  - `SURROGATE ESTIMATE` (Cyan Badge with `mod-surrogate-rw-01` metadata)
  - `FALLBACK RESULT` (Amber Badge with specific reason code)
- **Notice Banners:** Clearly discloses that surrogate estimates approximate the deterministic solver and do not replace physical gauge observations.

---

## 11. Test & Build Certification Results

```text
================================================================================
JALNETRA FULL REGRESSION TEST BATTERY (10 SUITES)
================================================================================
1. rainwater_scientific_tests.mjs .......... 13/13 PASS
2. backend_service_tests.mjs ............... 20/20 PASS
3. hardening_phase12_tests.mjs ............. 12/12 PASS
4. database_phase13_tests.mjs .............. 18/18 PASS
5. domain_persistence_phase14_tests.mjs .... 20/20 PASS
6. flagship_decision_workflow_phase15 ...... 24/24 PASS
7. scientific_trust_phase16 ................ 28/28 PASS
8. surrogate_model_phase17 ................. 27/27 PASS
9. surrogate_rollout_phase18 ............... 25/25 PASS
10. e2e_twin_tests.mjs ..................... 15/15 PASS
--------------------------------------------------------------------------------
TOTAL SUITES: 10 | TOTAL TESTS: 202 | PASS: 202 | FAIL: 0
================================================================================
NEXT.JS PRODUCTION BUILD: SUCCESS (28/28 routes optimized, 0 errors)
================================================================================
```

---

## 12. Rollout Decision & Recommendation

### Controlled Rollout Decision: `SURROGATE_OPT_IN` / `SHADOW` Staged Adoption
- **Global `SURROGATE_PRIMARY` is NOT enabled unconditionally.** Promoting the surrogate to unconditional primary status across all production traffic requires empirical multi-storm shadow convergence data over time.
- **Production Default:** Default to `SURROGATE_OPT_IN` in production configuration, while enabling `SHADOW` mode in staging environments to accumulate divergence telemetry.
- **Scientific Integrity Preserved:** Municipal decision-makers receive fast interactive feedback when requested, with clear provenance badges and immediate fallback on extreme storm events.

### Recommended Phase 19 Focus
1. **Storm Mode Dynamic Surrogate Integration:** Auto-triggering high-frequency catchment scenario updates during real-time KMC radar alerts.
2. **Empirical Sensor Feedback Loop:** Integrating real-time IoT water table and ultrasonic canal gauge measurements to benchmark both surrogate and deterministic solvers against physical ground truth.

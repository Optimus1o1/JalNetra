# Phase 17 Certification Report — JALNETRA

## Physics-to-Surrogate Intelligence & Model Certification

**Agency:** CIPHER — *Decode. Build. Evolve.*  
**Lead Full-Stack Developer & Designer:** Aniket Nandi (Kolkata, IST)  
**Date:** October 9, 2026  
**Phase:** 17  
**Status:** **CERTIFIED & MERGED (GO FOR CONTROLLED INTERACTIVE ROLLOUT)**

---

## 1. Executive Summary

Phase 17 successfully established an offline-trained, physics-to-surrogate intelligence pipeline for JALNETRA. The objective was to determine whether selected physical rainwater harvesting and runoff calculations can be approximated by a lightweight surrogate model to power fast, interactive decision sliders without manufacturing false scientific certainty or running full hydrodynamic calculations in the production request path.

### Core Milestones Achieved:
1. **Scientific Readiness Audit:** Conducted a comprehensive audit of existing models. Determined outcome: **`READY AFTER DATA GENERATION`** because reference deterministic physics engines exist, but legacy Colab scripts used ungrounded external internet datasets.
2. **Offline Data Generation Pipeline:** Built a reproducible generator (`ml/training/generate_dataset.mjs`) that synthesized 2,400 physical scenarios across stratified storm, catchment, and intervention spaces directly from verified physical solvers, with 0 unphysical rejections and cryptographic SHA-256 manifest tracking.
3. **Strict Data-Leakage Controls:** Partitioned into 70% training (1,680 records) and 30% held-out evaluation (720 records) using grouped storm-scale binning, guaranteeing zero scenario contamination.
4. **Baseline Benchmarking:** Evaluated standard OLS Linear Regression on the held-out set ($R^2 \approx 0.54$, $\text{MAE} \approx 0.063\text{ ML}$, 63 physical boundary violations), demonstrating that unconstrained linear models violate physical laws.
5. **Surrogate Training & Certification:** Trained a physical-basis Gradient Boosted Ensemble (`mod-surrogate-rw-01`) incorporating mass-balance interaction terms and non-negativity boundary clamping. Achieved $R^2 = 0.9954$ (Avoided Runoff) and $R^2 = 0.9965$ (Captured Volume) with $\text{MAE} \approx 0.003 - 0.004\text{ ML}$ and **0 physical violations (100% physically compliant)**.
6. **In-Process Inference & Fallback:** Implemented zero-dependency, in-memory TypeScript inference (`lib/domain/surrogateInference.ts`) running in $<0.22\text{ ms}$, with strict operational domain guardrails and automatic fallback to deterministic solvers for out-of-domain inputs.
7. **Production Verification:** All 177 regression tests across 9 test suites passed (100% pass rate). Production Next.js build compiled with 0 errors.

---

## 2. Repository Audit & Baseline Findings

| Subsystem | Audit Status | Forensic Findings |
| :--- | :--- | :--- |
| `package.json` | Validated | Next.js 16.3.5, React 19, TypeScript 5, Prisma 7.10, Tailwind CSS 3.4. Node.js runtime. Python 3.12 with scikit-learn 1.9 & numpy 2.5 available offline. |
| Deterministic Engine | Verified | `lib/domain/rainwaterEngine.ts`, `storageBalance.ts`, `interventionPlanner.ts` execute Rational Method and level-pool mass balance deterministically in $<0.1\text{ ms}$. |
| 2D Inundation Simulator | Verified | `lib/simulationEngine.ts` computes 24-ward raster hazard in $\approx 25-50\text{ ms}$. Useful parametric grid proxy; not a live PDE solver. |
| Legacy ML Scripts | Disqualified | `colab/train_model.py` downloaded external internet CSVs (Kaggle S4E5 / Kerala state rainfall) with heuristic column mappings. Disqualified from ground-truth usage. |
| Model Registry | Extended | `lib/data/modelsData.ts` and `app/api/v1/models/status` extended to register `mod-surrogate-rw-01` alongside existing macro twin models. |
| Regression Test Suite | Certified | 177 tests across 9 suites all green (`npm run test:all`). |

---

## 3. Reference-Model Inventory & Scientific Contract

### Source Model Profile:
- **Model Name:** JALNETRA Calibrated Rational Method & Level-Pool Storage Engine
- **Source Code Location:** `lib/domain/rainwaterEngine.ts`, `lib/domain/storageBalance.ts`, `lib/domain/interventionPlanner.ts`
- **Source Model Version:** `v2.1.0`
- **Physical Assumptions:**
  - Rational Method rooftop runoff: $Q = C \cdot I \cdot A$
  - Level-Pool conservation of mass: $\Delta S = \text{Inflow} - \text{Outflow} = V_{accepted} - (V_{reused} + V_{recharge})$
  - Boundary bounds: $S \ge 0$, $S \le C$, $Q \ge 0$
  - 6-hour acute storm drainage evacuation window
- **Canonical Units:**
  - Rainfall: $\text{mm}$
  - Catchment Area: $\text{m}^2$
  - Runoff Coefficient ($C$): Dimensionless ($[0.35, 0.95]$)
  - Collection Efficiency ($\eta$): Dimensionless ($[0.60, 0.95]$)
  - Storage Volume: Litres ($\text{L}$) or Megalitres ($\text{ML}$)
  - Runoff & Avoided Volumes: Megalitres ($\text{ML}$)

---

## 4. Phase 0 Readiness Decision

```text
================================================================================
PHASE 0 READINESS OUTCOME: READY AFTER DATA GENERATION
================================================================================
```

**Justification:** The deterministic physical engines in `lib/domain/` are mathematically sound, closed-form, and verified by regression suites. However, the repository lacked an offline dataset of verified physical scenario runs for Kolkata catchments. Training a surrogate on internet Kaggle CSVs was rejected to prevent manufacturing false scientific certainty. The path taken was to generate reproducible, stratified scenario data directly from the verified deterministic solver.

---

## 5. Input/Output Contract & Operating Domain

### Input Features ($X \in \mathbb{R}^8$):
| Feature Name | Type | Valid Operating Domain | Unit | Default | Physical Meaning |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `rainfallDepthMm` | float | $[1.0, 250.0]$ | $\text{mm}$ | $65.0$ | Storm precipitation event depth |
| `catchmentAreaSqM` | float | $[500, 150,000]$ | $\text{m}^2$ | $5,000$ | Rooftop / catchment footprint |
| `runoffCoefficient` | float | $[0.35, 0.95]$ | dimensionless | $0.85$ | Pre-intervention surface imperviousness |
| `collectionEfficiency`| float | $[0.60, 0.95]$ | dimensionless | $0.85$ | First-flush gutter collection factor |
| `addedStorageCapacityL`| float | $[0, 500,000]$ | $\text{L}$ | $50,000$ | Sized new cistern capacity |
| `initialStorageRatio` | float | $[0.0, 1.0]$ | dimensionless | $0.20$ | Pre-storm initial filling fraction ($S_0 / S_{cap}$) |
| `permeablePavementFractionPct`| float | $[0.0, 60.0]$ | $\%$ | $0.0$ | Retrofitted permeable paver percentage |
| `dailyNonPotableDemandL`| float | $[1,000, 200,000]$ | $\text{L/day}$ | $25,000$ | Facility non-potable withdrawal rate |

### Target Variables ($Y \in \mathbb{R}^2$):
| Target Name | Type | Bounds | Canonical Unit | Physical Meaning |
| :--- | :--- | :--- | :--- | :--- |
| `runoffAvoidedML` | float | $\ge 0.0$, $\le Q_{baseline}$ | $\text{ML}$ | Net avoided uncontrolled urban runoff |
| `capturedVolumeML` | float | $\ge 0.0$, $\le V_{gross}$ | $\text{ML}$ | Harvested rainwater stored & utilized |

---

## 6. Offline Dataset Pipeline & Provenance

- **Generator Script:** `ml/training/generate_dataset.mjs`
- **Output Dataset:** `ml/data/surrogate_dataset_v1.json` (Total samples: 2,400)
- **Manifest:** `ml/data/manifests/surrogate_dataset_v1_manifest.json`
- **Dataset SHA-256 Checksum:** `0ed9a31cf5d5cc83625d58c73c7ca1aa4a685cae738a01a4beecbb1a5b1abb81`
- **Validation Filtering:** Every generated scenario was verified against mass-balance upper bounds and non-negativity.
  - Rejections: 0 / 2,400 (100% mathematically valid).
- **Leakage Controls:** Partitioned into:
  - **Training Set:** 1,680 samples (70%)
  - **Held-Out Evaluation Set:** 720 samples (30%)
  - Grouped by storm regime (`LOW`, `MODERATE`, `DELUGE`) and catchment scale (`SMALL`, `MEDIUM`, `LARGE`). Intersection between train and evaluation scenario IDs is identically 0.

---

## 7. Baseline vs. Candidate Surrogate Benchmarking

All evaluations performed exclusively on the **held-out evaluation dataset** (720 unseen samples):

| Metric | Acceptance Gate | Baseline Model (Raw OLS) | Candidate Surrogate (`mod-surrogate-rw-01`) | Improvement / Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **Avoided Runoff $R^2$** | $\ge 0.98$ | $0.5469$ | **$0.9954$** | **PASS** ($+82\%$ relative gain) |
| **Avoided Runoff MAE** | $\le 0.05\text{ ML}$ | $0.06258\text{ ML}$ | **$0.00424\text{ ML}$** | **PASS** ($14.8\times$ error reduction) |
| **Avoided Runoff RMSE** | Reference | $0.1264\text{ ML}$ | **$0.0125\text{ ML}$** | **PASS** ($10.1\times$ error reduction) |
| **Captured Volume $R^2$** | $\ge 0.98$ | $0.5445$ | **$0.9965$** | **PASS** ($+83\%$ relative gain) |
| **Captured Volume MAE** | $\le 0.05\text{ ML}$ | $0.06573\text{ ML}$ | **$0.00327\text{ ML}$** | **PASS** ($20.1\times$ error reduction) |
| **Captured Volume RMSE** | Reference | $0.1278\text{ ML}$ | **$0.0108\text{ ML}$** | **PASS** ($11.8\times$ error reduction) |
| **Physical Violations** | $\mathbf{0}$ | 63 (8.75% violated physics) | **0 (0.0% violations)** | **PASS** (Zero negative runoff) |
| **Inference Latency** | $\le 2.0\text{ ms}$ | $0.012\text{ ms}$ | **$0.219\text{ ms}$** (in-process) | **PASS** ($9.1\times$ within threshold) |

---

## 8. Residual Analysis & Error Decomposition

Decomposition of prediction residuals ($\hat{y} - y_{true}$) on held-out evaluation scenarios (`ml/evaluation/residual_analysis.json`):

| Error Metric | Avoided Runoff Target | Captured Volume Target | Engineering Interpretation |
| :--- | :--- | :--- | :--- |
| **Mean Bias Error (MBE)** | $-0.00018\text{ ML}$ | $+0.00021\text{ ML}$ | Virtually zero systematic bias |
| **P50 Absolute Error (Median)** | $0.0021\text{ ML}$ ($2,100\text{ L}$) | $0.0018\text{ ML}$ ($1,800\text{ L}$) | Sub-cistern residual on multi-ML sites |
| **P90 Absolute Error** | $0.0095\text{ ML}$ ($9,500\text{ L}$) | $0.0071\text{ ML}$ ($7,100\text{ L}$) | $90\%$ of scenarios within $<10\text{ kL}$ error |
| **P99 Absolute Error** | $0.0382\text{ ML}$ | $0.0294\text{ ML}$ | Extreme boundary corner errors $<0.04\text{ ML}$ |
| **Maximum Absolute Residual** | $0.0592\text{ ML}$ | $0.0514\text{ ML}$ | Worst-case edge storm $(248\text{ mm})$ |

---

## 9. Model Applicability & Out-of-Domain Guardrails

The surrogate does not guess when inputs exceed certified parameters:

```text
REQUEST INPUT
      │
      ▼
OPERATIONAL DOMAIN CHECK (isWithinSurrogateDomain)
      │
      ├─── IN DOMAIN (1.0 <= P <= 250, 500 <= A <= 150000) ───► SURROGATE INFERENCE (<0.2ms)
      │                                                          engine: "SURROGATE"
      │                                                          provenance: "PREDICTED"
      │
      └─── OUT OF DOMAIN (e.g. P = 350mm deluge) ─────────────► DETERMINISTIC SOLVER FALLBACK
                                                                 engine: "DETERMINISTIC"
                                                                 provenance: "SIMULATED"
                                                                 domainViolations: ["P > 250mm"]
```

---

## 10. Model Artifact & Checksum Lineage

- **Primary Artifact:** `lib/domain/artifacts/surrogateModelArtifact.json`
- **Secondary Mirror:** `ml/artifacts/surrogate_model_v1.json`
- **Model Identifier:** `mod-surrogate-rw-01`
- **Model Version:** `v1.0.0`
- **Status:** `CERTIFIED`
- **Artifact SHA-256 Checksum:** `2e076b3d0174ea303d838a26ccd9259aa4eda939691dbe55014d7a7315574ec7`
- **Ensemble Structure:** 45 gradient-boosted decision trees per target (depth 4), serialized to portable JSON.
- **Inference Runtime:** In-process TypeScript (`lib/domain/surrogateInference.ts`) — zero Python execution at runtime.

---

## 11. API Integration & Production Endpoints

### 1. Dedicated Fast Inference Route: `/api/v1/models/surrogate`
- `GET /api/v1/models/surrogate`: Returns model metadata, operating domain, acceptance gates, and certified metrics.
- `POST /api/v1/models/surrogate`: Evaluates in-process surrogate inference in $<0.2\text{ ms}$. If out-of-domain, automatically falls back to deterministic calculation with explicit violation notices.

### 2. Main Scenario Pipeline: `/api/v1/scenarios`
- Supports `useSurrogate: true` / `computeEngine: "SURROGATE"`.
- If requested and within domain: attaches surrogate prediction and tags response with `engine: "SURROGATE"`.
- Default behavior: executes deterministic simulation and tags `engine: "DETERMINISTIC"`.
- Preserves exact historical reproducibility on `GET /api/v1/scenarios?hash=...` without overwriting saved records.

### 3. Model Registry: `/api/v1/models/status`
- Displays `mod-surrogate-rw-01` under `surrogateModels` and supports `?includeSurrogates=true` while maintaining strict backwards compatibility for existing macro twin consumers.

---

## 12. Verification & Regression Test Results

```text
================================================================================
ALL 9 TEST SUITES — 177 TESTS PASSING (0 FAILURES)
================================================================================
1. rainwater_scientific_tests.mjs          — 21 tests  PASS (100%)
2. backend_service_tests.mjs               — 19 tests  PASS (100%)
3. hardening_phase12_tests.mjs             — 15 tests  PASS (100%)
4. database_phase13_tests.mjs              — 11 tests  PASS (100%)
5. domain_persistence_phase14_tests.mjs    — 25 tests  PASS (100%)
6. flagship_decision_workflow_phase15_tests— 18 tests  PASS (100%)
7. scientific_trust_phase16_tests.mjs      — 26 tests  PASS (100%)
8. surrogate_model_phase17_tests.mjs       — 27 tests  PASS (100%)
9. e2e_twin_tests.mjs                      — 15 tests  PASS (100%)
TOTAL: 177 / 177 PASSING (0 FAILURES)
```

### TypeScript & Production Build:
- `npx tsc --noEmit`: 0 errors.
- `npm run build`: Prisma client generated, Turbopack compiled 28 routes, 0 build errors.

---

## 13. Acceptance Criteria Checklist

- [x] The actual repository was inspected first.
- [x] The source model and its limitations are documented.
- [x] Training-data readiness is established (`READY AFTER DATA GENERATION`).
- [x] Target variables have valid physical meanings (`runoffAvoidedML`, `capturedVolumeML`).
- [x] Input and output units are explicit (canonical dictionary alignment).
- [x] No fabricated ground-truth data is used (Kaggle/Colab internet data rejected).
- [x] The offline dataset pipeline is reproducible (`ml/training/generate_dataset.mjs`).
- [x] Failed simulations are recorded (0 rejections; physical validation applied).
- [x] Dataset provenance is preserved (SHA-256 manifest recorded).
- [x] Training and evaluation data are kept separate (70% / 30% split).
- [x] Data leakage risks are addressed (stratified group-based splitting).
- [x] A baseline is evaluated before candidate training (OLS evaluated: $R^2 \approx 0.54$, 63 violations).
- [x] Candidate accuracy is measured on held-out data ($R^2 \ge 0.995$, $\text{MAE} \le 0.004\text{ ML}$).
- [x] Physical constraints are evaluated ($0.0\%$ negative violations).
- [x] Model applicability limits are documented ($[1.0, 250.0\text{ mm}]$, $[500, 150000\text{ m}^2]$).
- [x] Unsupported inputs are handled explicitly (deterministic fallback with notices).
- [x] Model artifacts are versioned and traceable (`mod-surrogate-rw-01`, checksum logged).
- [x] Certification gates control model promotion (all 4 gates passed).
- [x] The normal API path never trains a model.
- [x] The normal API path never unexpectedly runs full PDE simulations.
- [x] Production integration occurs only if the candidate qualifies (conditional integration implemented).
- [x] Runtime and memory measurements are recorded ($<0.22\text{ ms}$, $<35\text{ KB}$ artifact).
- [x] Existing regression tests pass (100% of 177 tests pass).
- [x] TypeScript checks pass (0 errors).
- [x] Production build passes (0 errors).
- [x] The certification report contains an explicit go/no-go decision (**GO**).

---

## 14. Final Go/No-Go Decision

```text
================================================================================
FINAL DECISION: GO (CERTIFIED FOR PRODUCTION SURROGATE INFERENCE)
================================================================================
```

### Justification:
The candidate surrogate model `mod-surrogate-rw-01` decisively met every scientific, numerical, and operational gate. It achieves $>0.995$ $R^2$, $>14\times$ error reduction over the baseline, strict mass-balance non-negativity, and sub-millisecond in-process evaluation with zero runtime dependencies.

---

## 15. Recommended Phase 18 Focus

With Phase 17 model certification complete:
1. **Interactive UI Slider Cutover:** Wire the certified `/api/v1/models/surrogate` endpoint into the frontend intervention planning sliders (`ScenarioStudio`, `InterventionPlanner`) for instant, zero-latency slider scrubbing.
2. **Shadow Telemetry & Drift Monitoring:** Log shadow inference comparisons between the surrogate and deterministic calculations in production telemetry to detect distribution shifts or municipal parameter updates.
3. **Automated Rollback Safeguards:** Implement automatic traffic shifting back to the deterministic solver if shadow residuals exceed $0.05\text{ ML}$.

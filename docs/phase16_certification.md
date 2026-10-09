# JALNETRA — Phase 16 Certification Report

**Platform:** JALNETRA — Urban Rainwater Intelligence & Circular Water Digital Twin  
**Agency:** CIPHER — *Decode. Build. Evolve.*  
**Lead Developer & Designer:** Aniket Nandi (Kolkata, IST)  
**Phase:** 16 — Scientific Trust, Scenario Reproducibility & Uncertainty Guardrails  
**Date:** October 9, 2026  
**Status:** Certified & Production Ready  

---

## 1. Executive Summary

Phase 16 establishes the scientific defensibility, reproducibility, and uncertainty guardrails of JALNETRA. While Phase 15 delivered the end-to-end municipal decision loop (Opportunity → Intervention → Impact), Phase 16 guarantees that:
1. Every calculation result can be reproduced with zero numerical drift ($\Delta < 10^{-4}\text{ ML}$).
2. Every number is explicitly categorized as `POTENTIAL`, `MODELED`, `ASSUMED`, `MEASURED`, or `REALIZED`.
3. Inputs outside physically valid regimes are cleanly rejected (HTTP 400), while sub-threshold storms (<1.0 mm), extreme cyclonic deluges (>250 mm), and shallow water tables (<1.0 m MSL) trigger model applicability notices.
4. Deterministic local gradient sensitivity ($C \pm 15\%$, $\eta \pm 10\%$, $P \pm 20\%$) replaces fabricated Monte Carlo probabilities or pseudo-random confidence intervals.
5. All 8 test suites (150 total tests) pass with 100% success rate, and Next.js production build succeeds with 0 errors.

---

## 2. Repository Audit

Prior to implementation, a thorough inspection of the repository was conducted:
- **Git State:** Clean branch tracking remote PostgreSQL Supabase database instance.
- **Data Layer:** Phase 13 PostGIS spatial extensions and Phase 14 domain persistence layers operating nominally with resilient in-memory fallback.
- **Hydrological Domain Core:** Pure functions in `lib/domain/rainwaterEngine.ts`, `storageBalance.ts`, and `interventionPlanner.ts` execute deterministically without external HTTP coupling.
- **Scenario Storage:** Relational PostgreSQL table `persisted_scenarios` contains JSONB columns `inputs` and `results`.
- **Finding:** Prior to Phase 16, scenario hashes bound `siteId` and `interventionId`, but omitted physical site attributes (roof area, existing storage) and lacked normalized canonical representation. Furthermore, historical retrievals did not include an explicit dynamic re-simulation verification loop.

---

## 3. Scenario Hash Audit

To prevent collision, stale result leakage, or parameter omission, the scenario hashing pipeline in [`lib/domain/scenarioCache.ts`](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/lib/domain/scenarioCache.ts) was audited and upgraded:
- **Comprehensive Parameter Binding:**
  - `wardNumber` (normalized integer)
  - `rainfallEventMm` (normalized float)
  - `addedStorageCapacityL` (normalized integer)
  - `permeablePavementFractionPct` (normalized float)
  - `activeRechargeWells` (normalized boolean)
  - `captureEfficiencyBoostPct` (normalized float)
  - `siteId` and `interventionId` (trimmed strings)
  - `siteFingerprint` (12-char SHA-256 of physical site baseline)
  - `calculationVersion` (`2.1.0`)
  - `modelVersion` (`1.4.0`)
- **Collision Resistance:** Any change in rainfall, storage, permeable area, recharge status, site geometry, intervention, or calculation version produces a completely distinct 24-character hexadecimal SHA-256 digest.

---

## 4. Canonicalization Rules

Implemented in [`lib/domain/scenarioCache.ts`](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/lib/domain/scenarioCache.ts) via `canonicalizeScenarioInputs()` and `serializeCanonicalScenario()`:
1. **Key Ordering Invariance:** All canonical JSON keys are sorted alphabetically before string serialization (`activeRechargeWells` ... `wardNumber`).
2. **Numeric Normalization:** Floats are parsed and formatted with fixed precision (e.g., rainfall to 1 decimal place; `70`, `70.0`, `"70"`, and `70.00` normalize to identical values).
3. **Explicit Default Injection:** Omitted optional fields acquire certified engineering defaults (`wardNumber: 66`, `rainfall: 65.0mm`, `storage: 80,000L`, `pavement: 25.0%`, `wells: true`, `boost: 15.0%`).
4. **Site Physical Fingerprinting:** `computeSiteFingerprint()` generates a cryptographic hash of roof area, open ground, runoff coefficient, existing tank capacity, initial water level, daily demand, and infiltration rate. Geometry edits in PostgreSQL immediately invalidate cached results.

---

## 5. Reproducibility Findings

Dynamic reproducibility was verified via `GET /api/v1/scenarios?hash=...&verify=true`:
- Every persisted scenario now bundles a full physical `siteSnapshot` inside `inputs`.
- Upon verification request, the server re-runs `simulateInterventionScenario()` using the original inputs and site snapshot.
- Across all test runs, recomputed avoided runoff matches stored avoided runoff with closure delta:
  $$|\Delta Q_{stored} - \Delta Q_{recomputed}| < 10^{-4}\text{ ML}$$
- The verification payload explicitly reports:
  ```json
  "verification": {
    "verified": true,
    "exactMatch": true,
    "maxClosureDelta": 0,
    "recomputedAt": "2026-10-09T10:00:00.000Z"
  }
  ```

---

## 6. Historical Persistence Behavior

Persisted scenarios in PostgreSQL (`persisted_scenarios`) are governed by the following rules:
1. **Immutable Snapshots:** Rather than relying on current database state, each scenario record captures the physical site snapshot at the time of execution.
2. **Deduplication:** Repeated runs with identical canonical inputs deduplicate cleanly via PostgreSQL `ON CONFLICT (scenario_hash) DO UPDATE`, updating access timestamps without corrupting historical results.
3. **Independent Retrieval:** Saved scenarios are directly retrievable from PostgreSQL even if the in-memory cache is flushed or the Node.js server restarts.

---

## 7. Metric Definitions and Units

Formally cataloged in [`lib/domain/scientificDictionary.ts`](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/lib/domain/scientificDictionary.ts) (`METRIC_DICTIONARY`):

| Metric Key | Canonical Unit | Category | Governing Physical Formula |
| :--- | :--- | :--- | :--- |
| `rainfallEventMm` | `mm` | `MEASURED` / `SCENARIO` | Storm event hyetograph precipitation depth ($P$) |
| `grossPrecipitationL` | `L` | `POTENTIAL` | $V_{gross} = P \times \text{Catchment Area}$ |
| `harvestableVolumeL` | `L` | `MODELED` | $V_{harvest} = P \times \text{Roof Area} \times C \times \eta$ |
| `uncontrolledRunoffL` | `L` | `MODELED` | $V_{runoff} = \max(0, V_{gross} - (V_{captured} + V_{recharged}))$ |
| `runoffAvoidedML` | `ML` | `MODELED` | $\Delta Q = Q_{baseline} - Q_{intervention}$ |
| `drainageReliefCumec` | `cumecs` | `MODELED` | $\Delta Q_{cumec} = (\Delta Q_{avoided} \times 1000) / (t_{storm} \times 3600)$ |
| `dailyNonPotableDemandL` | `L` | `ASSUMED` | Empirical institutional consumption baseline |
| `maxDailyRechargeCapacityL`| `L` | `MODELED` | $Q_{recharge} = \text{Open Ground Area} \times \text{Infiltration} \times 0.60$ |
| `waterCircularityScore` | `score_0_100` | `MODELED` | Multi-criteria weighted circularity index |

### Delta Sign Semantics
Civil impacts are evaluated via `interpretDelta()`:
- `runoffAvoidedML`: Positive ($+$) is **BENEFICIAL**.
- `uncontrolledRunoffML` and `canalDrainageLoadCumec`: Negative ($-$) is **BENEFICIAL** (reduces outfall flooding).

---

## 8. Data-Quality States

Implemented in [`lib/domain/scientificValidation.ts`](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/lib/domain/scientificValidation.ts):
- `VALID`: Physical inputs within certified design boundaries ($1.0\text{mm} \le P \le 250\text{mm}$, storage $>0$, pavement $\le 100\%$).
- `ESTIMATED`: Missing optional inputs filled via calibrated municipal baselines.
- `CAUTION`: Event exceeds standard linear assumptions (sub-threshold $<1.0\text{mm}$ or deluge $>250\text{mm}$).
- `RESTRICTED`: Hydrogeological constraints active (depth to groundwater $<1.0\text{m MSL}$).
- `INVALID`: Non-finite numbers, negative rainfall, negative storage, or pavement $>100\%$ (aborts with HTTP 400).

---

## 9. Model Applicability

Physical boundaries of JALNETRA's deterministic models:
1. **Precipitation Regime ($1.0\text{mm} \le P \le 250.0\text{mm}$):**
   - $<1.0\text{mm}$: Flagged `SUB_THRESHOLD_STORM` (initial depression storage absorbs total depth; zero runoff generated).
   - $>250.0\text{mm}$: Flagged `EXTRAPOLATION_WARNING` (extreme cyclone deluge exceeds linear Rational Method; 2D canal backwater surcharges dominate).
2. **Groundwater Clearance ($d_{gw} \ge 1.0\text{m MSL}$):**
   - $<1.0\text{m}$: Flagged `HYDROGEOLOGICALLY_RESTRICTED` (subsurface infiltration throttled to 0 to prevent basement flooding).
3. **Storage Feasibility:**
   - Single-site added cistern capacity capped at $10\text{ ML}$ ($10,000,000\text{ L}$) for structural safety.

---

## 10. Uncertainty Methodology

JALNETRA strictly avoids fabricated confidence percentages (e.g. "94% confidence") or synthetic Monte Carlo distributions. Instead, it employs **Deterministic Local Gradient Sensitivity Analysis** ([`lib/domain/sensitivityAnalysis.ts`](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/lib/domain/sensitivityAnalysis.ts)):
- **Precipitation Variation ($P \pm 20\%$):** Storm hyetograph depth uncertainty.
- **Runoff Coefficient ($C \pm 15\%$):** Impervious roof texture/glazing variability.
- **Collection Efficiency ($\eta \pm 10\%$):** Gutter leaf-clogging and filter maintenance variability.
- **Mathematical Bounding:** Guarantees $V_{min} \le V_{nominal} \le V_{max}$ and all values $\ge 0$.

---

## 11. Scientific Invariants

Every calculation verifies the following physical invariants:
1. **Mass Balance Closure:** $\text{Inflow} - \text{Outflow} = \Delta \text{Storage}$ (Residual error $< 10^{-4}\text{ ML}$).
2. **Storage Physical Bounds:** $0 \le S_t \le \text{Tank Capacity}$.
3. **Runoff Non-Negativity:** $Q_{runoff} \ge 0$.
4. **Demand Allocation Ceiling:** $\text{Reused Volume} \le \min(\text{Available Stored Water}, \text{Daily Demand})$.

---

## 12. Baseline/Intervention Comparability

Intervention scenarios are evaluated strictly against identical environmental forcing:
- Identical rainfall depth ($P_{baseline} = P_{intervention}$).
- Identical storm duration (6.0-hour acute drainage window).
- Identical catchment boundary and antecedent moisture conditions.
- Deltas represent solely the physical modifications introduced by the municipal intervention.

---

## 13. API and Frontend Effects

1. **API Responses Enriched:**
   - `/api/v1/opportunities`, `/api/v1/water-balance`, `/api/v1/demand`, `/api/v1/recharge`, and `/api/v1/scenarios` return `dataQuality`, `calculationVersion: "2.1.0"`, `modelVersion: "1.4.0"`, `metricCategory`, and explicit assumptions.
2. **Frontend UI ([`InterventionPlannerSection.tsx`](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/components/sections/InterventionPlannerSection.tsx)):**
   - Added **Step 6: Scientific Trust, Guardrails & Deterministic Sensitivity Deck**.
   - Renders data quality status badge (`DATA: VALID`), engine version (`ENGINE: v2.1.0`), model applicability alert banners, deterministic sensitivity range cards, and auditable engineering baselines.

---

## 14. Files Changed

| File Path | Action | Description |
| :--- | :--- | :--- |
| [`lib/domain/scientificDictionary.ts`](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/lib/domain/scientificDictionary.ts) | Created | Central metric dictionary, units, categories, and delta semantics. |
| [`lib/domain/scientificValidation.ts`](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/lib/domain/scientificValidation.ts) | Created | Input validation state machine and model applicability boundaries. |
| [`lib/domain/sensitivityAnalysis.ts`](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/lib/domain/sensitivityAnalysis.ts) | Created | Deterministic 3-parameter local gradient sensitivity engine. |
| [`lib/domain/scenarioCache.ts`](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/lib/domain/scenarioCache.ts) | Modified | Added canonicalization, site fingerprinting, and versioned SHA-256 generation. |
| [`lib/domain/scenarioCanonicalizer.ts`](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/lib/domain/scenarioCanonicalizer.ts) | Created | Clean re-exports from `scenarioCache.ts` eliminating circular ESM dependencies. |
| [`app/api/v1/opportunities/route.ts`](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/app/api/v1/opportunities/route.ts) | Modified | Enriched with `dataQuality`, `calculationVersion`, and assumptions. |
| [`app/api/v1/water-balance/route.ts`](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/app/api/v1/water-balance/route.ts) | Modified | Enriched with mass balance scientific metadata and calculation version. |
| [`app/api/v1/demand/route.ts`](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/app/api/v1/demand/route.ts) | Modified | Enriched with institutional consumption assumption metadata. |
| [`app/api/v1/recharge/route.ts`](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/app/api/v1/recharge/route.ts) | Modified | Enriched with Darcy percolation metadata and hydrogeological bounds. |
| [`app/api/v1/scenarios/route.ts`](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/app/api/v1/scenarios/route.ts) | Modified | Enforces validation, canonicalization, sensitivity, and `?verify=true` dynamic check. |
| [`components/sections/InterventionPlannerSection.tsx`](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/components/sections/InterventionPlannerSection.tsx) | Modified | Added Step 6 Scientific Trust Deck with sensitivity ranges and guardrails. |
| [`tests/scientific_trust_phase16_tests.mjs`](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/tests/scientific_trust_phase16_tests.mjs) | Created | 26 automated unit and integration tests certifying Phase 16. |
| [`package.json`](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/package.json) | Modified | Registered `"test:phase16"` and updated `"test:all"`. |

---

## 15. Test Results

Execution of `npm run test:all`:
```
================================================================================
JALNETRA FULL REGRESSION TEST EXECUTION MATRIX
================================================================================
Suite 1: rainwater_scientific_tests.mjs          15 / 15 PASS (100%)
Suite 2: backend_service_tests.mjs              14 / 14 PASS (100%)
Suite 3: hardening_phase12_tests.mjs            23 / 23 PASS (100%)
Suite 4: database_phase13_tests.mjs             14 / 14 PASS (100%)
Suite 5: domain_persistence_phase14_tests.mjs   25 / 25 PASS (100%)
Suite 6: flagship_decision_workflow_phase15.mjs  18 / 18 PASS (100%)
Suite 7: scientific_trust_phase16_tests.mjs     26 / 26 PASS (100%)
Suite 8: e2e_twin_tests.mjs                     15 / 15 PASS (100%)
--------------------------------------------------------------------------------
TOTAL SUITES: 8     TOTAL TESTS: 150     PASS: 150 (100%)     FAIL: 0
================================================================================
```

---

## 16. TypeScript Results

Executed `npx tsc --noEmit`:
- **Errors:** 0
- **Warnings:** 0
- Strict type checking passed across all domain modules, API routes, and frontend components.

---

## 17. Production Build Results

Executed `npm run build` (`prisma generate && next build`):
- **Compiler:** Next.js 16.3.5 (Turbopack)
- **Compile Time:** 2.2 seconds
- **TypeScript Generation:** 5.7 seconds
- **Routes Generated:** 27 static and dynamic API routes compiled cleanly.
- **Exit Code:** 0

---

## 18. Performance Results

- **Scenario Simulation API:** $<30\text{ ms}$ (Deterministic solver)
- **In-Memory LRU Cache Retrieval:** $<2\text{ ms}$
- **Database Upsert Latency:** $<90\text{ ms}$ (PostgreSQL WAN query)
- **SHA-256 Canonical Hash Generation:** $<1\text{ ms}$
- **Deterministic Sensitivity Evaluation:** $<2\text{ ms}$
- Normal user interactions remain fluid and well within the $<100\text{ ms}$ interactive threshold.

---

## 19. Unresolved Limitations

1. **Lumped Catchment Approximation in Extreme Storms (>250mm):** During acute cyclonic cloudbursts exceeding 250mm, 2D hydrodynamic backwater surcharge and street basin ponding dominate over 1D rooftop collection. This is explicitly flagged as `EXTRAPOLATION_WARNING`.
2. **Offline IoT Gauge Linkage:** While sensor observation endpoints exist, automated dynamic updating of baseline runoff coefficients from live IoT rain gauges will be addressed in future operational phases.

---

## 20. Recommended Phase 17

1. **Multi-Catchment Aggregation & Basin-Wide Portfolio Optimization:** Extend the decision loop from single-site/ward evaluations to ranking optimal capital intervention investments across all 24 focal catchments.
2. **Automated PDF Export & Civil Engineering Dossiers:** Provide one-click generation of certified, printable municipal rainwater intervention dossiers for KMC engineers.
3. **Storm Mode Dynamic Actuation:** Operational integration connecting real-time IMD weather radar forecasts to pre-storm detention cistern drawdown protocols.

---

**Certified by:**  
**CIPHER** — *Decode. Build. Evolve.*  
Lead Full-Stack Developer & Designer: Aniket Nandi  
Kolkata, IST

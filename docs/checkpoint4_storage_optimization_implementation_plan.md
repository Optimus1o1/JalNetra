# JALNETRA Checkpoint 4 — Storage, Rainwater Capture & Demand Optimization Implementation Plan

**Status:** Executing under `/gravitas` protocol  
**Module:** JALNETRA Building & Society Intelligence (Checkpoint 4 of 6)  
**Scope Boundary:** Building & Society Rainwater Capture Engine (multi-catchment & multi-building reuse of `rainwaterEngine.ts`), Storage Capacity Intelligence (reuse of `storageBalance.ts` & `societyAggregation.ts` deduplication), Deterministic Candidate Storage Scenario Optimizer, Non-Potable Demand Matching Engine (`demandMatcher.ts` + Checkpoint 3 `waterDemandOffset.ts` reuse), Recharge Integration (`rechargeSuitability.ts`), 4 REST Endpoints + Schema Extension for Scenario Snapshots, Storage & Optimization UI Tab, and Verification Suite.  
**Explicit Out-of-Scope:** Maintenance Management (CP5), Provisional Rainwater Performance Rating / Star Rating (CP6), IoT actuation (valves/pumps), Redis/Kafka/Celery/Kubernetes, heavyweight LP/MILP optimization packages, synchronous PDE/PINN execution.

---

## 1. Existing Engines & Data Contracts Reused (Audit Summary)

| Existing Module | Exact Functions / Types Reused | Checkpoint 4 Extension / Role |
|---|---|---|
| `lib/domain/rainwaterEngine.ts` | `calculateHarvestableVolume(site, rainfallMm)` | Multi-catchment building & society capture aggregator computing gross rainfall, effective area, potential vs expected capture, and matching against actual `RAINWATER_CAPTURE` ledger telemetry |
| `lib/domain/storageBalance.ts` | `computeStorageMassBalance(input)` | Evaluates `0 <= Current Storage <= Total Storage Capacity`, reuse, recharge, overflow, and exact mass balance (`Initial + Inflows = Reuse + Recharge + Losses + Overflow + Final`) across single-event or time-series steps |
| `lib/domain/demandMatcher.ts` | `matchNonPotableDemand`, `validateDemandProfile`, typology profiles | Extends allocation with treatment/filtration gates (`coolingHvacPct` permitted only when filtration exists or explicitly cleared), separates recorded ledger demand from assumed demand, prevents untreated rainwater potable classification |
| `lib/domain/rechargeSuitability.ts` | `assessRechargeSuitability(site)` | Determines site daily recharge ceiling (`maxDailyRechargeCapacityL`) when `hasRechargeStructure` / recharge assets exist |
| `lib/domain/societyAggregation.ts` | `deduplicateBuildings`, `deduplicateWaterAssets`, `computeDeduplicatedSocietyStorage` | Preserves `BUILDING` vs `ORGANIZATION_SHARED` tank boundaries; counts shared tanks strictly once |
| `lib/domain/waterDemandOffset.ts` | `calculateRainwaterDemandOffset` | Reused directly for Metric C (Demand Offset) from recorded/ledger data alongside scenario-derived offset (`SIMULATED`) |
| `lib/domain/buildingAssessment.ts` | `buildingToCatchmentSite`, `selectDemandProfileForCategory`, `sha256Hex` | Adapts persisted `BuildingRecord` profiles to canonical `CatchmentSite`, assigns typology profiles, hashes scenario inputs reproducibly |
| `lib/security/orgAuth.ts` & `buildingApiError.ts` | `authenticateRequest`, `authorizeOrgAction`, `authorizeBuildingAccess`, `handleBuildingApiError` | Enforces `401`, `403`, tenant isolation, and `503 PERSISTENCE_UNAVAILABLE` |

---

## 2. Schema & Migration Strategy

Add one additive table **`storage_optimization_scenarios`** in `prisma/schema.prisma` + `prisma/migrations/20261130_checkpoint4_storage_scenarios/migration.sql` so saved scenario runs are immutable, hashed, tenant-scoped, and never pollute `building_assessments` or `water_ledger_entries`:
- Fields: `id`, `organization_id` (nullable UUID FK `ON DELETE RESTRICT`), `building_id` (nullable UUID FK `ON DELETE CASCADE`), `scope_type` (`BUILDING | ORGANIZATION`), `scenario_hash`, `rainfall_mode`, `rainfall_total_mm`, `installed_storage_l`, `candidate_capacities_l` (`Json`), `input_snapshot` (`Json`), `result_snapshot` (`Json`), `provenance_class` (`SIMULATED`), `data_quality_state`, `created_by`, `created_at`.
- Existing database offline behavior preserved: explicit `503 PERSISTENCE_UNAVAILABLE` when persisted org/building loading or saving is requested offline; pure deterministic scenario simulation via `POST` with explicit validated JSON inputs (`persist: false`) can evaluate cleanly without writing to DB.

---

## 3. Domain Modules (`lib/domain/`)

1. **`lib/domain/storageOptimizationTypes.ts`:**
   - Typed contracts for Multi-Catchment Capture (`CatchmentSurfaceInput`, `RainwaterCaptureSummary`), Storage Asset Inventory (`StorageInfrastructureItem`, `StorageCapacitySummary`), Scenario Candidates (`EXISTING`, `+10%`, `+25%`, `+50%`, `USER_DEFINED`), Scenario Metrics (`SIMULATED` label, utilization, capture efficiency, overflow, unmet demand, demand offset, ranking score & explanation, limitations), Demand Matching (`DemandAllocationSummary` distinguishing `RECORDED` vs `ESTIMATED`/`ASSUMED`), Practical Recommendations (with explicit supporting inputs/assumptions), and a clearly flagged `DEMO_GREEN_RESIDENCY_OPTIMIZATION` dataset (`isDemo: true` / `DEMO`).
2. **`lib/domain/storageOptimizationValidation.ts`:**
   - Zod schemas validating catchments (`areaSqM > 0`, `0.1 <= C <= 1.0`, `0.5 <= eta <= 1.0`), rainfall arrays/values (`>= 0`, no NaN/Infinity, explicit `MISSING DATA` detection when rainfall/catchment/efficiency absent), non-negative tank levels bounded by `capacityL`, demand profiles summing to `100%`, bounded candidate arrays (max 10 custom scenarios), and scenario hash computation (`sha256Hex`).
3. **`lib/domain/captureOptimizer.ts`:**
   - Wraps `rainwaterEngine.calculateHarvestableVolume` across single/multiple building catchments and organization-shared catchments without silent arbitrary defaults for missing rainfall/area; separates `grossRainfallL`, `harvestablePotentialL`, `expectedCaptureL`, and ledger `actualMeasuredCaptureL`.
4. **`lib/domain/storageOptimizer.ts`:**
   - Implements Building and Society Storage Capacity Intelligence using deduplicated assets (`BUILDING` vs `ORGANIZATION_SHARED`, zero double-counting, explicit rule that shared tanks are NOT assigned arbitrarily to individual buildings without explicit allocation share).
   - Implements Demand Matching extending `demandMatcher.ts` (quality gate on HVAC cooling & non-potable boundary, separating `RECORDED` consumption from `ASSUMED`/`ESTIMATED` baseline demand).
   - Implements Deterministic Candidate Scenario Engine (`EXISTING`, `+10%`, `+25%`, `+50%`, `CUSTOM`), calling `computeStorageMassBalance` over single-event OR time-series daily/monthly rainfall distribution, verifying exact mass-balance invariant (`initial + inflow = reuse + recharge + losses + overflow + final`), ranking candidates transparently by documented weighted feasibility criteria (`Demand Offset Gain`, `Overflow Reduction`, `Incremental Capacity Utilization`), never claiming "mathematically optimal" unless verified series + objective criteria are met, and generating assumption-backed recommendations.

---

## 4. API Routes & Repository

- **`lib/repositories/storageOptimizationRepository.ts`** (exported in `lib/repositories/index.ts`):
  - Fetches authorized building or organization portfolio (`buildings`, deduplicated `water_assets`, bounded latest ledger summary via SQL aggregation — never streaming full ledgers into memory/browser), computes capture/storage/demand/scenario analysis, optionally saves snapshot to `storage_optimization_scenarios`, and fails explicitly with `503 PERSISTENCE_UNAVAILABLE` when Postgres is unreachable.
- **Endpoints:**
  - `GET /api/v1/buildings/[id]/storage-analysis`
  - `POST /api/v1/buildings/[id]/storage-scenarios`
  - `GET /api/v1/organizations/[id]/storage-analysis`
  - `POST /api/v1/organizations/[id]/storage-scenarios`

---

## 5. User Interface (`components/storage-optimization/` + `BuildingIntelligenceSection.tsx`)

- Add `"optimization"` tab (`Storage & Optimization`, `LIVE`) inside `BuildingIntelligenceSection.tsx` (preserving existing tabs and header theme).
- Build focused components matching JalNetra dark cybernetic glassmorphism:
  - `StorageOptimizationDashboard.tsx` (Building vs Society scope toggle, DB-offline / explicit `DEMO` Green Residency banner, scenario controls, Overview KPIs, recommendations)
  - `StorageInfrastructurePanel.tsx` (building-owned vs organization-shared tanks, missing data indicators, explicit attribution rule)
  - `ScenarioComparisonPanel.tsx` (SVG grouped comparison chart + metrics table across `Existing`, `+10%`, `+25%`, `+50%`, and custom capacity, always tagged `SIMULATED`)
  - `DemandMatchingPanel.tsx` (non-potable categories, quality gates, allocated reuse vs remaining demand, overflow & unused water, `RECORDED` vs `ASSUMED` separation)

---

## 6. Verification Plan (`tests/checkpoint4_storage_optimization_tests.mjs`)

- Unit + API tests covering rainfall-to-volume math, multi-catchment capture, mass-balance invariants (`0 <= S <= C`, `initial + inflow = outflows + overflow + final`), insufficient storage, excess rainwater, insufficient demand evidence, shared-tank zero double-counting, building vs society isolation, candidate scenario comparison & ranking, `MISSING DATA` behavior, invalid/extreme inputs, `401` unauthenticated & `403` cross-org isolation, and explicit `503 PERSISTENCE_UNAVAILABLE` offline checks, plus `prisma validate/generate`, `tsc --noEmit`, `eslint`, `npm run build`, and full `npm test` / `npm run test:all` + CP1–CP3 regression.

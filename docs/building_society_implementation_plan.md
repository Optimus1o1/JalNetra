# JALNETRA — Building & Society Intelligence: Phase 0 Audit & Implementation Plan

> **Module Goal:** Extend JALNETRA from an urban catchment/basin digital twin into a practical **Building & Society Water Intelligence** product supporting individual building rainwater harvesting assessments, multi-building housing society aggregation, water usage & tanker dependency ledgers, storage/demand optimization, maintenance tracking, provisional rainwater performance ratings, and downloadable reports — inside the existing Next.js 16 / React 19 / TypeScript / Prisma 7 / PostgreSQL + PostGIS architecture.

---

## 1. Repository Audit & Fresh Baseline (Measured)

Before any code or schema mutations, the repository was inspected and verified:

| Check | Command | Outcome | Notes |
|---|---|---|---|
| TypeScript | `npx tsc --noEmit` | **PASS** (exit 0) | Strict mode clean |
| Production Build | `npm run build` (`prisma generate && next build`) | **PASS** (exit 0) | Prisma Client v7.10.0 generated; 28 routes built in Turbopack |
| Test Suite (`test:all`) | `npm run test:all` (against `next start -p 3000`) | **PASS** (exit 0) | 234 total tests across 11 suites: **224 passed, 0 failed, 10 skipped** (DB skips) |
| Security Tests | `node tests/security_tests.mjs` | **PASS** (exit 0) | **13 passed, 0 failed** |
| ESLint | `npx eslint app lib components --max-warnings=9999` | Pre-existing issues | `npm run lint` (`next lint`) is unsupported in Next.js 16; `eslint` directly reports 81 errors / 133 warnings in legacy files. All new files will enforce 0 errors / 0 warnings. |
| Database Connectivity | Direct TCP / DNS check to `DATABASE_URL` & `localhost:5432` | **UNREACHABLE** | `db.mmnwbougzgmcootdggqv.supabase.co` failed DNS lookup (`ENOTFOUND`); local Postgres not running on 5432. Existing tests gracefully skip DB subtests; new Building & Society persistence will return explicit `503` errors rather than silent in-memory fallback. |

---

## 2. Existing Reusable Functionality (Do Not Duplicate)

Inspection of `lib/domain/`, `lib/repositories/`, `lib/services/`, `lib/security/`, `components/`, and `app/` confirms the following modules are directly reusable:

1. **Hydrological Capture Engine (`lib/domain/rainwaterEngine.ts`)**:
   - `calculateHarvestableVolume(site: CatchmentSite, rainfallMm: number)` implements $V = P \times A \times C \times \eta$ (1 mm over 1 m² = 1 L), bounds $C \in [0.1, 1.0]$ and $\eta \in [0.5, 1.0]$, computes recommended 3-day dry-spell / 50 mm buffer storage, and tags output `provenance: "SIMULATED"`.
   - `Building` records will adapt to a `CatchmentSite` shape via a pure mapper in `lib/domain/buildingAssessment.ts` so all building assessments execute through `calculateHarvestableVolume`.
2. **Storage Mass-Balance Solver (`lib/domain/storageBalance.ts`)**:
   - `computeStorageMassBalance(input)` enforces $0 \le S \le C$, accounts for losses, reuse withdrawal, recharge infiltration, overflow, headroom, and fill percentage, and closes mass balance (`Initial Storage + Inflow = Reuse + Recharge + Losses + Overflow + Final Storage`).
3. **Non-Potable Demand Matcher (`lib/domain/demandMatcher.ts`)**:
   - `matchNonPotableDemand`, `validateDemandProfile`, and institutional benchmark profiles (`DEFAULT_INSTITUTIONAL_PROFILE`, `HOSPITAL_CAMPUS_PROFILE`, `EDUCATIONAL_CAMPUS_PROFILE`, `MUNICIPAL_OFFICE_PROFILE`, `TRANSIT_FACILITY_PROFILE`) with `provenance: "ASSUMED"`. Additional residential/commercial building category profiles can extend `DemandProfile` cleanly without rewriting the allocator.
4. **Recharge Suitability Evaluator (`lib/domain/rechargeSuitability.ts`)**:
   - `assessRechargeSuitability(site)` evaluates soil infiltration rate, depth to water table (<1.0 m = `UNSUITABLE`), open ground area, and calculates `maxDailyRechargeCapacityL` with a 0.6 safety factor.
5. **Water Circularity Score (`lib/domain/waterCircularityScore.ts`)**:
   - `calculateWaterCircularityScore(factors)` weights capture (30%), reuse (25%), recharge (20%), and runoff relief (25%). Reused as an analytical sub-signal alongside infrastructure/operational evidence inside `rainwaterRating.ts`.
6. **Scenario Canonicalization & Hashing (`lib/domain/scenarioCache.ts`, `lib/domain/scenarioCanonicalizer.ts`)**:
   - `computeCanonicalScenarioHash`, `serializeCanonicalScenario`, `SCENARIO_CALCULATION_VERSION` (`2.1.0`), `SCENARIO_MODEL_VERSION` (`1.4.0`), and SHA-256 fingerprinting patterns (`computeSiteFingerprint`) will be reused to guarantee reproducible, immutable `BuildingAssessment` scenario hashes.
7. **Scientific Validation & Dictionary (`lib/domain/scientificValidation.ts`, `lib/domain/scientificDictionary.ts`)**:
   - `validateScientificInputs`, `DataQualityState`, `ModelApplicabilityState`, `METRIC_DICTIONARY`, `interpretDelta`.
8. **Security, Sanitization, Rate Limiting, & Audit Log (`lib/security/`)**:
   - `auth.ts` (`verifySessionToken`, `SESSION_COOKIE_NAME`, `authenticateOperator`), `sanitize.ts` (`sanitizeString`, `clampNumber`), `rateLimit.ts`, `auditLog.ts` (`logAuditEvent`), and `proxy.ts` security headers/rate limiting.
9. **Design System & Navigation (`components/ui/`, `components/navigation/GlassNav.tsx`, `app/page.tsx`)**:
   - `GlassCard`, `StatCard`, `Badge`, `Button`, `PillTabs`, Recharts integration, dark oceanic palette (`#030712`, cyan/emerald/amber/rose accents), and hash-based view routing inside `app/page.tsx`.

---

## 3. Gap Analysis (What Genuinely Needs Implementation)

1. **Persistence Models**: `prisma/schema.prisma` currently contains only municipal/ward/catchment models (`wards`, `catchment_sites`, `intervention_options`, `persisted_scenarios`, `sensor_nodes`, `sensor_observations`, etc.). There are **no** models for multi-tenant `organizations`, `organization_memberships`, `buildings`, `building_assessments`, `water_assets`, `water_ledger_entries`, or `maintenance_tasks`.
2. **Building Assessment Domain & Optimizer**:
   - Support 9 building categories (`RESIDENTIAL_HIGH_RISE`, `HOUSING_SOCIETY`, `INDIVIDUAL_RESIDENTIAL`, `HOSPITAL`, `EDUCATIONAL_INSTITUTION`, `COMMERCIAL_BUILDING`, `INDUSTRIAL_FACILITY`, `GOVERNMENT_BUILDING`, `OTHER`), infrastructure booleans (filtration, first-flush, gutters/downpipes, overflow arrangement, recharge pit/well), and monthly/event rainfall time-series vs. single-value estimate warnings.
   - Building assessment orchestration (`lib/domain/buildingAssessment.ts`), storage/demand optimizer + advisory pre-storm drawdown (`lib/domain/buildingStorageOptimizer.ts`), and building validation separating **Data Provenance** (`MEASURED`, `USER_PROVIDED`, `SIMULATED`, `PREDICTED`, `ASSUMED`, `DEMONSTRATION`) from **Data Quality** (`VALID`, `MISSING`, `STALE`, `OUTLIER`, `INVALID`, `INSUFFICIENT_EVIDENCE` via `scientificValidation.ts`) in `lib/domain/buildingAssessmentValidation.ts`.
3. **Provisional Rainwater Performance Rating Engine (`lib/domain/rainwaterRating.ts`)**:
   - Versioned methodology (`RAINWATER_RATING_VERSION = "1.0.0-provisional"`), strictly separating **Infrastructure Readiness Score** (0–100) and **Operational Performance Score** (0–100, requires measured/time-series evidence — outputs `INSUFFICIENT OPERATIONAL EVIDENCE` when missing), computing 1–5 Stars or `NOT_YET_RATED`, and explicitly flagged `PROVISIONAL — NOT AN OFFICIAL CERTIFICATION`.
4. **Organization-Scoped RBAC & Multi-Tenant Integrity**:
   - Extend operator auth with `organization_memberships` and roles `OWNER_ADMIN`, `FACILITY_MANAGER`, `MAINTENANCE_OPERATOR`, `VIEWER`.
   - Enforce org & building authorization inside API routes and repositories (no frontend-only hiding).
   - Integer-paisa arithmetic (`BigInt` / integer `cost_paisa`) for tanker & financial tracking (`1 INR = 100 paisa`), idempotency keys / duplicate-entry detection (`idempotency_key` + composite uniqueness) on water ledger entries, and explicit HTTP `503` if persistent DB is unavailable.
5. **UI Module (`#buildings`) & Sub-Navigation**:
   - Add responsive `#buildings` tab ("Buildings & Society") to `GlassNav.tsx` and `app/page.tsx` without overflowing desktop header or breaking mobile drawer.
   - Build the 4 sub-screens:
     1. **Building Assessment** (`components/buildings/`)
     2. **Society Dashboard** (`components/society/`)
     3. **Water Management** (`components/water-management/`)
     4. **Performance & Maintenance** (`components/maintenance/` + rating & reports)
6. **Downloadable Reports (Phase 10)**:
   - Client-side self-contained HTML print/PDF report generator (`window.print()` print-styled report view + downloadable standalone `.html` & `.json` report artifacts) containing full provenance, calculation version, scenario hash, assumptions, and measured vs. estimated separation.

---

## 4. Proposed Database Changes (Prisma 7 + PostgreSQL)

Add 7 new models to `prisma/schema.prisma` (avoiding duplication with `catchment_sites` / `wards` / `persisted_scenarios`) plus a Prisma migration file in `prisma/migrations/`:

1. **`organizations`**: `id (uuid)`, `org_key (unique)`, `name`, `org_type` (`HOUSING_SOCIETY`, `RESIDENTIAL_COMPLEX`, `APARTMENT_ASSOCIATION`, `COMMERCIAL_CAMPUS`, `INSTITUTIONAL_CAMPUS`, `INDUSTRIAL_FACILITY`, `STANDALONE`), `ward_number (nullable)`, `address`, `city`, `state`, `latitude`, `longitude`, `created_by`, `created_at`, `updated_at`.
2. **`organization_memberships`**: `id (uuid)`, `organization_id (FK -> organizations)`, `actor_id` (matches authenticated `callSign` or user ID), `role` (`OWNER_ADMIN`, `FACILITY_MANAGER`, `MAINTENANCE_OPERATOR`, `VIEWER`), `created_at`. Unique `(organization_id, actor_id)`.
3. **`buildings`**: `id (uuid)`, `building_key (unique)`, `organization_id (FK -> organizations, nullable for standalone buildings)`, `owner_actor_id` (for standalone building access control), `name`, `category`, `location_address`, `ward_number (nullable)`, `latitude (nullable)`, `longitude (nullable)`, `roof_area_sq_m`, `open_ground_area_sq_m`, `roof_material`, `runoff_coefficient`, `collection_efficiency`, `has_existing_rwh`, `has_filtration`, `has_first_flush`, `has_gutters_downpipes`, `has_overflow_arrangement`, `has_recharge_structure`, `existing_storage_capacity_l`, `current_storage_level_l (nullable)`, `daily_non_potable_demand_l`, `floors (nullable)`, `unit_count (nullable)`, `soil_infiltration_rate_mm_hr (nullable)`, `depth_to_water_table_m (nullable)`, `parameter_provenance (Json)`, `created_at`, `updated_at`. Indexes on `organization_id`, `category`, `ward_number`.
4. **`building_assessments`**: `id (uuid)`, `building_id (FK -> buildings)`, `organization_id (FK -> organizations, nullable)`, `scenario_hash (indexed)`, `calculation_version`, `model_version`, `assessment_date`, `rainfall_input_mode` (`SINGLE_EVENT` | `MONTHLY_SERIES`), `rainfall_mm`, `gross_rainfall_l`, `harvestable_volume_l`, `monthly_potential_l (Json)`, `annual_potential_l (nullable)`, `uncollected_runoff_l`, `existing_storage_capacity_l`, `estimated_available_storage_l`, `estimated_reuse_l`, `potential_overflow_l`, `recharge_suitability`, `demand_offset_pct`, `proposed_improvements (Json)`, `input_snapshot (Json)`, `result_snapshot (Json)`, `provenance_summary (Json)`, `data_quality_state`, `created_by`, `created_at`. Immutable once created.
5. **`water_assets`**: `id (uuid)`, `organization_id (FK -> organizations, nullable)`, `building_id (FK -> buildings, nullable — null when shared society asset)`, `is_shared_asset (Boolean)`, `name`, `asset_type` (`ROOFTOP_GUTTER`, `DOWNPIPE`, `FIRST_FLUSH`, `FILTER`, `STORAGE_TANK`, `OVERFLOW_PIPE`, `RECHARGE_PIT`, `RECHARGE_WELL`, `WATER_METER`, `RAINFALL_SENSOR`, `TANK_LEVEL_SENSOR`), `capacity_l (nullable)`, `status` (`OPERATIONAL`, `NEEDS_INSPECTION`, `DEGRADED`, `OFFLINE`), `install_date (nullable)`, `notes`, `created_at`, `updated_at`. Note: Society aggregations strictly sum `buildings.existing_storage_capacity_l` + `water_assets` where `is_shared_asset = true` to avoid double-counting.
6. **`water_ledger_entries`**: `id (uuid)`, `organization_id (FK -> organizations, nullable)`, `building_id (FK -> buildings, nullable)`, `water_asset_id (FK -> water_assets, nullable)`, `entry_date (DateTime)`, `category` (`MUNICIPAL_SUPPLY`, `TANKER_PURCHASE`, `RAINWATER_CAPTURED`, `RAINWATER_REUSED`, `GROUNDWATER`, `OVERFLOW_OBSERVED`, `OTHER_INFLOW`, `OTHER_OUTFLOW`), `volume_l (BigInt or Float validated >= 0)`, `source_label`, `cost_paisa (BigInt, nullable — integer paisa, zero floating point)`, `supplier_ref (nullable)`, `notes`, `evidence_state` (`MEASURED`, `USER_PROVIDED`, `SIMULATED`, `ASSUMED`), `idempotency_key (unique, nullable)`, `fingerprint_hash (indexed for duplicate guard)`, `created_by`, `created_at`.
7. **`maintenance_tasks`**: `id (uuid)`, `organization_id (FK -> organizations, nullable)`, `building_id (FK -> buildings, nullable)`, `water_asset_id (FK -> water_assets, nullable)`, `title`, `asset_category`, `due_date`, `priority` (`LOW`, `MEDIUM`, `HIGH`, `CRITICAL`), `status` (`PENDING`, `IN_PROGRESS`, `COMPLETED`, `OVERDUE`, `CANCELLED`), `recurrence_days (Int, nullable)`, `inspection_notes`, `completed_at (nullable)`, `completed_by (nullable)`, `supporting_ref (nullable)`, `created_by`, `created_at`, `updated_at`.

> **Migration Safety:** Schema updates and migration SQL will be generated locally (`prisma/migrations/...`), and `npx prisma generate` run. Live production migrations will NOT be executed without explicit user authorization.

---

## 5. Proposed API Changes (Next.js App Router `/api/v1/...`)

All new routes will:
- Require an authenticated session (`verifySessionToken` from `jalnetra_session` cookie or Bearer token) — HTTP `401` if unauthenticated.
- Authorize actor membership & role per organization/building — HTTP `403` on cross-org or insufficient role access.
- Validate payloads with strict `zod` schemas — HTTP `400` / `422`.
- Reject write/read operations with explicit HTTP `503` (`PERSISTENCE_UNAVAILABLE`) if PostgreSQL is unreachable (no silent in-memory fallback for customer records).
- Log create/update/delete events via `logAuditEvent` (extending `AuditEventType` in `lib/security/auditLog.ts`).

| Route | Methods | Roles Permitted | Purpose |
|---|---|---|---|
| `/api/v1/organizations` | `GET`, `POST` | Any auth (`GET` scoped), `OWNER_ADMIN`+ (`POST` creates org & sets actor as `OWNER_ADMIN`) | List/create societies & campuses |
| `/api/v1/organizations/[id]` | `GET`, `PATCH` | Org member (`GET`), `OWNER_ADMIN` (`PATCH`) | View/update organization profile & memberships |
| `/api/v1/organizations/[id]/dashboard` | `GET` | Org member (`VIEWER`+) | Aggregated KPIs (measured vs. simulated kept separate), monthly trends, shared-asset deduped storage |
| `/api/v1/buildings` | `GET`, `POST` | Auth user (org-scoped or standalone owner), `FACILITY_MANAGER`/`OWNER_ADMIN` (`POST`) | List accessible buildings / register building |
| `/api/v1/buildings/[id]` | `GET`, `PATCH` | Org member / standalone owner (`GET`), `FACILITY_MANAGER`/`OWNER_ADMIN` (`PATCH`) | Fetch/update building specs & assets |
| `/api/v1/buildings/[id]/assessments` | `GET`, `POST` | Org member (`GET`), `FACILITY_MANAGER`/`OWNER_ADMIN` (`POST`) | Run & persist immutable rainwater assessment with scenario hash; retrieve history |
| `/api/v1/buildings/[id]/optimize` | `POST` | `FACILITY_MANAGER`/`OWNER_ADMIN` | Run Phase 4 Storage & Demand Optimizer (existing vs. proposed + advisory drawdown) |
| `/api/v1/buildings/[id]/rating` | `GET`, `POST` | Org member (`GET`), `FACILITY_MANAGER`/`OWNER_ADMIN` (`POST`) | Compute & explain Provisional Rainwater Performance Rating |
| `/api/v1/water-ledger` | `GET`, `POST` | Org member (`GET`), `MAINTENANCE_OPERATOR`+ (`POST`) | Query/record metered/user water flows & tanker purchases (integer paisa, duplicate guard) |
| `/api/v1/maintenance` | `GET`, `POST` | Org member (`GET`), `MAINTENANCE_OPERATOR`+ (`POST`) | List/create infrastructure maintenance tasks & asset tracking |
| `/api/v1/maintenance/[id]` | `PATCH` | `MAINTENANCE_OPERATOR`+ (`FACILITY_MANAGER` for delete/cancel) | Update status, inspection notes, completion timestamp |

---

## 6. Proposed UI Changes & Execution Checkpoints

- **Navigation (`GlassNav.tsx` & `app/page.tsx`)**:
  - Add `"buildings"` screen (`Buildings & Society`, icon `Building2`, route `/#buildings`).
  - Keep desktop `nav` clean on 1024px–1700px+ using compact padding/wrapping (`overflow-x-auto` / responsive labels) without horizontal page overflow, plus mobile drawer support.
  - Inside `BuildingIntelligenceSection.tsx`, render `PillTabs` sub-navigation for the 4 core screens:
    1. **Building Assessment** (`components/buildings/`: Form, ProfileCard, AssessmentResults, StoragePanel + Phase 4 Optimizer compare, Recommendations, RainwaterReport)
    2. **Society Dashboard** (`components/society/`: SocietyDashboard, SocietyOverview, SocietyBuildingList, SocietyBuildingDetail, SocietyWaterSummary, SocietyAnalytics using Recharts, clear empty states + optional explicitly badged `DEMO` preview mode)
    3. **Water Management** (`components/water-management/`: WaterManagementDashboard, WaterLedger, WaterEntryForm, TankerPurchaseTracker, WaterDemandAnalytics, WaterSavingsReport)
    4. **Performance & Maintenance** (`components/maintenance/`: MaintenanceDashboard, MaintenanceTaskList, MaintenanceTaskForm, AssetInspectionCard, MaintenanceHistory + Provisional Rating breakdown & printable/downloadable HTML reports)

### Execution Priority Order (Checkpoints 1–6)
1. **P0 — Checkpoint 1 (Phase 1 & 7/8 base)**: Prisma models + migration SQL, org/building RBAC guard, `buildingAssessment.ts`, `buildingAssessmentValidation.ts`, building & assessment repositories/routes, Building Assessment UI + Report export + `#buildings` navigation entry. (**Milestone 1: Register building -> calculate potential -> inspect storage -> save assessment -> generate report**).
2. **P0 — Checkpoint 2 (Phase 2)**: Organization creation & membership, Society Dashboard aggregation (no double-counting, separated measured vs. simulated KPIs), Recharts society analytics, Society Report.
3. **P1 — Checkpoint 3 (Phase 3)**: Water Usage & Tanker Dependency ledger (integer paisa, duplicate guard, demand offset $\le 100\%$, observed vs. avoided cost distinction).
4. **P1 — Checkpoint 4 (Phase 4)**: Storage & Demand Optimizer (`buildingStorageOptimizer.ts`, existing vs. proposed scenario comparison, advisory pre-storm drawdown).
5. **P1 — Checkpoint 5 (Phase 5)**: Infrastructure assets & Maintenance Task workflow (11 asset types, inspection notes, overdue detection, configurable recurrence).
6. **P2 — Checkpoint 6 (Phases 6, 10, 11, 12)**: Provisional Rating engine (`rainwaterRating.ts`), Building & Society downloadable reports, full unit & API test suites (all 18 required test assertions + integration/UI validation), regression + build verification, and documentation updates (`docs/building_society_module.md`, `docs/building_society_implementation_report.md`, `README.md`, `AGENTS.md`).

---

## 7. Security & Scientific Integrity Commitments (Mandatory Architectural Adjustments)

In accordance with architectural review, the following **8 mandatory engineering adjustments** govern every checkpoint:

1. **Separate Estimated vs. Actual Harvesting**:
   - Strictly separate:
     - **Potential Harvest** (`potentialHarvestL`): theoretical harvestable volume before/at catchment runoff boundary.
     - **Estimated Capture** (`estimatedCaptureL`): modelled collection after runoff coefficient $C$ and collection/filter efficiency $\eta$ (via `rainwaterEngine.ts`).
     - **Actual Capture** (`actualMeasuredCaptureL`): recorded only from actual water meter / measured telemetry over the matching period and catchment (`null` when unmeasured). Actual collection efficiency (`actualEfficiencyPct`) is calculated **only** when matching measured capture and rainfall exist for the same period & catchment.
     - **Estimated Reuse** vs. **Actual Reused** vs. **Overflow**.
2. **Two Independent Building Rating Dimensions**:
   - **Infrastructure Readiness Score (0–100)**: evaluates rooftop collection, gutters/downpipes, first-flush, filtration, storage adequacy, overflow arrangement, recharge suitability, and maintenance readiness.
   - **Operational Performance Score (0–100)**: evaluates measured capture, actual reuse, overflow control, storage utilization, and maintenance compliance. Emits `INSUFFICIENT OPERATIONAL EVIDENCE` when actual operational time-series data is absent — never penalizes a building with a low operational star rating merely for lacking sensors.
   - Permanently tagged `PROVISIONAL — NOT AN OFFICIAL CERTIFICATION`.
3. **Separate Data Provenance from Data Quality**:
   - **Data Provenance** (`DataProvenanceClass`): `MEASURED`, `USER_PROVIDED`, `SIMULATED`, `PREDICTED`, `ASSUMED`, `DEMONSTRATION`.
   - **Data Quality** (`DataQualityState` reused directly from `lib/domain/scientificValidation.ts`): `VALID`, `MISSING`, `STALE`, `OUTLIER`, `INVALID`, `INSUFFICIENT_EVIDENCE` (plus existing `ESTIMATED` kept backward-compatible).
   - Never mix origin classification with reliability state.
4. **Time-Dependent Storage Optimization**:
   - Storage optimization steps through daily or hourly rainfall distribution, initial storage, tank capacity, daily non-potable demand, collection losses, overflow, and reuse via `computeStorageMassBalance`.
   - When time-series rainfall is absent and only a single design event or annual total is provided, explicitly classify the output as `ESTIMATED_SINGLE_EVENT` / `ESTIMATED_INSUFFICIENT_SERIES` rather than claiming an optimized tank size.
5. **No Double-Counting in Society Aggregation**:
   - Society aggregation strictly models ownership: building tanks/meters belong to a `Building`, while shared tanks, recharge pits, and common meters belong to `WaterAsset` with `is_shared_asset = true` (`building_id = null`). Common assets are aggregated once at society level, never summed per building.
6. **Organization-Scoped Security & Atomic Ownership**:
   - Every building, organization, ledger, maintenance, and report query verifies authenticated session + `organization_memberships` (or standalone `owner_actor_id`) in the backend.
   - Creating an organization atomically creates its creator's `OWNER_ADMIN` membership inside the same DB transaction.
7. **Offline Database Guardrail (Zero Fake Persistence)**:
   - With Supabase DNS unreachable (`ENOTFOUND`) and local Postgres down, schema and migration SQL are authored and validated locally without pushing to production.
   - Customer, building, organization, financial, and maintenance APIs return explicit HTTP `503 PERSISTENCE_UNAVAILABLE` errors when Postgres is offline and **never** fall back to silent in-memory storage.
8. **Zero Additional Infrastructure**:
   - Retain strictly Next.js 16, React 19, TypeScript, Prisma 7, PostgreSQL/PostGIS, Zod, Recharts, and existing `lib/domain/` engines — no Redis, Kafka, Celery, RabbitMQ, Kubernetes, or secondary backend.

---

## 8. Checkpoint Execution Gate

Work proceeds checkpoint-by-checkpoint in **P0 → P1 → P2** order, stopping for verification & report at each checkpoint:
- **Checkpoint 1 (P0) — COMPLETE (Code-Level PASS, DB Offline):** Database schema & migration SQL + Org/Building RBAC + Building registration, assessment engine (`rainwaterEngine.ts` + `storageBalance.ts` + `demandMatcher.ts` + `rechargeSuitability.ts`), baseline vs. proposed comparison, scenario hashing, Building Assessment UI, printable/downloadable HTML report, unit & API tests, and [checkpoint1_building_assessment_report.md](file:///C:/Users/ANIKET/OneDrive/Documents/JalNetra/docs/checkpoint1_building_assessment_report.md).
- **Checkpoint 2 (P0) — COMPLETE (Code-Level PASS, DB Offline):** Atomic Organization creation (`OWNER_ADMIN` in transaction), multi-building portfolio management, explicit `WaterAsset` `BUILDING` vs `ORGANIZATION_SHARED` ownership & DB constraints, deduplicated society storage aggregation, Society Dashboard & Comparison UI, 6 organization REST routes, domain/API tests, and [checkpoint2_society_implementation_report.md](file:///C:/Users/ANIKET/OneDrive/Documents/JalNetra/docs/checkpoint2_society_implementation_report.md).
- **Checkpoint 3 (P1) — COMPLETE (Code-Level PASS, DB Offline):** Extended immutable `water_ledger_entries` schema & migration SQL, pure hydrological/financial modules (`tankerDependency.ts`, `waterDemandOffset.ts`, `waterCostAnalysis.ts`, `waterAccountingBalance.ts`, `waterAlerts.ts`, `waterTrends.ts`), integer-paisa `BigInt` expenditure & `ESTIMATED TANKER COST AVOIDANCE`, 7 REST routes with append-only `/corrections` and role-based financial masking, 9 Water Management UI components integrated into `#buildings`, domain/API tests, and [checkpoint3_water_management_implementation_report.md](file:///C:/Users/ANIKET/OneDrive/Documents/JalNetra/docs/checkpoint3_water_management_implementation_report.md).
- **Checkpoint 4 (P1) — COMPLETE (Code-Level PASS, DB Offline):** Multi-catchment & society capture optimization reusing `rainwaterEngine.ts`, storage capacity intelligence & shared-tank deduplication (`storageBalance.ts`, `societyAggregation.ts`), quality-gated non-potable demand matching (`demandMatcher.ts`), recharge suitability integration (`rechargeSuitability.ts`), deterministic scenario comparison (`EXISTING`, `+10%`, `+25%`, `+50%`, `USER_DEFINED`), `storage_optimization_scenarios` schema & migration SQL, 4 REST routes, `Storage & Optimization` UI tab, verification suite (`5 pass, 0 fail, 1 DB skip`), and [checkpoint4_storage_optimization_implementation_report.md](file:///C:/Users/ANIKET/OneDrive/Documents/JalNetra/docs/checkpoint4_storage_optimization_implementation_report.md).
- **Checkpoint 5 (P1) — COMPLETE (Code-Level PASS, DB Offline):** Extended `water_assets` lifecycle & condition fields + `asset_inspections`, `maintenance_work_orders`, and `maintenance_schedules` (`migration.sql`), separate condition vs operational status model, append-only inspections, validated work-order state machine & integer-paisa costing, deduplicated maintenance alert engine, society shared-asset cost attribution, 8 REST endpoints with strict RBAC, `Maintenance & Asset Health` UI suite, tests (`5 pass, 0 fail, 1 DB skip`), and [checkpoint5_maintenance_implementation_report.md](file:///C:/Users/ANIKET/OneDrive/Documents/JalNetra/docs/checkpoint5_maintenance_implementation_report.md).
- **Checkpoint 6 (P2) — COMPLETE (Code-Level PASS, DB Offline):** Versioned provisional 5-dimension rating methodology (`PROVISIONAL-PILOT-v1.0.0`), strict operational evidence eligibility & `NOT_RATED` gating (`ratingEvidence.ts`, `buildingPerformanceRating.ts`), `performance_ratings` snapshot schema & migration SQL, 5 RBAC API routes, 6 Performance Rating Dashboard UI components integrated into `#buildings`, numerical & security tests (`4 pass, 0 fail, 1 DB skip`), and [checkpoint6_rating_implementation_report.md](file:///C:/Users/ANIKET/OneDrive/Documents/JalNetra/docs/checkpoint6_rating_implementation_report.md).

---

## 8. Testing Strategy

1. **Pure Domain Unit Tests (`tests/building_society_domain_tests.mjs`)**: Run directly via `node --test`, covering all 18 required calculations & security invariants:
   - Unit conversion ($1\text{ mm} \times 1\text{ m}^2 = 1\text{ L}$), runoff coefficient boundaries, collection efficiency boundaries, zero rainfall, zero catchment area, missing rainfall handling.
   - Tank capacity bounds ($0 \le S \le C$), overflow calculation, mass-balance closure ($\Delta < 10^{-4}$).
   - Demand offset ($\le 100\%$, zero-demand safety), integer-paisa tanker expenditure, missing tanker price handling.
   - Society aggregation without double-counting shared assets, ledger duplicate-entry prevention, rating behavior under missing operational evidence (`INSUFFICIENT OPERATIONAL EVIDENCE`), org RBAC, cross-org access rejection, and SHA-256 assessment hash reproducibility.
2. **API Integration & Persistence Tests (`tests/building_society_api_tests.mjs`)**: Verifies auth `401`, RBAC `403`, Zod validation `400/422`, explicit `503` when DB unavailable, and full CRUD lifecycle when PostgreSQL is reachable.
3. **Full Regression & Build Gates**: Re-run `npx tsc --noEmit`, ESLint on all new/modified files, `npm run build`, and `npm run test:all` (comparing against baseline: 224+ passing, 0 regressions).

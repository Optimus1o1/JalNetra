# JALNETRA — Building & Society Intelligence
# Full-System Engineering Audit Report (Checkpoints 1–6)

**Audit Mode:** Read-Only Verification & Cross-System Engineering Audit  
**Audit Date:** 2026-11-30  
**Scope:** Checkpoints 1–6 (Building Assessment, Society Management, Water & Tanker Ledger, Storage & Demand Optimization, Maintenance Intelligence, Provisional Performance Rating) + Core Platform Security, Migrations, Build & Test Tooling  
**Repository Workspace:** `c:\Users\ANIKET\OneDrive\Documents\JalNetra` (`main`)

---

## 1. Executive Summary

Across Checkpoints 1–6, **JALNETRA — Building & Society Intelligence** forms an architecturally coherent, deterministic decision-support product layer built cleanly on top of the core JALNETRA hydrological foundation. Domain isolation (`lib/domain/`), Zod input validation, PostgreSQL-required persistence boundaries (no silent fake-memory writes on `503 PERSISTENCE_UNAVAILABLE`), shared-asset deduplication (`ORGANIZATION_SHARED` vs `BUILDING`), append-only water ledger accounting, maintenance condition/status separation, and versioned provisional performance ratings are all well-structured.

All **68 Checkpoint 1–6 + Security tests** and **209 legacy regression tests** (`271 passed, 0 failed, 16 skipped` across 287 tests executed) pass in offline-DB mode, TypeScript (`npx tsc --noEmit`) passes cleanly, Prisma schema validation passes, and the Next.js 16 production build (`npm run build`) succeeds with zero errors across all 61 routes.

However, the audit identified **three release-blocking defects** that prevent immediate live multi-tenant production deployment:
1. **Hardcoded Fallback HMAC Session Secret & Static Operator Credentials (`lib/security/auth.ts`)** — allows token forgery if `JALNETRA_SESSION_SECRET` is omitted and blocks customer-level multi-tenant user onboarding.
2. **Offline PostgreSQL / Unexecuted Live Migrations (`prisma/migrations/`)** — all 16 PostgreSQL write/read integration tests skipped because live DB connectivity was unavailable (`503` verified instead); actual SQL execution against PostgreSQL + PostGIS remains unverified.
3. **Conflicting `CHECK` Constraint on `water_ledger_entries.volume_l` (`20261129` vs `20261130_checkpoint3` migrations)** — `20261129` creates inline `CHECK ("volume_l" >= 0)` which is never dropped by `20261130_checkpoint3`, guaranteeing PostgreSQL `23514` constraint failures on any negative `CORRECTION` entry (`volumeDelta < 0`).

In addition, medium-severity gaps exist around `USER_PROVIDED` vs `MEASURED` evidence parity in operational scoring, unnormalized partial-weight scoring on 3-of-5 eligible ratings, `GET` rating overview omission of rainfall/storage inputs, `package.json` `next lint` failure under Next.js 16, and `npm test` excluding Checkpoint 1–6 + Security tests.

---

## 2. Overall Readiness Verdict

### **VERDICT: `READY AFTER REMEDIATION`**
*(Specifically: **Controlled Pilot / Demo-Ready with `F-08` fixed**, **NOT READY for Live PostgreSQL Multi-Tenant Production** until `F-01`, `F-02`, and `F-03` are remediated and verified against a live PostgreSQL instance.)*

| Target Environment | Current Verdict | Blocking Findings |
|---|---|---|
| Local / Offline Engineering Demo (`FALLBACK_MODE` / Demo Baselines) | **READY WITH NOTES** | `F-08` (`npm run lint` & `npm test` runner mismatch) |
| Live Staging / Single-Tenant Pilot PostgreSQL | **READY AFTER REMEDIATION** | `F-02`, `F-03`, `F-08` |
| Live Multi-Tenant Customer Production | **NOT READY — REMEDIATION REQUIRED** | `F-01`, `F-02`, `F-03`, `F-04`, `F-05` |

---

## 3. Scope & Checkpoints Audited

| Checkpoint | Module / Capability | Primary Files Audited |
|---|---|---|
| **CP1** | Building Registration & Rainwater Assessment Engine | `lib/domain/buildingAssessment.ts`, `buildingAssessmentValidation.ts`, `lib/repositories/buildingRepository.ts`, `app/api/v1/buildings/**`, `components/buildings/**` |
| **CP2** | Organization / Society Management & Shared Infrastructure | `lib/domain/societyAggregation.ts`, `societyValidation.ts`, `lib/repositories/organizationRepository.ts`, `app/api/v1/organizations/**`, `components/society/**` |
| **CP3** | Water Usage, Tanker Dependency & Immutable Ledger | `lib/domain/tankerDependency.ts`, `waterDemandOffset.ts`, `waterAccountingBalance.ts`, `waterLedgerValidation.ts`, `lib/repositories/waterLedgerRepository.ts`, `app/api/v1/water-ledger/**`, `components/water-management/**` |
| **CP4** | Storage, Capture & Non-Potable Demand Optimization | `lib/domain/captureOptimizer.ts`, `storageOptimizer.ts`, `lib/repositories/storageOptimizationRepository.ts`, `app/api/v1/*/storage-*`, `components/storage-optimization/**` |
| **CP5** | Maintenance, Asset Inspections, Work Orders & Schedules | `lib/domain/maintenanceIntelligence.ts`, `maintenanceValidation.ts`, `lib/repositories/maintenanceRepository.ts`, `app/api/v1/assets/**`, `app/api/v1/work-orders/**`, `components/maintenance/**` |
| **CP6** | Provisional 5-Dimension Water Performance Rating | `lib/domain/buildingPerformanceRating.ts`, `ratingEvidence.ts`, `ratingMethodology.ts`, `lib/repositories/performanceRatingRepository.ts`, `app/api/v1/*/performance-rating/**`, `app/api/v1/performance-ratings/**`, `components/performance-rating/**` |
| **Cross-Cutting** | Auth, RBAC, Migrations, Build, ESLint, Test Harness | `lib/security/auth.ts`, `orgAuth.ts`, `auditLog.ts`, `buildingApiError.ts`, `lib/db.ts`, `prisma/schema.prisma`, `prisma/migrations/**`, `package.json`, `app/page.tsx`, `components/navigation/GlassNav.tsx` |

---

## 4. Architecture & Engine Reuse Audit

1. **Core Hydrological Engine Reuse:**
   - `lib/domain/buildingAssessment.ts` and `lib/domain/captureOptimizer.ts` reuse canonical hydrological helpers (`calculateHarvestableVolume` from `lib/domain/rainwaterEngine.ts`, storage simulation from `lib/domain/storageBalance.ts`, non-potable allocation from `lib/domain/demandMatcher.ts`, and aquifer screening from `lib/domain/rechargeSuitability.ts`) rather than creating parallel calculators.
   - `lib/domain/buildingPerformanceRating.ts` (CP6) directly composes CP4 (`evaluateRainwaterCapture`, `buildStorageCapacitySummary`), CP3 (`calculateRainwaterDemandOffset`, `calculateWaterAccountingBalance`), CP5 (`buildMaintenanceIntelligenceSummary`, `deduplicateMaintenanceAssets`), and CP2 (`deduplicateBuildings`).
2. **Layer Separation & Thin API Handlers:**
   - All API handlers (`app/api/v1/buildings/**`, `organizations/**`, `water-ledger/**`, `assets/**`, `work-orders/**`, `performance-ratings/**`) follow a consistent thin pattern: `authenticateRequest` -> repository call -> `logAuditEvent` -> `handleBuildingApiError`.
   - Zero PDE solvers, ML training, or heavy GIS pipelines run inside API route handlers.
3. **Code Duplication Observation (Minor):**
   - Helper boilerplate (`requirePgPool`, `wrapDbError`, `fetchMembershipsForActor`, `UUID_REGEX`) is duplicated across `buildingRepository.ts`, `organizationRepository.ts`, `waterLedgerRepository.ts`, `storageOptimizationRepository.ts`, `maintenanceRepository.ts`, and `performanceRatingRepository.ts` (`F-10`).

---

## 5. Database, Schema & Migration Audit

### Migration Inventory Verified (`prisma/migrations/`)
1. `20261129_add_building_society_foundation/migration.sql` (215 lines) — `organizations`, `organization_memberships`, `buildings`, `building_assessments`, `water_assets`, `water_ledger_entries`, `maintenance_tasks`.
2. `20261130_checkpoint2_society_and_shared_assets/migration.sql` (66 lines) — org `postal_code` + case-insensitive unique index, `ownership_scope` (`water_assets_ownership_chk`), `water_assets_level_chk`, `ON DELETE RESTRICT` on org FKs (`water_assets`, `water_ledger_entries`, `maintenance_tasks`).
3. `20261130_checkpoint3_water_ledger/migration.sql` (50 lines) — append-only accounting columns (`recorded_at`, `transaction_type`, `usage_category`, `volume_unit`, `tanker_capacity_l`, `payment_status`, `measurement_method`, `meter_ref`, `supporting_ref`, `corrects_entry_id`), self-FK `ON DELETE RESTRICT`, `water_ledger_cost_nonneg_chk`.
4. *(Checkpoint 4 uses existing `buildings`, `water_assets`, and `assessment_scenarios`; no separate CP4 migration directory exists.)*
5. `20261130_checkpoint5_maintenance_intelligence/migration.sql` (129 lines) — extends `water_assets` (`condition_state`, warranty/lifecycle, inspection timestamps) and adds `asset_inspections`, `maintenance_work_orders` (`BIGINT` paisa + `status_history` JSONB), and `maintenance_schedules`.
6. `20261130_checkpoint6_performance_ratings/migration.sql` (62 lines) — adds `performance_ratings` append-only table with score (`[0, 100]`), star (`[1, 5]`), status (`RATED | NOT_RATED | UNDER_REVIEW`), scope (`BUILDING | ORGANIZATION`), and period checks.

### Critical Schema / Migration Findings
- **`F-03` (`HIGH`, Release-Blocking):** `20261129_add_building_society_foundation/migration.sql:160` defines `"volume_l" DOUBLE PRECISION NOT NULL CHECK ("volume_l" >= 0)` (PostgreSQL auto-names this `water_ledger_entries_volume_l_check`). `20261130_checkpoint3_water_ledger/migration.sql:33-42` adds `water_ledger_cost_nonneg_chk` permitting `"transaction_type" = 'CORRECTION' OR "volume_l" > 0`, **but never drops `water_ledger_entries_volume_l_check`**. Consequently, any negative downward correction (`volumeDelta < 0`) posted via `createWaterLedgerCorrectionAuthorized` (`lib/repositories/waterLedgerRepository.ts:567-601`) will fail with a PostgreSQL check constraint violation (`23514`) on live Postgres.
- **`F-02` (`BLOCKER`):** None of the five migrations have been executed against a live PostgreSQL instance (`DATABASE_URL` points to an unreachable/offline host in this environment).
- **Schema Consistency Check:** `prisma validate` and `prisma generate` (Prisma v7.10.0) succeeded (`exit 0`). Foreign key cascades (`ON DELETE RESTRICT` on financial/org audit parents, `ON DELETE CASCADE` on building-child assessments/inspections/schedules) are aligned between `schema.prisma` and migrations.

---

## 6. Security, Authentication & Multi-Tenant Authorization Audit

### Strengths Verified
- **Fail-Closed Auth Across CP1–CP6 Routes:** Every new route verifies `authenticateRequest(request)` and returns HTTP `401 UNAUTHORIZED` when missing/invalid, logging `UNAUTHORIZED_ACCESS` via `recordUnauthorizedAccess`. Verified dynamically by HTTP integration tests across CP1–CP6.
- **4-Role RBAC Hierarchy (`lib/security/orgAuth.ts`):** `VIEWER (1) < MAINTENANCE_OPERATOR (2) < FACILITY_MANAGER (3) < OWNER_ADMIN (4)` enforced via `authorizeOrgAction` and `authorizeBuildingAccess`.
- **Financial Redaction (`waterLedgerRepository.ts:83-127, 836-855` & `maintenanceValidation.ts`):** `VIEWER` and `MAINTENANCE_OPERATOR` cannot post `TANKER` entries or monetary billing amounts, and have financial spend fields redacted on reads.
- **CSRF / Cookie Hardening & OWASP Headers (`next.config.ts`, `lib/security/headers.ts`):** `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Strict-Transport-Security`, `CSP` configured.

### Security Findings
- **`F-01` (`BLOCKER` for multi-tenant production):** `lib/security/auth.ts:80-82` falls back to a hardcoded string literal `"jalnetra-production-delta-resilience-crypto-secret-key-32b"` whenever `process.env.JALNETRA_SESSION_SECRET` is unset (and `.env.example` omits `JALNETRA_SESSION_SECRET`). Furthermore, `lib/security/auth.ts:48-67` hardcodes 3 static operator accounts (`OBS-7041`, `KMC-HYD-40892`, `CMD-KMC-001`) with hardcoded passcodes in source code, which is unsuitable for customer tenant onboarding.
- **`F-09` (`LOW`):** `lib/security/auth.ts:74` brute-force lockouts and `lib/security/auditLog.ts:40` security audit ring buffer (max 50 entries) live in process memory only and will not persist across restarts or sync across horizontal replicas.

---

## 7. Scientific, Engineering & Accounting Integrity Audit

| Check Area | Verification Outcome | Notes / Gaps |
|---|---|---|
| **Rainwater Yield & Physical Bounds (`buildingAssessment.ts`, `buildingAssessmentValidation.ts`)** | **PASS** | Exact $1\text{ mm} \times 1\text{ m}^2 = 1\text{ L}$ conversion; runoff $C \in [0.10, 1.00]$; collection $\eta \in [0.50, 1.00]$; zero rainfall and zero roof area return 0 without `NaN`; missing rainfall stays `MISSING` (never coerced to `0`). |
| **Storage Mass Balance (`storageBalance.ts`, `storageOptimizer.ts`, `waterAccountingBalance.ts`)** | **PASS** | Enforces $0 \le S \le C$ and $\text{Inflow} - \text{Outflow} = \Delta S$; flags negative expected closing storage and unaccounted discrepancy instead of forcing closure to zero. |
| **Potential vs Estimated vs Measured (`buildingAssessment.ts`, `captureOptimizer.ts`)** | **PASS** | Strictly distinguishes theoretical potential, runoff-adjusted estimated capture, and metered physical capture. |
| **Append-Only Ledger & Corrections (`waterLedgerValidation.ts`, `waterLedgerRepository.ts`, `tankerDependency.ts`)** | **CONDITIONAL PASS** | Domain logic converts `KL -> L` and `INR -> BIGINT paisa` cleanly and chains `CORRECTION` rows without mutating history. **Blocked on live Postgres for negative deltas by `F-03`**. |
| **Demand Matching & Treatment Gates (`captureOptimizer.ts`, `buildingPerformanceRating.ts`)** | **PASS** | HVAC cooling reuse is excluded unless filtration/treatment is active (`hasFiltration` / `hvacCoolingPermitted`). |
| **Condition vs Operational Status (`maintenanceIntelligence.ts`, `maintenanceValidation.ts`)** | **PASS** | `conditionState` (`EXCELLENT..UNKNOWN`) is cleanly separated from operational `status` (`OPERATIONAL..DECOMMISSIONED`); `UNKNOWN` is never treated as healthy; asset age never penalizes condition alone. |
| **Performance Rating Evidence & Provenance (`buildingPerformanceRating.ts`, `ratingEvidence.ts`, `ratingMethodology.ts`)** | **PARTIAL PASS** | Correctly awards `NOT_RATED` when minimum evidence (`>= 3` dimensions, `>= 50%` coverage, `>= 1` core water-flow dimension) is unmet, excludes `SIMULATED`/`PREDICTED`/`ESTIMATED`/`ASSUMED` from operational scores, versions methodology (`PROVISIONAL-PILOT-v1.0.0`), and hashes inputs (`SHA-256`). **Gaps:** `F-04` (`USER_PROVIDED` treated identically to `MEASURED`), `F-05` (unnormalized partial-weight sum depresses 3-of-5 `overallScore`), `F-06` (`GET` overview drops period rainfall & closing storage). |

---

## 8. Cross-Checkpoint Consistency & Boundary Audit

- **Building vs. Society Asset Boundaries:** Verified in `societyAggregation.ts`, `storageOptimizer.ts`, `maintenanceIntelligence.ts`, and `buildingPerformanceRating.ts`. `ORGANIZATION_SHARED` cisterns/assets count strictly once at organization scope and are excluded from individual building totals unless explicitly scoped at organization level.
- **Period Compatibility Enforcement:** `ratingEvidence.ts` (`checkReportingPeriodCompatibility`) and `societyAggregation.ts` reject mixing incompatible `SINGLE_EVENT` and `MONTHLY_SERIES` assessments, flagging rating status `UNDER_REVIEW` when capture periods mismatch.
- **No Silent Mock Fallback on Persistence Errors:** Verified across all CP1–CP6 repositories (`buildingRepository`, `organizationRepository`, `waterLedgerRepository`, `storageOptimizationRepository`, `maintenanceRepository`, `performanceRatingRepository`): offline PostgreSQL throws `PersistenceUnavailableError` (HTTP `503`), never silently returning fake persisted data. Demo scenarios (`Green Residency`) are explicitly flagged `isDemo: true` / `DEMO — NOT A CUSTOMER RATING`.

---

## 9. API & Contract Audit

- **Route Coverage:** All CP1–CP6 routes exist and build cleanly under Next.js 16 App Router (`next build` output confirmed all routes including `/api/v1/buildings/**`, `/api/v1/organizations/**`, `/api/v1/water-ledger/**`, `/api/v1/assets/**`, `/api/v1/work-orders/**`, `/api/v1/performance-ratings/[id]`).
- **Error Handling (`lib/security/buildingApiError.ts`):** Maps `SyntaxError -> 400 BAD_JSON`, `InvalidBuildingPayloadError -> 400 VALIDATION_ERROR`, `DuplicateResourceError -> 409 CONFLICT`, `ForbiddenTenantAccessError -> 403`, `EntityNotFoundError -> 404`, `PersistenceUnavailableError -> 503 DATABASE_UNAVAILABLE`.
- **Minor Observation:** `getOrganizationPerformanceRatingOverviewAuthorized` and `getBuildingPerformanceRatingOverviewAuthorized` (`performanceRatingRepository.ts:463-475, 587-600`) hardcode `periodRainfallMm: null, periodRainfallProvenance: "MISSING DATA"` on `GET`, forcing users to `POST /evaluate` (or read `latestSnapshot`) to see rainfall-backed Capture Effectiveness (`F-06`).

---

## 10. Frontend, UX & Product Flow Audit

- **Navigation & Integration:** `GlassNav.tsx:85` exposes the `Buildings` tab (`/#buildings`), wired into `app/page.tsx:69-75, 527` via lazy-loaded `next/dynamic(..., { ssr: false })`.
- **6-Screen Sub-Navigation (`BuildingIntelligenceSection.tsx`):** Clean `PillTabs` across Building Assessment, Society Dashboard, Water & Tanker Management, Storage Optimization, Maintenance Intelligence, and Performance Rating.
- **Scientific Honesty in UI:** All 6 dashboards visibly tag offline PostgreSQL states (`503`), clearly tag Demo mode (`DEMO — NOT A CUSTOMER RATING`), and display provenance labels (`MEASURED`, `SIMULATED`, `ASSUMED`, `MISSING DATA`) in `BuildingAssessmentResults.tsx` and rating cards.
- **UX Note:**
  - Every sub-dashboard (`SocietyDashboard`, `WaterManagementDashboard`, `StorageOptimizationDashboard`, `MaintenanceDashboard`, `PerformanceRatingDashboard`) independently fetches `/api/v1/organizations` on mount rather than sharing a lifted organization selection state (`LOW` UX friction when switching tabs).
  - Live interactive browser DOM / Playwright verification across the 6 UI tabs was **not** executed during this read-only audit.

---

## 11. Performance & Operational Guardrails Audit

- **CPU & Payload Invariants:** Compliant with `.agents/rules/performance.md`. Scenarios use deterministic math and SHA-256 caching; list endpoints paginate (`LIMIT <= 100` on paged tables); heavy components lazy-load with `next/dynamic`.
- **Bounded Analytics Queries (`F-07`):** `waterLedgerRepository.ts:802` caps analytics rows at `LIMIT 5000`, and `performanceRatingRepository.ts:217-236` caps rating evidence queries at `LIMIT 1000` (ledger) and `LIMIT 250` (assets/inspections/work orders/schedules), without surfacing truncation warnings if a high-volume society exceeds those limits.
- **Health Check Cache Coupling (`F-09`):** `lib/db.ts:89-95` suppresses `getPgPool()` for up to 30 seconds whenever `global.dbHealthCache` records `FALLBACK_MODE`.
- **Unused Dependency (`F-10`):** `package.json` retains `recharts: ^2.15.1`, which is not installed in `node_modules` / not required by CP1–CP6 custom visualizations.

---

## 12. Test Coverage & Verification Audit

All verification commands below were executed fresh against the current repository state (`npm run build` followed by `next start -p 3000`):

| Verification Command / Suite | Result | Pass | Fail | Skip | Notes |
|---|---|---|---|---|---|
| `npx prisma validate` | **PASS** | — | — | — | Exit 0 (`schema.prisma` valid) |
| `npx prisma generate` | **PASS** | — | — | — | Exit 0 (Prisma Client v7.10.0) |
| `npx tsc --noEmit` | **PASS** | — | — | — | Exit 0 (0 TypeScript errors) |
| `npm run lint` (`next lint`) | **FAIL** | — | — | — | Exit 1 (`Invalid project directory ... \lint` under Next.js 16) |
| `npx eslint .` (full repository) | **FAIL** | — | — | — | Exit 1: 234 problems (83 errors, 151 warnings) in **legacy** files (`admin/seed`, `scenarios`, `scenarioCache`, `surrogateInference`, `wardRepository`, etc.) |
| `npx eslint` on CP1–CP6 directories + `lib/domain` + `lib/repositories` + `lib/security` | **PARTIAL** | — | — | — | **0 errors / 0 warnings in all CP1–CP6 files**; 21 errors / 2 warnings solely in pre-CP legacy files in `lib/domain` & `lib/repositories` |
| `npm run build` (`prisma generate && next build`) | **PASS** | — | — | — | Exit 0 (compiled in 3.8s, TS 7.5s, 31 static pages, 61 routes) |
| `tests/checkpoint1_building_domain_tests.mjs` | **PASS** | 13 | 0 | 0 | Verified yield, bounds, mass balance, RBAC, offline contract |
| `tests/checkpoint1_building_api_tests.mjs` | **PASS (DB Skipped)** | 2 | 0 | 1 | Verified 401, 400, explicit 503 offline; live DB persist skipped |
| `tests/checkpoint2_society_domain_tests.mjs` | **PASS** | 8 | 0 | 0 | Verified dedup, 4-role RBAC, period incompatibility |
| `tests/checkpoint2_society_api_tests.mjs` | **PASS (DB Skipped)** | 2 | 0 | 1 | Verified 401, 400, explicit 503 offline; live DB create skipped |
| `tests/checkpoint3_water_domain_tests.mjs` | **PASS** | 8 | 0 | 0 | Verified paisa math, corrections, demand offset, balance |
| `tests/checkpoint3_water_api_tests.mjs` | **PASS (DB Skipped)** | 2 | 0 | 1 | Verified 401, 400 across 7 routes + explicit 503; live ledger skipped |
| `tests/checkpoint4_storage_optimization_tests.mjs` | **PASS (DB Skipped)** | 5 | 0 | 1 | Verified capture/storage sizing, shared dedup, 401/503 |
| `tests/checkpoint5_maintenance_tests.mjs` | **PASS (DB Skipped)** | 5 | 0 | 1 | Verified condition/status separation, work-order FSM, 401/503 |
| `tests/checkpoint6_rating_tests.mjs` | **PASS (DB Skipped)** | 4 | 0 | 1 | Verified 5-dimension scoring, `NOT_RATED`, `UNDER_REVIEW`, 401/503 |
| `tests/security_tests.mjs` | **PASS** | 13 | 0 | 0 | Verified HMAC, sanitization, CSP/headers, rate-limit logic |
| `npm test` (`npm run test:all`, 11 legacy suites) | **PASS (DB Skipped)** | 209 | 0 | 10 | Exit 0 across 219 tests; **excludes CP1–CP6 & security tests** |
| **TOTAL (All 21 Executed Suites)** | **271 PASS / 0 FAIL / 16 SKIP** | **271** | **0** | **16** | All 16 skips are live PostgreSQL/PostGIS dependency tests |

### Uncovered Test Gaps Identified
- Live PostgreSQL schema migration & CRUD integration tests across all 6 Checkpoints (currently skipped).
- HTTP-level negative RBAC tests for `MAINTENANCE_OPERATOR` / `VIEWER` role denial on `POST /water-ledger`, `PATCH /work-orders/[id]`, and `POST /performance-rating/evaluate` against live DB rows.
- Automated Playwright / headless browser UI tests across the 6 Building & Society screens.

---

## 13. Consolidated Findings Register

| ID | Severity | Subsystem / File | Evidence | Why It Matters | Recommended Correction | Blocks Release? |
|---|---|---|---|---|---|---|
| **F-01** | **BLOCKER** | Auth & Identity (`lib/security/auth.ts:48-82`, `.env.example`) | Hardcoded fallback secret `"jalnetra-production-delta-resilience-crypto-secret-key-32b"`; hardcoded static operator accounts/passcodes in source; `JALNETRA_SESSION_SECRET` missing from `.env.example`. | Token forgery if `JALNETRA_SESSION_SECRET` is omitted; blocks multi-tenant customer onboarding. | Fail-closed startup in `NODE_ENV === "production"` if `JALNETRA_SESSION_SECRET` is absent; document in `.env.example`; move to DB-backed / IdP user accounts for customer tenants. | **Yes (Prod)** |
| **F-02** | **BLOCKER** | Database Persistence (`prisma/migrations/`, `tests/checkpoint1..6*`) | PostgreSQL offline in environment; all 16 DB integration checks skipped (only `503` verified). | Migrations and real SQL queries (`INSERT/SELECT/UPDATE`, constraints, FK cascades) never executed against PostgreSQL + PostGIS. | Provision PostgreSQL + PostGIS, apply migrations sequentially, and require 0 skipped tests in staging verification. | **Yes (Staging/Prod)** |
| **F-03** | **HIGH** | Migrations / Water Ledger (`20261129/.../migration.sql:160`, `20261130_checkpoint3.../migration.sql:33-42`, `waterLedgerRepository.ts:567-601`) | `20261129` defines inline `CHECK ("volume_l" >= 0)` (`water_ledger_entries_volume_l_check`); `20261130_checkpoint3` adds `water_ledger_cost_nonneg_chk` without dropping the old `CHECK`. | Postgres enforces both constraints simultaneously, rejecting negative `CORRECTION` rows (`volumeDelta < 0`) with SQLSTATE `23514`. | Add migration dropping `water_ledger_entries_volume_l_check` (`ALTER TABLE "water_ledger_entries" DROP CONSTRAINT IF EXISTS "water_ledger_entries_volume_l_check";`) and test negative correction persistence on live Postgres. | **Yes (Live DB)** |
| **F-04** | **HIGH** | Rating Provenance (`lib/domain/ratingEvidence.ts:22`, `lib/domain/buildingPerformanceRating.ts`) | `isProvenanceEligibleForOperationalRating` accepts `USER_PROVIDED` identically to `MEASURED` and `RECORDED` with equal scoring weight. | Self-reported manual estimates/logs yield identical operational scores and star bands to meter-verified data. | Distinguish meter-verified (`MEASURED` / `FLOW_METER`) vs self-reported (`USER_PROVIDED` / `MANUAL_LOG`) via confidence tiering, score cap, or explicit verification badge requirement. | **No (Pilot) / Yes (Certified Grading)** |
| **F-05** | **MEDIUM** | Rating Aggregation (`lib/domain/buildingPerformanceRating.ts:729-738`, `ratingMethodology.ts:66-76`) | `overallScore = Math.round(weightedSum)` sums partial weights (`>=50%` coverage) directly into `[0, 100]` star bands. | 3-of-5 eligible dimensions scoring 90/100 (55% total weight) yields `overallScore = 50` (3 Stars — "Moderate"), visually penalizing well-run sites for unassessed dimensions. | Either require higher minimum assessed weight for star assignment, normalize over assessed weight with a provisional partial badge/cap, or show `PROVISIONAL (PARTIAL WEIGHT)`. | **No** |
| **F-06** | **MEDIUM** | Rating Overview GET API (`lib/repositories/performanceRatingRepository.ts:463-475, 587-600`) | Both `GET` overview functions hardcode `periodRainfallMm: null, periodRainfallProvenance: "MISSING DATA"` and omit closing storage telemetry. | Live `GET` rating preview always excludes Capture Effectiveness unless user triggers `POST /evaluate`. | Support optional period/rainfall persistence or query parameters on `GET` overview, or surface latest saved snapshot prominently as primary state. | **No** |
| **F-07** | **MEDIUM** | Bounded Analytics Queries (`waterLedgerRepository.ts:802`, `performanceRatingRepository.ts:217-236`) | Unflagged `LIMIT 5000` (water analytics) and `LIMIT 1000 / 250` (rating inputs). | High-volume multi-building societies exceeding row caps would silently compute truncated totals and incomplete `inputHash` values. | Use SQL `SUM/GROUP BY` for ledger analytics and detect `rows.length === limit` to emit a truncation warning or fail `OVER_QUERY_LIMIT`. | **No** |
| **F-08** | **MEDIUM** | Build/Lint/Test Scripts (`package.json:9, 22`) | `"lint": "next lint"` fails on Next 16 (`exit 1`); `"test:all"` excludes CP1–CP6 & security tests; `npx eslint .` fails on 83 legacy errors. | `npm test` misses 68 critical tests; `npm run lint` breaks CI pipelines. | Replace `"lint"` with `"eslint ."` (and fix legacy ESLint errors or scope CI lint), and add CP1–CP6 + `security_tests.mjs` into `test:all`. | **No (Demo) / Yes (CI Gate)** |
| **F-09** | **LOW** | DB Health Cache & In-Memory State (`lib/db.ts:89-95`, `auditLog.ts:40`, `auth.ts:74`) | 30s `FALLBACK_MODE` cache disables `getPgPool()` after transient error; 50-entry audit ring buffer and lockouts are process-local. | Brief DB hiccup causes 30s artificial `503` blackout; multi-replica instances do not share audit logs or lockouts. | Shorten error cache TTL or probe pool directly on write requests; move audit/lockout store to PostgreSQL/shared store when scaling beyond 1 instance. | **No** |
| **F-10** | **LOW** | Repo Hygiene & Duplication (`package.json`, workspace root, `lib/repositories/*`) | Untracked PNG/PDF scratch files in root; `recharts` dependency unused/uninstalled; repeated repository helper functions across 6 files. | Repo clutter and minor maintenance overhead. | Move scratch assets out of repo root, prune unused deps (`recharts`), and extract shared `lib/repositories/shared.ts` helpers. | **No** |
| **I-01** | **INFO** | Frontend Runtime & Next 16 Route Checks (`app/page.tsx`, `components/**`) | `next build` bundles cleanly; interactive Chromium/Playwright browser E2E was not run in this read-only audit. | Visual layout, hydration, and interactive user journeys in browser remain unverified dynamically. | Run a live browser/Playwright smoke check across all 6 Building & Society tabs once DB is online. | **No** |

---

## 14. Open Risks & Limitations

1. **No Live PostgreSQL Verification:** Zero SQL queries or DDL statements ran against a live PostgreSQL + PostGIS database during this audit. Hidden SQL syntax, type cast, or constraint issues beyond `F-03` could still emerge on first live migration run.
2. **No Browser E2E Execution:** TypeScript, Next.js bundling, and SSR prerendering succeeded, but real DOM rendering, tab transitions, error banners, and form submissions were not exercised in headless Chrome/Playwright.
3. **Legacy Repo Lint Debt:** Even though Checkpoints 1–6 code has 0 ESLint errors/warnings, 83 pre-existing `@typescript-eslint/no-explicit-any` / `prefer-const` errors remain across legacy Phase 12–18 routes and libraries.

---

## 15. Sign-Off Checklist & Phase 1 Remediation Status

*Updated following [Phase 1 Remediation Implementation Report](./phase1_remediation_implementation_report.md) (Milestone A complete; Milestone B live PostgreSQL gate open):*

- [x] **F-01 (`PARTIALLY RESOLVED`):** Hardcoded signing secret, static pilot passcodes, emergency bypass, and spoofable test headers removed; production/auth fails closed on missing/compromised `JALNETRA_SESSION_SECRET`; salted scrypt env provisioning + `.env.example` documented. *(Multi-tenant DB/IdP user store deferred past pilot.)*
- [x] **F-03 (`PARTIALLY RESOLVED — CODE/SQL READY`):** Added corrective migration `20261130_phase1_fix_ledger_correction_constraint` dropping `water_ledger_entries_volume_l_check` and enforcing `water_ledger_volume_signed_rule_chk` aligned with domain/API validation. *(Live Postgres test pending Milestone B.)*
- [x] **F-04 (`RESOLVED`):** Separated `MEASURED` vs self-reported `RECORDED` (`USER_PROVIDED`), excluded `ESTIMATED_PROXY`, preserved verification/source/user/timestamp metadata, and surfaced badges in rating UI.
- [x] **F-05 (`RESOLVED`):** Conservative rating status enforced (`RATED` requires 5/5 complete dims; 3/5 and 4/5 yield `UNDER_REVIEW` with separate `incompleteWeightedSubtotal` & `starRating = null`; `<minimum` yields `NOT_RATED`).
- [x] **F-06 (`RESOLVED`):** `GET .../performance-rating` separated from `POST .../evaluate` (returns persisted snapshot or explicit `NOT_YET_EVALUATED`, never `periodRainfallMm: null`).
- [x] **F-07 (`RESOLVED`):** Replaced silent query caps with keyset cursor batching (`fetchAllKeysetBatches`), correction-aware SQL aggregation, and `hasMore` pagination metadata.
- [x] **F-08 (`PARTIALLY RESOLVED`):** Fixed `package.json` `"lint"` (`eslint .`), added `"lint:building-society"` (`exit 0`, 0 errors / 0 warnings), and unified all 21 suites under `npm test` / `npm run test:all` (`273 pass, 0 fail, 16 DB skips`). *(82 pre-existing legacy ESLint errors remain tracked separately.)*
- [x] **F-09 / F-10 (`PARTIALLY RESOLVED / RESOLVED`):** Removed 30s `getPgPool()` blackout cache, extracted `lib/repositories/shared.ts`, removed unused `recharts`.
- [ ] **F-02 / Milestone B Gate (`BLOCKED`):** Apply migrations to live PostgreSQL + PostGIS and pass all **289/289** tests with **0 skipped** (including live negative ledger corrections).
- [ ] **I-01 (`DEFERRED`):** Execute live browser walkthrough across all 6 Building & Society screens against persisted PostgreSQL data.

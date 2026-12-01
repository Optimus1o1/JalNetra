# JALNETRA — Phase 1 Remediation Implementation Report
## Critical Security, Data Integrity & Release Remediation (Milestone A)

**Date:** 2026-11-30  
**Scope:** Findings `F-01` through `F-10` (plus `I-01`) from [Full-System Engineering Audit Report](./full_system_audit_report.md)  
**Plan Executed:** [Phase 1 Remediation Implementation Plan](./phase1_remediation_implementation_plan.md)  
**Environment Constraint:** Live PostgreSQL/PostGIS remains offline in this sandbox (`F-02`). No migrations were executed against production; no code features beyond remediation scope were added.

---

## 1. Finding-by-Finding Status Matrix (`F-01` – `F-10`)

| Finding | Original Severity | Status | Key Outcome |
|---|---|---|---|
| **F-01** | **BLOCKER** | **PARTIALLY RESOLVED** | Hardcoded signing secret, static pilot passcodes, emergency bypass, admin/telemetry secret fallbacks, spoofable `x-test-env` bypasses, and static DB credentials in test files removed. Fails closed on missing/short/compromised `JALNETRA_SESSION_SECRET` or missing provisioned operators. **Remaining limitation:** Multi-tenant customer accounts still require a DB-backed identity store / IdP (Milestone B+). |
| **F-02** | **BLOCKER** | **BLOCKED** | Environmental gate unchanged: PostgreSQL/PostGIS offline in environment (`16` DB integration tests skipped cleanly with verified `503 PERSISTENCE_UNAVAILABLE` offline behavior). |
| **F-03** | **HIGH** | **PARTIALLY RESOLVED (Code/SQL Fixed; Live DB Pending)** | Added additive migration `20261130_phase1_fix_ledger_correction_constraint/migration.sql` dropping legacy `water_ledger_entries_volume_l_check` (`volume_l >= 0`) and adding `water_ledger_volume_signed_rule_chk` plus domain/repository agreement (`assertWaterLedgerConstraintAgreement`). **Remaining limitation:** Live PostgreSQL `INSERT` of negative `CORRECTION` rows pending Milestone B migration run. |
| **F-04** | **HIGH** | **RESOLVED** | Separated `MEASURED` (independently verified) from `RECORDED` (self-reported `USER_PROVIDED` / invoice / manual log), excluded `ESTIMATED_PROXY` even if tagged `USER_PROVIDED`, preserved `sourceProvenanceClass`, `verificationStatus`, `originalSource`, `recordedBy`, `recordedAt`, and `measurementTimestamp` across domain, API, and rating UI. |
| **F-05** | **MEDIUM** | **RESOLVED** | Enforced strict conservative rating gate: `RATED` requires all 5 complete, aligned dimensions (preserving `76/100` on complete 5/5 inputs); `UNDER_REVIEW` applies when minimum evidence (`>=3` dims, `>=1` core flow, `>=50%` coverage) is met with `<5` dimensions (reporting `incompleteWeightedSubtotal` & `assessedWeightPct` without issuing stars); `NOT_RATED` when minimum evidence is unmet. |
| **F-06** | **MEDIUM** | **RESOLVED** | Removed fabricated `liveEvaluation` (`periodRainfallMm: null`) from `GET .../performance-rating` endpoints; GET now retrieves persisted snapshots or returns explicit `NOT_YET_EVALUATED` state. Rating evaluation remains strictly on `POST .../evaluate`. |
| **F-07** | **MEDIUM** | **RESOLVED** | Replaced unflagged analytics/rating caps (`LIMIT 5000 / 1000 / 250`) with cursor-based `fetchAllKeysetBatches` across `waterLedgerRepository`, `performanceRatingRepository`, and `maintenanceRepository`, added correction-aware SQL aggregation to `storageOptimizationRepository`, and exposed `hasMore` pagination metadata on list endpoints. Incomplete queries flag `completenessVerified: false` and hold rating as `UNDER_REVIEW`. |
| **F-08** | **MEDIUM** | **PARTIALLY RESOLVED** | Fixed `package.json` `"lint"` (`eslint .`), added `"lint:building-society"` (`exit 0`, 0 errors / 0 warnings), and created `scripts/run-tests.mjs` wired to `npm test` & `npm run test:all` executing all 21 test suites (`289` tests) with automated file-omission protection. **Remaining limitation:** Legacy Phase 12–18 files still carry `82` ESLint errors & `149` warnings. |
| **F-09** | **LOW** | **PARTIALLY RESOLVED** | Fixed `lib/db.ts` so `getPgPool()` never blackouts on `dbHealthCache` `FALLBACK_MODE` and lowered health-error cache TTL from `30s` to `5s`. **Remaining limitation:** Process-local `auditLogBuffer` (50 entries) and `lockoutMap` remain memory-bound for single-node deployments until multi-instance DB backing is added. |
| **F-10** | **LOW** | **RESOLVED** | Extracted shared `lib/repositories/shared.ts` (errors, `requirePgPool`, `wrapDbError`, `fetchMembershipsForActor`, `fetchAllKeysetBatches`) reused across CP1–CP6 repositories; removed unused `recharts` dependency from `package.json`. Root user assets (PNG/PDF) intentionally preserved per Section 1 governance. |
| **I-01** | **INFO** | **DEFERRED (Milestone B)** | Automated headless Playwright/Chromium browser UI verification across all 6 screens remains unexecuted pending live PostgreSQL integration. |

---

## 2. Detailed Remediation Notes (`F-01` through `F-10`)

### F-01 — Authentication & Credential Security (`BLOCKER` -> `PARTIALLY RESOLVED`)
- **Root Cause:** `lib/security/auth.ts` used a hardcoded HMAC fallback secret (`"jalnetra-production-delta-resilience-crypto-secret-key-32b"`), embedded 3 static pilot accounts (`OBS-7041`, `KMC-HYD-40892`, `CMD-KMC-001`) with source-code passcodes (`Observer@Jal2026`, `Hydro#Delta2026`, `Commander!KMC2026`), and exposed unauthenticated `createEmergencyBypassSession`. Similar fallbacks/bypasses existed in `app/api/v1/auth/login/route.ts`, `app/login/page.tsx`, `app/api/v1/admin/seed/route.ts`, `app/api/v1/sensors/observations/route.ts`, `proxy.ts`, and 5 legacy test files (`tests/*`).
- **Files Changed:** `lib/security/auth.ts`, `app/api/v1/auth/login/route.ts`, `app/api/v1/auth/session/route.ts`, `app/api/v1/admin/seed/route.ts`, `app/api/v1/sensors/observations/route.ts`, `app/login/page.tsx`, `proxy.ts`, `.env.example`, `tests/security_tests.mjs`, `tests/checkpoint1_building_api_tests.mjs`, `tests/checkpoint2_society_api_tests.mjs`, `tests/checkpoint3_water_api_tests.mjs`, `tests/checkpoint4_storage_optimization_tests.mjs`, `tests/checkpoint5_maintenance_tests.mjs`, `tests/checkpoint6_rating_tests.mjs`, `tests/backend_service_tests.mjs`, `tests/hardening_phase12_tests.mjs`, `tests/judge_demo_e2e_phase15_tests.mjs`, `tests/e2e_twin_tests.mjs`, `tests/database_phase13_tests.mjs`, `tests/domain_persistence_phase14_tests.mjs`, `tests/flagship_decision_workflow_phase15_tests.mjs`, `tests/scientific_trust_phase16_tests.mjs`.
- **Implemented Correction:** Removed all hardcoded secrets, pilot passcodes, DB passwords, and bypass pathways; enforced `JALNETRA_SESSION_SECRET` (`>= 32` chars, rejecting known compromised keys); added salted `crypto.scryptSync` operator provisioning via `JALNETRA_OPERATOR_CREDENTIALS_JSON` failing closed when unconfigured; disabled `emergencyBypass` (HTTP `403`); removed `x-test-env` header auth/rate-limit bypasses; documented rotation and `.env.example` provisioning.
- **Session Invalidation & Rotation Note:** Because the prior fallback signing key (`"jalnetra-production-delta-resilience-crypto-secret-key-32b"`) is explicitly listed in `COMPROMISED_SESSION_SECRETS`, all tokens previously issued under that key are immediately rejected (`verifySessionToken` returns `null`) once `JALNETRA_SESSION_SECRET` is provisioned with a rotated `>= 32`-character key.
- **Regression Tests & Result:** `tests/security_tests.mjs` (`10/10` passed) directly tested missing/short/compromised secrets, valid token signing/verification, tampered tokens, expired sessions, key rotation invalidation, salted scrypt verification, missing credentials fail-closed (`AUTH_NOT_CONFIGURED`), rejected `emergencyBypass` (`403`), and rejected `x-test-env` admin seed bypass (`403`).

### F-03 — Water Ledger Correction Constraint (`HIGH` -> `PARTIALLY RESOLVED`)
- **Root Cause:** `prisma/migrations/20261129_add_building_society_foundation/migration.sql` created inline `CHECK ("volume_l" >= 0)` (`water_ledger_entries_volume_l_check`), conflicting with Checkpoint 3 signed correction deltas (`volumeDelta < 0`) permitted by `20261130_checkpoint3_water_ledger/migration.sql` and `createWaterLedgerCorrectionAuthorized`.
- **Files Changed:** `prisma/migrations/20261130_phase1_fix_ledger_correction_constraint/migration.sql`, `lib/domain/waterLedgerValidation.ts`, `lib/repositories/waterLedgerRepository.ts`, `tests/checkpoint3_water_domain_tests.mjs`.
- **Implemented Correction:** Created additive migration dropping `water_ledger_entries_volume_l_check` (and any matching legacy check constraint) and adding `water_ledger_volume_signed_rule_chk` permitting non-zero negative/positive `volume_l` strictly when `transaction_type = 'CORRECTION' AND category = 'CORRECTION' AND corrects_entry_id IS NOT NULL`, while requiring `volume_l > 0` and `corrects_entry_id IS NULL` for ordinary entries. Added `assertWaterLedgerConstraintAgreement` and normalized-zero protection in validation & repository.
- **Regression Tests & Result:** `tests/checkpoint3_water_domain_tests.mjs` (`10/10` passed) verified positive inflows/outflows, zero rejection, negative/positive corrections, invalid negative non-correction entries, orphan/mixed corrections, and exact migration SQL semantics.

### F-04 — Evidence Provenance Correction (`HIGH` -> `RESOLVED`)
- **Root Cause:** `isProvenanceEligibleForOperationalRating` accepted `USER_PROVIDED` identically to `MEASURED`, and Dimensions 3–5 labeled entries `"RECORDED"` without tracking self-reported verification status or source/actor/measurement metadata.
- **Files Changed:** `lib/domain/ratingTypes.ts`, `lib/domain/ratingEvidence.ts`, `lib/domain/buildingPerformanceRating.ts`, `components/performance-rating/PerformanceRatingDashboard.tsx`, `components/performance-rating/RatingDimensionBreakdown.tsx`, `components/performance-rating/RatingEvidencePanel.tsx`, `tests/checkpoint6_rating_tests.mjs`.
- **Implemented Correction:** Added `classifyScalarEvidenceProvenance` and `classifyLedgerEntryProvenance`. `USER_PROVIDED` never receives `MEASURED` (mapped strictly to `"RECORDED"` with `SELF_REPORTED_UNVERIFIED` or invoice/bill `DOCUMENTED_RECORD`, while excluding `ESTIMATED_PROXY`). Preserved `originalSource`, `recordedBy`, `recordedAt`, `measurementTimestamp`, and `verificationStatus` across evidence items, dimension breakdown, and UI badges.
- **Regression Tests & Result:** `tests/checkpoint6_rating_tests.mjs` verified `USER_PROVIDED` inputs classify as `RECORDED` (`SELF_REPORTED_UNVERIFIED`), never `MEASURED`, and `ESTIMATED_PROXY` entries are excluded.

### F-05 — Partial Performance Rating Policy (`MEDIUM` -> `RESOLVED`)
- **Root Cause:** `evaluatePerformanceRating` emitted `ratingStatus: "RATED"` and mapped partial 3-of-5 or 4-of-5 weighted sums into `[0, 100]` star bands.
- **Files Changed:** `lib/domain/ratingTypes.ts`, `lib/domain/ratingMethodology.ts`, `lib/domain/buildingPerformanceRating.ts`, `components/performance-rating/RatingSummaryCard.tsx`, `tests/checkpoint6_rating_tests.mjs`.
- **Implemented Correction:** `RATED` now requires all 5 dimensions eligible, aligned periods, and `dataCompletenessVerified !== false` (complete 5/5 calibration case retains exact `76/100`, 4 Stars under `PROVISIONAL-PILOT-v1.0.0`). When `>=3` dimensions, `>=1` core flow, and `>=50%` coverage are met with `<5` dimensions, status becomes `UNDER_REVIEW` with `overallScore: null`, `starRating: null`, and separate `incompleteWeightedSubtotal` + `assessedWeightPct` + `missingDimensions` displayed without stars in `RatingSummaryCard.tsx`. Below minimum evidence yields `NOT_RATED`.
- **Regression Tests & Result:** `tests/checkpoint6_rating_tests.mjs` verified 5/5 (`76/100` `RATED`), 4/5 (`UNDER_REVIEW`, `starRating: null`), 3/5 (`UNDER_REVIEW`), `<3` / simulated-only (`NOT_RATED`), and `dataCompletenessVerified: false` (`UNDER_REVIEW`).

### F-06 — Rating Overview Retrieval (`MEDIUM` -> `RESOLVED`)
- **Root Cause:** `getBuildingPerformanceRatingOverviewAuthorized` and `getOrganizationPerformanceRatingOverviewAuthorized` ran `evaluatePerformanceRating` on `GET` with hardcoded `periodRainfallMm: null`.
- **Files Changed:** `lib/repositories/performanceRatingRepository.ts`, `components/performance-rating/PerformanceRatingDashboard.tsx`, `tests/checkpoint6_rating_tests.mjs`.
- **Implemented Correction:** Separated `GET` snapshot retrieval from `POST .../evaluate`. `GET` queries only `performance_ratings` snapshots and returns `PERSISTED_SNAPSHOT` when present or `NOT_YET_EVALUATED` (`latestSnapshot: null`, zero `liveEvaluation`) when absent. Updated `PerformanceRatingDashboard.tsx` to display `latestSnapshot` or explicit empty state.
- **Regression Tests & Result:** `tests/checkpoint6_rating_tests.mjs` verified with mocked pool that `GET` returns `NOT_YET_EVALUATED` without calling calculation tables or fabricating scores, retrieves persisted snapshots when present, and enforces tenant isolation.

### F-07 — Query Completeness & Silent Truncation (`MEDIUM` -> `RESOLVED`)
- **Root Cause:** Analytics & rating queries used raw `LIMIT 5000`, `LIMIT 1000`, and `LIMIT 250` caps without batching, while `storageOptimizationRepository` SQL `SUM` skipped `CORRECTION` rows.
- **Files Changed:** `lib/repositories/shared.ts`, `lib/domain/waterLedgerTypes.ts`, `lib/repositories/waterLedgerRepository.ts`, `lib/repositories/performanceRatingRepository.ts`, `lib/repositories/maintenanceRepository.ts`, `lib/repositories/storageOptimizationRepository.ts`, `lib/repositories/buildingRepository.ts`, `lib/repositories/organizationRepository.ts`, `tests/checkpoint3_water_domain_tests.mjs`.
- **Implemented Correction:** Implemented keyset cursor batching (`fetchAllKeysetBatches`) across water analytics, rating evidence (`water_assets`, `water_ledger_entries`, `asset_inspections`, `maintenance_work_orders`, `maintenance_schedules`), and maintenance summary aggregation; added correction-aware `LEFT JOIN` SQL aggregation in `storageOptimizationRepository.ts`; exposed `hasMore` on paginated list responses; propagated `completenessVerified` so incomplete datasets hold `UNDER_REVIEW`.
- **Regression Tests & Result:** `tests/checkpoint3_water_domain_tests.mjs` verified 5,250 simulated rows across 11 batches with 100% capture, zero duplicates, and explicit `completenessVerified: false` if safety bounds are reached.

### F-08 — Lint & Test-Runner Configuration (`MEDIUM` -> `PARTIALLY RESOLVED`)
- **Root Cause:** `package.json` used deprecated `next lint` (broken under Next 16) and excluded CP1–CP6 + security tests from `npm test` / `test:all`.
- **Files Changed:** `package.json`, `scripts/run-tests.mjs`.
- **Implemented Correction:** Replaced `"lint"` with `"eslint ."`, added `"lint:building-society"` (`exit 0`, 0 errors / 0 warnings), and wired `npm test` / `npm run test:all` to `scripts/run-tests.mjs` executing all 21 suites with automatic omission detection and ephemeral per-run test credentials.

### F-09 & F-10 — DB Cache, Shared Repository Helpers & Package Hygiene (`LOW`)
- **F-09:** Updated `lib/db.ts` (`getPgPool()` always returns pool when `DATABASE_URL` is configured; reduced error cache TTL to `5s`). Memory-local audit/lockout buffers remain noted for future multi-instance scaling.
- **F-10:** Consolidated duplicated DB/RBAC/pagination utilities into `lib/repositories/shared.ts` (re-exporting canonical error classes from `buildingRepository.ts` & `organizationRepository.ts` so `instanceof` checks in `buildingApiError.ts` remain unified); removed unused `recharts` from `package.json`; preserved root project assets cleanly.

---

## 3. Verification Results (Executed After Final Code Edit)

| Command | Exit Code | Outcome & Exact Counts |
|---|---|---|
| `npx prisma validate` | `0` | Schema valid (`prisma/schema.prisma`) |
| `npx prisma generate` | `0` | Generated Prisma Client v7.10.0 |
| `npx tsc --noEmit` | `0` | 0 TypeScript errors |
| `npm run lint:building-society` | `0` | **0 errors, 0 warnings** across all Building & Society domain, repository, security, API, proxy, and component files |
| `npm run lint` (`eslint .`) | `1` | **231 problems (82 errors, 149 warnings)** solely in pre-existing legacy Phase 12–18 routes/services/tests |
| `npm run build` | `0` | Next.js 16.3.5 Turbopack compiled, type-checked, generated 31 static pages and 61 routes |
| `npm run test:all` (also `npm test`) | `0` | **21 suites, 289 tests, 273 passed, 0 failed, 16 skipped** |

### Per-Suite Test Breakdown
- `checkpoint1_building_domain_tests.mjs`: `13/13` pass (`0` fail, `0` skip)
- `checkpoint1_building_api_tests.mjs`: `2/3` pass (`0` fail, `1` skip — PostgreSQL offline `503` verified)
- `checkpoint2_society_domain_tests.mjs`: `8/8` pass (`0` fail, `0` skip)
- `checkpoint2_society_api_tests.mjs`: `2/3` pass (`0` fail, `1` skip — PostgreSQL offline `503` verified)
- `checkpoint3_water_domain_tests.mjs`: `10/10` pass (`0` fail, `0` skip)
- `checkpoint3_water_api_tests.mjs`: `2/3` pass (`0` fail, `1` skip — PostgreSQL offline `503` verified)
- `checkpoint4_storage_optimization_tests.mjs`: `5/6` pass (`0` fail, `1` skip — PostgreSQL offline `503` verified)
- `checkpoint5_maintenance_tests.mjs`: `5/6` pass (`0` fail, `1` skip — PostgreSQL offline `503` verified)
- `checkpoint6_rating_tests.mjs`: `7/8` pass (`0` fail, `1` skip — PostgreSQL offline `503` verified)
- `security_tests.mjs`: `10/10` pass (`0` fail, `0` skip)
- Legacy regression suites (`rainwater_scientific`, `backend_service`, `hardening_phase12`, `database_phase13`, `domain_persistence_phase14`, `flagship_decision_workflow_phase15`, `scientific_trust_phase16`, `surrogate_model_phase17`, `surrogate_rollout_phase18`, `judge_demo_e2e_phase15`, `e2e_twin`): `209/219` pass (`0` fail, `10` skipped on offline PostgreSQL/PostGIS)

---

## 4. Remaining Gate: Issues Requiring Live PostgreSQL Verification (Milestone B)

The following items **cannot** be marked production-verified until a live PostgreSQL 15+ / PostGIS server is connected:
1. Executing the full migration chain sequentially (`20261129` -> `20261130_checkpoint2` -> `20261130_checkpoint3` -> `20261130_checkpoint5` -> `20261130_checkpoint6` -> `20261130_phase1_fix_ledger_correction_constraint`) via `npx prisma migrate deploy`.
2. Verifying SQL constraint `water_ledger_volume_signed_rule_chk` on live Postgres with real `POST /api/v1/water-ledger/{id}/corrections` (`volumeDelta < 0` and `volumeDelta > 0`) and confirming rejection of invalid negative/zero non-correction rows (`F-03`).
3. Passing all **16 currently skipped** PostgreSQL/PostGIS integration tests (`289/289` pass, `0` skipped) including multi-role RBAC checks (`VIEWER`, `MAINTENANCE_OPERATOR`, `FACILITY_MANAGER`, `OWNER_ADMIN`), idempotent replays, and keyset batch SQL queries against real tables (`F-02`, `F-07`).
4. Live interactive browser verification across all 6 Building & Society screens backed by persisted PostgreSQL data (`I-01`).

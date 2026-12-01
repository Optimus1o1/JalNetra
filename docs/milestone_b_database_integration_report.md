# JALNETRA — Milestone B: Live PostgreSQL/PostGIS Integration & Database Release Verification Report

**Date:** 2026-11-30  
**Scope:** Isolated Staging PostgreSQL + PostGIS Database Integration & Release Verification  
**Final Verdict:** **`STAGING DATABASE INTEGRATION PASSED WITH LIMITATIONS`**

---

## 1. Executive Verdict & Release Gate Status

**Verdict:** `STAGING DATABASE INTEGRATION PASSED WITH LIMITATIONS`

- **Staging Database Gate:** **PASSED.** All 8 Prisma migrations applied cleanly via `npx prisma migrate deploy` onto an empty isolated PostgreSQL 15.8 + PostGIS 3.4.3 staging container (`127.0.0.1:5433`, database `jalnetra_staging`). Zero `prisma db push` bypasses were used.
- **Automated 21-Suite Verification:** **`npm test` / `npm run test:all` passed `303 / 303` tests (`21` suites, `0` failures, `0` skipped)** against live staging PostgreSQL + PostGIS. All 16 previously offline DB-skipped tests executed against real PostgreSQL/PostGIS and passed.
- **Live Finding Verification (`F-02`, `F-03`, `F-04`, `F-05`, `F-07`, `F-09`):** All 10 SQL & API ledger correction cases (including negative signed deltas `-1500 L` and `-50000 paisa`), 2-tenant cross-organization `403` isolation, shared asset single-counting, `5,200`-entry keyset pagination completeness (with `1,500` same-timestamp tie-breakers), Checkpoint 4 storage mass balance, Checkpoint 5 VIEWER financial redaction, Checkpoint 6 immutable ratings, session-secret rotation invalidation, and simulated DB outage/pool recovery passed.
- **Production Release Gate:** Remains **CLOSED WITH LIMITATIONS** for public multi-tenant launch due to non-DB items honestly scoped outside Milestone B:
  1. Browser-driven Playwright/Chromium UI E2E tests (`I-01`) were **not run** (no Playwright/Puppeteer dependency in `package.json`).
  2. Repository-wide `npm run lint` still exits `1` (`231 problems: 82 errors, 149 warnings`) solely due to pre-existing legacy pre-Checkpoint-1 files and test files (`npm run lint:building-society` passes `0` errors / `0` warnings).
  3. Two pre-existing legacy municipal Prisma camelCase mismatches were observed under live DB execution (`lib/services/twinRiskService.ts` querying `wardNumber` instead of `ward_number`, safely degrading to memory fallback; and `app/api/v1/admin/seed/route.ts` `POST` referencing `catchmentSite` / `interventionOption` instead of `catchment_sites` / `intervention_options`).
  4. Multi-tenant DB-backed customer identity (`F-01` partial) and distributed rate-limiting remain Milestone C pre-production items.

---

## 2. Environment & Target Database Isolation Proof

| Check | Result |
|---|---|
| Host native PostgreSQL (`psql`, `pg_ctl`, Windows service) | None installed (`0` services) |
| Existing host port `5432` | Occupied by unrelated container `axion_postgres` (`postgres:15-alpine`) — untouched |
| Staging container runtime | Docker Desktop `29.4.0`, container `jalnetra_staging_pg` (`postgis/postgis:15-3.4-alpine`) |
| Staging network binding | Loopback-only `127.0.0.1:5433 -> 5432/tcp` |
| Database engine version | `PostgreSQL 15.8 on x86_64-pc-linux-musl` |
| PostGIS extension version | `POSTGIS="3.4.3 0" [EXTENSION] PGSQL="150" GEOS="3.12.2-CAPI-1.18.2" PROJ="9.4.0"` |
| Active staging database | `jalnetra_staging` (verified via `/api/v1/admin/seed` returning `health.database === "jalnetra_staging"`) |
| Production `.env` integrity | `.env` (remote `db.mmnwbougzgmcootdggqv.supabase.co`) **untouched** (`git status -s .env` clean; mtime unchanged) |
| Secrets/credentials exposure | Zero credentials printed in console logs or markdown reports |

Pre-flight verification was recorded prior to running migrations in [milestone_b_database_preflight_report.md](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/docs/milestone_b_database_preflight_report.md).

---

## 3. Migration Chain Execution Results (`prisma migrate deploy`)

All 8 migrations in `prisma/migrations/` applied cleanly in chronological order (`MIGRATE_DEPLOY_EXIT=0`, `MIGRATE_STATUS_EXIT=0`):

1. `20261129_add_building_society_foundation`
2. `20261130_checkpoint2_society_and_shared_assets`
3. `20261130_checkpoint3_water_ledger`
4. `20261130_checkpoint4_storage_scenarios`
5. `20261130_checkpoint5_maintenance_intelligence`
6. `20261130_checkpoint6_performance_ratings`
7. `20261130_phase1_fix_ledger_correction_constraint`
8. `20261201000000_municipal_postgis_baseline` *(added during Milestone B — see Section 4)*

`_prisma_migrations` confirmed all 8 rows have `finished = t`, `rolled_back = f`, `applied_steps_count = 1`.

---

## 4. Schema Drift, Missing Baseline & Config Bugs Discovered & Fixed

Live staging execution uncovered **two genuine infrastructure/integration gaps** that had been hidden while PostgreSQL was offline:

1. **Missing Municipal / PostGIS Baseline Migration (`prisma/migrations/20261201000000_municipal_postgis_baseline/migration.sql`):**
   - **Finding:** The 7 existing Prisma migrations only created the 12 Building & Society tables (`organizations` through `performance_ratings`), while the 12 municipal/PostGIS tables defined in [schema.prisma](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/prisma/schema.prisma) (`wards`, `catchment_sites`, `intervention_options`, `persisted_scenarios`, `sensor_nodes`, `sensor_observations`, `hooghly_tide_records`, `incident_alerts`, `model_records`, `rainfall_forecasts`, `risk_snapshots`, `simulation_runs`) and `CREATE EXTENSION postgis` had no migration in `prisma/migrations/`. Additionally, `scripts/init_db.sql` omitted `catchment_sites`, `intervention_options`, `persisted_scenarios`, `geom` geometry columns, and GiST spatial indexes.
   - **Fix:** Added idempotent migration [migration.sql](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/prisma/migrations/20261201000000_municipal_postgis_baseline/migration.sql) generated directly from `prisma migrate diff` parity with `schema.prisma`, using `CREATE EXTENSION IF NOT EXISTS postgis`, `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, and idempotent `DO $$ ... $$` foreign keys so it deploys cleanly on empty databases while remaining non-destructive on databases with existing municipal tables.

2. **Hardcoded `ssl: { rejectUnauthorized: false }` in Legacy Phase 13–15 Direct `pg.Client` Tests:**
   - **Finding:** While [lib/db.ts](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/lib/db.ts) disables TLS for local endpoints (`localhost` / `127.0.0.1`), four legacy suites hardcoded `ssl: { rejectUnauthorized: false }`, which rejected connections to non-TLS local staging PostgreSQL and caused those tests to skip.
   - **Fix:** Updated [database_phase13_tests.mjs](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/tests/database_phase13_tests.mjs), [domain_persistence_phase14_tests.mjs](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/tests/domain_persistence_phase14_tests.mjs), [flagship_decision_workflow_phase15_tests.mjs](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/tests/flagship_decision_workflow_phase15_tests.mjs), and [judge_demo_e2e_phase15_tests.mjs](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/tests/judge_demo_e2e_phase15_tests.mjs) to match `lib/db.ts` (`ssl: isLocalDb ? false : { rejectUnauthorized: false }`).

3. **Observed Legacy Pre-Existing Mismatches (Not Modified, Documented for Milestone C):**
   - `lib/services/twinRiskService.ts` calls `prisma.wards.findFirst({ where: { OR: [{ wardNumber }] } })` instead of `ward_number`, logging a validation warning before cleanly falling back to calibrated operational memory.
   - `app/api/v1/admin/seed/route.ts` `POST` calls `prisma.catchmentSite` / `prisma.interventionOption` instead of `catchment_sites` / `intervention_options`; staging municipal seeding was verified via [seed.sql](file:///c:/Users/ANIKET/OneDrive/Documents/JalNetra/scripts/seed.sql).
   - Phase 17/18 test suites (`surrogate_model_phase17_tests.mjs`, `surrogate_rollout_phase18_tests.mjs`) default to `process.env.TEST_API_URL || "http://localhost:3000"`, whereas `scripts/run-tests.mjs` exports `TEST_BASE_URL` / `TEST_APP_URL`; running `npm test` on default port `3000` resolves cleanly (`52/52` pass).

---

## 5. PostGIS Extension, Spatial Indexes & Spatial Queries

- `pg_extension`: `postgis` `3.4.3` verified active.
- `pg_indexes`: All 3 GiST spatial indexes verified registered:
  - `catchment_sites_geom_gist_idx` on `catchment_sites USING gist (geom)`
  - `sensor_nodes_geom_gist_idx` on `sensor_nodes USING gist (geom)`
  - `wards_geom_gist_idx` on `wards USING gist (geom)`
- Seeded counts (`scripts/seed.sql`): `wards = 12`, `catchment_sites = 6`, `intervention_options = 5`, `sensor_nodes = 12`, `incident_alerts = 5`, `model_records = 3`.
- Spatial query verification: `ST_Intersects(w.geom, c.geom)`, `ST_Contains(w.geom, c.geom)`, `ST_DWithin(geom::geography, ..., 5000)`, and `geom && ST_MakeEnvelope(...)` executed cleanly under 500 ms (`database_phase13_tests.mjs`: `14/14` pass; `domain_persistence_phase14_tests.mjs`: `25/25` pass).

---

## 6. F-03 Water Ledger & Signed Correction SQL + API Verification

Inspected live `pg_constraint` on `water_ledger_entries` after `prisma migrate deploy`:
- Legacy `water_ledger_entries_volume_l_check` (`"volume_l" >= 0`) **verified dropped (`0` occurrences)**.
- Active check constraints verified: `water_ledger_cost_nonneg_chk` and `water_ledger_volume_signed_rule_chk`.

All 10 live SQL + HTTP API test cases passed against `jalnetra_staging`:
1. Positive `TANKER` inflow (`12 KL`, `costInr: 1500`) -> HTTP `201`, persisted (`12000 L`, `150000 paisa`).
2. Zero-volume non-correction (`volume: 0`) -> rejected HTTP `400` & SQL check violation `23514`.
3. Negative-volume non-correction (`volume: -100`) -> rejected HTTP `400` & SQL check violation `23514`.
4. Positive `CORRECTION` (`+2500 L`, `+250 INR`) referencing valid entry -> HTTP `201`, persisted.
5. Negative `CORRECTION` (`-1500 L`, `-500 INR`) referencing valid entry -> HTTP `201`, persisted in SQL (`volume_l = -1500`, `cost_paisa = -50000`).
6. Zero-volume `CORRECTION` -> rejected HTTP `400` & SQL check violation `23514`.
7. `CORRECTION` without `corrects_entry_id` -> rejected by SQL check violation `23514`.
8. `CORRECTION` referencing non-existent UUID -> rejected HTTP `404` & SQL FK violation `23503`.
9. Deleting original entry referenced by a `CORRECTION` -> blocked by SQL `ON DELETE RESTRICT` (`23503`).
10. Organization `water-summary` net closure -> exact `13000 L` (`12000 + 2500 - 1500`) and `125000 paisa` (`150000 + 25000 - 50000`).

---

## 7. Checkpoints 1 & 2 Verification (Buildings, Assessments, Society & Multi-Tenant Isolation)

- Building CRUD and `building_assessments` persistence verified with reproducible `scenarioHash` and `potentialHarvestL >= estimatedCaptureL`.
- Case-insensitive `organizations_name_postal_uq` uniqueness enforced -> HTTP `409` on duplicate name + postal code.
- Multi-building shared sump (`100,000 L`, `ownershipScope: "ORGANIZATION_SHARED"`) + two building tanks (`40,000 L + 30,000 L`) verified on `GET /api/v1/organizations/[id]/dashboard`: `organizationSharedStorageCapacityL = 100000`, `buildingDeclaredStorageCapacityL = 70000`, `totalUniqueStorageCapacityL = 170000` (zero double-counting).
- Cross-tenant isolation (`TENANT-B-OWNER` probing `TENANT-A-OWNER` across 8 endpoints: organization, dashboard, building, assessments, water-summary, storage-analysis, maintenance summary, performance-rating snapshot) -> **all `8 / 8` returned HTTP `403`**.
- Deleting organization with operational children blocked by PostgreSQL `ON DELETE RESTRICT` (`23503`).

---

## 8. Checkpoint 3 Verification (> 5,000-Row Keyset Pagination Completeness)

- Inserted **5,200** ledger entries (`100 L` each = `520,000 L`) into `water_ledger_entries` for Tenant B, including **1,500 rows sharing an identical timestamp** (`2026-10-05T12:00:00.000Z`) to stress `(entry_date, id)` keyset tie-breaking.
- `GET /api/v1/organizations/[id]/water-summary` returned `ledgerEntryCount === 5200`, `completenessVerified === true`, and `totalSupplyInflowL === 520000` with zero truncation and zero skipped tie-broken rows.
- `GET /api/v1/water-ledger?page=52&pageSize=100` returned the trailing `100` rows with `totalCount === 5200`.

---

## 9. Checkpoint 4 Verification (Storage & Capture Optimization)

- `POST /api/v1/organizations/[id]/storage-scenarios` (`persist: true`) persisted scenario snapshot (`201`) to `storage_optimization_scenarios`, retrieved via `GET /api/v1/organizations/[id]/storage-analysis`, with `baselineScenario.massBalanceClosed === true` (`massBalanceErrorL = 0.00e+0`).

---

## 10. Checkpoint 5 Verification (Maintenance Lifecycle & Financial Redaction)

- `POST /api/v1/assets/[id]/inspections` (`observedCondition: "POOR"`, `operationalStatus: "OPERATIONAL"`) verified clean separation of physical condition from operational availability.
- `POST /api/v1/assets/[id]/work-orders` (`estimatedCostPaisa: 450000`) + `PATCH /api/v1/work-orders/[id]` persisted growing `status_history` audit trail; `POST /api/v1/assets/[id]/maintenance-schedules` persisted preventive due date.
- `GET /api/v1/organizations/[id]/maintenance/summary` returned `financialsRedacted: false` (`estimatedBudgetPaisa: "450000"`) for `OWNER_ADMIN` (`TENANT-A-OWNER`), and `financialsRedacted: true` (`estimatedBudgetPaisa: "0"`) for `VIEWER` (`TENANT-A-VIEWER`).

---

## 11. Checkpoint 6 Verification (Performance Ratings & F-04/F-05 Provenance)

- **Incomplete evidence (`F-05`):** Building lacking 5-dimension evidence returned `ratingStatus: "NOT_RATED"`, `starRating: null`, persisted to `performance_ratings`.
- **`USER_PROVIDED` non-promotion (`F-04`):** Adding `MANUAL_LOG` ledger records did not yield `RATED` (`ratingStatus !== "RATED"`).
- **Verified `MEASURED` evidence:** Adding `FLOW_METER` `MEASURED` capture, reuse, supply, consumption (`opening 10,000 + inflows 170,000 - outflows 160,000 = closing 20,000`), `GOOD` inspection, and active schedule returned `ratingStatus: "RATED"` with valid `starRating`, `methodologyVersion`, `calculationVersion`, and `inputHash`, persisted and retrieved identically via `GET /api/v1/performance-ratings/[id]`.

---

## 12. Authentication, Session-Secret Rotation & Outage Resilience

- Wrong passcode rejected with HTTP `401`; `POST /api/v1/auth/logout` cleared session.
- Session cookie issued under `secret1` rejected with HTTP `401` when presented to a fresh server instance booted with rotated `secret2`.
- Simulated PostgreSQL outage (`docker stop jalnetra_staging_pg`):
  - `POST /api/v1/buildings` returned explicit HTTP `503` (`code: "PERSISTENCE_UNAVAILABLE"`) without silent in-memory write.
  - `GET /api/v1/opportunities?rainfall=50` degraded cleanly to `operationalMode: "FALLBACK_MODE"`.
- Post-restart recovery (`docker start jalnetra_staging_pg`): Next.js server automatically recovered to `operationalMode: "DATABASE_MODE"` via `GET /api/v1/admin/seed` without process restart.

---

## 13. Full Automated 21-Suite Verification (`npm test` / `npm run test:all`)

Executed after the final edit and fresh Next.js production build against live `127.0.0.1:5433/jalnetra_staging` (`NPM_TEST_EXIT=0`):

| Suite | Tests | Pass | Fail | Skipped |
|---|---:|---:|---:|---:|
| `tests/checkpoint1_building_domain_tests.mjs` | 13 | 13 | 0 | 0 |
| `tests/checkpoint1_building_api_tests.mjs` | 3 | 3 | 0 | 0 |
| `tests/checkpoint2_society_domain_tests.mjs` | 8 | 8 | 0 | 0 |
| `tests/checkpoint2_society_api_tests.mjs` | 3 | 3 | 0 | 0 |
| `tests/checkpoint3_water_domain_tests.mjs` | 10 | 10 | 0 | 0 |
| `tests/checkpoint3_water_api_tests.mjs` | 3 | 3 | 0 | 0 |
| `tests/checkpoint4_storage_optimization_tests.mjs` | 6 | 6 | 0 | 0 |
| `tests/checkpoint5_maintenance_tests.mjs` | 6 | 6 | 0 | 0 |
| `tests/checkpoint6_rating_tests.mjs` | 8 | 8 | 0 | 0 |
| `tests/security_tests.mjs` | 10 | 10 | 0 | 0 |
| `tests/rainwater_scientific_tests.mjs` | 16 | 16 | 0 | 0 |
| `tests/backend_service_tests.mjs` | 13 | 13 | 0 | 0 |
| `tests/hardening_phase12_tests.mjs` | 23 | 23 | 0 | 0 |
| `tests/database_phase13_tests.mjs` | 14 | 14 | 0 | 0 |
| `tests/domain_persistence_phase14_tests.mjs` | 25 | 25 | 0 | 0 |
| `tests/flagship_decision_workflow_phase15_tests.mjs` | 18 | 18 | 0 | 0 |
| `tests/scientific_trust_phase16_tests.mjs` | 26 | 26 | 0 | 0 |
| `tests/surrogate_model_phase17_tests.mjs` | 27 | 27 | 0 | 0 |
| `tests/surrogate_rollout_phase18_tests.mjs` | 25 | 25 | 0 | 0 |
| `tests/judge_demo_e2e_phase15_tests.mjs` | 31 | 31 | 0 | 0 |
| `tests/e2e_twin_tests.mjs` | 15 | 15 | 0 | 0 |
| **TOTAL (`21` suites)** | **303** | **303** | **0** | **0** |

---

## 14. Static Analysis, Build & Browser E2E Coverage

| Check | Outcome | Details |
|---|---|---|
| `npx prisma validate` | **PASS (`0`)** | Schema valid against PostgreSQL datasource |
| `npx prisma generate` | **PASS (`0`)** | Prisma Client v7.10.0 generated cleanly |
| `npx tsc --noEmit` | **PASS (`0`)** | Zero TypeScript errors |
| `npm run lint:building-society` | **PASS (`0`)** | Zero ESLint errors/warnings across Checkpoints 1–6 & security modules |
| `npm run lint` | **FAIL (`1`)** | `231 problems (82 errors, 149 warnings)` solely in pre-existing legacy files & test files |
| `npm run build` | **PASS (`0`)** | Production Next.js 16 build succeeded cleanly after all edits |
| Browser UI E2E (`I-01`) | **NOT RUN** | Playwright/Puppeteer not installed in `package.json`; SSR/API/DB checks ran instead |

---

## 15. Remaining Pre-Production Milestones (Milestone C+)

1. Run Playwright/Chromium browser E2E walkthrough across `/login` and all 6 Building & Society dashboard tabs against live PostgreSQL.
2. Implement database-backed multi-tenant user accounts (`F-01` completion) and distributed rate-limiting store (`F-12`) for multi-instance deployment.
3. Align legacy `TwinRiskService` (`ward_number`) and `POST /api/v1/admin/seed` (`catchment_sites`, `intervention_options`) with `prisma/schema.prisma`, and clear legacy repo-wide ESLint errors (`npm run lint`).
4. Before applying `prisma/migrations/20261201000000_municipal_postgis_baseline/migration.sql` to any pre-existing production DB, verify `npx prisma migrate status` against a database snapshot first.

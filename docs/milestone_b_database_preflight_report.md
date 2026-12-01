# JALNETRA — Milestone B Database Pre-Flight Report

**Prepared Before Executing Migrations (Milestone B — Section 2)**  
**Date:** 2026-11-30  
**Target Environment:** Isolated Local Docker Staging (`127.0.0.1:5433`, database `jalnetra_staging`)  
**Production Safety Gate:** `.env` (pointing to remote host `db.mmnwbougzgmcootdggqv.supabase.co`) and unrelated local PostgreSQL container `axion_postgres` (`:5432`) are completely untouched.

---

## 1. Environment & Isolation Verification

| Check | Result |
|---|---|
| Local native PostgreSQL service (`psql`, `pg_ctl`, Windows service) | Not installed (`0` services) |
| Existing port `5432` usage | Occupied by unrelated container `axion_postgres` (`postgres:15-alpine`) — left untouched |
| Staging container runtime | Docker Desktop `29.4.0` running dedicated container `jalnetra_staging_pg` (`postgis/postgis:15-3.4-alpine`) |
| Staging port & binding | `127.0.0.1:5433 -> 5432/tcp` (loopback-only) |
| PostgreSQL server version | `PostgreSQL 15.8 on x86_64-pc-linux-musl` |
| PostGIS extension version | `POSTGIS="3.4.3 0" [EXTENSION] PGSQL="150" GEOS="3.12.2-CAPI-1.18.2" PROJ="9.4.0"` |
| Active staging database | `jalnetra_staging` |
| Pre-migration public tables | Only PostGIS extension tables/views (`geography_columns`, `geometry_columns`, `spatial_ref_sys`) |
| `npx prisma validate` | Passed (`PRISMA_VAL=0`) |
| `npx prisma generate` | Passed (`PRISMA_GEN=0`, Prisma Client v7.10.0) |
| `npx prisma migrate status` (staging) | Connected to `127.0.0.1:5433/jalnetra_staging`; reported 7 unapplied migrations in `prisma/migrations/` |

---

## 2. Migration Chain Review (Chronological Order)

All 7 migration files in `prisma/migrations/` were inspected prior to execution:

1. **`20261129_add_building_society_foundation/migration.sql`**
   - Creates `organizations`, `organization_memberships`, `buildings`, `building_assessments`, `water_assets`, `water_ledger_entries`, `maintenance_tasks`.
   - Defines inline column check `CHECK ("volume_l" >= 0)` on `water_ledger_entries` (legacy constraint conflicting with signed corrections, targeted by `F-03`).
2. **`20261130_checkpoint2_society_and_shared_assets/migration.sql`**
   - Extends `organizations` and `water_assets`; adds `organizations_name_postal_uq`, `water_assets_shared_org_name_uq`, `water_assets_ownership_chk`, `water_assets_capacity_chk`, `water_assets_level_chk`.
   - Converts `ON DELETE CASCADE` to `ON DELETE RESTRICT` for `organizations` foreign keys on `water_assets`, `water_ledger_entries`, `maintenance_tasks`.
3. **`20261130_checkpoint3_water_ledger/migration.sql`**
   - Extends `water_ledger_entries` with `recorded_at`, `transaction_type`, `usage_category`, `volume_unit`, `tanker_capacity_l`, `payment_status`, `measurement_method`, `meter_ref`, `supporting_ref`, `corrects_entry_id`.
   - Adds self-referential FK `water_ledger_entries_corrects_entry_id_fkey` (`ON DELETE RESTRICT`) and `water_ledger_cost_nonneg_chk`.
4. **`20261130_checkpoint4_storage_scenarios/migration.sql`**
   - Creates `storage_optimization_scenarios` with `storage_opt_scope_chk` and `storage_opt_nonneg_chk`.
5. **`20261130_checkpoint5_maintenance_intelligence/migration.sql`**
   - Extends `water_assets` with condition/lifecycle fields and adds `water_assets_service_life_nonneg_chk`.
   - Creates `asset_inspections`, `maintenance_work_orders` (with integer `paisa` cost non-negative checks), and `maintenance_schedules`.
6. **`20261130_checkpoint6_performance_ratings/migration.sql`**
   - Creates `performance_ratings` with `performance_ratings_scope_chk`, `performance_ratings_status_chk`, `performance_ratings_score_chk`, `performance_ratings_star_chk`, `performance_ratings_period_chk`.
7. **`20261130_phase1_fix_ledger_correction_constraint/migration.sql`**
   - Remediation for **F-03**: drops legacy `water_ledger_entries_volume_l_check` and adds `water_ledger_volume_signed_rule_chk`:
     - `CORRECTION` entries require `category = 'CORRECTION'`, `corrects_entry_id IS NOT NULL`, `volume_l <> 0` (positive or negative non-zero).
     - Non-correction entries require `category <> 'CORRECTION'`, `corrects_entry_id IS NULL`, `volume_l > 0`.
   - **Pre-flight observation:** Defensive fallback regex `pg_get_constraintdef(oid) ~* 'volume_l\\s*>=\\s*0'` would not match PostgreSQL's canonical formatting `(volume_l >= (0)::double precision)` if a constraint had a non-standard name, so live `pg_constraint` inspection after `prisma migrate deploy` is required to confirm `water_ledger_entries_volume_l_check` was cleanly dropped.

---

## 3. Pre-Flight Architectural & Schema Findings Before Execution

1. **Legacy Municipal / PostGIS Tables Absent from `prisma/migrations/`:**
   - `prisma/schema.prisma` defines 12 municipal/PostGIS models (`catchment_sites`, `wards`, `intervention_options`, `persisted_scenarios`, `sensor_nodes`, `sensor_observations`, `hooghly_tide_records`, `incident_alerts`, `model_records`, `rainfall_forecasts`, `risk_snapshots`, `simulation_runs`), including PostGIS `geometry` columns and `Gist` indexes.
   - None of the 7 migrations in `prisma/migrations/` create PostGIS extensions or those 12 municipal tables.
   - Additionally, `scripts/init_db.sql` only covers 9 of the 12 municipal tables (omitting `catchment_sites`, `intervention_options`, `persisted_scenarios`, `geom` columns, and GiST indexes).
   - **Impact:** Running `npx prisma migrate deploy` cleanly provisions all 12 Building & Society tables (Checkpoints 1–6), but Phase 13–15 municipal/PostGIS queries and suites (`database_phase13_tests.mjs`, `domain_persistence_phase14_tests.mjs`, `flagship_decision_workflow_phase15_tests.mjs`, `judge_demo_e2e_phase15_tests.mjs`) will require a clean migration/schema parity fix for the municipal/PostGIS tables as well.

2. **Connection Pooling & SSL Behavior:**
   - `lib/db.ts` switches `ssl` cleanly: `isLocal` (`localhost` / `127.0.0.1`) disables TLS (`ssl: false`), while remote URLs use `{ rejectUnauthorized: false }`.
   - **Pre-flight observation:** Four legacy test suites (`database_phase13_tests.mjs`, `domain_persistence_phase14_tests.mjs`, `flagship_decision_workflow_phase15_tests.mjs`, `judge_demo_e2e_phase15_tests.mjs`) hardcode `ssl: { rejectUnauthorized: false }` when constructing direct `pg.Client` connections, which will fail against non-TLS local staging PostgreSQL unless fixed or matched to `lib/db.ts`.

3. **Seeding Route Model Naming Observation:**
   - `app/api/v1/admin/seed/route.ts` calls `(prisma as any).catchmentSite` and `(prisma as any).interventionOption`, whereas `prisma/schema.prisma` defines models `catchment_sites` and `intervention_options`. This will be tested directly in Milestone B.

---

## 4. Pre-Flight Decision

Proceed to **Section 4 — Isolated Staging Migration Execution**:
1. Run `npx prisma migrate deploy` against `127.0.0.1:5433/jalnetra_staging` (no `prisma db push`).
2. Inspect `_prisma_migrations`, `information_schema.tables`, `pg_constraint`, and `pg_indexes`.
3. Evaluate schema parity against `prisma/schema.prisma` and cleanly remediate any real migration/seeding/SSL issues uncovered during live staging execution.

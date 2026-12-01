# JALNETRA — Building & Society Intelligence
# Full-System Engineering Remediation Plan

**Source:** [Full-System Engineering Audit Report](./full_system_audit_report.md)  
**Target State:** Release-Ready for Staging Pilot & Live PostgreSQL Production  
**Note:** Per audit instructions, **no code or schema changes were applied during the audit**. This document defines the ordered engineering backlog to resolve identified gaps.

---

## Priority Overview

| Priority | Findings Covered | Goal | Gate |
|---|---|---|---|
| **P0 — Release Blockers** | `F-01`, `F-02`, `F-03` | Eliminate token-forgery fallback, fix PostgreSQL negative-correction constraint conflict, verify all migrations & SQL paths on live PostgreSQL | Required before **any** live DB / staging / production deployment |
| **P1 — Scientific & Operational Integrity** | `F-04`, `F-05`, `F-06`, `F-07` | Differentiate self-reported vs metered evidence, prevent partial-weight score distortion, support `GET` rainfall lookup, detect truncated queries | Required before customer rating rollout |
| **P2 — CI/CD, Tooling & Verification** | `F-08`, `I-01` | Fix Next 16 lint script, include all 68 CP1–CP6 & security tests in `npm test`, verify browser UI flows | Required before CI merge / release sign-off |
| **P3 — Hardening & Hygiene** | `F-09`, `F-10` | Improve DB recovery caching, clean root scratch files & unused dependencies, deduplicate repo helpers | Post-launch / cleanup sprint |

---

## Detailed Remediation Workstreams

### Workstream P0: Live Database & Authentication Blockers

#### 1. Fix Conflicting `water_ledger_entries` Positive-Volume `CHECK` Constraint (`F-03`)
- **Affected Files:**
  - `prisma/migrations/20261129_add_building_society_foundation/migration.sql` (line 160)
  - New additive migration: `prisma/migrations/<timestamp>_fix_ledger_correction_constraint/migration.sql`
- **Action:**
  - Create a new additive Prisma migration running:
    ```sql
    ALTER TABLE "water_ledger_entries"
      DROP CONSTRAINT IF EXISTS "water_ledger_entries_volume_l_check";
    ```
    so `water_ledger_cost_nonneg_chk` (which permits `transaction_type = 'CORRECTION'` with negative `volume_l`, while requiring `volume_l > 0` for all normal entries) is the sole authoritative volume check.
- **Verification:**
  - Apply migrations on live PostgreSQL and post both a positive and a negative `POST /api/v1/water-ledger/{id}/corrections` (`volumeDelta < 0`, `costDeltaInr < 0`) and confirm persistence succeeds and net `TankerDependency` / `WaterAccountingBalance` decreases accurately.

#### 2. Harden Session Signing Secret & Credential Configuration (`F-01`)
- **Affected Files:**
  - `lib/security/auth.ts` (lines 48–83)
  - `.env.example`
- **Action:**
  - In `lib/security/auth.ts`, throw an explicit startup error (or fail token verification/signing) when `process.env.NODE_ENV === "production"` and `process.env.JALNETRA_SESSION_SECRET` is unset or shorter than 32 bytes — never silently use the public fallback literal in production.
  - Add `JALNETRA_SESSION_SECRET=""` (with generation guidance) to `.env.example`.
  - Document migration path from hardcoded pilot operator records (`REGISTERED_OPERATORS`) to database-backed user identities / OAuth / OIDC for multi-tenant customer rollouts.
- **Verification:**
  - Confirm production startup or auth verification rejects missing `JALNETRA_SESSION_SECRET` in `NODE_ENV=production` while tests with explicit secret continue to pass.

#### 3. Execute & Verify Live PostgreSQL + PostGIS Migrations and CRUD Tests (`F-02`)
- **Affected Environments & Tests:**
  - `prisma/migrations/*` (including new `F-03` fix migration)
  - `tests/checkpoint1_building_api_tests.mjs` through `tests/checkpoint6_rating_tests.mjs`, plus legacy Phase 13–15 DB tests in `npm test`
- **Action:**
  - Provision PostgreSQL 15+ with PostGIS (`CREATE EXTENSION IF NOT EXISTS postgis;`).
  - Run `npx prisma migrate deploy` and inspect `pg_constraint`, indexes, and `prisma_migrations`.
  - Run all 21 test suites with live `DATABASE_URL` configured and verify **0 skipped DB tests**.
  - Add explicit multi-role HTTP integration assertions for `VIEWER` denial (HTTP 403), `MAINTENANCE_OPERATOR` tanker denial + financial redaction, `WORK_ORDER` reopen (`COMPLETED -> IN_PROGRESS`), and `CORRECTION` idempotency against live Postgres.

---

### Workstream P1: Scientific & Product Accuracy

#### 4. Distinguish `USER_PROVIDED` Self-Reports from `MEASURED` Meter Telemetry (`F-04`)
- **Affected Files:**
  - `lib/domain/ratingEvidence.ts` (`isProvenanceEligibleForOperationalRating`, lines 17–30)
  - `lib/domain/buildingPerformanceRating.ts`
  - `components/performance-rating/*`
- **Action:**
  - Decide product policy with stakeholders and enforce cleanly:
    - **Option A (Recommended for Pilot):** Allow `USER_PROVIDED` (`MANUAL_LOG`, `UTILITY_BILL`, `TANKER_INVOICE`) in operational scoring **only with explicit `SELF_REPORTED` evidence tiering**, a capped maximum star band (e.g., max 3 or 4 Stars unless `FLOW_METER` / utility-verified `MEASURED` records cover core flows), and prominent UI distinction (`SELF-REPORTED` vs `METER-VERIFIED`).
    - **Option B:** Restrict `CAPTURE_EFFECTIVENESS` / `STORAGE_WATER_BALANCE` above threshold strictly to `MEASURED` + invoice-backed `RECORDED`.

#### 5. Address Unnormalized Partial-Weight Scoring on 3-of-5 Eligible Ratings (`F-05`)
- **Affected Files:**
  - `lib/domain/buildingPerformanceRating.ts` (lines 723–748)
  - `lib/domain/ratingMethodology.ts` (lines 66–77)
- **Action:**
  - Preserve the anti-inflation guarantee while eliminating misleading low raw sums on partially observed buildings:
    - Compute normalized score over `assessedWeight` alongside raw weighted sum **and/or** require `assessedWeight >= 70%` for full 1–5 star grading (with `UNDER_REVIEW` or `PROVISIONAL_PARTIAL` cap below 70% weight). Display `Assessed Weight: XX / 100%` visibly alongside the star band.

#### 6. Improve `GET` Performance Rating Overview & Bounded Query Truncation Signals (`F-06`, `F-07`)
- **Affected Files:**
  - `lib/repositories/performanceRatingRepository.ts` (lines 217–236, 463–475, 587–600)
  - `lib/repositories/waterLedgerRepository.ts` (line 802)
- **Action:**
  - (`F-06`) Allow optional `periodStart`, `periodEnd`, `periodRainfallMm`, and `observedClosingStorageL` query params on `GET` rating overview (or fall back to the most recent persisted `building_assessments` rainfall record when available & period-compatible, tagged with exact provenance).
  - (`F-07`) Replace raw-row `LIMIT 5000` analytics fetch in `fetchRawLedgerRowsForAnalytics` with bounded PostgreSQL `SUM(...) GROUP BY` where appropriate, and fetch `LIMIT + 1` in `fetchBoundedScopeInputs` to emit explicit `truncationWarning` metadata if row caps are ever reached.

---

### Workstream P2: CI/CD Tooling, Linting & Browser Verification

#### 7. Fix `package.json` Scripts & Legacy ESLint Errors (`F-08`)
- **Affected Files:**
  - `package.json` (lines 9, 22)
  - Legacy pre-CP files reporting 83 `@typescript-eslint/no-explicit-any` / `prefer-const` errors (`app/api/v1/admin/seed/route.ts`, `scenarios/route.ts`, `lib/domain/scenarioCache.ts`, `surrogateInference.ts`, etc.)
- **Action:**
  - Update `"lint"` in `package.json` from `"next lint"` to `"eslint ."` (or `"eslint app lib components tests"`).
  - Update `"test:all"` in `package.json` to include `tests/checkpoint1_building_domain_tests.mjs`, `tests/checkpoint1_building_api_tests.mjs`, `tests/checkpoint2_society_domain_tests.mjs`, `tests/checkpoint2_society_api_tests.mjs`, `tests/checkpoint3_water_domain_tests.mjs`, `tests/checkpoint3_water_api_tests.mjs`, `tests/checkpoint4_storage_optimization_tests.mjs`, `tests/checkpoint5_maintenance_tests.mjs`, `tests/checkpoint6_rating_tests.mjs`, and `tests/security_tests.mjs`.
  - Clean up the 83 legacy ESLint errors so `npm run lint` exits `0` across the entire repo.

#### 8. Automated Browser E2E Walkthrough (`I-01`)
- **Action:**
  - Execute Playwright / Chromium smoke tests verifying navigation (`Cockpit -> Buildings`), all 6 module tabs (`Assessment`, `Society`, `Water & Tanker`, `Storage Optimization`, `Maintenance`, `Performance Rating`), `DEMO` banner visibility, form validation errors, and persisted CRUD reload with PostgreSQL online.

---

### Workstream P3: Hardening & Maintenance Hygiene

#### 9. Operational Caching, Repo Cleanup & Shared Repository Helpers (`F-09`, `F-10`)
- **Action:**
  - (`F-09`) Reduce `global.dbHealthCache` `FALLBACK_MODE` TTL in `lib/db.ts` (e.g., `5s` instead of `30s`) or avoid blocking write pools (`getPgPool()`) behind stale read health caches. Plan PostgreSQL-backed `audit_logs` table before horizontal scaling.
  - (`F-10`) Remove temporary PNG/PDF scratch files from the repository root (`product_card*.png`, `scratch_*.png`, `final_verified_preview.png`), remove unused `recharts` dependency from `package.json` (or install/use intentionally), and consolidate duplicated `requirePgPool` / `wrapDbError` / `fetchMembershipsForActor` utilities into `lib/repositories/shared.ts`.

---

## Re-Verification Gate Before Release

**Milestone A (Code Remediation — Completed in Phase 1; see [Phase 1 Report](./phase1_remediation_implementation_report.md)):**
- [x] `F-01`, `F-03` (code/SQL), `F-04`, `F-05`, `F-06`, `F-07`, `F-08` (CP1–CP6 lint + unified 21-suite runner), `F-09`, `F-10` implemented and verified offline (`npx prisma validate` = 0, `npx tsc --noEmit` = 0, `npm run lint:building-society` = 0, `npm run build` = 0, `npm run test:all` = 273 pass / 0 fail / 16 DB-offline skips).

**Milestone B (Staging Live DB Integration & Release Verification — Completed with Limitations; see [Milestone B Report](./milestone_b_database_integration_report.md)):**
- [x] `npx prisma migrate deploy` verified cleanly on isolated PostgreSQL 15.8 + PostGIS 3.4.3 staging (`127.0.0.1:5433/jalnetra_staging`), applying all 8 migrations including `20261130_phase1_fix_ledger_correction_constraint` and `20261201000000_municipal_postgis_baseline`.
- [x] Live negative-correction SQL & API verification (`POST /api/v1/water-ledger/{id}/corrections` with `volumeDelta < 0`) passed all 10 SQL/API test cases (`F-03` closed in staging).
- [x] `npm test` / `npm run test:all` passed **303/303 tests across 21 suites with 0 failures and 0 skipped** against live PostgreSQL + PostGIS (`F-02` verified in staging).
- [x] Cross-tenant `403` isolation, shared asset single-counting, `5,200`-row keyset pagination completeness, Checkpoint 4 mass balance, Checkpoint 5 VIEWER redaction, Checkpoint 6 immutable ratings (`F-04`/`F-05`), session-secret rotation, and DB outage/recovery passed live.

**Milestone C (Release Hardening, Runtime Corrections & Browser E2E — Completed; Verdict: READY FOR EXTENDED STAGING VALIDATION; see [Milestone C Report](./milestone_c_release_hardening_report.md)):**
- [x] Municipal Prisma runtime consistency (`twinRiskService`, `tidalHydroService`, `municipalSeed`, `admin/seed`, `prisma/seed.ts`) aligned to snake_case Prisma delegates + PostGIS geometries, and fail-closed HTTP `503 PERSISTENCE_UNAVAILABLE` enforced on municipal mutation routes (`tests/municipal_prisma_persistence_tests.mjs` 2/2 passed).
- [x] Reproducible isolated staging DB helper script added (`scripts/staging-db.ps1`) without mutating `.env`.
- [x] Repo-wide ESLint errors cleared (**`npm run lint`: 0 errors, 112 warnings**; `npm run lint:building-society`: 0 errors, 0 warnings).
- [x] Full test suite expanded to **22/22 suites, 305/305 tests passed, 0 failures, 0 skipped** against staging PostgreSQL/PostGIS (`npm test`).
- [x] Real-browser Playwright E2E suite ([tests/e2e/building_society_journey.spec.ts](../tests/e2e/building_society_journey.spec.ts)) passed **1/1** (Journeys A–I, tenant isolation, server-restart DB persistence, test-only cleanup).
- [x] Customer identity & distributed rate-limiting architecture designed ([docs/customer_identity_and_rate_limiting_design.md](./customer_identity_and_rate_limiting_design.md)).
- [x] **Milestone D — Customer Identity, Organization Governance & Distributed WAL Rate Limiting (Completed with Staging Verification; see [Milestone D Report](./milestone_d_identity_implementation_report.md)):**
  - [x] Additive PostgreSQL migration [`20261202000000_milestone_d_identity_and_rate_limiting`](../prisma/migrations/20261202000000_milestone_d_identity_and_rate_limiting/migration.sql) adding `customer_users`, `user_sessions`, `account_recovery_tokens`, `organization_invitations`, `security_audit_logs`, WAL-logged `rate_limit_buckets`, and `organization_memberships` extensions (`user_id`, `status`).
  - [x] Full customer registration/email verification/password recovery/session revocation/invitation lifecycle + last-`OWNER_ADMIN` `FOR UPDATE` protection + strict operator vs customer privilege separation + CIDR-trusted IP extraction (`JALNETRA_TRUSTED_PROXY_CIDRS`).
  - [x] Re-verified after final edits against isolated PostgreSQL 15.8 + PostGIS 3.4.3 (`jalnetra_staging`): `npx prisma validate`/`generate`, `npx tsc --noEmit`, `npm run lint:building-society` (`0` errors, `0` warnings), `npm run lint` (`0` errors, `112` warnings), `npm run build`, **`npm test` (23/23 suites, 310/310 tests passed, 0 skipped)**, WAL restart durability check (`WAL_RESTART_DURABILITY_COUNT=7`), and **Playwright E2E (`2/2` passed)** including full 5-dimension `RATED` browser workflow.
- [x] **Milestone E — Production Readiness, Infrastructure Evaluation & Controlled Release Prep (Completed; Verdict: `READY AFTER FINAL OPERATIONAL CONFIGURATION`; see [Milestone E Report](./milestone_e_production_readiness_report.md)):**
  - [x] Documented hosting/DB architecture ([`milestone_e_infrastructure_architecture.md`](./milestone_e_infrastructure_architecture.md)), environment secret inventory ([`production_environment_variables.md`](./production_environment_variables.md)), 13-step controlled deployment runbook ([`production_deployment_runbook.md`](./production_deployment_runbook.md)), backup/recovery policy ([`production_backup_and_recovery.md`](./production_backup_and_recovery.md)), and monitoring/incident response ([`production_incident_response.md`](./production_incident_response.md)).
  - [x] Added fail-closed public registration kill switch (`JALNETRA_PUBLIC_REGISTRATION_ENABLED`, defaulting disabled), strict non-secret [`GET /api/v1/health`](../app/api/v1/health/route.ts), production CSP localhost-socket stripping, configurable TLS CA verification (`JALNETRA_DB_SSL_REJECT_UNAUTHORIZED`), trusted proxy extraction on `POST /api/v1/alerts`, and cleared all 6 `react-hooks/exhaustive-deps` warnings (`0` hook warnings, `0` lint errors).
  - [x] Executed live staging `pg_dump`/`pg_restore` drill ([`scripts/staging-backup-restore-drill.ps1`](../scripts/staging-backup-restore-drill.ps1)) proving exact parity across all 10 tables, WAL `rate_limit_buckets` (`p`), signed `-1500 L` ledger correction, and PostGIS GiST indexes, plus **`24/24` suites (`312/312` tests, `0` skipped)** and **`2/2` Playwright E2E** post-final-edit.
- [ ] **Remaining Production Go/No-Go Operational Gates (Requires Explicit Authorization):** Provision/upgrade managed Node host + cloud PostgreSQL/PostGIS with PITR, apply reviewed Prisma migrations, inject independent production secrets & ingress `JALNETRA_TRUSTED_PROXY_CIDRS`, verify external `RESEND_API_KEY` + `SPF`/`DKIM`/`DMARC` inbox delivery, triage Next/Zod dependency updates, and execute final go/no-go approval before enabling `JALNETRA_PUBLIC_REGISTRATION_ENABLED="true"`.

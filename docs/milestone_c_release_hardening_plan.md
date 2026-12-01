# JALNETRA — Milestone C: Release Hardening, Runtime Corrections & Browser E2E Plan

**Date:** 2026-12-01  
**Baseline:** Milestone B (`8/8` migrations applied, `303/303` tests passing on isolated PostgreSQL 15.8 + PostGIS 3.4.3 staging, `13` live SQL/API assertion groups passed)  
**Scope:** Strictly release hardening, runtime correctness, reproducible staging automation, browser E2E coverage, ESLint debt remediation, and security architecture design. **Zero new product features.**

---

## 1. Gravitas Policy Record

```json
{
  "planning": "deep",
  "context_depth": "dependency",
  "verification_depth": "full",
  "delegation": "none",
  "reason_codes": [
    "multiple-files",
    "prisma-runtime",
    "browser-e2e",
    "lint-remediation",
    "architecture-design"
  ]
}
```

---

## 2. Workstream Breakdown

### Workstream 1 — Fix Municipal Prisma Runtime Inconsistencies & Persistence Semantics
Audited against `prisma/schema.prisma` and generated `@prisma/client/index.d.ts`: all municipal models generate snake_case Prisma delegates and properties (`wards`, `catchment_sites`, `intervention_options`, `sensor_nodes`, `hooghly_tide_records`, `incident_alerts`, `model_records`).

1. **`lib/services/twinRiskService.ts`:**
   - Replace `(prisma as any).wards || (prisma as any).ward` with strongly typed `prisma.wards.findFirst(...)`.
   - Fix `{ wardNumber: wardNum }` -> `{ ward_number: wardNum }` and guard `id` lookup with `UUID_REGEX` so non-UUID keys like `"cell-w066"` do not throw PostgreSQL UUID syntax errors.
   - Surface explicit `operationalMode` (`DATABASE_MODE` vs `FALLBACK_MODE`), `dataSource`, and `dbError` diagnostics rather than silent conflation.
2. **`lib/services/tidalHydroService.ts`:**
   - Replace `(prisma as any).hooghly_tide_records || (prisma as any).hooghlyTideRecord` with typed `prisma.hooghly_tide_records.findFirst({ orderBy: { recorded_at: "desc" } })`.
   - Expose explicit `operationalMode` and `dataSource`.
3. **`app/api/v1/admin/seed/route.ts` & `prisma/seed.ts`:**
   - Replace `(prisma as any)` and wrong camelCase delegates/fields (`catchmentSite`, `interventionOption`, `wardNumber`, `nodeKey`, `stationName`, `alertCode`, `modelKey`) with strongly typed snake_case Prisma delegates (`prisma.wards`, `prisma.sensor_nodes`, `prisma.hooghly_tide_records`, `prisma.incident_alerts`, `prisma.model_records`, `prisma.catchment_sites`, `prisma.intervention_options`).
   - Populate PostGIS `geom` geometry columns (`ST_SetSRID(ST_MakePoint(...), 4326)` and ward polygons) via parameterized `$executeRaw`.
   - **No silent fake persistence:** When `DATABASE_URL` is absent or PostgreSQL is unreachable, `POST /api/v1/admin/seed` must return HTTP **`503`** (`{ status: "error", code: "PERSISTENCE_UNAVAILABLE", persisted: false }`) instead of HTTP `200` `operational_memory_active`.
4. **Tests (`tests/municipal_prisma_persistence_tests.mjs`):**
   - Register in `scripts/run-tests.mjs` (`22` suites total).
   - Verify municipal ward retrieval, spatial data retrieval, `catchment_sites` & `intervention_options` persistence via `POST /api/v1/admin/seed`, real Prisma delegates, and `503 PERSISTENCE_UNAVAILABLE` when DB is offline.

### Workstream 2 — Reproducible Staging Database Workflow
- Create `scripts/staging-db.ps1` supporting `-Action up | migrate | seed | verify | down | status`:
  - Uses isolated container name `jalnetra_staging_pg` (`postgis/postgis:15-3.4-alpine`), loopback port `127.0.0.1:5433`, database `jalnetra_staging`, dynamically generated staging credentials, and zero mutation to `.env` or unrelated containers on `:5432`.
  - Runs `npx prisma migrate deploy` across all 8 migrations (never `prisma db push`) on an empty DB, applies `scripts/seed.sql`, and verifies PostGIS `3.4.3` + GiST indexes.

### Workstream 3 — Repository-Wide ESLint Remediation
- Clear all **82** repository-wide errors (`@typescript-eslint/no-explicit-any`, `react-hooks/set-state-in-effect`, `react-hooks/refs`, `react-hooks/immutability`, `react-hooks/purity`, `react/no-unescaped-entities`, `react/jsx-no-comment-textnodes`, `prefer-const`) and minimize the **149** warnings across `app/`, `components/`, `lib/`, `prisma/`, `ml/`, and `tests/` without disabling rules/folders or loosening `eslint.config.mjs`.

### Workstream 4 — Browser End-to-End Verification (Playwright)
- Install `@playwright/test` (devDependency) and create `playwright.config.ts` + `tests/e2e/building_society_journey.spec.ts` targeting the live Next.js app + `jalnetra_staging` PostgreSQL/PostGIS database.
- Verify journeys **A through I**:
  - Auth (reject unauthorized/wrong passcode, login Tenant A)
  - Society management (create org, add member, verify dashboard)
  - Building assessment (create building, run assessment, verify saved output)
  - Water management (record municipal, tanker, rainwater entries, verify ledger totals)
  - Storage optimization (open analysis, inspect capture potential, run scenario, verify mass balance)
  - Maintenance (register asset, record inspection, create work order, verify lifecycle)
  - Performance rating (verify incomplete `NOT_RATED`/`UNDER_REVIEW`, verify disclaimer, methodology version, provenance, and complete `RATED` flow)
  - Tenant isolation (Tenant B login -> verify Tenant A records are inaccessible/rejected)
  - DB persistence across Next.js server restart & clean test-data teardown.

### Workstream 5 — Auth & Rate Limiting Architecture Design & Release Documentation
- Deliver `docs/customer_identity_and_rate_limiting_design.md` (architecture only; preserves existing stack, no universal operator or static credentials).
- Deliver `docs/milestone_c_release_hardening_report.md` and update `docs/full_system_remediation_plan.md` with observed verification evidence and a truthful Section 10 verdict.

---

## 3. Strict Safety & Invariants

- Never access `.env` remote Supabase DB, run production migrations, deploy, or push to GitHub.
- Never print secrets, passwords, or connection strings.
- Never report unexecuted or skipped checks as passing.

# JALNETRA — Milestone C Release Hardening, Runtime Corrections & Browser E2E Report

**Date:** 2026-12-01  
**Verdict:** **READY FOR EXTENDED STAGING VALIDATION**  
**Scope:** Municipal Prisma runtime repairs, fail-closed persistence enforcement, reproducible PowerShell staging database workflow, repo-wide ESLint error clearance, real-browser Playwright E2E verification (Journeys A–I), and customer identity & distributed rate-limiting architecture specification.

---

## 1. Executive Summary

Milestone C closed the remaining engineering, runtime consistency, linting, and real-browser verification gaps identified after Milestone B while keeping `.env`, production databases, and remote deployments completely untouched:

1. **Municipal Prisma Runtime Fixes:** Aligned municipal services and seeders (`lib/services/twinRiskService.ts`, `lib/services/tidalHydroService.ts`, `lib/repositories/municipalSeed.ts`, `app/api/v1/admin/seed/route.ts`, `prisma/seed.ts`) strictly to the generated snake_case Prisma Client delegates (`wards`, `catchment_sites`, `intervention_options`, `sensor_nodes`, `hooghly_tide_records`, `incident_alerts`, `model_records`) and PostGIS spatial geometries (`ST_GeomFromText`).
2. **Fail-Closed Municipal Persistence:** Eliminated silent fake-success persistence fallbacks on `POST /api/v1/admin/seed`, `POST /api/v1/alerts`, `POST /api/v1/sensors/observations`, and `app/api/v1/scenarios/route.ts` L1 cache hits. When PostgreSQL is unavailable, mutation routes fail closed with HTTP `503` and `{ persisted: false, code: "PERSISTENCE_UNAVAILABLE" }`.
3. **Reproducible Isolated Staging DB Workflow:** Added `scripts/staging-db.ps1` (`-Action up | migrate | seed | status | down | all`) managing an isolated Docker PostGIS container (`jalnetra_staging_pg`) on `127.0.0.1:5433` (`jalnetra_staging`) without modifying `.env` or unrelated port `5432` containers.
4. **Repository-Wide ESLint Clearance:** Cleared all **82** repository-wide ESLint errors (`0` errors across `npm run lint` and `0` errors / `0` warnings across `npm run lint:building-society`) and reduced repo-wide warnings from **149** to **112** without weakening `eslint.config.mjs`, disabling folders, or suppressing rules.
5. **Real-Browser Playwright E2E Coverage:** Installed `@playwright/test` (`1.65.1`), configured `playwright.config.ts`, and verified `tests/e2e/building_society_journey.spec.ts` (**1 passed / 1 total, 41.7s**) in headless Chrome against `next start` + isolated PostgreSQL/PostGIS across Journeys A–I including Next.js process restart persistence and test-only row cleanup.
6. **Customer Identity & Rate-Limiting Design:** Produced [docs/customer_identity_and_rate_limiting_design.md](./customer_identity_and_rate_limiting_design.md) specifying database-backed customer identities, invitations, OIDC, session revocation, audit logging, and distributed rate limiting without modifying product auth scope prematurely.

---

## 2. Files Added & Updated in Milestone C

### Municipal Runtime & Seed Hardening
- [lib/repositories/municipalSeed.ts](../lib/repositories/municipalSeed.ts) — Shared typed seeder (`seedMunicipalBaseline`) using generated snake_case Prisma delegates + parameterized PostGIS `geom` updates + cache invalidation (`clearCatchmentSitesCache`, `clearInterventionsCache`).
- [app/api/v1/admin/seed/route.ts](../app/api/v1/admin/seed/route.ts) — Delegates to `seedMunicipalBaseline`; fails closed with HTTP `503 PERSISTENCE_UNAVAILABLE` (`persisted: false`) when DB is offline.
- [prisma/seed.ts](../prisma/seed.ts) — Refactored CLI seed entry point to invoke `seedMunicipalBaseline`; fails with non-zero exit code if PostgreSQL is offline.
- [lib/services/twinRiskService.ts](../lib/services/twinRiskService.ts) — Typed `prisma.wards.findFirst` with UUID validation and explicit `operationalMode` / `dataSource`.
- [app/api/v1/twin/cells/[id]/route.ts](../app/api/v1/twin/cells/[id]/route.ts) — Emits `operationalMode` and `dataSource` tags cleanly.
- [lib/services/tidalHydroService.ts](../lib/services/tidalHydroService.ts) — Typed `prisma.hooghly_tide_records.findFirst` + provenance/mode reporting.
- [lib/services/alertTriageService.ts](../lib/services/alertTriageService.ts) & [app/api/v1/alerts/route.ts](../app/api/v1/alerts/route.ts) — Enforces PostgreSQL persistence for `acknowledgeIncident` and returns `503 PERSISTENCE_UNAVAILABLE` (`persisted: false`) when offline.
- [lib/services/telemetryService.ts](../lib/services/telemetryService.ts) & [app/api/v1/sensors/observations/route.ts](../app/api/v1/sensors/observations/route.ts) — Awaits PostgreSQL persistence synchronously, distinguishes `SAVED_TO_POSTGRESQL` vs `SENSOR_NODE_NOT_REGISTERED`, and fails closed with `503` when DB is offline.
- [app/api/v1/scenarios/route.ts](../app/api/v1/scenarios/route.ts) — Reports truthful `persisted: cachePersisted` on L1 cache responses and removes `any` casts.

### Staging Infrastructure, Build & Lint Cleanup
- [scripts/staging-db.ps1](../scripts/staging-db.ps1) — Reproducible isolated PostGIS container manager (`jalnetra_staging_pg` on `127.0.0.1:5433`, URL stored in gitignored `scratch/.staging_db_url`).
- [package.json](../package.json) & [.gitignore](../.gitignore) — Added `@playwright/test`, `eslint`, `eslint-config-next`, `@tailwindcss/postcss`, `tailwindcss` v4 devDependencies, `"test:e2e:browser": "playwright test"`, and ignored `/playwright-report/` & `/test-results/`.
- ESLint & strict TypeScript cleanup across `lib/domain/*`, `lib/repositories/*`, `lib/services/*`, `lib/db.ts`, `app/login/page.tsx`, `app/page.tsx`, `app/api/v1/models/surrogate/route.ts`, `app/api/v1/water-balance/route.ts`, `components/navigation/*`, `components/sections/*`, `components/cockpit/MissionControlCockpit.tsx`, `components/3d/*`, `ml/training/generate_dataset.mjs`, and `tests/*.mjs`.

### Browser E2E, Municipal Tests & Architecture Docs
- [playwright.config.ts](../playwright.config.ts)
- [tests/e2e/building_society_journey.spec.ts](../tests/e2e/building_society_journey.spec.ts)
- [tests/municipal_prisma_persistence_tests.mjs](../tests/municipal_prisma_persistence_tests.mjs) (registered as suite 22 in [scripts/run-tests.mjs](../scripts/run-tests.mjs))
- [docs/customer_identity_and_rate_limiting_design.md](./customer_identity_and_rate_limiting_design.md)
- [docs/milestone_c_release_hardening_plan.md](./milestone_c_release_hardening_plan.md)
- [docs/full_system_remediation_plan.md](./full_system_remediation_plan.md)

---

## 3. Final Verification Results (Executed Post-Final-Edit Against Staging DB)

All checks ran sequentially after the final code edit against the isolated staging PostgreSQL 15 + PostGIS 3.4.3 container (`jalnetra_staging_pg` on `127.0.0.1:5433`, 8/8 migrations + 3 GiST spatial indexes verified):

| Check | Command | Observed Result |
|---|---|---|
| Prisma schema validation | `npx prisma validate` | **PASS** (`schema.prisma` valid) |
| Prisma client generation | `npx prisma generate` | **PASS** (`v7.10.0` generated cleanly) |
| TypeScript typecheck | `npx tsc --noEmit` | **PASS** (`0` errors) |
| Building & Society lint | `npm run lint:building-society` | **PASS** (`0` errors, `0` warnings) |
| Full repository ESLint | `npm run lint` | **PASS** (`0` errors, `112` warnings — down from `82` errors / `149` warnings) |
| Production build | `npm run build` | **PASS** (Turbopack compile + TypeScript + all static/dynamic routes) |
| Unified automated suite | `npm test` (`npm run test:all`) | **PASS** (**22/22 suites, 305/305 tests passed, 0 failures, 0 skipped**) |
| Real-browser Playwright E2E | `npm run test:e2e:browser` | **PASS** (**1 passed, 0 failed**, 41.7s, Journeys A–I + restart persistence + test cleanup) |
| Staging cleanup | `powershell ... -Action down` | **PASS** (`jalnetra_staging_pg` removed; `.env` untouched) |

### Browser E2E Coverage Matrix (`tests/e2e/building_society_journey.spec.ts`)
- **Journey A:** Verified unauthenticated `401` on `/api/v1/buildings` & `/api/v1/organizations`, `/login` authentication as Tenant A, navigation to `Buildings`.
- **Journey B:** Registered new Housing Society (`OWNER_ADMIN` assigned atomically), added 2 buildings (`100,000 L` + `60,000 L`) and 1 shared sump (`150,000 L`), verified deduplicated total storage **`310,000 L`**.
- **Journey C:** Completed Building Assessment form, verified `SAVED TO POSTGRESQL` persistence badge, separated Potential/Estimated metrics, and `.json` snapshot download event.
- **Journey D:** Recorded Municipal (`15,000 L`), Tanker (`12,000 L`, `₹1,800`), and Rainwater Reuse (`6,000 L`) ledger entries, plus negative ledger correction (`-2,000 L`).
- **Journey E:** Executed live Storage & Demand Optimization scenario evaluation.
- **Journey F:** Created Maintenance Work Order, transitioned `OPEN -> IN_PROGRESS -> COMPLETED`.
- **Journey G:** Evaluated Performance Rating snapshot cleanly with evidence-gated `NOT_RATED` / `UNDER_REVIEW` status (no fabricated stars).
- **Journey H:** Signed into an isolated second browser context as Tenant B; confirmed Tenant A's organization was absent in UI and `GET /api/v1/organizations/{orgAId}/dashboard` returned HTTP `403`.
- **Journey I:** Terminated the Next.js server process, booted a fresh Next.js instance connected to the same staging DB, reloaded Tenant A's browser session, verified persisted society, `310,000 L` storage, `-2,000 L` ledger correction, and `COMPLETED` work order, then removed strictly test-created records.

---

## 4. Remaining Limitations & Public Launch Gates

1. **Customer Identity & Self-Service Accounts (`F-01` final phase):** Public customer registration, email verification, organization invitation tokens, revocable `user_sessions`, and password reset are **not yet implemented** (specified in [customer_identity_and_rate_limiting_design.md](./customer_identity_and_rate_limiting_design.md)). Current authentication uses provisioned operator credentials (`JALNETRA_OPERATOR_CREDENTIALS_JSON`).
2. **Distributed Multi-Instance Rate Limiting:** `lib/security/rateLimit.ts` remains single-instance in-memory `Map`-backed (`proxy.ts`). Multi-replica / serverless production deployments require implementing the Redis/PostgreSQL limiter architecture from Section 4 of the design specification.
3. **Production Deployment Environment:** Verification was performed on local isolated PostgreSQL/PostGIS (`jalnetra_staging_pg`) and local `next start` builds; production cloud database provisioning, telemetry ingest credentials, and live hardware sensor feeds remain outside staging verification scope.

---

## 5. Final Release Verdict

**Verdict: READY FOR EXTENDED STAGING VALIDATION**

JALNETRA passes all schema, build, TypeScript, lint (`0` errors), backend/domain/security (`305/305` tests, `0` skipped), municipal spatial/fail-closed persistence, and real-browser end-to-end persistence gates for controlled pilot demonstrations and extended staging validation. General public multi-tenant launch remains gated on implementing database-backed customer identities and distributed rate limiting per [customer_identity_and_rate_limiting_design.md](./customer_identity_and_rate_limiting_design.md).

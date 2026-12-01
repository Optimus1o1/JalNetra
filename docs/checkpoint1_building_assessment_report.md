# JALNETRA Checkpoint 1 — Building Assessment & Database Foundation Report

**Date:** 2026-11-29  
**Checkpoint Scope:** P0 — Database Foundation, Org/Building RBAC, Building Registration, Rainwater Harvesting Assessment, Storage Adequacy, Baseline vs. Proposed Comparison, Scenario Hashing, Building Assessment UI & Downloadable Report.  
**Status:** Complete & Verified (Offline PostgreSQL caveat documented explicitly below).

---

## 1. Implementation Details & Reused Modules

### Existing Hydrological & Trust Engines Reused (Zero Duplication)
- **`lib/domain/rainwaterEngine.ts` (`calculateHarvestableVolume`)**: Executes core rooftop harvest yield ($V = P \times A \times C \times \eta$) after adapting building specifications via `buildingToCatchmentSite`.
- **`lib/domain/storageBalance.ts` (`computeStorageMassBalance`)**: Enforces tank mass-balance invariants ($0 \le S \le C$) and zero-residual conservation across single-event and 12-month series simulations.
- **`lib/domain/demandMatcher.ts` (`matchNonPotableDemand`)**: Allocates harvested reuse across building non-potable profiles (`RESIDENTIAL_DEMAND_PROFILE`, `HOSPITAL_CAMPUS_PROFILE`, `EDUCATIONAL_CAMPUS_PROFILE`, `MUNICIPAL_OFFICE_PROFILE`, `INDUSTRIAL_DEMAND_PROFILE`, `DEFAULT_INSTITUTIONAL_PROFILE`).
- **`lib/domain/rechargeSuitability.ts` (`assessRechargeSuitability`)**: Evaluates subsurface infiltration suitability and daily safe recharge caps.
- **`lib/domain/waterCircularityScore.ts` (`calculateWaterCircularityScore`)**: Computes baseline vs. proposed circularity indices (`SIMULATED`).
- **`lib/domain/scientificValidation.ts` (`DataQualityState`, `ModelApplicabilityState`)**: Reused directly so **Data Quality** remains strictly separated from **Data Provenance**.
- **`lib/security/auth.ts` & `lib/security/auditLog.ts`**: Existing HMAC-SHA256 `jalnetra_session` authentication and audit buffer extended without breaking existing operator login.

### Mandatory Architectural Adjustments Applied
1. **Estimated vs. Actual Separation**: Results strictly separate `grossRainfallL`, `potentialHarvestL` (before collection/filter loss), `estimatedCaptureL` (modeled capture), `actualMeasuredCaptureL` (`null` unless metered data provided), `estimatedReuseL`, `actualMeasuredReuseL`, and `potentialOverflowL`. `actualCollectionEfficiencyPct` is `null` unless actual capture measurements exist.
2. **Separated Provenance vs. Quality**: `DataProvenanceClass` (`MEASURED | USER_PROVIDED | SIMULATED | PREDICTED | ASSUMED | DEMONSTRATION`) is tracked independently from `DataQualityState` (`VALID | ESTIMATED | MISSING | STALE | OUTLIER | INVALID | INSUFFICIENT_EVIDENCE`).
3. **Time-Series Caveat**: 12-month carryover balance sets `storageSizingBasis = "MONTHLY_WATER_BALANCE"` and reconciles monthly sums to annual totals with $0$ rounding residual; single-event inputs set `storageSizingBasis = "ESTIMATED_SINGLE_EVENT"` and surface an explicit sizing estimate warning.
4. **Org/Tenant Security**: `lib/security/orgAuth.ts` verifies authenticated sessions, enforces organization-level roles (`OWNER_ADMIN > FACILITY_MANAGER > MAINTENANCE_OPERATOR > VIEWER`) for org-bound buildings and `ownerActorId` isolation for standalone buildings, preventing cross-organization leakage.
5. **No Silent Fallback Persistence**: `lib/repositories/buildingRepository.ts` throws `PersistenceUnavailableError` (mapped to HTTP `503 PERSISTENCE_UNAVAILABLE`) when PostgreSQL is offline rather than pretending customer data was saved in memory.

---

## 2. Files Added & Modified

### Documentation & Database
- Updated: `docs/building_society_implementation_plan.md` (added all 8 mandatory adjustments)
- Updated: `prisma/schema.prisma` (added 7 foundation models: `organizations`, `organization_memberships`, `buildings`, `building_assessments`, `water_assets`, `water_ledger_entries`, `maintenance_tasks`)
- Created: `prisma/migrations/migration_lock.toml`
- Created: `prisma/migrations/20261129_add_building_society_foundation/migration.sql`
- Created: `docs/checkpoint1_building_assessment_report.md`

### Domain, Security & Repositories
- Updated: `lib/domain/types.ts` (added `ExtendedProvenanceType`)
- Updated: `lib/security/auditLog.ts` (added building & organization audit event types)
- Created: `lib/security/orgAuth.ts` (session extraction, org role hierarchy, building/org authorization checks)
- Created: `lib/security/buildingApiError.ts` (shared API error-to-HTTP mapper)
- Created: `lib/domain/buildingTypes.ts` (9 building categories, 6 roof material defaults, Tower A `DEMO` template)
- Created: `lib/domain/buildingAssessmentValidation.ts` (Zod schemas & physical bounds validator)
- Created: `lib/domain/buildingAssessment.ts` (`assessBuildingRainwater`, `computeBuildingAssessmentHash`, FIPS 180-4 `sha256Hex`)
- Created: `lib/repositories/buildingRepository.ts` (PostgreSQL CRUD + immutable assessment persistence + explicit `503` guard)
- Updated: `lib/repositories/index.ts`

### REST API Route Handlers
- Created: `app/api/v1/buildings/route.ts` (`GET`, `POST`)
- Created: `app/api/v1/buildings/[id]/route.ts` (`GET`, `PATCH`)
- Created: `app/api/v1/buildings/[id]/assessments/route.ts` (`GET`, `POST`)

### User Interface & Navigation
- Updated: `components/navigation/GlassNav.tsx` (responsive `#buildings` entry added cleanly to 11-tab bar & mobile drawer)
- Updated: `app/page.tsx` (hash route `"buildings"` + lazy-loaded `BuildingIntelligenceSection`)
- Created: `components/buildings/BuildingIntelligenceSection.tsx` (4 sub-tabs, session/persistence banner, saved history, Tower A Demo preview)
- Created: `components/buildings/BuildingAssessmentForm.tsx` (Mandatory vs. Optional inputs, editable `ASSUMED` defaults, missing storage toggle)
- Created: `components/buildings/BuildingProfileCard.tsx`
- Created: `components/buildings/BuildingStoragePanel.tsx` (tank retention bar, mass-balance visualization, closure delta)
- Created: `components/buildings/BuildingRecommendations.tsx`
- Created: `components/buildings/BuildingAssessmentResults.tsx` (KPIs, measured vs. estimated strip, 12-month SVG chart, baseline vs. proposed card)
- Created: `components/buildings/BuildingRainwaterReport.tsx` (downloadable `.html`, printable PDF view, `.json` snapshot)

### Tests
- Created: `tests/checkpoint1_building_domain_tests.mjs`
- Created: `tests/checkpoint1_building_api_tests.mjs`

---

## 3. Verification Results (Run After Final Edit)

| Check | Result | Details |
|---|---|---|
| `npx prisma validate` & `npx prisma generate` | **PASS** (exit 0) | Schema valid; Prisma Client v7.10.0 generated |
| `node tests/checkpoint1_building_domain_tests.mjs` | **PASS** (exit 0) | **13 passed, 0 failed** (unit conversion, bounds, zero rain/area, missing rain rejection, $0 \le S \le C$, overflow, mass-balance closure $\Delta < 10^{-4}$, estimated vs. actual capture separation, 12-month series carryover, SHA-256 parity with `node:crypto`, org/cross-org RBAC, explicit `503` no-fallback) |
| `node tests/checkpoint1_building_api_tests.mjs` (vs. `next start -p 3000`) | **PASS** (exit 0) | **2 passed, 0 failed, 1 skipped** (`401` across all 6 routes, `400` validation/bad JSON; live PostgreSQL CRUD skipped because DB unreachable after verifying explicit `503 PERSISTENCE_UNAVAILABLE`) |
| `node tests/security_tests.mjs` | **PASS** (exit 0) | **13 passed, 0 failed** |
| `npm run test:all` (vs. `next start -p 3000`) | **PASS** (exit 0) | 11 existing suites: **234 total — 224 passed, 0 failed, 10 skipped** (identical to baseline; zero regressions) |
| `npx tsc --noEmit` | **PASS** (exit 0) | Clean strict TypeScript compilation |
| `npx eslint` on all new Checkpoint 1 files | **PASS** (exit 0) | **0 errors, 0 warnings** |
| `npm run build` | **PASS** (exit 0) | 29 routes compiled cleanly in Turbopack |

---

## 4. Performance Observations & Known Limitations

- **Zero Infrastructure Added**: All calculations execute deterministically in-process in single-digit milliseconds using existing `lib/domain/` engines; no Redis/Kafka/workers added.
- **Database Unreachable in Offline Environment**: Supabase DNS (`db.mmnwbougzgmcootdggqv.supabase.co`) fails with `ENOTFOUND` and local Postgres is not running on port 5432. Therefore:
  - Migration SQL has been authored and validated via Prisma CLI (`prisma validate`), but **not applied** to any database.
  - End-to-end PostgreSQL roundtrip persistence for `/api/v1/buildings` could not execute against live DB and was honestly skipped after asserting `503 PERSISTENCE_UNAVAILABLE`.
- **Checkpoints 2–6 Pending Approval**: Society Dashboard (`Checkpoint 2`), Water & Tanker Ledger (`Checkpoint 3`), Time-Dependent Storage Optimizer (`Checkpoint 4`), Maintenance Management (`Checkpoint 5`), and Provisional Rating Engine & Society Reports (`Checkpoint 6`) remain gated for subsequent checkpoints.

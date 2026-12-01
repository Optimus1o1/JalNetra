# JALNETRA Checkpoint 6 — Provisional Building & Society Water Performance Rating Implementation Report

**Verdict:** **PASS WITH LIMITATIONS** (Code-Level Verified — Database Persistence Offline in Sandbox)  
**Date:** 2026-11-30  
**Scope:** Transparent, Evidence-Gated **Provisional JALNETRA Water Performance Rating** (Checkpoint 6 of 6 — Final Checkpoint in Roadmap)  
**Plan Reference:** [checkpoint6_rating_implementation_plan.md](file:///C:/Users/ANIKET/OneDrive/Documents/JalNetra/docs/checkpoint6_rating_implementation_plan.md)

---

## 1. Scoring Methodology & Dimension Weights

Implemented cleanly in a versioned methodology registry (`RATING_METHODOLOGY_REGISTRY["PROVISIONAL-PILOT-v1.0.0"]` in `lib/domain/ratingMethodology.ts`, calc version `1.0.0-cp6`):

| Dimension | Weight | Underlying Engine Reused | Metric Basis |
|---|---:|---|---|
| 1. Rainwater Capture Effectiveness | **25%** | `captureOptimizer.ts` + `rainwaterEngine.ts` | Eligible recorded `RAINWATER_CAPTURE` / period `harvestablePotentialL` × 100 |
| 2. Rainwater Reuse & Demand Offset | **25%** | `waterDemandOffset.ts` | Eligible non-potable `RAINWATER_REUSE` (HVAC quality-gated) / recorded consumption × 100 (`<= 100%`) |
| 3. Storage & Water-Balance Performance | **20%** | `storageOptimizer.ts` + `waterAccountingBalance.ts` | Observed storage telemetry utilization + overflow suppression + mass-balance discrepancy vs observed gauge |
| 4. Infrastructure Condition | **20%** | `maintenanceIntelligence.ts` (`deduplicateMaintenanceAssets`) | Inspected physical condition (`EXCELLENT=100, GOOD=85, FAIR=65, POOR=35, CRITICAL=10`) weighted by operational availability |
| 5. Maintenance Reliability | **10%** | `maintenanceIntelligence.ts` (schedules, inspections, work orders) | Active preventive schedule adherence + completed work-order ratio + absence of repeat recorded faults |
| **Total** | **100%** | — | Intermediate float precision preserved; rounded strictly at final 0–100 output |

---

## 2. Provisional Rating Bands & Branding

- **Bands (Pilot Decision-Support Only):**
  - `0–19`: 1 Star (`1 Star — Initial / Critical Operational Gap`)
  - `20–39`: 2 Stars (`2 Stars — Developing Operational Performance`)
  - `40–59`: 3 Stars (`3 Stars — Moderate Provisional Performance`)
  - `60–79`: 4 Stars (`4 Stars — Strong Operational Performance`)
  - `80–100`: 5 Stars (`5 Stars — High Verified Circularity Performance`)
- **Mandatory Branding & Disclaimer:** Every output displays **`PROVISIONAL JALNETRA PERFORMANCE ASSESSMENT`** and states explicitly that it is a non-statutory decision-support assessment — never government certification, regulatory compliance, or an independent engineering audit. Demo evaluations carry **`DEMO — NOT A CUSTOMER RATING`** and cannot be persisted as customer snapshots.

---

## 3. Evidence Eligibility, Missing-Data Handling & `NOT_RATED` Gate

- **Eligible Operational Provenance (`ratingEvidence.ts`):** Only `MEASURED`, `RECORDED`, and valid ledger `USER_PROVIDED` records count toward operational customer ratings (`DEMONSTRATION` is gated strictly behind `isDemo: true && allowDemoEvidence: true`).
- **Excluded Provenance:** `SIMULATED`, `PREDICTED`, `ESTIMATED`, `ASSUMED`, and `MISSING DATA` are never counted as verified performance points.
- **Minimum Pilot Evidence Requirements (`ratingStatus` determination):**
  1. Minimum **3 of 5** dimensions must hold eligible operational evidence.
  2. At least **one active hydrological flow dimension** (Capture Effectiveness OR Reuse & Demand Offset) must hold verified recorded evidence — hardware/tanks alone never earn operational stars.
  3. Overall eligible evidence coverage must be **$\ge 50\%$**.
  4. Failing (1)–(3) yields **`NOT_RATED`** (`overallScore = null`, `starRating = null`), distinguishing insufficient evidence from a low operational score.
  5. Unassessed dimensions under `RATED` contribute `0` points without silent weight redistribution/inflation.
  6. Conflicting reporting periods or unexplained balance discrepancies (`> 25%`) trigger **`UNDER_REVIEW`**.

---

## 4. Building vs. Society Aggregation & Shared Asset Rules

- **Building Scope:** Evaluates strictly the building's own catchments, building-scoped ledger entries, building storage capacity, and building maintenance history (`ORGANIZATION_SHARED` cisterns and shared ledger entries excluded without explicit attribution rules).
- **Society / Organization Scope:** Deduplicates buildings and shared assets (`ORGANIZATION_SHARED` counted strictly once). Aggregates compatible numerators and denominators at society scale (total recorded capture / total harvestable potential; total recorded reuse / total recorded consumption) rather than naive arithmetic averaging of building star scores, documenting why the society rating differs in `societyVsBuildingAverageNote`.

---

## 5. Schema, API Endpoints & UI Implementation

- **Database Schema (`performance_ratings`):** Added to `prisma/schema.prisma` + `prisma/migrations/20261130_checkpoint6_performance_ratings/migration.sql` storing immutable versioned snapshots (`overall_score`, `star_rating`, `rating_status`, `dimension_scores`, `evidence_coverage`, `methodology_version`, `calculation_version`, `input_hash`, `provenance_summary`, `exclusion_reasons`, `limitations`, `result_snapshot`). Added `"PERFORMANCE_RATING_EVALUATED"` to `lib/security/auditLog.ts`.
- **Repository (`lib/repositories/performanceRatingRepository.ts`):** Re-exported from `lib/repositories/index.ts`; uses bounded SQL queries (`LIMIT 250`/`1000`), enforces org/building tenant isolation, restricts persisted recalculations to `OWNER_ADMIN` / `FACILITY_MANAGER`, keeps `VIEWER` read-only, and throws explicit `503 PERSISTENCE_UNAVAILABLE` offline.
- **API Routes:**
  - `GET /api/v1/buildings/[id]/performance-rating`
  - `POST /api/v1/buildings/[id]/performance-rating/evaluate`
  - `GET /api/v1/organizations/[id]/performance-rating`
  - `POST /api/v1/organizations/[id]/performance-rating/evaluate`
  - `GET /api/v1/performance-ratings/[id]`
- **UI (`components/performance-rating/`):** `PerformanceRatingDashboard.tsx`, `RatingSummaryCard.tsx`, `RatingDimensionBreakdown.tsx`, `RatingEvidencePanel.tsx`, `RatingHistoryPanel.tsx`, and `RatingMethodologyPanel.tsx` wired into the new `"rating"` (`Performance Rating`) tab of `components/buildings/BuildingIntelligenceSection.tsx`.

---

## 6. Verification Results (Observed After Final Edit)

| Check / Suite | Observed Outcome | Details |
|---|---|---|
| `npx prisma validate` | **PASS** (exit `0`) | Schema valid |
| `npx prisma generate` | **PASS** (exit `0`) | Prisma Client `v7.10.0` generated |
| `npx tsc --noEmit` | **PASS** (exit `0`) | Zero TypeScript diagnostics |
| `npx eslint` (all 21 new/modified Checkpoint 6 files incl. tests) | **PASS** (exit `0`) | 0 errors, 0 warnings |
| `npm run build` | **PASS** (exit `0`) | Next.js `16.3.5` Turbopack production build; all 5 new routes compiled |
| `node --test tests/checkpoint6_rating_tests.mjs` | **4 PASS, 0 FAIL, 1 SKIPPED** | Methodology/bands, exact 5-dim weighted math (`76 / 4★`), hash reproducibility, `NOT_RATED`, `SIMULATED` exclusion, shared-asset dedup, `401`/`400`/`503` verified; live DB skipped |
| `tests/checkpoint5_maintenance_tests.mjs` | **5 PASS, 0 FAIL, 1 SKIPPED** | Regression passed |
| `tests/checkpoint4_storage_optimization_tests.mjs` | **5 PASS, 0 FAIL, 1 SKIPPED** | Regression passed |
| `tests/checkpoint3_water_domain_tests.mjs` | **8 PASS, 0 FAIL** | Regression passed |
| `tests/checkpoint3_water_api_tests.mjs` | **2 PASS, 0 FAIL, 1 SKIPPED** | Regression passed |
| `tests/checkpoint2_society_domain_tests.mjs` | **8 PASS, 0 FAIL** | Regression passed |
| `tests/checkpoint2_society_api_tests.mjs` | **2 PASS, 0 FAIL, 1 SKIPPED** | Regression passed |
| `tests/checkpoint1_building_domain_tests.mjs` | **13 PASS, 0 FAIL** | Regression passed |
| `tests/checkpoint1_building_api_tests.mjs` | **2 PASS, 0 FAIL, 1 SKIPPED** | Regression passed |
| `node tests/security_tests.mjs` | **13 PASS, 0 FAIL** | Security checks passed |
| `npm test` (`npm run test:all`, 11 suites) | **209 PASS, 0 FAIL, 10 SKIPPED** | Full system regression passed; all 10 skips are direct PostgreSQL TCP checks while DB is offline |

---

## 7. Known Limitations & Database Verification Status

1. **PostgreSQL Offline in Sandbox:** Supabase and local port `5432` remain unreachable in this environment; all 6 Checkpoint migrations (`20261129_*` through `20261130_*`) await `npx prisma migrate deploy` against the live database, and live PostgreSQL CRUD snapshot persistence tests remain skipped until DB connectivity is restored.
2. **Pilot Weighting Disclaimer:** Weightings (`25/25/20/20/10`) and star bands (`0-19`..`80-100`) are provisional pilot parameters requiring post-deployment empirical calibration against real society telemetry datasets before any regulatory benchmarking.

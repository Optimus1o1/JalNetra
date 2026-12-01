# JALNETRA Checkpoint 6 — Building & Society Water Performance Rating Engine Implementation Plan

**Status:** Executing under `/gravitas` protocol  
**Module:** JALNETRA Building & Society Intelligence (Checkpoint 6 of 6 — Final Major Checkpoint)  
**Scope Boundary:** Transparent, deterministic **Provisional 1–5 Star JALNETRA Water Performance Rating** across 5 weighted dimensions, strict `MEASURED`/`RECORDED` evidence eligibility gating (`NOT_RATED` when evidence is insufficient), Building vs Society numerator/denominator aggregation (with shared-asset single counting), versioned methodology configuration, immutable `performance_ratings` snapshots with deterministic SHA-256 `inputHash`, 5 RBAC API endpoints, and the Building & Society Performance Rating Dashboard UI.  
**Explicit Out-of-Scope:** Statutory compliance/government certification claims, ML/AI score adjustments, citywide percentile benchmarks without validated comparative cohorts, pushing to GitHub, production deployment.

---

## 1. Existing Metrics Audited & Reused

| Dimension / Layer | Reused Domain Module & Function | Checkpoint 6 Role |
|---|---|---|
| Capture Effectiveness (25%) | `lib/domain/captureOptimizer.ts` (`evaluateRainwaterCapture`) & `rainwaterEngine.ts` | Evaluates recorded `RAINWATER_CAPTURE` against `harvestablePotentialL` over compatible period & boundary |
| Reuse & Demand Offset (25%) | `lib/domain/waterDemandOffset.ts` (`calculateRainwaterDemandOffset`) | Uses recorded reuse (`MEASURED`/`RECORDED`) over recorded total consumption capped at 100%, excluding estimated/simulated proxies |
| Storage & Water-Balance (20%) | `lib/domain/storageOptimizer.ts` (`buildStorageCapacitySummary`), `waterAccountingBalance.ts` (`calculateWaterAccountingBalance`) | Evaluates observed storage utilization, overflow pressure, and mass-balance consistency with closing/flow observations |
| Infrastructure Condition (20%) | `lib/domain/maintenanceIntelligence.ts` (`buildMaintenanceIntelligenceSummary`, `deduplicateMaintenanceAssets`) | Scores inspected physical condition (`EXCELLENT..CRITICAL`) weighted by operational availability, ignoring age-only assumptions and `UNKNOWN` assets |
| Maintenance Reliability (10%) | `lib/domain/maintenanceIntelligence.ts` (`schedules`, `workOrders`, `inspections`, `repeatedlyFailingAssets`) | Evaluates preventive schedule adherence, completion ratio, inspection coverage, and absence of repeat faults |
| Tenant & Auth Infrastructure | `lib/security/orgAuth.ts`, `buildingApiError.ts`, `auditLog.ts` | Enforces `401`, `403` tenant isolation, `OWNER_ADMIN`/`FACILITY_MANAGER`-only persisted recalculation, `VIEWER` read-only access, and `503 PERSISTENCE_UNAVAILABLE` offline behavior |

---

## 2. Provisional Methodology & Weights (`PROVISIONAL-PILOT-v1.0.0`)

| Dimension | Weight | Rationale |
|---|---:|---|
| 1. Rainwater Capture Effectiveness | 25% | Upstream hydraulic capture efficiency determines how much incident roof rainfall enters controlled storage rather than stormwater drains |
| 2. Rainwater Reuse & Demand Offset | 25% | Circular water impact requires collected water to actually displace potable/tanker demand on site |
| 3. Storage & Water-Balance Performance | 20% | Captures tank retention, overflow minimization, and observed mass-balance integrity |
| 4. Infrastructure Condition | 20% | Verifies physical system integrity and operational availability across inspections |
| 5. Maintenance Reliability | 10% | Tracks preventive schedule discipline and work-order completion sustaining long-term performance |
| **Total** | **100%** | Pilot weighting stored in versioned `RATING_METHODOLOGY_REGISTRY` (`lib/domain/ratingMethodology.ts`) |

- **Rating Bands (Pilot Non-Regulatory):** `0–19` (1 Star), `20–39` (2 Stars), `40–59` (3 Stars), `60–79` (4 Stars), `80–100` (5 Stars).
- **Eligibility & `NOT_RATED` Rules:**
  - Only `MEASURED` and suitable `RECORDED` (including verified metered/invoice `USER_PROVIDED`) values count toward operational points. `SIMULATED`, `PREDICTED`, `ASSUMED`, `ESTIMATED`, `DEMONSTRATION`, and `MISSING DATA` are excluded from actual customer rating calculations.
  - Minimum pilot thresholds for `RATED`: (a) `>= 3` of `5` dimensions eligible, (b) at least one active hydrological flow dimension (Capture Effectiveness OR Reuse & Demand Offset) eligible, and (c) `evidenceCoveragePct >= 50%`.
  - If criteria fail -> `ratingStatus = "NOT_RATED"`, `overallScore = null`, `starRating = null`.
  - When eligible (`RATED`), missing non-mandatory dimensions do NOT silently redistribute weight to inflate scores (`overallScore` accumulates exact `score * weight / 100` points without boosting partial dimensions to 100%).
  - `UNDER_REVIEW` flagged when boundary/period mismatches or severe unexplained mass-balance errors (`> 25%`) occur.

---

## 3. Database Schema & Migration (`performance_ratings`)

Additive model in `prisma/schema.prisma` + `prisma/migrations/20261130_checkpoint6_performance_ratings/migration.sql`:
- `id`, `organization_id` (`ON DELETE RESTRICT`), `building_id` (`ON DELETE CASCADE`), `scope_type` (`BUILDING | ORGANIZATION`), `reporting_period_start`, `reporting_period_end`, `overall_score` (`Float?`), `star_rating` (`Int?`), `rating_status` (`RATED | NOT_RATED | UNDER_REVIEW`), `dimension_scores` (`Json`), `evidence_coverage` (`Json`), `methodology_version`, `calculation_version`, `input_hash`, `calculated_at`, `created_by`, `provenance_summary` (`Json`), `exclusion_reasons` (`Json`), `limitations` (`Json`), `result_snapshot` (`Json`).
- Never overwrites historical rows; every persisted evaluation creates a new snapshot row audited under `"PERFORMANCE_RATING_EVALUATED"`.

---

## 4. API & UI Delivery

- **Routes:**
  - `GET /api/v1/buildings/[id]/performance-rating`
  - `POST /api/v1/buildings/[id]/performance-rating/evaluate`
  - `GET /api/v1/organizations/[id]/performance-rating`
  - `POST /api/v1/organizations/[id]/performance-rating/evaluate`
  - `GET /api/v1/performance-ratings/[id]`
- **UI (`components/performance-rating/`):**
  - `PerformanceRatingDashboard.tsx`, `RatingSummaryCard.tsx`, `RatingDimensionBreakdown.tsx`, `RatingEvidencePanel.tsx`, `RatingHistoryPanel.tsx`, `RatingMethodologyPanel.tsx` integrated into the new `"rating"` tab of `BuildingIntelligenceSection.tsx`.
  - Permanent mandatory banners: `PROVISIONAL JALNETRA PERFORMANCE ASSESSMENT`, non-certification disclaimer, `NOT RATED — INSUFFICIENT VERIFIED OPERATIONAL EVIDENCE`, and `DEMO — NOT A CUSTOMER RATING`.

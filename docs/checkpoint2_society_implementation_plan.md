# JALNETRA — Checkpoint 2: Society Management & Multi-Building Intelligence Implementation Plan

**Phase:** Checkpoint 2 (P0 — Organization Management, Multi-Building Portfolio, Shared Infrastructure & Society Dashboard)  
**Prerequisite:** Checkpoint 1 (Building Assessment Foundation) — Code-level PASS (13/13 domain tests, 2/2 live API + explicit 503 offline check, 224 regression tests, `tsc` + `next build` clean).

---

## 1. Phase 0 Audit Findings

Inspecting the repository before editing established:
1. **Git State:** On branch `main` (latest commit `3cc89f8`). All Checkpoint 1 files and pre-existing `.agents/skills/gravitas/`, `skills-lock.json`, and one-pager PDF/PNG assets are intact in the working tree.
2. **Database Schema (`prisma/schema.prisma` & `20261129_add_building_society_foundation/migration.sql`):**
   - Already defines `organizations`, `organization_memberships`, `buildings`, `building_assessments`, `water_assets`, `water_ledger_entries`, and `maintenance_tasks`.
   - **Gaps identified by audit:**
     - `organizations` needs `postal_code`, `expected_building_count`, `total_units`, `property_management_info`, `description`, and duplicate-prevention uniqueness (`org_key` + normalized name/postal index).
     - `water_assets` needs explicit `ownership_scope` (`BUILDING` vs `ORGANIZATION_SHARED`), `current_level_l`, unique `(organization_id, name)` constraint on shared assets, and database `CHECK` constraints guaranteeing shared assets always belong solely to an organization (`building_id IS NULL AND is_shared_asset = true`) and building assets belong strictly to one building (`building_id IS NOT NULL AND is_shared_asset = false`).
     - Foreign keys on `water_assets`, `water_ledger_entries`, and `maintenance_tasks` toward `organizations` should use `ON DELETE RESTRICT` / `ON DELETE SET NULL` (instead of `CASCADE`) so deleting an organization cannot silently delete operational records.
3. **RBAC & Auth (`lib/security/orgAuth.ts`):**
   - `OWNER_ADMIN > FACILITY_MANAGER > MAINTENANCE_OPERATOR > VIEWER` rank checks, `authorizeOrgAction`, and `authorizeBuildingAccess` are already implemented and tested.
   - Missing: organization repository (`organizationRepository.ts`), atomic `createOrganization` transaction inserting `organizations` + creator's `OWNER_ADMIN` `organization_memberships`, membership listing/adding under `OWNER_ADMIN` control, and shared asset repository operations.
4. **UI & Charts:**
   - `BuildingIntelligenceSection.tsx` already reserves the `society` sub-tab (`Society Dashboard`).
   - `package.json` lists `recharts`, which is not present in `node_modules` on disk. Consistent with Checkpoint 1 and the zero-new-library constraint, Checkpoint 2 will use clean, responsive, accessible inline SVG / CSS charts matching JALNETRA's oceanic dark glassmorphism rather than adding new dependencies.

---

## 2. Planned Changes (Checkpoint 2 Only)

### 2.1 Database & Migration (`prisma/schema.prisma` + new migration SQL)
- Create `prisma/migrations/20261130_checkpoint2_society_and_shared_assets/migration.sql`:
  - Add organization metadata columns (`postal_code`, `expected_building_count`, `total_units`, `property_management_info`, `description`) and case-insensitive unique index on `(LOWER(name), COALESCE(postal_code, ''))`.
  - Add `water_assets.ownership_scope`, `water_assets.current_level_l`, unique shared-asset constraint per organization, and ownership/capacity `CHECK` constraints.
  - Replace `ON DELETE CASCADE` on `organization_id` FKs for `water_assets`, `water_ledger_entries`, `maintenance_tasks` with `ON DELETE RESTRICT` so organizations cannot silently cascade-delete operational histories.
- Run `npx prisma validate` and `npx prisma generate` locally. Never apply to production DB while DB is offline / without explicit authorization.

### 2.2 Pure Domain Logic (`lib/domain/societyAggregation.ts`, `lib/domain/societyTypes.ts`, `lib/domain/societyValidation.ts`)
- **Organization & Shared Asset Zod Schemas:** Validate 6 organization types (`HOUSING_SOCIETY`, `RESIDENTIAL_COMPLEX`, `INSTITUTIONAL_CAMPUS`, `COMMERCIAL_CAMPUS`, `INDUSTRIAL_FACILITY`, `GOVERNMENT_PROPERTY`), required fields (no invented details), and strict `WaterAsset` ownership invariants (`BUILDING` vs `ORGANIZATION_SHARED`, `0 <= currentLevelL <= capacityL`).
- **Deduplicated Society Aggregation (`aggregateSocietyWaterPortfolio`):**
  - Deduplicates buildings by unique `building.id` and assets by unique `asset.id`.
  - Computes `totalStorageCapacityL = sum(unique building declared tanks) + sum(unique BUILDING storage assets) + sum(unique ORGANIZATION_SHARED storage assets)`.
  - Enforces **period comparability**: separates `SINGLE_EVENT` assessments from `MONTHLY_SERIES` assessments and never adds incompatible periods together into an unqualified harvest/overflow KPI; flags `INCOMPATIBLE_ASSESSMENT_PERIODS` when buildings mix event vs. monthly series.
  - Separates `measured` values (`actualMeasuredCaptureL`, live tank levels where present) from `simulated` estimates (`estimatedCaptureL`, `potentialOverflowL`, `estimatedReuseL`), returning `null` ("DATA NOT AVAILABLE") instead of `0` when measurements are absent.
- **Compatible Building Comparison (`compareSocietyBuildings`):**
  - Compares 2+ buildings side-by-side (`roofAreaSqM`, harvesting potential, storage capacity, demand offset, infrastructure checklists) and explicitly raises a comparability warning if rainfall input modes (`SINGLE_EVENT` vs `MONTHLY_SERIES`), rainfall depths, or calculation versions differ.
- **Synthetic `DEMO` Preset:** Export an explicit `DEMO_GREEN_RESIDENCY_PORTFOLIO` preset (`Tower A`, `Tower B`, `Tower C`, `Clubhouse`, `Community Centre`, plus shared 100 kL tank, shared recharge pit, shared flow meter) badged `DEMONSTRATION` — completely isolated from customer DB queries.

### 2.3 Security & Repositories (`lib/repositories/organizationRepository.ts`, `lib/repositories/buildingRepository.ts`)
- **Atomic Organization Creation:** Uses PostgreSQL transaction (`BEGIN` -> `INSERT INTO organizations` -> `INSERT INTO organization_memberships (..., role = 'OWNER_ADMIN')` -> `COMMIT`). Rolls back cleanly on any failure — never allows an ownerless organization.
- **RBAC Enforcement Across Queries:**
  - `OWNER_ADMIN`: full org profile updates, member role listing/assignment, building & shared asset management, dashboard view.
  - `FACILITY_MANAGER`: register/edit buildings and shared assets, run assessments, view society dashboard.
  - `MAINTENANCE_OPERATOR`: view buildings, shared assets, and society dashboard; denied org administration or building creation.
  - `VIEWER`: read-only view of explicitly authorized org resources; denied writes and sensitive member admin actions.
- **Zero Silent Fallback:** Throws `PersistenceUnavailableError` (`503 PERSISTENCE_UNAVAILABLE`) whenever PostgreSQL is unreachable.
- **Query Efficiency:** Uses SQL aggregations (`GROUP BY` / `DISTINCT ON (building_id)` latest assessment join) and SQL `LIMIT`/`OFFSET` pagination on building lists so entire historical snapshots are never pulled into memory.

### 2.4 REST API Routes (`app/api/v1/organizations/**`)
- `GET /api/v1/organizations` & `POST /api/v1/organizations`
- `GET /api/v1/organizations/[id]` & `PATCH /api/v1/organizations/[id]`
- `GET /api/v1/organizations/[id]/buildings` (supports `page`, `limit`, `q`, `category`, `sort`)
- `GET /api/v1/organizations/[id]/dashboard` (KPIs, provenance, quality, deduplicated shared assets, period comparability)
- `GET /api/v1/organizations/[id]/members` & `POST /api/v1/organizations/[id]/members` (`OWNER_ADMIN` guarded)
- `GET /api/v1/organizations/[id]/assets` & `POST /api/v1/organizations/[id]/assets` (shared & building-owned `WaterAsset` management)

### 2.5 Society Dashboard UI (`components/society/*`)
- `SocietyDashboard.tsx` (workspace shell, org switcher, empty state, offline 503 honesty + explicit `DEMO` toggle, sub-views)
- `SocietyOverview.tsx` (org registration & edit modal/drawer, profile, role badge, members summary)
- `SocietyMetricCard.tsx` (KPI card displaying value, unit, separated provenance/quality badges, "DATA NOT AVAILABLE" state)
- `SocietyWaterSummary.tsx` (9 required KPI cards with strict measured vs. simulated separation)
- `SocietyInfrastructurePanel.tsx` (Building-owned vs. Organization-shared infrastructure cards showing exact deduplicated totals + add shared asset form)
- `SocietyBuildingList.tsx` (search, category filter, sort, pagination, quick jump to Building Assessment or Building Detail)
- `SocietyBuildingDetail.tsx` (single-building summary + 2+ building comparison matrix with comparability guardrails)
- `SocietyAnalytics.tsx` (SVG charts: building-wise harvesting potential, building-wise + shared storage breakdown, infrastructure readiness coverage, clean empty state when no time-series exists)
- Integrate `SocietyDashboard` into `BuildingIntelligenceSection.tsx` under the `"society"` tab (preserving Checkpoint 3 & 5 placeholders cleanly).

### 2.6 Testing & Verification
- `tests/checkpoint2_society_domain_tests.mjs`: Org validation, deduplicated shared tank aggregation, zero capacity, incompatible period comparison/warnings, missing measurement vs. zero behavior, RBAC matrix across all 4 roles, cross-org isolation.
- `tests/checkpoint2_society_api_tests.mjs`: 401 unauthenticated across all new endpoints, 400 invalid input, transaction / 503 explicit offline handling (and full CRUD/RBAC roundtrip when DB online).
- Full regression (`npm run test:all`, Checkpoint 1 tests, security tests, `npx tsc --noEmit`, `npx eslint` on all new/modified files, `npm run build`).

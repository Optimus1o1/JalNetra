# JALNETRA Checkpoint 3 — Water Usage & Tanker Dependency Intelligence Implementation Plan

**Status:** Executing under `/gravitas` protocol  
**Module:** JALNETRA Building & Society Intelligence (Checkpoint 3 of 6)  
**Scope Boundary:** Water Usage, Tanker Purchases, Rainwater Reuse, Tanker Dependency %, Rainwater Demand Offset %, Integer-Paisa Financial Tracking & `ESTIMATED TANKER COST AVOIDANCE`, Mass-Balance Ledger Accounting, Period Trends, and Org/Building RBAC.  
**Explicit Out-of-Scope:** Storage & Demand Optimizer UI enhancements (CP4), Maintenance & Inspections (CP5), Final Rainwater Performance Rating (CP6), IoT hardware ingestion, Redis/Kafka/microservices, `recharts` installation.

---

## 1. Existing Module Reuse & Gap Analysis

| Asset / Module | Reuse Plan | Identified Gap for Checkpoint 3 |
|---|---|---|
| `prisma/schema.prisma` (`water_ledger_entries`) | Reuse table, indexes, `cost_paisa BigInt?`, `idempotency_key`, `fingerprint_hash`, FKs to `organizations`, `buildings`, `water_assets` | Add `transaction_type`, `usage_category`, `volume_unit`, `recorded_at`, `corrects_entry_id` (self-FK for append-only corrections), `tanker_capacity_l`, `payment_status`, `measurement_method`, `meter_ref`, `supporting_ref` |
| `lib/security/orgAuth.ts` & `buildingApiError.ts` | Reuse `authenticateRequest`, `authorizeOrgAction`, `authorizeBuildingAccess`, `recordUnauthorizedAccess`, `handleBuildingApiError` | Enforce `MAINTENANCE_OPERATOR` & `VIEWER` financial/supplier masking and restrict `CORRECTION` creation to authorized manager roles |
| `lib/security/auditLog.ts` | Reuse `logAuditEvent` | Add `"WATER_LEDGER_CREATED"` and `"WATER_LEDGER_CORRECTION"` to `AuditEventType` |
| `lib/domain/buildingAssessment.ts` | Reuse `sha256Hex` for deterministic entry fingerprint hashing | Pure water-ledger fingerprint builder |
| `lib/domain/storageBalance.ts` & `demandMatcher.ts` | Reuse concepts/invariants (`Inflow - Outflow = ΔStorage`, non-potable demand validation) | Build ledger-specific mass balance accounting, tanker dependency, demand offset, cost analysis (integer paisa), alerts, and trend aggregation |
| `lib/domain/societyAggregation.ts` | Reuse org-owned / building-owned asset attribution rules (`WATER_ASSETS` deduplication) | Ensure org water summaries deduplicate shared org-asset entries without double-counting across buildings |
| `components/buildings/BuildingIntelligenceSection.tsx` | Reuse shell & `#buildings` tab routing (`subTab === "water"`) | Replace CP-3 stub card with `WaterManagementDashboard` |

---

## 2. Schema & Migration Strategy

1. **Extend `water_ledger_entries` in `prisma/schema.prisma`:**
   - `transaction_type String @default("INFLOW")` (`INFLOW | CONSUMPTION | REUSE | DISCHARGE | OVERFLOW | RECHARGE | METER_READING | CORRECTION`)
   - `usage_category String?` (demand purpose breakdown: `FLUSHING | LANDSCAPING | COOLING | FLOOR_CLEANING | DOMESTIC_NON_POTABLE | GENERAL_DOMESTIC | MIXED_BUILDING_USE | UNSPECIFIED`)
   - `volume_unit String @default("L")` (`L | KL` input display metadata while storing canonical litres in `volume_l`)
   - `recorded_at DateTime @default(dbgenerated("clock_timestamp()")) @db.Timestamptz(6)`
   - `corrects_entry_id String? @db.Uuid` + self-relation (`water_ledger_entries_corrections`) for immutable append-only reversals/adjustments (no `PATCH` or `DELETE` endpoints)
   - `tanker_capacity_l Float?` (advertised tanker capacity for delivered vs nominal check)
   - `payment_status String?` (`PAID | PENDING | INVOICED | NOT_APPLICABLE`)
   - `measurement_method String @default("MANUAL_LOG")` (`FLOW_METER | TANKER_INVOICE | UTILITY_BILL | DIPSTICK_GAUGE | MANUAL_LOG | ESTIMATED_PROXY`)
   - `meter_ref String?`
   - `supporting_ref String?`
   - Indexes on `(organization_id, category, entry_date DESC)` and `(corrects_entry_id)`.
2. **Migration SQL:** `prisma/migrations/20261130_checkpoint3_water_ledger/migration.sql` with `ALTER TABLE` statements, `CHECK` constraints for non-negative capacity/cost & non-zero positive volume (except negative sign only via `CORRECTION` adjustment value or canonical reversal), and self-FK `ON DELETE RESTRICT`.

---

## 3. Financial & Scientific Integrity Design

1. **Integer Paisa Precision:** All stored money calculations operate strictly on `BigInt` (`cost_paisa`, 1 INR = 100 paisa) or integer arithmetic before formatting as INR (`₹`). No floating-point sums for ledger expenditure totals.
2. **Provenance & Data Quality Separation:**
   - Categories (`MUNICIPAL`, `TANKER`, `RAINWATER_CAPTURE`, `RAINWATER_REUSE`, `BOREWELL`, `GROUNDWATER_EXTRACTION`, `RECYCLED_STP`, `CORRECTION`).
   - `provenance_class` (`MEASURED | USER_PROVIDED | ESTIMATED | SIMULATED | MODEL_INFERRED`) and `quality_state` (`VALID | SUSPECT | MISSING_DATA | ESTIMATE_ONLY | DUPLICATE_EXCLUDED`).
   - Modeled harvesting potential (`Potential Harvest` / `Estimated Capture`) is **never** inserted automatically into recorded ledger inflows.
3. **Key Formulas:**
   - **Tanker Dependency %:** `Tanker Inflow L / Total Recorded Freshwater & Supply Inflow L * 100`. Returns `null` (`INSUFFICIENT_EVIDENCE`) if total inflow `<= 0`.
   - **Rainwater Demand Offset %:** `Rainwater Reuse L / Total Recorded Consumption L * 100`, capped/flagged cleanly (never reported >100% without explicit surplus/overflow warning); separates `MEASURED` reuse from `ESTIMATED` reuse; returns `INSUFFICIENT_EVIDENCE` when consumption `<= 0`.
   - **`ESTIMATED TANKER COST AVOIDANCE`:** Strictly gated on 4 preconditions: (a) positive verified rainwater reuse volume, (b) positive recorded tanker deliveries OR explicitly supplied benchmark unit rate, (c) transparent integer-paisa `unit_rate_paisa_per_kl` provenance, and (d) explicit disclaimer distinguishing estimated avoidance from actual audited cash savings.
   - **Water Accounting Balance:** `Opening Storage + Recorded Inflows - Recorded Outflows = Closing Storage + Unaccounted Difference`. Never hides unaccounted losses by forcing zero closure; deduplicates organization-shared vs building-owned asset flows.

---

## 4. API Routes & RBAC Contract

| Endpoint | Method | RBAC & Sensitivity Behavior |
|---|---|---|
| `/api/v1/water-ledger` | `GET` | Requires authenticated org/building access; supports `organizationId`, `buildingId`, `category`, `transactionType`, `from`, `to`, `page`, `pageSize`; masks `supplier_ref`, `supporting_ref`, `cost_paisa`, `payment_status` for `MAINTENANCE_OPERATOR` and `VIEWER` |
| `/api/v1/water-ledger` | `POST` | `OWNER_ADMIN`, `FACILITY_MANAGER`, and `MAINTENANCE_OPERATOR` (restricted to operational `RAINWATER_CAPTURE`, `RAINWATER_REUSE`, `METER_READING`, `MUNICIPAL` meter readings — tanker invoice/cost entries require `OWNER_ADMIN` or `FACILITY_MANAGER`); supports `idempotency_key` replay; returns `503 PERSISTENCE_UNAVAILABLE` when DB is offline |
| `/api/v1/water-ledger/[id]` | `GET` | Single entry lookup with tenant RBAC and financial masking |
| `/api/v1/water-ledger/[id]/corrections` | `POST` | `OWNER_ADMIN` and `FACILITY_MANAGER` only; appends immutable `CORRECTION` row referencing `corrects_entry_id` |
| `/api/v1/organizations/[id]/water-summary` | `GET` | Org-level deduplicated inflows, consumption, tanker dependency, demand offset, cost avoidance, accounting balance, and threshold alerts |
| `/api/v1/organizations/[id]/water-trends` | `GET` | `period=DAILY|WEEKLY|MONTHLY|QUARTERLY|ANNUAL` SQL/domain bucketed trends from persisted records |
| `/api/v1/buildings/[id]/water-summary` | `GET` | Building-scoped summary + tanker dependency + demand offset |
| `/api/v1/buildings/[id]/water-ledger` | `GET` | Building-scoped paginated ledger with tenant RBAC |

---

## 5. UI Components (`components/water-management/`)

- `WaterManagementDashboard.tsx` (orchestrates org/building scope toggle, period selector, summary KPIs, alerts, tabs/panels, honest empty/offline/demo states, `WaterEntryForm` integration)
- `WaterEntryForm.tsx` (5 mode presets: Municipal, Tanker Purchase, Rainwater Capture, Rainwater Reuse, Groundwater/Borewell; clear required vs optional fields; unit `L`/`KL` selector; explicit provenance & quality selector)
- `WaterLedger.tsx` (paginated transaction table, provenance & quality badges, correction drawer/modal appending `CORRECTION` row)
- `WaterUsageSummary.tsx` (Inflows, Consumption, Reuse, Net Balance & Dependency/Offset cards)
- `WaterSourceBreakdown.tsx` (SVG horizontal/stacked bar chart + table across Municipal, Tanker, Rainwater, Borewell)
- `WaterConsumptionBreakdown.tsx` (demand category breakdown with uncategorized fallback transparency)
- `TankerPurchaseTracker.tsx` (tanker delivery log, delivered vs advertised capacity comparison, supplier summary when authorized, monthly tanker spend in exact INR)
- `WaterDemandAnalytics.tsx` (inline SVG multi-series period chart for Daily/Weekly/Monthly/Quarterly/Annual + empty history state)
- `WaterSavingsReport.tsx` (`ESTIMATED TANKER COST AVOIDANCE` panel with explicit 4-condition eligibility breakdown and non-fabrication disclaimer)

---

## 6. Verification Plan

1. `npx prisma validate` & `npx prisma generate`
2. `tests/checkpoint3_water_domain_tests.mjs`: pure TS transpilation unit suite testing schema validation, idempotency fingerprints, tanker dependency edge cases, demand offset edge cases & cap, integer paisa arithmetic & cost avoidance preconditions, accounting balance, alerts, trends, and role redaction.
3. `tests/checkpoint3_water_api_tests.mjs`: HTTP API integration suite verifying auth (401/403), role restrictions, input validation (400), offline `503 PERSISTENCE_UNAVAILABLE` without in-memory fallback, and honest DB skip when Postgres is unreachable.
4. `npx tsc --noEmit`, `npx eslint` on all Checkpoint 3 new/modified files, `npm run build`, and full regression (`checkpoint1_*`, `checkpoint2_*`, `security_tests.mjs`, `npm test`, `npm run test:all`).

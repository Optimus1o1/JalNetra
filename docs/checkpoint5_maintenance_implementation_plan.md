# JALNETRA Checkpoint 5 — Maintenance & Infrastructure Health Intelligence Implementation Plan

**Status:** Executing under `/gravitas` protocol  
**Module:** JALNETRA Building & Society Intelligence (Checkpoint 5 of 6)  
**Scope Boundary:** Infrastructure Asset Lifecycle & Condition Registry (`water_assets` extensions), Separate Condition vs Operational States, Append-Only Inspection Records (`asset_inspections`), Validated Maintenance Work Orders with Integer-Paisa Costing (`maintenance_work_orders`), Preventive Maintenance Scheduling (`maintenance_schedules`), Deterministic Alert Engine (deduplicated & non-predictive), Building & Society Maintenance Intelligence (with strict `ORGANIZATION_SHARED` single-counting), RBAC APIs, and `Maintenance & Asset Health` UI.  
**Explicit Out-of-Scope:** Provisional 1–5 Star Performance Rating Engine (Checkpoint 6), ML-based predictive failure probability scoring, Redis/Kafka/Celery/Kubernetes, live actuation.

---

## 1. Existing Structures Audited & Reused

| Existing Asset / Module | Reuse Plan | Checkpoint 5 Extension |
|---|---|---|
| `prisma/schema.prisma` (`water_assets`, `organizations`, `buildings`) | Reuse `water_assets` ownership boundary (`BUILDING` vs `ORGANIZATION_SHARED`) and constraints (`ON DELETE RESTRICT` / `CASCADE`) | Extend `water_assets` with `condition_state`, `manufacturer`, `model`, `expected_service_life_years`, `warranty_expiry`, `documentation_ref`, `last_inspection_date`, `last_maintenance_date`, `next_scheduled_maintenance_date`, `last_condition_updated_by`, `last_condition_updated_at`; add `asset_inspections`, `maintenance_work_orders`, `maintenance_schedules` |
| `lib/domain/societyTypes.ts` & `societyValidation.ts` | Extend `WATER_ASSET_TYPES` and `WATER_ASSET_STATUSES` compatibly without breaking CP2/CP4 enums | Add full asset catalog (`ROOF_COLLECTION_SYSTEM`, `ROOF_GUTTER`, `DOWNPIPE`, `UNDERGROUND_CISTERN`, `DISTRIBUTION_PIPE`, `WATER_PUMP`, `SENSOR`, `OTHER`) and status options (`UNDER_MAINTENANCE`, `OUT_OF_SERVICE`, `DECOMMISSIONED`, `UNKNOWN`) |
| `lib/domain/societyAggregation.ts` | Reuse `deduplicateBuildings`, `deduplicateWaterAssets` | Ensure zero double-counting of `ORGANIZATION_SHARED` maintenance assets/expenditures across buildings |
| `lib/domain/waterLedgerValidation.ts` | Reuse `inrToPaisaInteger`, `formatPaisaToInr` | Keep maintenance estimated & actual expenditures in exact `BigInt` integer paisa (`estimatedCostPaisa`, `actualCostPaisa`) |
| `lib/security/orgAuth.ts`, `buildingApiError.ts`, `auditLog.ts` | Reuse 4-role org/building RBAC + audit telemetry | Add `ASSET_UPDATED`, `ASSET_INSPECTION_RECORDED`, `WORK_ORDER_CREATED`, `WORK_ORDER_UPDATED`, `MAINTENANCE_SCHEDULE_CREATED` to `AuditEventType` |
| `components/buildings/BuildingIntelligenceSection.tsx` | Replace `"maintenance"` placeholder (`CP-5`) | Render `MaintenanceDashboard` while keeping star-rating strictly excluded until Checkpoint 6 |

---

## 2. Schema & Migration Strategy

Create additive migration `prisma/migrations/20261130_checkpoint5_maintenance_intelligence/migration.sql`:
1. **`ALTER TABLE water_assets`**: add nullable metadata & condition columns (`condition_state DEFAULT 'UNKNOWN'`, `manufacturer`, `model`, `expected_service_life_years`, `warranty_expiry`, `documentation_ref`, `last_inspection_date`, `last_maintenance_date`, `next_scheduled_maintenance_date`, `last_condition_updated_by`, `last_condition_updated_at`) with non-negative `expected_service_life_years` check.
2. **`CREATE TABLE asset_inspections`**: append-only inspection records (no `PATCH` or `DELETE` routes; audit corrections appended via follow-up inspection referencing prior observation if needed).
3. **`CREATE TABLE maintenance_work_orders`**: full lifecycle work order state machine + `status_history` JSON array + `estimated_cost_paisa BIGINT` and `actual_cost_paisa BIGINT` (`CHECK >= 0`).
4. **`CREATE TABLE maintenance_schedules`**: one-time and recurring preventive schedules (`ONE_TIME | MONTHLY | QUARTERLY | HALF_YEARLY | ANNUAL | CUSTOM_DAYS`) with `interval_days > 0` constraint when recurring.

---

## 3. Domain & Safeguard Design (`lib/domain/`)

- **`lib/domain/maintenanceTypes.ts`**:
  - Separate enums: `AssetConditionState` (`EXCELLENT | GOOD | FAIR | POOR | CRITICAL | UNKNOWN`) vs `WaterAssetStatus` (`OPERATIONAL | NEEDS_INSPECTION | DEGRADED | OFFLINE | UNDER_MAINTENANCE | OUT_OF_SERVICE | DECOMMISSIONED | UNKNOWN`).
  - Explicitly states that `age` alone never marks an asset `CRITICAL` and `MAINTENANCE_OVERDUE` never automatically implies physical failure.
  - Provides visibly tagged `buildDemoGreenResidencyMaintenancePortfolio()` (`isDemo: true`, `demoLabel: "DEMO"`) for empty/offline showcase without fabricating live records.
- **`lib/domain/maintenanceValidation.ts`**:
  - Zod schemas for extended asset registration/metadata updates, inspection creation, work-order creation/status patches (with explicit integer paisa & INR helpers), and preventive schedules.
  - Strict Work Order State Machine (`validateWorkOrderTransition(fromStatus, toStatus, actorRole, reason)`):
    - Allowed flows: `OPEN -> ASSIGNED | IN_PROGRESS | ON_HOLD | CANCELLED`, `ASSIGNED -> IN_PROGRESS | ON_HOLD | COMPLETED | CANCELLED`, `IN_PROGRESS -> ON_HOLD | COMPLETED | CANCELLED`, `ON_HOLD -> IN_PROGRESS | ASSIGNED | CANCELLED`.
    - Completed (`COMPLETED`) or cancelled (`CANCELLED`) orders CANNOT transition silently back to `OPEN` — reopening from `COMPLETED`/`CANCELLED` is rejected unless explicitly moved to `OPEN` via `reopenWithAudit: true`, `OWNER_ADMIN`/`FACILITY_MANAGER` role, AND `reason.length >= 10` recorded in `statusHistory`.
    - `COMPLETED` transition records `actualCompletionDate` and leaves `actualCostPaisa` `null` unless actual expenditure was entered (never promotes `estimatedCostPaisa` to incurred expenditure).
- **`lib/domain/maintenanceAlerts.ts`**:
  - Deterministic, deduplicated alert generator checking: `MAINTENANCE_OVERDUE`, `MAINTENANCE_DUE_SOON` (within 14 days), `INSPECTION_OVERDUE`, `ASSET_DEGRADED` (or `POOR`/`CRITICAL` condition), `ASSET_OUT_OF_SERVICE`, `OPEN_URGENT_WORK_ORDER`, `WARRANTY_EXPIRING` (within 45 days), and `MISSING_ASSET_INFORMATION`.
  - Deduplication key `(code, assetId)` ensures one active alert per unresolved condition; clearly flags `alertNature: "ADMINISTRATIVE_REMINDER" | "OPERATIONAL_FAULT"`.
- **`lib/domain/maintenanceIntelligence.ts`**:
  - Computes Building & Society intelligence summaries from deduplicated assets, inspections, work orders, and schedules:
    - Asset condition breakdown (`EXCELLENT..UNKNOWN`) & operational breakdown (`OPERATIONAL..UNKNOWN`)
    - Overdue count, open/urgent work order count, critical unavailable count
    - Completion rate (`completed / (completed + active)`, `null` when zero closed/open tasks exist)
    - Repeatedly failing asset detection (only when recorded `>= 2` corrective/incident/poor-condition events exist — zero ML failure probabilities)
    - Recorded actual maintenance spend (`BigInt` paisa sum of `actualCostPaisa`) separate from estimated budget (`BigInt` paisa sum of `estimatedCostPaisa`)
    - Shared infrastructure costs attributed strictly to organization-level totals (never split/multiplied onto buildings without explicit attribution rules).

---

## 4. API Routes & RBAC Matrix

- `GET /api/v1/organizations/[id]/maintenance` (`VIEWER+`, paginated bounded assets/workOrders/schedules/inspections)
- `GET /api/v1/organizations/[id]/maintenance/summary` (`VIEWER+`, deduplicated intelligence & alerts)
- `GET /api/v1/buildings/[id]/maintenance` (`VIEWER+`, building-only assets/schedules/work orders/alerts)
- `GET /api/v1/assets/[id]/maintenance` (`VIEWER+`, asset profile + inspection history + work orders + schedules)
- `POST /api/v1/assets/[id]/inspections` (`MAINTENANCE_OPERATOR+`, append-only inspection + updates asset `condition_state` / `status` / `last_inspection_date` with audit stamp)
- `POST /api/v1/assets/[id]/work-orders` (`MAINTENANCE_OPERATOR+` may report/open operational work orders; `OWNER_ADMIN`/`FACILITY_MANAGER` for cost-bearing/administrative assignments)
- `PATCH /api/v1/work-orders/[id]` (`MAINTENANCE_OPERATOR+` may advance assigned progress / completion; `OWNER_ADMIN`/`FACILITY_MANAGER` required for cancelling, reopening, or editing actual/estimated billing costs)
- `POST /api/v1/assets/[id]/maintenance-schedules` (`FACILITY_MANAGER+`)

All endpoints return HTTP `401` when unauthenticated, `403` across tenant boundaries or insufficient roles, `400` on invalid/out-of-bounds payloads or invalid state transitions, and explicit `503 PERSISTENCE_UNAVAILABLE` when PostgreSQL is offline (never silent memory fallback).

---

## 5. UI Components (`components/maintenance/`)

Integrate inside `"maintenance"` sub-tab of `BuildingIntelligenceSection.tsx` (`Performance & Maintenance` / `Maintenance & Asset Health`):
- `MaintenanceDashboard.tsx` (Building vs Society scope switcher, DB-offline & explicit `DEMO` banner, Overview KPIs, building-wise summary table)
- `AssetHealthPanel.tsx` (Searchable asset registry separating Condition vs Operational Status + `Register Asset` form)
- `MaintenanceAlertsPanel.tsx` (Deduplicated alerts clearly tagged `ADMINISTRATIVE REMINDER` vs `OPERATIONAL FAULT`)
- `MaintenanceSchedulePanel.tsx` (Upcoming/overdue preventive schedules + `Add Schedule` form)
- `WorkOrderPanel.tsx` (Create/assign/progress/complete work orders with integer-INR actual vs estimated cost separation & transition reason prompts)
- `InspectionHistoryPanel.tsx` (Submit append-only inspection & review historical inspection logs)

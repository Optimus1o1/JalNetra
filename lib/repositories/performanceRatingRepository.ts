import type { BuildingRecord, DataProvenanceClass } from "../domain/buildingTypes";
import { evaluatePerformanceRating } from "../domain/buildingPerformanceRating";
import {
  ASSET_CONDITION_STATES,
  type AssetConditionState,
  type AssetInspectionRecord,
  type InspectionCategory,
  type InspectionSeverity,
  type MaintenanceRecurrenceKind,
  type MaintenanceScheduleRecord,
  type MaintenanceWaterAssetRecord,
  type MaintenanceWorkOrderRecord,
  type WorkOrderPriority,
  type WorkOrderStatus,
  type WorkOrderStatusHistoryEntry,
} from "../domain/maintenanceTypes";
import type {
  DimensionScoreResult,
  EvidenceCoverageReport,
  PerformanceRatingResult,
  RatingDimensionKey,
  RatingStatus,
} from "../domain/ratingTypes";
import { validateEvaluateRatingRequest } from "../domain/ratingValidation";
import type {
  OrganizationRecord,
  WaterAssetOwnershipScope,
  WaterAssetStatus,
  WaterAssetType,
} from "../domain/societyTypes";
import type {
  WaterLedgerQualityState,
  WaterMeasurementMethod,
  WaterPaymentStatus,
  WaterSourceCategory,
  WaterTransactionType,
  WaterUsageCategory,
  WaterVolumeUnit,
  WaterLedgerEntryRecord,
} from "../domain/waterLedgerTypes";
import { authorizeOrgAction, type OrganizationMembershipRecord, type OrganizationRole } from "../security/orgAuth";
import { getBuildingByIdAuthorized, mapRowToBuildingRecord } from "./buildingRepository";
import { getOrganizationByIdAuthorized } from "./organizationRepository";
import {
  EntityNotFoundError,
  ForbiddenTenantAccessError,
  InvalidBuildingPayloadError,
  UUID_REGEX,
  fetchAllKeysetBatches,
  fetchMembershipsForActor as sharedFetchMembershipsForActor,
  requirePgPool as sharedRequirePgPool,
  wrapDbError as sharedWrapDbError,
} from "./shared";

function requirePgPool() {
  return sharedRequirePgPool(
    "Persistent storage (PostgreSQL) is currently offline. Customer rating evaluations and snapshot history require database connectivity."
  );
}

function wrapDbError(err: unknown): never {
  return sharedWrapDbError(err, "PostgreSQL performance rating operation failed");
}

export interface RatingSnapshotSummaryRecord {
  id: string;
  organizationId: string | null;
  buildingId: string | null;
  scopeType: "BUILDING" | "ORGANIZATION";
  reportingPeriodStart: string;
  reportingPeriodEnd: string;
  overallScore: number | null;
  starRating: number | null;
  ratingStatus: RatingStatus;
  methodologyVersion: string;
  calculationVersion: string;
  inputHash: string;
  calculatedAt: string;
  createdBy: string;
  resultSnapshot: PerformanceRatingResult;
}

interface RatingSnapshotDbRow {
  id: string;
  organization_id: string | null;
  building_id: string | null;
  scope_type: string;
  reporting_period_start: Date | string;
  reporting_period_end: Date | string;
  overall_score: number | null;
  star_rating: number | null;
  rating_status: string;
  dimension_scores: unknown;
  evidence_coverage: unknown;
  methodology_version: string;
  calculation_version: string;
  input_hash: string;
  calculated_at: Date | string;
  created_by: string;
  provenance_summary: unknown;
  exclusion_reasons: unknown;
  limitations: unknown;
  result_snapshot: unknown;
}

function toIso(v: Date | string): string {
  return v instanceof Date ? v.toISOString() : new Date(v).toISOString();
}

function mapSnapshotRow(row: RatingSnapshotDbRow): RatingSnapshotSummaryRecord {
  const parsedSnap =
    typeof row.result_snapshot === "string"
      ? (JSON.parse(row.result_snapshot) as PerformanceRatingResult)
      : (row.result_snapshot as PerformanceRatingResult);

  return {
    id: row.id,
    organizationId: row.organization_id,
    buildingId: row.building_id,
    scopeType: row.scope_type === "ORGANIZATION" ? "ORGANIZATION" : "BUILDING",
    reportingPeriodStart: toIso(row.reporting_period_start),
    reportingPeriodEnd: toIso(row.reporting_period_end),
    overallScore: row.overall_score != null ? Number(row.overall_score) : null,
    starRating: row.star_rating != null ? Number(row.star_rating) : null,
    ratingStatus: row.rating_status as RatingStatus,
    methodologyVersion: row.methodology_version,
    calculationVersion: row.calculation_version,
    inputHash: row.input_hash,
    calculatedAt: toIso(row.calculated_at),
    createdBy: row.created_by,
    resultSnapshot: {
      ...parsedSnap,
      ratingId: row.id,
      persistedSnapshotId: row.id,
      dimensions:
        (typeof row.dimension_scores === "string"
          ? (JSON.parse(row.dimension_scores) as DimensionScoreResult[])
          : (row.dimension_scores as DimensionScoreResult[])) ?? parsedSnap.dimensions,
      evidenceCoverage:
        (typeof row.evidence_coverage === "string"
          ? (JSON.parse(row.evidence_coverage) as EvidenceCoverageReport)
          : (row.evidence_coverage as EvidenceCoverageReport)) ?? parsedSnap.evidenceCoverage,
      provenanceSummary:
        (typeof row.provenance_summary === "string"
          ? (JSON.parse(row.provenance_summary) as Record<RatingDimensionKey, "MIXED">)
          : (row.provenance_summary as Record<RatingDimensionKey, "MIXED">)) ??
        parsedSnap.provenanceSummary,
    },
  };
}

async function fetchMembershipsForActor(
  actorId: string,
  organizationId: string
): Promise<OrganizationMembershipRecord[]> {
  return sharedFetchMembershipsForActor(actorId, organizationId, requirePgPool());
}

type DbCursorRow = {
  id: string;
  organization_id: string | null;
  building_id: string | null;
  created_at: Date | string;
  updated_at?: Date | string;
  entry_date?: Date | string;
  recorded_at?: Date | string;
  inspection_date?: Date | string;
  is_shared_asset?: boolean;
  ownership_scope?: string;
  name?: string;
  asset_type?: string;
  capacity_l?: number | null;
  current_level_l?: number | null;
  status?: string;
  condition_state?: string;
  install_date?: Date | string | null;
  manufacturer?: string | null;
  model?: string | null;
  expected_service_life_years?: number | null;
  warranty_expiry?: Date | string | null;
  documentation_ref?: string | null;
  last_inspection_date?: Date | string | null;
  last_maintenance_date?: Date | string | null;
  next_scheduled_maintenance_date?: Date | string | null;
  last_condition_updated_by?: string | null;
  last_condition_updated_at?: Date | string | null;
  notes?: string | null;
  water_asset_id?: string | null;
  category?: string;
  transaction_type?: string;
  usage_category?: string | null;
  volume_l?: number;
  volume_unit?: string;
  source_label?: string;
  cost_paisa?: string | number | null;
  tanker_capacity_l?: number | null;
  payment_status?: string | null;
  measurement_method?: string;
  meter_ref?: string | null;
  supplier_ref?: string | null;
  supporting_ref?: string | null;
  corrects_entry_id?: string | null;
  provenance_class?: string;
  quality_state?: string;
  idempotency_key?: string | null;
  fingerprint_hash?: string;
  created_by?: string;
  inspector_actor_id?: string;
  inspection_category?: string;
  observed_condition?: string;
  operational_status?: string;
  identified_defects?: string | null;
  severity?: string;
  recommended_action?: string | null;
  evidence_ref?: string | null;
  next_inspection_date?: Date | string | null;
  title?: string;
  description?: string | null;
  priority?: string;
  reported_issue?: string | null;
  assigned_to?: string | null;
  target_completion_date?: Date | string | null;
  actual_completion_date?: Date | string | null;
  resolution_notes?: string | null;
  estimated_cost_paisa?: string | number | null;
  actual_cost_paisa?: string | number | null;
  supporting_evidence?: string | null;
  status_history?: unknown;
  updated_by?: string;
  recurrence_kind?: string;
  interval_days?: number | null;
  next_due_date?: Date | string;
  last_executed_date?: Date | string | null;
  active?: boolean;
};

async function fetchCompleteScopeInputs(params: {
  scope: "BUILDING" | "ORGANIZATION";
  organizationId: string | null;
  buildingId: string | null;
  periodStart: string;
  periodEnd: string;
}): Promise<{
  assets: MaintenanceWaterAssetRecord[];
  ledgerEntries: WaterLedgerEntryRecord[];
  inspections: AssetInspectionRecord[];
  workOrders: MaintenanceWorkOrderRecord[];
  schedules: MaintenanceScheduleRecord[];
  completenessVerified: boolean;
  completenessNotes: string[];
}> {
  const pool = requirePgPool();
  const isBldg = params.scope === "BUILDING";
  const scopeId = isBldg ? params.buildingId : params.organizationId;
  if (!scopeId) {
    return {
      assets: [],
      ledgerEntries: [],
      inspections: [],
      workOrders: [],
      schedules: [],
      completenessVerified: true,
      completenessNotes: [],
    };
  }

  const assetWhere = isBldg
    ? `building_id = $1::uuid AND ownership_scope = 'BUILDING'`
    : `organization_id = $1::uuid`;
  const genericWhere = isBldg ? `building_id = $1::uuid` : `organization_id = $1::uuid`;

  const [aBatch, lBatch, iBatch, wBatch, sBatch] = await Promise.all([
    fetchAllKeysetBatches<DbCursorRow, { ts: string; id: string }>({
      batchSize: 500,
      getRowId: (r) => r.id,
      getCursor: (r) => ({ ts: toIso(r.created_at), id: r.id }),
      fetchBatch: async (cursor, limit) => {
        const res = cursor
          ? await pool.query<DbCursorRow>(
            `SELECT * FROM water_assets WHERE ${assetWhere} AND (created_at, id) > ($2::timestamptz, $3::uuid) ORDER BY created_at ASC, id ASC LIMIT $4`,
            [scopeId, cursor.ts, cursor.id, limit]
          )
          : await pool.query<DbCursorRow>(
            `SELECT * FROM water_assets WHERE ${assetWhere} ORDER BY created_at ASC, id ASC LIMIT $2`,
            [scopeId, limit]
          );
        return res.rows;
      },
    }),
    fetchAllKeysetBatches<DbCursorRow & { entry_date: Date | string }, { ed: string; ts: string; id: string }>({
      batchSize: 500,
      getRowId: (r) => r.id,
      getCursor: (r) => ({ ed: toIso(r.entry_date), ts: toIso(r.created_at), id: r.id }),
      fetchBatch: async (cursor, limit) => {
        const res = cursor
          ? await pool.query<DbCursorRow & { entry_date: Date | string }>(
            `SELECT * FROM water_ledger_entries
               WHERE ${genericWhere} AND entry_date >= $2::timestamptz AND entry_date <= $3::timestamptz
                 AND (entry_date, created_at, id) > ($4::timestamptz, $5::timestamptz, $6::uuid)
               ORDER BY entry_date ASC, created_at ASC, id ASC
               LIMIT $7`,
            [scopeId, params.periodStart, params.periodEnd, cursor.ed, cursor.ts, cursor.id, limit]
          )
          : await pool.query<DbCursorRow & { entry_date: Date | string }>(
            `SELECT * FROM water_ledger_entries
               WHERE ${genericWhere} AND entry_date >= $2::timestamptz AND entry_date <= $3::timestamptz
               ORDER BY entry_date ASC, created_at ASC, id ASC
               LIMIT $4`,
            [scopeId, params.periodStart, params.periodEnd, limit]
          );
        return res.rows;
      },
    }),
    fetchAllKeysetBatches<DbCursorRow, { ts: string; id: string }>({
      batchSize: 500,
      getRowId: (r) => r.id,
      getCursor: (r) => ({ ts: toIso(r.created_at), id: r.id }),
      fetchBatch: async (cursor, limit) => {
        const res = cursor
          ? await pool.query<DbCursorRow>(
            `SELECT * FROM asset_inspections WHERE ${genericWhere} AND (created_at, id) > ($2::timestamptz, $3::uuid) ORDER BY created_at ASC, id ASC LIMIT $4`,
            [scopeId, cursor.ts, cursor.id, limit]
          )
          : await pool.query<DbCursorRow>(
            `SELECT * FROM asset_inspections WHERE ${genericWhere} ORDER BY created_at ASC, id ASC LIMIT $2`,
            [scopeId, limit]
          );
        return res.rows;
      },
    }),
    fetchAllKeysetBatches<DbCursorRow, { ts: string; id: string }>({
      batchSize: 500,
      getRowId: (r) => r.id,
      getCursor: (r) => ({ ts: toIso(r.created_at), id: r.id }),
      fetchBatch: async (cursor, limit) => {
        const res = cursor
          ? await pool.query<DbCursorRow>(
            `SELECT * FROM maintenance_work_orders WHERE ${genericWhere} AND (created_at, id) > ($2::timestamptz, $3::uuid) ORDER BY created_at ASC, id ASC LIMIT $4`,
            [scopeId, cursor.ts, cursor.id, limit]
          )
          : await pool.query<DbCursorRow>(
            `SELECT * FROM maintenance_work_orders WHERE ${genericWhere} ORDER BY created_at ASC, id ASC LIMIT $2`,
            [scopeId, limit]
          );
        return res.rows;
      },
    }),
    fetchAllKeysetBatches<DbCursorRow, { ts: string; id: string }>({
      batchSize: 500,
      getRowId: (r) => r.id,
      getCursor: (r) => ({ ts: toIso(r.created_at), id: r.id }),
      fetchBatch: async (cursor, limit) => {
        const res = cursor
          ? await pool.query<DbCursorRow>(
            `SELECT * FROM maintenance_schedules WHERE ${genericWhere} AND (created_at, id) > ($2::timestamptz, $3::uuid) ORDER BY created_at ASC, id ASC LIMIT $4`,
            [scopeId, cursor.ts, cursor.id, limit]
          )
          : await pool.query<DbCursorRow>(
            `SELECT * FROM maintenance_schedules WHERE ${genericWhere} ORDER BY created_at ASC, id ASC LIMIT $2`,
            [scopeId, limit]
          );
        return res.rows;
      },
    }),
  ]);

  const completenessNotes: string[] = [];
  for (const [label, b] of [
    ["water_assets", aBatch],
    ["water_ledger_entries", lBatch],
    ["asset_inspections", iBatch],
    ["maintenance_work_orders", wBatch],
    ["maintenance_schedules", sBatch],
  ] as const) {
    if (!b.completenessVerified && b.truncationReason) {
      completenessNotes.push(`${label}: ${b.truncationReason}`);
    }
  }
  const completenessVerified = completenessNotes.length === 0;

  const assets: MaintenanceWaterAssetRecord[] = aBatch.rows.map((r) => ({
    id: r.id,
    organizationId: r.organization_id,
    buildingId: r.building_id,
    isSharedAsset: Boolean(r.is_shared_asset),
    ownershipScope: (r.ownership_scope === "ORGANIZATION_SHARED"
      ? "ORGANIZATION_SHARED"
      : "BUILDING") as WaterAssetOwnershipScope,
    name: r.name ?? "Unnamed Asset",
    assetType: (r.asset_type ?? "STORAGE_TANK") as WaterAssetType,
    capacityL: r.capacity_l != null ? Number(r.capacity_l) : null,
    currentLevelL: r.current_level_l != null ? Number(r.current_level_l) : null,
    status: (r.status || "UNKNOWN") as WaterAssetStatus,
    conditionState: r.condition_state && (ASSET_CONDITION_STATES as readonly string[]).includes(r.condition_state)
      ? (r.condition_state as AssetConditionState)
      : "UNKNOWN",
    installDate: r.install_date ? toIso(r.install_date) : null,
    manufacturer: r.manufacturer ?? null,
    model: r.model ?? null,
    expectedServiceLifeYears:
      r.expected_service_life_years != null ? Number(r.expected_service_life_years) : null,
    warrantyExpiry: r.warranty_expiry ? toIso(r.warranty_expiry) : null,
    documentationRef: r.documentation_ref ?? null,
    lastInspectionDate: r.last_inspection_date ? toIso(r.last_inspection_date) : null,
    lastMaintenanceDate: r.last_maintenance_date ? toIso(r.last_maintenance_date) : null,
    nextScheduledMaintenanceDate: r.next_scheduled_maintenance_date
      ? toIso(r.next_scheduled_maintenance_date)
      : null,
    lastConditionUpdatedBy: r.last_condition_updated_by ?? null,
    lastConditionUpdatedAt: r.last_condition_updated_at ? toIso(r.last_condition_updated_at) : null,
    notes: r.notes ?? null,
    createdAt: toIso(r.created_at),
    updatedAt: toIso(r.updated_at ?? r.created_at),
  }));

  const ledgerEntries: WaterLedgerEntryRecord[] = lBatch.rows.map((r) => ({
    id: r.id,
    organizationId: r.organization_id,
    buildingId: r.building_id,
    waterAssetId: r.water_asset_id ?? null,
    entryDate: toIso(r.entry_date),
    recordedAt: toIso(r.recorded_at ?? r.created_at),
    category: (r.category ?? "MUNICIPAL") as WaterSourceCategory,
    transactionType: (r.transaction_type || "INFLOW") as WaterTransactionType,
    usageCategory: (r.usage_category as WaterUsageCategory | null) ?? null,
    volumeL: Number(r.volume_l ?? 0),
    volumeUnit: (r.volume_unit === "KL" ? "KL" : "L") as WaterVolumeUnit,
    sourceLabel: r.source_label ?? "",
    costPaisa: r.cost_paisa != null ? Number(r.cost_paisa) : null,
    tankerCapacityL: r.tanker_capacity_l != null ? Number(r.tanker_capacity_l) : null,
    paymentStatus: (r.payment_status as WaterPaymentStatus | null) ?? null,
    measurementMethod: (r.measurement_method || "MANUAL_LOG") as WaterMeasurementMethod,
    meterRef: r.meter_ref ?? null,
    supplierRef: r.supplier_ref ?? null,
    supportingRef: r.supporting_ref ?? null,
    correctsEntryId: r.corrects_entry_id ?? null,
    notes: r.notes ?? null,
    provenanceClass: (r.provenance_class ?? "USER_PROVIDED") as DataProvenanceClass,
    qualityState: (r.quality_state ?? "VALID") as WaterLedgerQualityState,
    idempotencyKey: r.idempotency_key ?? null,
    fingerprintHash: r.fingerprint_hash ?? "",
    createdBy: r.created_by ?? "",
    createdAt: toIso(r.created_at),
  }));

  const inspections: AssetInspectionRecord[] = iBatch.rows.map((r) => ({
    id: r.id,
    waterAssetId: r.water_asset_id ?? "",
    organizationId: r.organization_id,
    buildingId: r.building_id,
    inspectionDate: toIso(r.inspection_date ?? r.created_at),
    inspectorActorId: r.inspector_actor_id ?? "",
    inspectionCategory: (r.inspection_category ?? "ROUTINE_CHECK") as InspectionCategory,
    observedCondition: (r.observed_condition ?? "UNKNOWN") as AssetConditionState,
    operationalStatus: (r.operational_status ?? "OPERATIONAL") as WaterAssetStatus,
    identifiedDefects: r.identified_defects ?? null,
    severity: (r.severity ?? "LOW") as InspectionSeverity,
    recommendedAction: r.recommended_action ?? null,
    notes: r.notes ?? null,
    evidenceRef: r.evidence_ref ?? null,
    nextInspectionDate: r.next_inspection_date ? toIso(r.next_inspection_date) : null,
    provenanceClass: (r.provenance_class ?? "USER_PROVIDED") as DataProvenanceClass,
    createdAt: toIso(r.created_at),
  }));

  const workOrders: MaintenanceWorkOrderRecord[] = wBatch.rows.map((r) => ({
    id: r.id,
    waterAssetId: r.water_asset_id ?? "",
    organizationId: r.organization_id,
    buildingId: r.building_id,
    title: r.title ?? "",
    description: r.description ?? null,
    priority: (r.priority ?? "MEDIUM") as WorkOrderPriority,
    status: (r.status ?? "OPEN") as WorkOrderStatus,
    reportedIssue: r.reported_issue ?? null,
    assignedTo: r.assigned_to ?? null,
    targetCompletionDate: r.target_completion_date ? toIso(r.target_completion_date) : null,
    actualCompletionDate: r.actual_completion_date ? toIso(r.actual_completion_date) : null,
    resolutionNotes: r.resolution_notes ?? null,
    estimatedCostPaisa: r.estimated_cost_paisa != null ? Number(r.estimated_cost_paisa) : null,
    actualCostPaisa: r.actual_cost_paisa != null ? Number(r.actual_cost_paisa) : null,
    supportingEvidence: r.supporting_evidence ?? null,
    statusHistory: Array.isArray(r.status_history)
      ? (r.status_history as WorkOrderStatusHistoryEntry[])
      : [],
    createdBy: r.created_by ?? "",
    updatedBy: r.updated_by ?? "",
    createdAt: toIso(r.created_at),
    updatedAt: toIso(r.updated_at ?? r.created_at),
  }));

  const schedules: MaintenanceScheduleRecord[] = sBatch.rows.map((r) => ({
    id: r.id,
    waterAssetId: r.water_asset_id ?? "",
    organizationId: r.organization_id,
    buildingId: r.building_id,
    title: r.title ?? "",
    description: r.description ?? null,
    recurrenceKind: (r.recurrence_kind ?? "QUARTERLY") as MaintenanceRecurrenceKind,
    intervalDays: r.interval_days != null ? Number(r.interval_days) : null,
    nextDueDate: toIso(r.next_due_date ?? r.created_at),
    lastExecutedDate: r.last_executed_date ? toIso(r.last_executed_date) : null,
    active: Boolean(r.active),
    createdBy: r.created_by ?? "",
    createdAt: toIso(r.created_at),
    updatedAt: toIso(r.updated_at ?? r.created_at),
  }));

  return {
    assets,
    ledgerEntries,
    inspections,
    workOrders,
    schedules,
    completenessVerified,
    completenessNotes,
  };
}

async function persistRatingSnapshot(
  actorId: string,
  rating: PerformanceRatingResult
): Promise<RatingSnapshotSummaryRecord> {
  if (rating.isDemo) {
    throw new InvalidBuildingPayloadError("Synthetic DEMO ratings can never be saved as customer ratings.");
  }
  const pool = requirePgPool();
  try {
    const res = await pool.query<RatingSnapshotDbRow>(
      `INSERT INTO performance_ratings (
        organization_id, building_id, scope_type,
        reporting_period_start, reporting_period_end,
        overall_score, star_rating, rating_status,
        dimension_scores, evidence_coverage,
        methodology_version, calculation_version, input_hash,
        created_by, provenance_summary, exclusion_reasons,
        limitations, result_snapshot
      ) VALUES (
        $1::uuid, $2::uuid, $3,
        $4::timestamptz, $5::timestamptz,
        $6, $7, $8,
        $9::jsonb, $10::jsonb,
        $11, $12, $13,
        $14, $15::jsonb, $16::jsonb,
        $17::jsonb, $18::jsonb
      )
      RETURNING *`,
      [
        rating.organizationId,
        rating.buildingId,
        rating.scope,
        rating.reportingPeriodStart,
        rating.reportingPeriodEnd,
        rating.overallScore,
        rating.starRating,
        rating.ratingStatus,
        JSON.stringify(rating.dimensions),
        JSON.stringify(rating.evidenceCoverage),
        rating.methodologyVersion,
        rating.calculationVersion,
        rating.inputHash,
        actorId,
        JSON.stringify(rating.provenanceSummary),
        JSON.stringify(rating.exclusionReasons),
        JSON.stringify(rating.limitations),
        JSON.stringify(rating),
      ]
    );
    return mapSnapshotRow(res.rows[0]);
  } catch (err) {
    wrapDbError(err);
  }
}

function resolveDefaultPeriod(): { start: string; end: string } {
  const end = new Date();
  const start = new Date(end.getTime() - 30 * 86400000);
  return { start: start.toISOString(), end: end.toISOString() };
}

export async function getBuildingPerformanceRatingOverviewAuthorized(
  actorId: string,
  buildingIdOrKey: string
): Promise<{
  building: BuildingRecord;
  latestSnapshot: RatingSnapshotSummaryRecord | null;
  history: RatingSnapshotSummaryRecord[];
  historyHasMore: boolean;
  ratingState: "PERSISTED_SNAPSHOT" | "NOT_YET_EVALUATED";
  statusMessage: string;
}> {
  const building = await getBuildingByIdAuthorized(actorId, buildingIdOrKey, "VIEWER");
  const pool = requirePgPool();

  try {
    const histRes = await pool.query<RatingSnapshotDbRow>(
      `SELECT * FROM performance_ratings
       WHERE building_id = $1::uuid AND scope_type = 'BUILDING'
       ORDER BY calculated_at DESC
       LIMIT 26`,
      [building.id]
    );

    const historyHasMore = histRes.rows.length > 25;
    const history = histRes.rows.slice(0, 25).map(mapSnapshotRow);
    const latestSnapshot = history[0] ?? null;

    return {
      building,
      latestSnapshot,
      history,
      historyHasMore,
      ratingState: latestSnapshot ? "PERSISTED_SNAPSHOT" : "NOT_YET_EVALUATED",
      statusMessage: latestSnapshot
        ? `Loaded persisted rating snapshot (${latestSnapshot.methodologyVersion}, evaluated ${latestSnapshot.calculatedAt}).`
        : "No persisted performance rating snapshot exists yet for this building. Submit an explicit evaluation with period rainfall and telemetry via POST /performance-rating/evaluate.",
    };
  } catch (err) {
    wrapDbError(err);
  }
}

export async function evaluateBuildingPerformanceRatingAuthorized(
  actorId: string,
  buildingIdOrKey: string,
  rawBody: unknown
): Promise<{
  building: BuildingRecord;
  rating: PerformanceRatingResult;
  snapshot: RatingSnapshotSummaryRecord | null;
}> {
  let req;
  try {
    req = validateEvaluateRatingRequest(rawBody);
  } catch (err) {
    throw new InvalidBuildingPayloadError(
      err instanceof Error ? err.message : "Invalid performance rating evaluation request."
    );
  }

  const persistSnapshot = req.persist ?? true;
  const minRole: OrganizationRole = persistSnapshot ? "FACILITY_MANAGER" : "VIEWER";
  const building = await getBuildingByIdAuthorized(actorId, buildingIdOrKey, minRole);

  const defaults = resolveDefaultPeriod();
  const periodStart = req.reportingPeriodStart ?? defaults.start;
  const periodEnd = req.reportingPeriodEnd ?? defaults.end;

  const scoped = await fetchCompleteScopeInputs({
    scope: "BUILDING",
    organizationId: building.organizationId ?? null,
    buildingId: building.id,
    periodStart,
    periodEnd,
  });

  const rating = evaluatePerformanceRating({
    scope: "BUILDING",
    buildings: [building],
    waterAssets: scoped.assets,
    ledgerEntries: scoped.ledgerEntries,
    inspections: scoped.inspections,
    workOrders: scoped.workOrders,
    schedules: scoped.schedules,
    reportingPeriodStart: periodStart,
    reportingPeriodEnd: periodEnd,
    periodRainfallMm: req.periodRainfallMm ?? null,
    periodRainfallProvenance: req.periodRainfallProvenance ?? "MISSING DATA",
    periodRainfallSource: req.periodRainfallSource ?? null,
    periodRainfallRecordedBy: actorId,
    openingStorageL: req.openingStorageL ?? null,
    observedClosingStorageL: req.observedClosingStorageL ?? null,
    observedClosingStorageTimestamp: req.observedClosingStorageTimestamp ?? null,
    observedClosingStorageProvenance: req.observedClosingStorageProvenance ?? "MISSING DATA",
    observedClosingStorageRecordedBy: actorId,
    hvacCoolingPermitted: req.hvacCoolingPermitted,
    methodologyVersion: req.methodologyVersion,
    dataCompletenessVerified: scoped.completenessVerified,
    dataCompletenessNotes: scoped.completenessNotes,
  });

  const snapshot = persistSnapshot ? await persistRatingSnapshot(actorId, rating) : null;
  return {
    building,
    rating: snapshot ? snapshot.resultSnapshot : rating,
    snapshot,
  };
}

export async function getOrganizationPerformanceRatingOverviewAuthorized(
  actorId: string,
  orgIdOrKey: string
): Promise<{
  organization: OrganizationRecord;
  latestSnapshot: RatingSnapshotSummaryRecord | null;
  history: RatingSnapshotSummaryRecord[];
  historyHasMore: boolean;
  ratingState: "PERSISTED_SNAPSHOT" | "NOT_YET_EVALUATED";
  statusMessage: string;
}> {
  const organization = await getOrganizationByIdAuthorized(actorId, orgIdOrKey, "VIEWER");
  const pool = requirePgPool();

  try {
    const histRes = await pool.query<RatingSnapshotDbRow>(
      `SELECT * FROM performance_ratings
       WHERE organization_id = $1::uuid AND scope_type = 'ORGANIZATION'
       ORDER BY calculated_at DESC
       LIMIT 26`,
      [organization.id]
    );

    const historyHasMore = histRes.rows.length > 25;
    const history = histRes.rows.slice(0, 25).map(mapSnapshotRow);
    const latestSnapshot = history[0] ?? null;

    return {
      organization,
      latestSnapshot,
      history,
      historyHasMore,
      ratingState: latestSnapshot ? "PERSISTED_SNAPSHOT" : "NOT_YET_EVALUATED",
      statusMessage: latestSnapshot
        ? `Loaded persisted rating snapshot (${latestSnapshot.methodologyVersion}, evaluated ${latestSnapshot.calculatedAt}).`
        : "No persisted performance rating snapshot exists yet for this organization. Submit an explicit evaluation with period rainfall and telemetry via POST /performance-rating/evaluate.",
    };
  } catch (err) {
    wrapDbError(err);
  }
}

export async function evaluateOrganizationPerformanceRatingAuthorized(
  actorId: string,
  orgIdOrKey: string,
  rawBody: unknown
): Promise<{
  organization: OrganizationRecord;
  rating: PerformanceRatingResult;
  snapshot: RatingSnapshotSummaryRecord | null;
}> {
  let req;
  try {
    req = validateEvaluateRatingRequest(rawBody);
  } catch (err) {
    throw new InvalidBuildingPayloadError(
      err instanceof Error ? err.message : "Invalid organization performance rating request."
    );
  }

  const persistSnapshot = req.persist ?? true;
  const minRole: OrganizationRole = persistSnapshot ? "FACILITY_MANAGER" : "VIEWER";
  const organization = await getOrganizationByIdAuthorized(actorId, orgIdOrKey, minRole);

  const defaults = resolveDefaultPeriod();
  const periodStart = req.reportingPeriodStart ?? defaults.start;
  const periodEnd = req.reportingPeriodEnd ?? defaults.end;
  const pool = requirePgPool();

  try {
    const [bRes, scoped] = await Promise.all([
      pool.query(`SELECT * FROM buildings WHERE organization_id = $1::uuid ORDER BY name ASC`, [
        organization.id,
      ]),
      fetchCompleteScopeInputs({
        scope: "ORGANIZATION",
        organizationId: organization.id,
        buildingId: null,
        periodStart,
        periodEnd,
      }),
    ]);

    const buildings = bRes.rows.map(mapRowToBuildingRecord);
    const rating = evaluatePerformanceRating({
      scope: "ORGANIZATION",
      organization,
      buildings,
      waterAssets: scoped.assets,
      ledgerEntries: scoped.ledgerEntries,
      inspections: scoped.inspections,
      workOrders: scoped.workOrders,
      schedules: scoped.schedules,
      reportingPeriodStart: periodStart,
      reportingPeriodEnd: periodEnd,
      periodRainfallMm: req.periodRainfallMm ?? null,
      periodRainfallProvenance: req.periodRainfallProvenance ?? "MISSING DATA",
      periodRainfallSource: req.periodRainfallSource ?? null,
      periodRainfallRecordedBy: actorId,
      openingStorageL: req.openingStorageL ?? null,
      observedClosingStorageL: req.observedClosingStorageL ?? null,
      observedClosingStorageTimestamp: req.observedClosingStorageTimestamp ?? null,
      observedClosingStorageProvenance: req.observedClosingStorageProvenance ?? "MISSING DATA",
      observedClosingStorageRecordedBy: actorId,
      hvacCoolingPermitted: req.hvacCoolingPermitted,
      methodologyVersion: req.methodologyVersion,
      dataCompletenessVerified: scoped.completenessVerified,
      dataCompletenessNotes: scoped.completenessNotes,
    });

    const snapshot = persistSnapshot ? await persistRatingSnapshot(actorId, rating) : null;
    return {
      organization,
      rating: snapshot ? snapshot.resultSnapshot : rating,
      snapshot,
    };
  } catch (err) {
    wrapDbError(err);
  }
}

export async function getPerformanceRatingSnapshotByIdAuthorized(
  actorId: string,
  snapshotId: string
): Promise<RatingSnapshotSummaryRecord> {
  if (!UUID_REGEX.test(snapshotId)) {
    throw new InvalidBuildingPayloadError("Invalid performance rating snapshot ID format.");
  }

  const pool = requirePgPool();
  let row: RatingSnapshotDbRow | undefined;
  try {
    const res = await pool.query<RatingSnapshotDbRow>(
      `SELECT * FROM performance_ratings WHERE id = $1::uuid LIMIT 1`,
      [snapshotId]
    );
    row = res.rows[0];
  } catch (err) {
    wrapDbError(err);
  }

  if (!row) {
    throw new EntityNotFoundError(`Performance rating snapshot '${snapshotId}' was not found.`);
  }

  const snapshot = mapSnapshotRow(row);
  if (snapshot.organizationId) {
    const memberships = await fetchMembershipsForActor(actorId, snapshot.organizationId);
    const auth = authorizeOrgAction({
      actorId,
      organizationId: snapshot.organizationId,
      memberships,
      minimumRole: "VIEWER",
    });
    if (!auth.allowed) {
      throw new ForbiddenTenantAccessError(auth.reason);
    }
  } else if (snapshot.buildingId) {
    await getBuildingByIdAuthorized(actorId, snapshot.buildingId, "VIEWER");
  } else {
    throw new ForbiddenTenantAccessError("Performance rating snapshot lacks tenant ownership.");
  }

  return snapshot;
}

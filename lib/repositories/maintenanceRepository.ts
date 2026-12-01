import type { DataProvenanceClass } from "../domain/buildingTypes";
import { buildMaintenanceIntelligenceSummary } from "../domain/maintenanceIntelligence";
import {
  ASSET_CONDITION_STATES,
  type AssetConditionState,
  type AssetInspectionRecord,
  type InspectionCategory,
  type InspectionSeverity,
  type MaintenanceIntelligenceSummary,
  type MaintenanceRecurrenceKind,
  type MaintenanceScheduleRecord,
  type MaintenanceWaterAssetRecord,
  type MaintenanceWorkOrderRecord,
  type WorkOrderPriority,
  type WorkOrderStatus,
  type WorkOrderStatusHistoryEntry,
} from "../domain/maintenanceTypes";
import {
  CreateAssetInspectionSchema,
  CreateMaintenanceScheduleSchema,
  CreateWorkOrderSchema,
  ExtendedWaterAssetCreateSchema,
  PatchWorkOrderSchema,
  canRoleViewMaintenanceFinancials,
  redactWorkOrderFinancials,
  resolveCostPaisaInput,
  resolveScheduleIntervalDays,
  validateWorkOrderTransition,
} from "../domain/maintenanceValidation";
import type { WaterAssetOwnershipScope, WaterAssetStatus, WaterAssetType } from "../domain/societyTypes";
import {
  authorizeOrgAction,
  type OrganizationMembershipRecord,
  type OrganizationRole,
} from "../security/orgAuth";
import { getBuildingByIdAuthorized, mapRowToBuildingRecord } from "./buildingRepository";
import { getOrganizationByIdAuthorized } from "./organizationRepository";
import {
  EntityNotFoundError,
  ForbiddenTenantAccessError,
  InvalidBuildingPayloadError,
  UUID_REGEX,
  fetchAllKeysetBatches,
  requirePgPool as sharedRequirePgPool,
  wrapDbError as sharedWrapDbError,
} from "./shared";

function requirePgPool() {
  return sharedRequirePgPool(
    "Persistent storage (PostgreSQL) is currently offline. Maintenance, inspection, and work-order records require verified database persistence."
  );
}

function wrapDbError(err: unknown): never {
  return sharedWrapDbError(err, "PostgreSQL maintenance operation failed");
}

function toIso(val: Date | string): string {
  return val instanceof Date ? val.toISOString() : new Date(val).toISOString();
}

function toIsoOrNull(val: Date | string | null | undefined): string | null {
  return val ? toIso(val) : null;
}

interface AssetDbRow {
  id: string;
  organization_id: string | null;
  building_id: string | null;
  building_name?: string | null;
  is_shared_asset: boolean;
  ownership_scope: string;
  name: string;
  asset_type: string;
  capacity_l: number | null;
  current_level_l: number | null;
  status: string;
  condition_state: string | null;
  install_date: Date | string | null;
  manufacturer: string | null;
  model: string | null;
  expected_service_life_years: number | null;
  warranty_expiry: Date | string | null;
  documentation_ref: string | null;
  last_inspection_date: Date | string | null;
  last_maintenance_date: Date | string | null;
  next_scheduled_maintenance_date: Date | string | null;
  last_condition_updated_by: string | null;
  last_condition_updated_at: Date | string | null;
  notes: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

function mapAssetRow(r: AssetDbRow): MaintenanceWaterAssetRecord {
  const cond = r.condition_state ?? "UNKNOWN";
  return {
    id: r.id,
    organizationId: r.organization_id,
    buildingId: r.building_id,
    buildingName: r.building_name ?? null,
    isSharedAsset: Boolean(r.is_shared_asset),
    ownershipScope:
      r.ownership_scope === "ORGANIZATION_SHARED" ? "ORGANIZATION_SHARED" : "BUILDING",
    name: r.name,
    assetType: r.asset_type as WaterAssetType,
    capacityL: r.capacity_l != null ? Number(r.capacity_l) : null,
    currentLevelL: r.current_level_l != null ? Number(r.current_level_l) : null,
    status: (r.status || "UNKNOWN") as WaterAssetStatus,
    conditionState: (ASSET_CONDITION_STATES as readonly string[]).includes(cond)
      ? (cond as AssetConditionState)
      : "UNKNOWN",
    installDate: toIsoOrNull(r.install_date),
    manufacturer: r.manufacturer ?? null,
    model: r.model ?? null,
    expectedServiceLifeYears:
      r.expected_service_life_years != null ? Number(r.expected_service_life_years) : null,
    warrantyExpiry: toIsoOrNull(r.warranty_expiry),
    documentationRef: r.documentation_ref ?? null,
    lastInspectionDate: toIsoOrNull(r.last_inspection_date),
    lastMaintenanceDate: toIsoOrNull(r.last_maintenance_date),
    nextScheduledMaintenanceDate: toIsoOrNull(r.next_scheduled_maintenance_date),
    lastConditionUpdatedBy: r.last_condition_updated_by ?? null,
    lastConditionUpdatedAt: toIsoOrNull(r.last_condition_updated_at),
    notes: r.notes ?? null,
    createdAt: toIso(r.created_at),
    updatedAt: toIso(r.updated_at),
  };
}

interface InspectionDbRow {
  id: string;
  water_asset_id: string;
  asset_name?: string | null;
  organization_id: string | null;
  building_id: string | null;
  building_name?: string | null;
  inspection_date: Date | string;
  inspector_actor_id: string;
  inspection_category: string;
  observed_condition: string;
  operational_status: string;
  identified_defects: string | null;
  severity: string;
  recommended_action: string | null;
  notes: string | null;
  evidence_ref: string | null;
  next_inspection_date: Date | string | null;
  provenance_class: string;
  created_at: Date | string;
}

function mapInspectionRow(r: InspectionDbRow): AssetInspectionRecord {
  return {
    id: r.id,
    waterAssetId: r.water_asset_id,
    assetName: r.asset_name ?? null,
    organizationId: r.organization_id,
    buildingId: r.building_id,
    buildingName: r.building_name ?? null,
    inspectionDate: toIso(r.inspection_date),
    inspectorActorId: r.inspector_actor_id,
    inspectionCategory: r.inspection_category as InspectionCategory,
    observedCondition: r.observed_condition as AssetConditionState,
    operationalStatus: r.operational_status as WaterAssetStatus,
    identifiedDefects: r.identified_defects ?? null,
    severity: r.severity as InspectionSeverity,
    recommendedAction: r.recommended_action ?? null,
    notes: r.notes ?? null,
    evidenceRef: r.evidence_ref ?? null,
    nextInspectionDate: toIsoOrNull(r.next_inspection_date),
    provenanceClass: r.provenance_class as DataProvenanceClass,
    createdAt: toIso(r.created_at),
  };
}

interface WorkOrderDbRow {
  id: string;
  water_asset_id: string;
  asset_name?: string | null;
  ownership_scope?: string | null;
  organization_id: string | null;
  building_id: string | null;
  building_name?: string | null;
  title: string;
  description: string | null;
  priority: string;
  status: string;
  reported_issue: string | null;
  assigned_to: string | null;
  target_completion_date: Date | string | null;
  actual_completion_date: Date | string | null;
  resolution_notes: string | null;
  estimated_cost_paisa: string | number | null;
  actual_cost_paisa: string | number | null;
  supporting_evidence: string | null;
  status_history: unknown;
  created_by: string;
  updated_by: string;
  created_at: Date | string;
  updated_at: Date | string;
}

function mapWorkOrderRow(r: WorkOrderDbRow): MaintenanceWorkOrderRecord {
  const historyRaw =
    typeof r.status_history === "string"
      ? (JSON.parse(r.status_history) as WorkOrderStatusHistoryEntry[])
      : Array.isArray(r.status_history)
        ? (r.status_history as WorkOrderStatusHistoryEntry[])
        : [];

  return {
    id: r.id,
    waterAssetId: r.water_asset_id,
    assetName: r.asset_name ?? null,
    ownershipScope:
      r.ownership_scope === "ORGANIZATION_SHARED" || r.ownership_scope === "BUILDING"
        ? (r.ownership_scope as WaterAssetOwnershipScope)
        : null,
    organizationId: r.organization_id,
    buildingId: r.building_id,
    buildingName: r.building_name ?? null,
    title: r.title,
    description: r.description ?? null,
    priority: r.priority as WorkOrderPriority,
    status: r.status as WorkOrderStatus,
    reportedIssue: r.reported_issue ?? null,
    assignedTo: r.assigned_to ?? null,
    targetCompletionDate: toIsoOrNull(r.target_completion_date),
    actualCompletionDate: toIsoOrNull(r.actual_completion_date),
    resolutionNotes: r.resolution_notes ?? null,
    estimatedCostPaisa: r.estimated_cost_paisa != null ? Number(r.estimated_cost_paisa) : null,
    actualCostPaisa: r.actual_cost_paisa != null ? Number(r.actual_cost_paisa) : null,
    supportingEvidence: r.supporting_evidence ?? null,
    statusHistory: historyRaw,
    createdBy: r.created_by,
    updatedBy: r.updated_by,
    createdAt: toIso(r.created_at),
    updatedAt: toIso(r.updated_at),
  };
}

interface ScheduleDbRow {
  id: string;
  water_asset_id: string;
  asset_name?: string | null;
  ownership_scope?: string | null;
  organization_id: string | null;
  building_id: string | null;
  building_name?: string | null;
  title: string;
  description: string | null;
  recurrence_kind: string;
  interval_days: number | null;
  next_due_date: Date | string;
  last_executed_date: Date | string | null;
  active: boolean;
  created_by: string;
  created_at: Date | string;
  updated_at: Date | string;
}

function mapScheduleRow(r: ScheduleDbRow): MaintenanceScheduleRecord {
  return {
    id: r.id,
    waterAssetId: r.water_asset_id,
    assetName: r.asset_name ?? null,
    ownershipScope:
      r.ownership_scope === "ORGANIZATION_SHARED" || r.ownership_scope === "BUILDING"
        ? (r.ownership_scope as WaterAssetOwnershipScope)
        : null,
    organizationId: r.organization_id,
    buildingId: r.building_id,
    buildingName: r.building_name ?? null,
    title: r.title,
    description: r.description ?? null,
    recurrenceKind: r.recurrence_kind as MaintenanceRecurrenceKind,
    intervalDays: r.interval_days != null ? Number(r.interval_days) : null,
    nextDueDate: toIso(r.next_due_date),
    lastExecutedDate: toIsoOrNull(r.last_executed_date),
    active: Boolean(r.active),
    createdBy: r.created_by,
    createdAt: toIso(r.created_at),
    updatedAt: toIso(r.updated_at),
  };
}

async function fetchMembershipsForActor(
  actorId: string,
  organizationId: string
): Promise<OrganizationMembershipRecord[]> {
  const pool = requirePgPool();
  const res = await pool.query<{
    id: string;
    organization_id: string;
    actor_id: string;
    role: string;
    status: string;
  }>(
    `SELECT id, organization_id, actor_id, role, status
     FROM organization_memberships
     WHERE actor_id = $1 AND organization_id = $2 AND status = 'ACTIVE'`,
    [actorId, organizationId]
  );
  return res.rows.map((r) => ({
    id: r.id,
    organizationId: r.organization_id,
    actorId: r.actor_id,
    role: r.role as OrganizationRole,
    status: r.status as "ACTIVE" | "SUSPENDED" | "REVOKED",
  }));
}

async function resolveAssetAuthorized(
  actorId: string,
  assetId: string,
  minimumRole: OrganizationRole
): Promise<{ asset: MaintenanceWaterAssetRecord; actorRole: OrganizationRole }> {
  if (!UUID_REGEX.test(assetId)) {
    throw new InvalidBuildingPayloadError("Invalid water asset ID format.");
  }
  const pool = requirePgPool();
  let row: AssetDbRow | undefined;
  try {
    const res = await pool.query<AssetDbRow>(
      `SELECT wa.*, b.name AS building_name
       FROM water_assets wa
       LEFT JOIN buildings b ON b.id = wa.building_id
       WHERE wa.id = $1::uuid
       LIMIT 1`,
      [assetId]
    );
    row = res.rows[0];
  } catch (err) {
    wrapDbError(err);
  }

  if (!row) {
    throw new EntityNotFoundError(`Water asset '${assetId}' was not found.`);
  }

  const asset = mapAssetRow(row);
  if (asset.organizationId) {
    const memberships = await fetchMembershipsForActor(actorId, asset.organizationId);
    const auth = authorizeOrgAction({
      actorId,
      organizationId: asset.organizationId,
      memberships,
      minimumRole,
    });
    if (!auth.allowed || !auth.role) {
      throw new ForbiddenTenantAccessError(auth.reason);
    }
    return { asset, actorRole: auth.role };
  }

  if (asset.buildingId) {
    await getBuildingByIdAuthorized(actorId, asset.buildingId, minimumRole);
    return { asset, actorRole: "OWNER_ADMIN" };
  }

  throw new ForbiddenTenantAccessError("Water asset lacks a valid organization or building scope.");
}

export async function registerExtendedWaterAssetAuthorized(
  actorId: string,
  rawBody: unknown
): Promise<MaintenanceWaterAssetRecord> {
  const parsed = ExtendedWaterAssetCreateSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new InvalidBuildingPayloadError(parsed.error.issues.map((i) => i.message).join("; "));
  }
  const input = parsed.data;
  let orgId = input.organizationId ?? null;

  if (orgId) {
    await getOrganizationByIdAuthorized(actorId, orgId, "FACILITY_MANAGER");
  }
  if (input.buildingId) {
    const bldg = await getBuildingByIdAuthorized(actorId, input.buildingId, "FACILITY_MANAGER");
    if (orgId && bldg.organizationId && bldg.organizationId !== orgId) {
      throw new ForbiddenTenantAccessError("Building does not belong to specified organization.");
    }
    if (!orgId) orgId = bldg.organizationId ?? null;
  }

  const isShared = input.ownershipScope === "ORGANIZATION_SHARED";
  const pool = requirePgPool();
  try {
    const res = await pool.query<AssetDbRow>(
      `INSERT INTO water_assets (
        organization_id, building_id, is_shared_asset, ownership_scope,
        name, asset_type, capacity_l, current_level_l, status,
        condition_state, install_date, manufacturer, model,
        expected_service_life_years, warranty_expiry, documentation_ref, notes
      ) VALUES (
        $1::uuid, $2::uuid, $3, $4,
        $5, $6, $7, $8, $9,
        $10, $11::timestamptz, $12, $13,
        $14, $15::timestamptz, $16, $17
      )
      RETURNING *`,
      [
        orgId,
        isShared ? null : input.buildingId ?? null,
        isShared,
        input.ownershipScope,
        input.name,
        input.assetType,
        input.capacityL ?? null,
        input.currentLevelL ?? null,
        input.status,
        input.conditionState,
        input.installDate ?? null,
        input.manufacturer ?? null,
        input.model ?? null,
        input.expectedServiceLifeYears ?? null,
        input.warrantyExpiry ?? null,
        input.documentationRef ?? null,
        input.notes ?? null,
      ]
    );
    return mapAssetRow(res.rows[0]);
  } catch (err) {
    wrapDbError(err);
  }
}

async function fetchCompleteMaintenanceTables(params: {
  scope: "ORGANIZATION" | "BUILDING";
  scopeId: string;
}): Promise<{
  assets: AssetDbRow[];
  inspections: InspectionDbRow[];
  workOrders: WorkOrderDbRow[];
  schedules: ScheduleDbRow[];
}> {
  const pool = requirePgPool();
  const assetWhere =
    params.scope === "BUILDING"
      ? `wa.building_id = $1::uuid AND wa.ownership_scope = 'BUILDING'`
      : `wa.organization_id = $1::uuid`;
  const col = params.scope === "BUILDING" ? "building_id" : "organization_id";

  const [aBatch, iBatch, wBatch, sBatch] = await Promise.all([
    fetchAllKeysetBatches<AssetDbRow, { ts: string; id: string }>({
      batchSize: 500,
      getRowId: (r) => r.id,
      getCursor: (r) => ({ ts: toIso(r.created_at), id: r.id }),
      fetchBatch: async (cursor, limit) => {
        const res = cursor
          ? await pool.query<AssetDbRow>(
            `SELECT wa.*, b.name AS building_name FROM water_assets wa
               LEFT JOIN buildings b ON b.id = wa.building_id
               WHERE ${assetWhere} AND (wa.created_at, wa.id) > ($2::timestamptz, $3::uuid)
               ORDER BY wa.created_at ASC, wa.id ASC LIMIT $4`,
            [params.scopeId, cursor.ts, cursor.id, limit]
          )
          : await pool.query<AssetDbRow>(
            `SELECT wa.*, b.name AS building_name FROM water_assets wa
               LEFT JOIN buildings b ON b.id = wa.building_id
               WHERE ${assetWhere}
               ORDER BY wa.created_at ASC, wa.id ASC LIMIT $2`,
            [params.scopeId, limit]
          );
        return res.rows;
      },
    }),
    fetchAllKeysetBatches<InspectionDbRow, { ts: string; id: string }>({
      batchSize: 500,
      getRowId: (r) => r.id,
      getCursor: (r) => ({ ts: toIso(r.created_at), id: r.id }),
      fetchBatch: async (cursor, limit) => {
        const res = cursor
          ? await pool.query<InspectionDbRow>(
            `SELECT ai.*, wa.name AS asset_name, b.name AS building_name FROM asset_inspections ai
               LEFT JOIN water_assets wa ON wa.id = ai.water_asset_id
               LEFT JOIN buildings b ON b.id = ai.building_id
               WHERE ai.${col} = $1::uuid AND (ai.created_at, ai.id) > ($2::timestamptz, $3::uuid)
               ORDER BY ai.created_at ASC, ai.id ASC LIMIT $4`,
            [params.scopeId, cursor.ts, cursor.id, limit]
          )
          : await pool.query<InspectionDbRow>(
            `SELECT ai.*, wa.name AS asset_name, b.name AS building_name FROM asset_inspections ai
               LEFT JOIN water_assets wa ON wa.id = ai.water_asset_id
               LEFT JOIN buildings b ON b.id = ai.building_id
               WHERE ai.${col} = $1::uuid
               ORDER BY ai.created_at ASC, ai.id ASC LIMIT $2`,
            [params.scopeId, limit]
          );
        return res.rows;
      },
    }),
    fetchAllKeysetBatches<WorkOrderDbRow, { ts: string; id: string }>({
      batchSize: 500,
      getRowId: (r) => r.id,
      getCursor: (r) => ({ ts: toIso(r.created_at), id: r.id }),
      fetchBatch: async (cursor, limit) => {
        const res = cursor
          ? await pool.query<WorkOrderDbRow>(
            `SELECT wo.*, wa.name AS asset_name, wa.ownership_scope, b.name AS building_name FROM maintenance_work_orders wo
               LEFT JOIN water_assets wa ON wa.id = wo.water_asset_id
               LEFT JOIN buildings b ON b.id = wo.building_id
               WHERE wo.${col} = $1::uuid AND (wo.created_at, wo.id) > ($2::timestamptz, $3::uuid)
               ORDER BY wo.created_at ASC, wo.id ASC LIMIT $4`,
            [params.scopeId, cursor.ts, cursor.id, limit]
          )
          : await pool.query<WorkOrderDbRow>(
            `SELECT wo.*, wa.name AS asset_name, wa.ownership_scope, b.name AS building_name FROM maintenance_work_orders wo
               LEFT JOIN water_assets wa ON wa.id = wo.water_asset_id
               LEFT JOIN buildings b ON b.id = wo.building_id
               WHERE wo.${col} = $1::uuid
               ORDER BY wo.created_at ASC, wo.id ASC LIMIT $2`,
            [params.scopeId, limit]
          );
        return res.rows;
      },
    }),
    fetchAllKeysetBatches<ScheduleDbRow, { ts: string; id: string }>({
      batchSize: 500,
      getRowId: (r) => r.id,
      getCursor: (r) => ({ ts: toIso(r.created_at), id: r.id }),
      fetchBatch: async (cursor, limit) => {
        const res = cursor
          ? await pool.query<ScheduleDbRow>(
            `SELECT ms.*, wa.name AS asset_name, wa.ownership_scope, b.name AS building_name FROM maintenance_schedules ms
               LEFT JOIN water_assets wa ON wa.id = ms.water_asset_id
               LEFT JOIN buildings b ON b.id = ms.building_id
               WHERE ms.${col} = $1::uuid AND (ms.created_at, ms.id) > ($2::timestamptz, $3::uuid)
               ORDER BY ms.created_at ASC, ms.id ASC LIMIT $4`,
            [params.scopeId, cursor.ts, cursor.id, limit]
          )
          : await pool.query<ScheduleDbRow>(
            `SELECT ms.*, wa.name AS asset_name, wa.ownership_scope, b.name AS building_name FROM maintenance_schedules ms
               LEFT JOIN water_assets wa ON wa.id = ms.water_asset_id
               LEFT JOIN buildings b ON b.id = ms.building_id
               WHERE ms.${col} = $1::uuid
               ORDER BY ms.created_at ASC, ms.id ASC LIMIT $2`,
            [params.scopeId, limit]
          );
        return res.rows;
      },
    }),
  ]);

  return {
    assets: aBatch.rows,
    inspections: iBatch.rows,
    workOrders: wBatch.rows,
    schedules: sBatch.rows,
  };
}

export async function getOrganizationMaintenanceOverviewAuthorized(
  actorId: string,
  orgIdOrKey: string,
  options: { page?: number; pageSize?: number } = {}
): Promise<{
  organization: Awaited<ReturnType<typeof getOrganizationByIdAuthorized>>;
  assets: MaintenanceWaterAssetRecord[];
  inspections: AssetInspectionRecord[];
  workOrders: MaintenanceWorkOrderRecord[];
  schedules: MaintenanceScheduleRecord[];
  summary: MaintenanceIntelligenceSummary;
  financialsRedacted: boolean;
  pagination: {
    page: number;
    pageSize: number;
    totalAssets: number;
    totalInspections: number;
    totalWorkOrders: number;
    totalSchedules: number;
    hasMore: boolean;
  };
}> {
  const org = await getOrganizationByIdAuthorized(actorId, orgIdOrKey, "VIEWER");
  const canViewFinancials = canRoleViewMaintenanceFinancials(org.actorRole ?? "VIEWER");
  const page = Math.max(1, Math.trunc(options.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(options.pageSize ?? 50)));
  const offset = (page - 1) * pageSize;

  const pool = requirePgPool();
  try {
    const [bRes, complete] = await Promise.all([
      pool.query(`SELECT * FROM buildings WHERE organization_id = $1::uuid ORDER BY name ASC`, [
        org.id,
      ]),
      fetchCompleteMaintenanceTables({ scope: "ORGANIZATION", scopeId: org.id }),
    ]);

    const buildings = bRes.rows.map(mapRowToBuildingRecord);
    const allAssets = complete.assets.map(mapAssetRow);
    const allInspections = complete.inspections.map(mapInspectionRow);
    const allRawWorkOrders = complete.workOrders.map(mapWorkOrderRow);
    const allSchedules = complete.schedules.map(mapScheduleRow);

    const summary = buildMaintenanceIntelligenceSummary({
      scope: "ORGANIZATION",
      organization: org,
      buildings,
      assets: allAssets,
      inspections: allInspections,
      workOrders: allRawWorkOrders,
      schedules: allSchedules,
      financialsRedacted: !canViewFinancials,
    });

    const assets = [...allAssets]
      .sort((a, b) => Number(b.isSharedAsset) - Number(a.isSharedAsset) || b.createdAt.localeCompare(a.createdAt))
      .slice(offset, offset + pageSize);
    const inspections = [...allInspections]
      .sort((a, b) => b.inspectionDate.localeCompare(a.inspectionDate))
      .slice(offset, offset + pageSize);
    const workOrders = [...allRawWorkOrders]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(offset, offset + pageSize)
      .map((wo) => redactWorkOrderFinancials(wo, canViewFinancials));
    const schedules = [...allSchedules]
      .sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate))
      .slice(offset, offset + pageSize);

    const hasMore =
      offset + pageSize < allAssets.length ||
      offset + pageSize < allInspections.length ||
      offset + pageSize < allRawWorkOrders.length ||
      offset + pageSize < allSchedules.length;

    return {
      organization: org,
      assets,
      inspections,
      workOrders,
      schedules,
      summary,
      financialsRedacted: !canViewFinancials,
      pagination: {
        page,
        pageSize,
        totalAssets: allAssets.length,
        totalInspections: allInspections.length,
        totalWorkOrders: allRawWorkOrders.length,
        totalSchedules: allSchedules.length,
        hasMore,
      },
    };
  } catch (err) {
    wrapDbError(err);
  }
}

export async function getBuildingMaintenanceOverviewAuthorized(
  actorId: string,
  buildingIdOrKey: string
): Promise<{
  building: Awaited<ReturnType<typeof getBuildingByIdAuthorized>>;
  assets: MaintenanceWaterAssetRecord[];
  inspections: AssetInspectionRecord[];
  workOrders: MaintenanceWorkOrderRecord[];
  schedules: MaintenanceScheduleRecord[];
  summary: MaintenanceIntelligenceSummary;
  financialsRedacted: boolean;
}> {
  const building = await getBuildingByIdAuthorized(actorId, buildingIdOrKey, "VIEWER");
  let actorRole: OrganizationRole = "OWNER_ADMIN";
  if (building.organizationId) {
    const memberships = await fetchMembershipsForActor(actorId, building.organizationId);
    const auth = authorizeOrgAction({
      actorId,
      organizationId: building.organizationId,
      memberships,
      minimumRole: "VIEWER",
    });
    actorRole = auth.role ?? "VIEWER";
  }
  const canViewFinancials = canRoleViewMaintenanceFinancials(actorRole);

  try {
    const complete = await fetchCompleteMaintenanceTables({
      scope: "BUILDING",
      scopeId: building.id,
    });

    const assets = complete.assets.map(mapAssetRow).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const inspections = complete.inspections.map(mapInspectionRow).sort((a, b) => b.inspectionDate.localeCompare(a.inspectionDate));
    const rawWorkOrders = complete.workOrders.map(mapWorkOrderRow).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const workOrders = rawWorkOrders.map((wo) =>
      redactWorkOrderFinancials(wo, canViewFinancials)
    );
    const schedules = complete.schedules.map(mapScheduleRow).sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate));

    const summary = buildMaintenanceIntelligenceSummary({
      scope: "BUILDING",
      buildings: [building],
      assets,
      inspections,
      workOrders: rawWorkOrders,
      schedules,
      financialsRedacted: !canViewFinancials,
    });

    return {
      building,
      assets,
      inspections,
      workOrders,
      schedules,
      summary,
      financialsRedacted: !canViewFinancials,
    };
  } catch (err) {
    wrapDbError(err);
  }
}

export async function getAssetMaintenanceHistoryAuthorized(
  actorId: string,
  assetId: string
): Promise<{
  asset: MaintenanceWaterAssetRecord;
  inspections: AssetInspectionRecord[];
  workOrders: MaintenanceWorkOrderRecord[];
  schedules: MaintenanceScheduleRecord[];
  financialsRedacted: boolean;
}> {
  const { asset, actorRole } = await resolveAssetAuthorized(actorId, assetId, "VIEWER");
  const canViewFinancials = canRoleViewMaintenanceFinancials(actorRole);
  const pool = requirePgPool();

  try {
    const [iRes, wRes, sRes] = await Promise.all([
      pool.query<InspectionDbRow>(
        `SELECT * FROM asset_inspections WHERE water_asset_id = $1::uuid ORDER BY inspection_date DESC LIMIT 100`,
        [asset.id]
      ),
      pool.query<WorkOrderDbRow>(
        `SELECT * FROM maintenance_work_orders WHERE water_asset_id = $1::uuid ORDER BY created_at DESC LIMIT 100`,
        [asset.id]
      ),
      pool.query<ScheduleDbRow>(
        `SELECT * FROM maintenance_schedules WHERE water_asset_id = $1::uuid ORDER BY next_due_date ASC LIMIT 50`,
        [asset.id]
      ),
    ]);

    return {
      asset,
      inspections: iRes.rows.map(mapInspectionRow),
      workOrders: wRes.rows.map((r) => redactWorkOrderFinancials(mapWorkOrderRow(r), canViewFinancials)),
      schedules: sRes.rows.map(mapScheduleRow),
      financialsRedacted: !canViewFinancials,
    };
  } catch (err) {
    wrapDbError(err);
  }
}

export async function createAssetInspectionAuthorized(
  actorId: string,
  assetId: string,
  rawBody: unknown
): Promise<{
  inspection: AssetInspectionRecord;
  updatedAsset: MaintenanceWaterAssetRecord;
}> {
  const parsed = CreateAssetInspectionSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new InvalidBuildingPayloadError(parsed.error.issues.map((i) => i.message).join("; "));
  }
  const input = parsed.data;
  const { asset } = await resolveAssetAuthorized(actorId, assetId, "MAINTENANCE_OPERATOR");

  const pool = requirePgPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const inspRes = await client.query<InspectionDbRow>(
      `INSERT INTO asset_inspections (
        water_asset_id, organization_id, building_id, inspection_date,
        inspector_actor_id, inspection_category, observed_condition,
        operational_status, identified_defects, severity,
        recommended_action, notes, evidence_ref,
        next_inspection_date, provenance_class
      ) VALUES (
        $1::uuid, $2::uuid, $3::uuid, $4::timestamptz,
        $5, $6, $7,
        $8, $9, $10,
        $11, $12, $13,
        $14::timestamptz, $15
      )
      RETURNING *`,
      [
        asset.id,
        asset.organizationId,
        asset.buildingId,
        new Date(input.inspectionDate).toISOString(),
        actorId,
        input.inspectionCategory,
        input.observedCondition,
        input.operationalStatus,
        input.identifiedDefects ?? null,
        input.severity,
        input.recommendedAction ?? null,
        input.notes ?? null,
        input.evidenceRef ?? null,
        input.nextInspectionDate ? new Date(input.nextInspectionDate).toISOString() : null,
        input.provenanceClass,
      ]
    );

    const updRes = await client.query<AssetDbRow>(
      `UPDATE water_assets
       SET condition_state = $2,
           status = $3,
           last_inspection_date = GREATEST(COALESCE(last_inspection_date, $4::timestamptz), $4::timestamptz),
           last_condition_updated_by = $5,
           last_condition_updated_at = clock_timestamp(),
           updated_at = clock_timestamp()
       WHERE id = $1::uuid
       RETURNING *`,
      [
        asset.id,
        input.observedCondition,
        input.operationalStatus,
        new Date(input.inspectionDate).toISOString(),
        actorId,
      ]
    );

    await client.query("COMMIT");
    return {
      inspection: mapInspectionRow(inspRes.rows[0]),
      updatedAsset: mapAssetRow(updRes.rows[0]),
    };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore rollback failure
    }
    wrapDbError(err);
  } finally {
    client.release();
  }
}

export async function createWorkOrderAuthorized(
  actorId: string,
  assetId: string,
  rawBody: unknown
): Promise<MaintenanceWorkOrderRecord> {
  const parsed = CreateWorkOrderSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new InvalidBuildingPayloadError(parsed.error.issues.map((i) => i.message).join("; "));
  }
  const input = parsed.data;
  const { asset, actorRole } = await resolveAssetAuthorized(actorId, assetId, "MAINTENANCE_OPERATOR");

  let estimatedCostPaisa: number | null = null;
  try {
    estimatedCostPaisa = resolveCostPaisaInput(input.estimatedCostPaisa, input.estimatedCostInr);
  } catch (err) {
    throw new InvalidBuildingPayloadError(err instanceof Error ? err.message : "Invalid cost value.");
  }

  if (
    estimatedCostPaisa != null &&
    estimatedCostPaisa > 0 &&
    !canRoleViewMaintenanceFinancials(actorRole)
  ) {
    throw new ForbiddenTenantAccessError(
      "MAINTENANCE_OPERATOR cannot assign financial budgets on work orders."
    );
  }

  const initialHistory: WorkOrderStatusHistoryEntry[] = [
    {
      fromStatus: null,
      toStatus: input.assignedTo ? "ASSIGNED" : "OPEN",
      changedBy: actorId,
      changedAt: new Date().toISOString(),
      reason: "Work order created",
    },
  ];

  const pool = requirePgPool();
  try {
    const res = await pool.query<WorkOrderDbRow>(
      `INSERT INTO maintenance_work_orders (
        water_asset_id, organization_id, building_id, title, description,
        priority, status, reported_issue, assigned_to, target_completion_date,
        estimated_cost_paisa, supporting_evidence, status_history, created_by, updated_by
      ) VALUES (
        $1::uuid, $2::uuid, $3::uuid, $4, $5,
        $6, $7, $8, $9, $10::timestamptz,
        $11, $12, $13::jsonb, $14, $14
      )
      RETURNING *`,
      [
        asset.id,
        asset.organizationId,
        asset.buildingId,
        input.title,
        input.description ?? null,
        input.priority,
        input.assignedTo ? "ASSIGNED" : "OPEN",
        input.reportedIssue ?? null,
        input.assignedTo ?? null,
        input.targetCompletionDate ? new Date(input.targetCompletionDate).toISOString() : null,
        estimatedCostPaisa !== null ? estimatedCostPaisa.toString() : null,
        input.supportingEvidence ?? null,
        JSON.stringify(initialHistory),
        actorId,
      ]
    );
    return redactWorkOrderFinancials(
      mapWorkOrderRow(res.rows[0]),
      canRoleViewMaintenanceFinancials(actorRole)
    );
  } catch (err) {
    wrapDbError(err);
  }
}

export async function updateWorkOrderAuthorized(
  actorId: string,
  workOrderId: string,
  rawBody: unknown
): Promise<MaintenanceWorkOrderRecord> {
  if (!UUID_REGEX.test(workOrderId)) {
    throw new InvalidBuildingPayloadError("Invalid work order ID format.");
  }
  const parsed = PatchWorkOrderSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new InvalidBuildingPayloadError(parsed.error.issues.map((i) => i.message).join("; "));
  }
  const input = parsed.data;

  const pool = requirePgPool();
  let existingRow: WorkOrderDbRow | undefined;
  try {
    const res = await pool.query<WorkOrderDbRow>(
      `SELECT * FROM maintenance_work_orders WHERE id = $1::uuid LIMIT 1`,
      [workOrderId]
    );
    existingRow = res.rows[0];
  } catch (err) {
    wrapDbError(err);
  }
  if (!existingRow) {
    throw new EntityNotFoundError(`Work order '${workOrderId}' was not found.`);
  }

  const existing = mapWorkOrderRow(existingRow);
  const { actorRole } = await resolveAssetAuthorized(
    actorId,
    existing.waterAssetId,
    "MAINTENANCE_OPERATOR"
  );
  const canFinancials = canRoleViewMaintenanceFinancials(actorRole);

  let nextActualPaisa: number | null | undefined = undefined;
  let nextEstPaisa: number | null | undefined = undefined;
  try {
    if (input.actualCostPaisa !== undefined || input.actualCostInr !== undefined) {
      nextActualPaisa = resolveCostPaisaInput(input.actualCostPaisa, input.actualCostInr);
    }
    if (input.estimatedCostPaisa !== undefined || input.estimatedCostInr !== undefined) {
      nextEstPaisa = resolveCostPaisaInput(input.estimatedCostPaisa, input.estimatedCostInr);
    }
  } catch (err) {
    throw new InvalidBuildingPayloadError(err instanceof Error ? err.message : "Invalid cost input.");
  }

  if ((nextActualPaisa !== undefined || nextEstPaisa !== undefined) && !canFinancials) {
    throw new ForbiddenTenantAccessError(
      "MAINTENANCE_OPERATOR cannot modify work-order financial budgets or incurred costs."
    );
  }

  const nextStatus = input.status ?? existing.status;
  const transitionCheck = validateWorkOrderTransition({
    fromStatus: existing.status,
    toStatus: nextStatus,
    actorRole,
    reason: input.reason,
    reopenWithAudit: input.reopenWithAudit,
  });

  if (!transitionCheck.allowed) {
    if (transitionCheck.reason?.startsWith("Role ")) {
      throw new ForbiddenTenantAccessError(transitionCheck.reason);
    }
    throw new InvalidBuildingPayloadError(transitionCheck.reason ?? "Invalid status transition.");
  }

  const updatedHistory = [...existing.statusHistory];
  if (nextStatus !== existing.status) {
    updatedHistory.push({
      fromStatus: existing.status,
      toStatus: nextStatus,
      changedBy: actorId,
      changedAt: new Date().toISOString(),
      reason: input.reason ?? (transitionCheck.isReopenAudit ? "Audited reopen" : null),
    });
  }

  const completedIso =
    nextStatus === "COMPLETED"
      ? input.actualCompletionDate
        ? new Date(input.actualCompletionDate).toISOString()
        : existing.actualCompletionDate ?? new Date().toISOString()
      : transitionCheck.isReopenAudit
        ? null
        : existing.actualCompletionDate;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const res = await client.query<WorkOrderDbRow>(
      `UPDATE maintenance_work_orders
       SET status = $2,
           priority = $3,
           assigned_to = $4,
           target_completion_date = $5::timestamptz,
           actual_completion_date = $6::timestamptz,
           resolution_notes = $7,
           estimated_cost_paisa = $8,
           actual_cost_paisa = $9,
           supporting_evidence = $10,
           status_history = $11::jsonb,
           updated_by = $12,
           updated_at = clock_timestamp()
       WHERE id = $1::uuid
       RETURNING *`,
      [
        existing.id,
        nextStatus,
        input.priority ?? existing.priority,
        input.assignedTo !== undefined ? input.assignedTo : existing.assignedTo,
        input.targetCompletionDate !== undefined
          ? input.targetCompletionDate
            ? new Date(input.targetCompletionDate).toISOString()
            : null
          : existing.targetCompletionDate,
        completedIso,
        input.resolutionNotes !== undefined ? input.resolutionNotes : existing.resolutionNotes,
        nextEstPaisa !== undefined
          ? nextEstPaisa !== null
            ? nextEstPaisa.toString()
            : null
          : existing.estimatedCostPaisa !== null
            ? existing.estimatedCostPaisa.toString()
            : null,
        nextActualPaisa !== undefined
          ? nextActualPaisa !== null
            ? nextActualPaisa.toString()
            : null
          : existing.actualCostPaisa !== null
            ? existing.actualCostPaisa.toString()
            : null,
        input.supportingEvidence !== undefined
          ? input.supportingEvidence
          : existing.supportingEvidence,
        JSON.stringify(updatedHistory),
        actorId,
      ]
    );

    if (nextStatus === "COMPLETED") {
      await client.query(
        `UPDATE water_assets
         SET last_maintenance_date = COALESCE($2::timestamptz, clock_timestamp()),
             updated_at = clock_timestamp()
         WHERE id = $1::uuid`,
        [existing.waterAssetId, completedIso]
      );
    }

    await client.query("COMMIT");
    return redactWorkOrderFinancials(mapWorkOrderRow(res.rows[0]), canFinancials);
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore rollback failure
    }
    wrapDbError(err);
  } finally {
    client.release();
  }
}

export async function createMaintenanceScheduleAuthorized(
  actorId: string,
  assetId: string,
  rawBody: unknown
): Promise<MaintenanceScheduleRecord> {
  const parsed = CreateMaintenanceScheduleSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new InvalidBuildingPayloadError(parsed.error.issues.map((i) => i.message).join("; "));
  }
  const input = parsed.data;
  const { asset } = await resolveAssetAuthorized(actorId, assetId, "FACILITY_MANAGER");

  const intervalDays = resolveScheduleIntervalDays(input.recurrenceKind, input.intervalDays);
  const nextDueIso = new Date(input.nextDueDate).toISOString();

  const pool = requirePgPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const res = await client.query<ScheduleDbRow>(
      `INSERT INTO maintenance_schedules (
        water_asset_id, organization_id, building_id, title, description,
        recurrence_kind, interval_days, next_due_date, active, created_by
      ) VALUES (
        $1::uuid, $2::uuid, $3::uuid, $4, $5,
        $6, $7, $8::timestamptz, $9, $10
      )
      RETURNING *`,
      [
        asset.id,
        asset.organizationId,
        asset.buildingId,
        input.title,
        input.description ?? null,
        input.recurrenceKind,
        intervalDays,
        nextDueIso,
        input.active,
        actorId,
      ]
    );

    if (input.active) {
      await client.query(
        `UPDATE water_assets
         SET next_scheduled_maintenance_date = LEAST(
           COALESCE(next_scheduled_maintenance_date, $2::timestamptz),
           $2::timestamptz
         ),
         updated_at = clock_timestamp()
         WHERE id = $1::uuid`,
        [asset.id, nextDueIso]
      );
    }

    await client.query("COMMIT");
    return mapScheduleRow(res.rows[0]);
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore
    }
    wrapDbError(err);
  } finally {
    client.release();
  }
}

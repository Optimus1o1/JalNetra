import { getBuildingByIdAuthorized } from "./buildingRepository";
import { getOrganizationByIdAuthorized } from "./organizationRepository";
import {
  DuplicateResourceError,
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
    "Persistent storage (PostgreSQL) is currently offline. Water ledger and financial records require verified database persistence."
  );
}

function wrapDbError(err: unknown): never {
  return sharedWrapDbError(err, "PostgreSQL water ledger operation failed");
}
import type { DataProvenanceClass } from "../domain/buildingTypes";
import { calculateTankerDependency } from "../domain/tankerDependency";
import { calculateWaterAccountingBalance } from "../domain/waterAccountingBalance";
import { evaluateWaterAlerts } from "../domain/waterAlerts";
import { calculateWaterCostAnalysis } from "../domain/waterCostAnalysis";
import { calculateRainwaterDemandOffset } from "../domain/waterDemandOffset";
import {
  CreateWaterLedgerCorrectionSchema,
  buildWaterLedgerFingerprint,
  normalizeVolumeToLitres,
  redactSensitiveFinancialFields,
  validateAndNormalizeWaterLedgerInput,
  type NormalizedWaterLedgerPayload,
} from "../domain/waterLedgerValidation";
import type {
  OrganizationWaterSummary,
  WaterLedgerEntryRecord,
  WaterLedgerQualityState,
  WaterMeasurementMethod,
  WaterPaymentStatus,
  WaterSourceCategory,
  WaterTransactionType,
  WaterTrendBucket,
  WaterTrendPeriod,
  WaterUsageCategory,
  WaterVolumeUnit,
} from "../domain/waterLedgerTypes";
import {
  aggregateWaterTrends,
  buildConsumptionBreakdown,
  buildSourceDistribution,
} from "../domain/waterTrends";
import {
  authorizeBuildingAccess,
  authorizeOrgAction,
  type OrganizationMembershipRecord,
  type OrganizationRole,
} from "../security/orgAuth";

export function canRoleViewWaterFinancials(role: OrganizationRole | null): boolean {
  return role === "OWNER_ADMIN" || role === "FACILITY_MANAGER";
}

export function canRoleWriteWaterEntry(
  role: OrganizationRole,
  payload: Pick<NormalizedWaterLedgerPayload, "category" | "transactionType" | "costPaisa">
): { allowed: boolean; reason?: string } {
  if (role === "OWNER_ADMIN" || role === "FACILITY_MANAGER") {
    return { allowed: true };
  }
  if (role === "MAINTENANCE_OPERATOR") {
    if (payload.category === "TANKER") {
      return {
        allowed: false,
        reason: "MAINTENANCE_OPERATOR cannot record private tanker financial procurement entries.",
      };
    }
    if (payload.costPaisa != null && payload.costPaisa > 0) {
      return {
        allowed: false,
        reason: "MAINTENANCE_OPERATOR cannot submit monetary billing amounts.",
      };
    }
    const allowedOperationalCategories: WaterSourceCategory[] = [
      "RAINWATER_CAPTURE",
      "RAINWATER_REUSE",
      "RECYCLED_STP",
      "MUNICIPAL",
      "BOREWELL",
      "GROUNDWATER_EXTRACTION",
    ];
    if (!allowedOperationalCategories.includes(payload.category)) {
      return {
        allowed: false,
        reason: `Role MAINTENANCE_OPERATOR cannot create ${payload.category} ledger entries.`,
      };
    }
    return { allowed: true };
  }
  return {
    allowed: false,
    reason: `Role ${role} has read-only water access and cannot create ledger entries.`,
  };
}

interface WaterLedgerDbRow {
  id: string;
  organization_id: string | null;
  building_id: string | null;
  building_name?: string | null;
  water_asset_id: string | null;
  water_asset_name?: string | null;
  water_asset_scope?: string | null;
  entry_date: Date | string;
  recorded_at: Date | string;
  category: string;
  transaction_type: string;
  usage_category: string | null;
  volume_l: number;
  volume_unit: string;
  source_label: string;
  cost_paisa: string | number | null;
  tanker_capacity_l: number | null;
  payment_status: string | null;
  measurement_method: string;
  meter_ref: string | null;
  supplier_ref: string | null;
  supporting_ref: string | null;
  corrects_entry_id: string | null;
  notes: string | null;
  provenance_class: string;
  quality_state: string;
  idempotency_key: string | null;
  fingerprint_hash: string;
  created_by: string;
  created_at: Date | string;
}

function toIso(val: Date | string): string {
  return val instanceof Date ? val.toISOString() : new Date(val).toISOString();
}

export function mapRowToWaterLedgerRecord(row: WaterLedgerDbRow): WaterLedgerEntryRecord {
  let costPaisa: number | null = null;
  if (row.cost_paisa !== null && row.cost_paisa !== undefined) {
    const parsed = Number(row.cost_paisa);
    costPaisa = Number.isSafeInteger(parsed) ? parsed : Math.trunc(parsed);
  }

  return {
    id: row.id,
    organizationId: row.organization_id,
    buildingId: row.building_id,
    buildingName: row.building_name ?? null,
    waterAssetId: row.water_asset_id,
    waterAssetName: row.water_asset_name ?? null,
    waterAssetScope:
      row.water_asset_scope === "ORGANIZATION_SHARED" ||
        row.water_asset_scope === "BUILDING_OWNED"
        ? row.water_asset_scope
        : null,
    entryDate: toIso(row.entry_date),
    recordedAt: toIso(row.recorded_at ?? row.created_at),
    category: row.category as WaterSourceCategory,
    transactionType: (row.transaction_type || "INFLOW") as WaterTransactionType,
    usageCategory: (row.usage_category as WaterUsageCategory | null) ?? null,
    volumeL: Number(row.volume_l),
    volumeUnit: (row.volume_unit === "KL" ? "KL" : "L") as WaterVolumeUnit,
    sourceLabel: row.source_label,
    costPaisa,
    tankerCapacityL: row.tanker_capacity_l != null ? Number(row.tanker_capacity_l) : null,
    paymentStatus: (row.payment_status as WaterPaymentStatus | null) ?? null,
    measurementMethod: (row.measurement_method || "MANUAL_LOG") as WaterMeasurementMethod,
    meterRef: row.meter_ref ?? null,
    supplierRef: row.supplier_ref ?? null,
    supportingRef: row.supporting_ref ?? null,
    correctsEntryId: row.corrects_entry_id ?? null,
    notes: row.notes ?? null,
    provenanceClass: row.provenance_class as DataProvenanceClass,
    qualityState: row.quality_state as WaterLedgerQualityState,
    idempotencyKey: row.idempotency_key ?? null,
    fingerprintHash: row.fingerprint_hash,
    createdBy: row.created_by,
    createdAt: toIso(row.created_at),
  };
}

async function fetchMembershipsForActor(
  actorId: string,
  organizationId: string
): Promise<OrganizationMembershipRecord[]> {
  return sharedFetchMembershipsForActor(actorId, organizationId, requirePgPool());
}

async function resolveScopeAuthorization(
  actorId: string,
  opts: { organizationId?: string | null; buildingId?: string | null },
  minimumRole: OrganizationRole = "VIEWER"
): Promise<{
  organizationId: string | null;
  buildingId: string | null;
  effectiveRole: OrganizationRole;
}> {
  let resolvedOrgId: string | null = null;
  let resolvedBuildingId: string | null = null;
  let effectiveRole: OrganizationRole | null = null;

  if (opts.organizationId) {
    const org = await getOrganizationByIdAuthorized(actorId, opts.organizationId, minimumRole);
    resolvedOrgId = org.id;
    effectiveRole = org.actorRole ?? minimumRole;
  }

  if (opts.buildingId) {
    const bldg = await getBuildingByIdAuthorized(actorId, opts.buildingId, minimumRole);
    resolvedBuildingId = bldg.id;
    if (resolvedOrgId && bldg.organizationId && bldg.organizationId !== resolvedOrgId) {
      throw new ForbiddenTenantAccessError(
        "Cross-tenant mismatch: building does not belong to the specified organization."
      );
    }
    if (!resolvedOrgId) {
      resolvedOrgId = bldg.organizationId ?? null;
    }
    if (bldg.organizationId) {
      const memberships = await fetchMembershipsForActor(actorId, bldg.organizationId);
      const auth = authorizeOrgAction({
        actorId,
        organizationId: bldg.organizationId,
        memberships,
        minimumRole,
      });
      if (!auth.allowed || !auth.role) {
        throw new ForbiddenTenantAccessError(auth.reason);
      }
      effectiveRole = auth.role;
    } else {
      const bAuth = authorizeBuildingAccess({
        actorId,
        building: {
          id: bldg.id,
          organizationId: bldg.organizationId ?? null,
          ownerActorId: bldg.ownerActorId,
        },
        memberships: [],
        minimumOrgRole: minimumRole,
      });
      if (!bAuth.allowed) {
        throw new ForbiddenTenantAccessError(bAuth.reason);
      }
      effectiveRole = "OWNER_ADMIN";
    }
  }

  if (!effectiveRole) {
    throw new InvalidBuildingPayloadError("Either organizationId or buildingId must be provided.");
  }

  return {
    organizationId: resolvedOrgId,
    buildingId: resolvedBuildingId,
    effectiveRole,
  };
}

export async function createWaterLedgerEntryAuthorized(
  actorId: string,
  rawPayload: unknown
): Promise<{
  entry: WaterLedgerEntryRecord;
  warnings: string[];
  idempotentReplay: boolean;
}> {
  let normalized: NormalizedWaterLedgerPayload;
  try {
    normalized = validateAndNormalizeWaterLedgerInput(rawPayload);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Invalid water ledger payload";
    throw new InvalidBuildingPayloadError(msg);
  }

  const scope = await resolveScopeAuthorization(
    actorId,
    {
      organizationId: normalized.organizationId,
      buildingId: normalized.buildingId,
    },
    "MAINTENANCE_OPERATOR"
  );

  const writeCheck = canRoleWriteWaterEntry(scope.effectiveRole, normalized);
  if (!writeCheck.allowed) {
    throw new ForbiddenTenantAccessError(writeCheck.reason ?? "Insufficient role permissions.");
  }

  const pool = requirePgPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    if (normalized.idempotencyKey) {
      const existingRes = await client.query<WaterLedgerDbRow>(
        `SELECT wl.*, b.name AS building_name, wa.name AS water_asset_name, wa.ownership_scope AS water_asset_scope
         FROM water_ledger_entries wl
         LEFT JOIN buildings b ON b.id = wl.building_id
         LEFT JOIN water_assets wa ON wa.id = wl.water_asset_id
         WHERE wl.idempotency_key = $1
         LIMIT 1`,
        [normalized.idempotencyKey]
      );
      if (existingRes.rows.length > 0) {
        const existing = existingRes.rows[0];
        if (existing.fingerprint_hash !== normalized.fingerprintHash) {
          await client.query("ROLLBACK");
          throw new DuplicateResourceError(
            "Idempotency key conflict: key already bound to a different water ledger payload."
          );
        }
        await client.query("COMMIT");
        return {
          entry: redactSensitiveFinancialFields(
            mapRowToWaterLedgerRecord(existing),
            canRoleViewWaterFinancials(scope.effectiveRole)
          ),
          warnings: normalized.warnings,
          idempotentReplay: true,
        };
      }
    }

    let resolvedAssetId: string | null = null;
    if (normalized.waterAssetId) {
      if (!UUID_REGEX.test(normalized.waterAssetId)) {
        await client.query("ROLLBACK");
        throw new InvalidBuildingPayloadError("Invalid waterAssetId format.");
      }
      const assetRes = await client.query<{
        id: string;
        organization_id: string;
        building_id: string | null;
      }>(
        `SELECT id, organization_id, building_id
         FROM water_assets
         WHERE id = $1::uuid
         LIMIT 1`,
        [normalized.waterAssetId]
      );
      if (assetRes.rows.length === 0) {
        await client.query("ROLLBACK");
        throw new EntityNotFoundError(`Water asset '${normalized.waterAssetId}' was not found.`);
      }
      const asset = assetRes.rows[0];
      if (scope.organizationId && asset.organization_id !== scope.organizationId) {
        await client.query("ROLLBACK");
        throw new ForbiddenTenantAccessError(
          "Cross-tenant mismatch: water asset belongs to another organization."
        );
      }
      resolvedAssetId = asset.id;
    }

    const insertRes = await client.query<WaterLedgerDbRow>(
      `INSERT INTO water_ledger_entries (
        organization_id, building_id, water_asset_id, entry_date,
        category, transaction_type, usage_category, volume_l, volume_unit,
        source_label, cost_paisa, tanker_capacity_l, payment_status,
        measurement_method, meter_ref, supplier_ref, supporting_ref,
        notes, provenance_class, quality_state, idempotency_key,
        fingerprint_hash, created_by
      ) VALUES (
        $1::uuid, $2::uuid, $3::uuid, $4::timestamptz,
        $5, $6, $7, $8, $9,
        $10, $11, $12, $13,
        $14, $15, $16, $17,
        $18, $19, $20, $21,
        $22, $23
      )
      RETURNING *`,
      [
        scope.organizationId,
        scope.buildingId,
        resolvedAssetId,
        normalized.entryDate,
        normalized.category,
        normalized.transactionType,
        normalized.usageCategory,
        normalized.volumeL,
        normalized.volumeUnit,
        normalized.sourceLabel,
        normalized.costPaisa !== null ? normalized.costPaisa.toString() : null,
        normalized.tankerCapacityL,
        normalized.paymentStatus,
        normalized.measurementMethod,
        normalized.meterRef,
        normalized.supplierRef,
        normalized.supportingRef,
        normalized.notes,
        normalized.provenanceClass,
        normalized.qualityState,
        normalized.idempotencyKey,
        normalized.fingerprintHash,
        actorId,
      ]
    );

    await client.query("COMMIT");

    const record = mapRowToWaterLedgerRecord(insertRes.rows[0]);
    return {
      entry: redactSensitiveFinancialFields(
        record,
        canRoleViewWaterFinancials(scope.effectiveRole)
      ),
      warnings: normalized.warnings,
      idempotentReplay: false,
    };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore rollback error on dropped socket
    }
    wrapDbError(err);
  } finally {
    client.release();
  }
}

export async function createWaterLedgerCorrectionAuthorized(
  actorId: string,
  targetEntryId: string,
  rawCorrection: unknown
): Promise<{ entry: WaterLedgerEntryRecord; idempotentReplay: boolean }> {
  if (!UUID_REGEX.test(targetEntryId)) {
    throw new InvalidBuildingPayloadError("Invalid target ledger entry ID.");
  }

  const parsed = CreateWaterLedgerCorrectionSchema.safeParse(rawCorrection);
  if (!parsed.success) {
    throw new InvalidBuildingPayloadError(
      parsed.error.issues.map((i) => i.message).join("; ")
    );
  }
  const input = parsed.data;

  const pool = requirePgPool();
  const targetRes = await pool.query<WaterLedgerDbRow>(
    `SELECT * FROM water_ledger_entries WHERE id = $1::uuid LIMIT 1`,
    [targetEntryId]
  );
  if (targetRes.rows.length === 0) {
    throw new EntityNotFoundError(`Water ledger entry '${targetEntryId}' was not found.`);
  }
  const target = mapRowToWaterLedgerRecord(targetRes.rows[0]);
  if (target.transactionType === "CORRECTION") {
    throw new InvalidBuildingPayloadError(
      "Cannot attach a correction directly to another CORRECTION entry; reference the original transaction."
    );
  }

  const scope = await resolveScopeAuthorization(
    actorId,
    { organizationId: target.organizationId, buildingId: target.buildingId },
    "FACILITY_MANAGER"
  );
  if (!canRoleViewWaterFinancials(scope.effectiveRole)) {
    throw new ForbiddenTenantAccessError(
      "Only OWNER_ADMIN or FACILITY_MANAGER can post ledger corrections."
    );
  }

  const volumeDeltaL = normalizeVolumeToLitres(input.volumeDelta, input.volumeUnit);
  if (volumeDeltaL === 0) {
    throw new InvalidBuildingPayloadError("Normalized correction volume delta cannot be zero litres.");
  }
  const resolvedCostDeltaPaisa =
    input.costDeltaPaisa !== undefined
      ? input.costDeltaPaisa
      : input.costDeltaInr !== undefined && input.costDeltaInr !== null
        ? Math.round(input.costDeltaInr * 100)
        : null;

  if (resolvedCostDeltaPaisa !== null && !Number.isSafeInteger(resolvedCostDeltaPaisa)) {
    throw new InvalidBuildingPayloadError("Invalid cost delta integer precision.");
  }
  if (input.costDeltaPaisa != null && input.costDeltaInr != null) {
    const converted = Math.round(input.costDeltaInr * 100);
    if (Math.abs(converted - input.costDeltaPaisa) > 1) {
      throw new InvalidBuildingPayloadError("Conflicting costDeltaPaisa and costDeltaInr values.");
    }
  }

  const entryDateIso = input.entryDate ? new Date(input.entryDate).toISOString() : target.entryDate;
  const sourceLabel = `Correction for ${target.sourceLabel}`;
  const fingerprintHash = buildWaterLedgerFingerprint({
    organizationId: target.organizationId,
    buildingId: target.buildingId,
    waterAssetId: target.waterAssetId,
    entryDate: entryDateIso,
    category: "CORRECTION",
    transactionType: "CORRECTION",
    volumeL: volumeDeltaL,
    costPaisa: resolvedCostDeltaPaisa,
    sourceLabel,
    supportingRef: input.supportingRef ?? target.id,
  });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    if (input.idempotencyKey) {
      const existing = await client.query<WaterLedgerDbRow>(
        `SELECT * FROM water_ledger_entries WHERE idempotency_key = $1 LIMIT 1`,
        [input.idempotencyKey]
      );
      if (existing.rows.length > 0) {
        if (existing.rows[0].fingerprint_hash !== fingerprintHash) {
          await client.query("ROLLBACK");
          throw new DuplicateResourceError("Correction idempotency key conflict.");
        }
        await client.query("COMMIT");
        return {
          entry: mapRowToWaterLedgerRecord(existing.rows[0]),
          idempotentReplay: true,
        };
      }
    }

    const insertRes = await client.query<WaterLedgerDbRow>(
      `INSERT INTO water_ledger_entries (
        organization_id, building_id, water_asset_id, entry_date,
        category, transaction_type, usage_category, volume_l, volume_unit,
        source_label, cost_paisa, payment_status, measurement_method,
        supporting_ref, corrects_entry_id, notes,
        provenance_class, quality_state, idempotency_key,
        fingerprint_hash, created_by
      ) VALUES (
        $1::uuid, $2::uuid, $3::uuid, $4::timestamptz,
        'CORRECTION', 'CORRECTION', $5, $6, $7,
        $8, $9, $10, 'MANUAL_LOG',
        $11, $12::uuid, $13,
        'USER_PROVIDED', 'VALID', $14,
        $15, $16
      )
      RETURNING *`,
      [
        target.organizationId,
        target.buildingId,
        target.waterAssetId,
        entryDateIso,
        target.usageCategory,
        volumeDeltaL,
        input.volumeUnit,
        sourceLabel,
        resolvedCostDeltaPaisa !== null ? resolvedCostDeltaPaisa.toString() : null,
        resolvedCostDeltaPaisa !== null ? "INVOICED" : "NOT_APPLICABLE",
        input.supportingRef ?? target.id,
        target.id,
        input.reason,
        input.idempotencyKey ?? null,
        fingerprintHash,
        actorId,
      ]
    );

    await client.query("COMMIT");
    return {
      entry: mapRowToWaterLedgerRecord(insertRes.rows[0]),
      idempotentReplay: false,
    };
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

export interface ListWaterLedgerFilters {
  organizationId?: string | null;
  buildingId?: string | null;
  category?: string | null;
  transactionType?: string | null;
  from?: string | null;
  to?: string | null;
  page?: number;
  pageSize?: number;
}

export async function listWaterLedgerEntriesAuthorized(
  actorId: string,
  filters: ListWaterLedgerFilters
): Promise<{
  entries: WaterLedgerEntryRecord[];
  totalCount: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  maxPageSize: number;
  financialsRedacted: boolean;
}> {
  const scope = await resolveScopeAuthorization(
    actorId,
    { organizationId: filters.organizationId, buildingId: filters.buildingId },
    "VIEWER"
  );
  const canViewFinancials = canRoleViewWaterFinancials(scope.effectiveRole);

  const page = Math.max(1, Math.trunc(filters.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.trunc(filters.pageSize ?? 25)));
  const offset = (page - 1) * pageSize;

  const whereParts: string[] = [];
  const params: unknown[] = [];

  if (scope.organizationId && !scope.buildingId) {
    params.push(scope.organizationId);
    whereParts.push(`wl.organization_id = $${params.length}::uuid`);
  }
  if (scope.buildingId) {
    params.push(scope.buildingId);
    whereParts.push(`wl.building_id = $${params.length}::uuid`);
  }
  if (filters.category) {
    params.push(filters.category);
    whereParts.push(`wl.category = $${params.length}`);
  }
  if (filters.transactionType) {
    params.push(filters.transactionType);
    whereParts.push(`wl.transaction_type = $${params.length}`);
  }
  if (filters.from && !Number.isNaN(Date.parse(filters.from))) {
    params.push(new Date(filters.from).toISOString());
    whereParts.push(`wl.entry_date >= $${params.length}::timestamptz`);
  }
  if (filters.to && !Number.isNaN(Date.parse(filters.to))) {
    params.push(new Date(filters.to).toISOString());
    whereParts.push(`wl.entry_date <= $${params.length}::timestamptz`);
  }

  const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(" AND ")}` : "";

  const pool = requirePgPool();
  try {
    const countRes = await pool.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM water_ledger_entries wl ${whereSql}`,
      params
    );
    const totalCount = Number(countRes.rows[0]?.total ?? 0);

    const rowsRes = await pool.query<WaterLedgerDbRow>(
      `SELECT wl.*,
              b.name AS building_name,
              wa.name AS water_asset_name,
              wa.ownership_scope AS water_asset_scope
       FROM water_ledger_entries wl
       LEFT JOIN buildings b ON b.id = wl.building_id
       LEFT JOIN water_assets wa ON wa.id = wl.water_asset_id
       ${whereSql}
       ORDER BY wl.entry_date DESC, wl.created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, offset]
    );

    const entries = rowsRes.rows.map((r) =>
      redactSensitiveFinancialFields(mapRowToWaterLedgerRecord(r), canViewFinancials)
    );

    return {
      entries,
      totalCount,
      page,
      pageSize,
      hasMore: offset + entries.length < totalCount,
      maxPageSize: 100,
      financialsRedacted: !canViewFinancials,
    };
  } catch (err) {
    wrapDbError(err);
  }
}

export async function getWaterLedgerEntryByIdAuthorized(
  actorId: string,
  entryId: string
): Promise<WaterLedgerEntryRecord> {
  if (!UUID_REGEX.test(entryId)) {
    throw new InvalidBuildingPayloadError("Invalid water ledger entry ID.");
  }
  const pool = requirePgPool();
  let row: WaterLedgerDbRow | undefined;
  try {
    const res = await pool.query<WaterLedgerDbRow>(
      `SELECT wl.*,
              b.name AS building_name,
              wa.name AS water_asset_name,
              wa.ownership_scope AS water_asset_scope
       FROM water_ledger_entries wl
       LEFT JOIN buildings b ON b.id = wl.building_id
       LEFT JOIN water_assets wa ON wa.id = wl.water_asset_id
       WHERE wl.id = $1::uuid
       LIMIT 1`,
      [entryId]
    );
    row = res.rows[0];
  } catch (err) {
    wrapDbError(err);
  }

  if (!row) {
    throw new EntityNotFoundError(`Water ledger entry '${entryId}' was not found.`);
  }

  const scope = await resolveScopeAuthorization(
    actorId,
    { organizationId: row.organization_id, buildingId: row.building_id },
    "VIEWER"
  );

  return redactSensitiveFinancialFields(
    mapRowToWaterLedgerRecord(row),
    canRoleViewWaterFinancials(scope.effectiveRole)
  );
}

async function fetchAllLedgerRowsForAnalytics(params: {
  organizationId: string | null;
  buildingId: string | null;
  from?: string | null;
  to?: string | null;
}): Promise<{
  entries: WaterLedgerEntryRecord[];
  completenessVerified: boolean;
  truncationReason: string | null;
}> {
  const pool = requirePgPool();
  const baseWhereParts: string[] = [];
  const baseValues: unknown[] = [];

  if (params.organizationId && !params.buildingId) {
    baseValues.push(params.organizationId);
    baseWhereParts.push(`wl.organization_id = $${baseValues.length}::uuid`);
  }
  if (params.buildingId) {
    baseValues.push(params.buildingId);
    baseWhereParts.push(`wl.building_id = $${baseValues.length}::uuid`);
  }
  if (params.from && !Number.isNaN(Date.parse(params.from))) {
    baseValues.push(new Date(params.from).toISOString());
    baseWhereParts.push(`wl.entry_date >= $${baseValues.length}::timestamptz`);
  }
  if (params.to && !Number.isNaN(Date.parse(params.to))) {
    baseValues.push(new Date(params.to).toISOString());
    baseWhereParts.push(`wl.entry_date <= $${baseValues.length}::timestamptz`);
  }

  try {
    const result = await fetchAllKeysetBatches<
      WaterLedgerDbRow,
      { entryDate: string; createdAt: string; id: string }
    >({
      batchSize: 500,
      getRowId: (r) => r.id,
      getCursor: (r) => ({
        entryDate: toIso(r.entry_date),
        createdAt: toIso(r.created_at),
        id: r.id,
      }),
      fetchBatch: async (cursor, limit) => {
        const values = [...baseValues];
        const whereParts = [...baseWhereParts];
        if (cursor) {
          values.push(cursor.entryDate, cursor.createdAt, cursor.id);
          const idx = values.length;
          whereParts.push(
            `(wl.entry_date, wl.created_at, wl.id) > ($${idx - 2}::timestamptz, $${idx - 1}::timestamptz, $${idx}::uuid)`
          );
        }
        values.push(limit);
        const limitIdx = values.length;
        const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(" AND ")}` : "";
        const res = await pool.query<WaterLedgerDbRow>(
          `SELECT wl.*,
                  b.name AS building_name,
                  wa.name AS water_asset_name,
                  wa.ownership_scope AS water_asset_scope
           FROM water_ledger_entries wl
           LEFT JOIN buildings b ON b.id = wl.building_id
           LEFT JOIN water_assets wa ON wa.id = wl.water_asset_id
           ${whereSql}
           ORDER BY wl.entry_date ASC, wl.created_at ASC, wl.id ASC
           LIMIT $${limitIdx}`,
          values
        );
        return res.rows;
      },
    });
    return {
      entries: result.rows.map(mapRowToWaterLedgerRecord),
      completenessVerified: result.completenessVerified,
      truncationReason: result.truncationReason,
    };
  } catch (err) {
    wrapDbError(err);
  }
}

function buildWaterSummaryFromEntries(params: {
  scope: "ORGANIZATION" | "BUILDING";
  organizationId: string | null;
  buildingId: string | null;
  entries: WaterLedgerEntryRecord[];
  periodStart: string | null;
  periodEnd: string | null;
  canViewFinancials: boolean;
  openingStorageL?: number;
  observedClosingStorageL?: number | null;
  benchmarkTankerRatePaisaPerKl?: number | null;
  benchmarkRateProvenance?: string | null;
  completenessVerified?: boolean;
  completenessWarning?: string | null;
}): OrganizationWaterSummary {
  const tankerDependency = calculateTankerDependency(params.entries);
  const demandOffset = calculateRainwaterDemandOffset(params.entries);
  const rawCostAnalysis = calculateWaterCostAnalysis(params.entries, {
    rainwaterReuseL: demandOffset.rainwaterReuseL,
    benchmarkTankerRatePaisaPerKl: params.benchmarkTankerRatePaisaPerKl ?? null,
    benchmarkRateProvenance: params.benchmarkRateProvenance ?? null,
  });
  const accountingBalance = calculateWaterAccountingBalance(params.entries, {
    openingStorageL: params.openingStorageL ?? 0,
    observedClosingStorageL: params.observedClosingStorageL ?? null,
  });

  const costAnalysis = params.canViewFinancials
    ? rawCostAnalysis
    : {
      ...rawCostAnalysis,
      tankerSpendPaisa: "0",
      municipalSpendPaisa: "0",
      totalWaterSpendPaisa: "0",
      averageTankerRatePaisaPerKl: null,
      averageTankerRateInrPerKl: null,
      avoidanceBenchmarkRatePaisaPerKl: null,
      estimatedTankerCostAvoidancePaisa: null,
      estimatedTankerCostAvoidanceInr: null,
      disclaimer:
        "Financial expenditure and supplier billing rates are redacted for this organization role.",
    };

  const sourceDistribution = buildSourceDistribution(params.entries).map((row) => ({
    ...row,
    spendPaisa: params.canViewFinancials ? row.spendPaisa : "0",
  }));
  const consumptionBreakdown = buildConsumptionBreakdown(params.entries);
  const alerts = evaluateWaterAlerts({
    entries: params.entries,
    tankerDependency,
    demandOffset,
    costAnalysis: rawCostAnalysis,
    accountingBalance,
  });

  return {
    scope: params.scope,
    organizationId: params.organizationId,
    buildingId: params.buildingId,
    periodStart: params.periodStart,
    periodEnd: params.periodEnd,
    isDemonstrationBaseline: false,
    ledgerEntryCount: params.entries.length,
    tankerDependency,
    demandOffset,
    costAnalysis,
    accountingBalance,
    sourceDistribution,
    consumptionBreakdown,
    alerts,
    financialsRedacted: !params.canViewFinancials,
    completenessVerified: params.completenessVerified ?? true,
    completenessWarning: params.completenessWarning ?? null,
  };
}

export async function getOrganizationWaterSummaryAuthorized(
  actorId: string,
  organizationId: string,
  opts: {
    from?: string | null;
    to?: string | null;
    openingStorageL?: number;
    observedClosingStorageL?: number | null;
    benchmarkTankerRatePaisaPerKl?: number | null;
    benchmarkRateProvenance?: string | null;
  } = {}
): Promise<OrganizationWaterSummary> {
  const scope = await resolveScopeAuthorization(actorId, { organizationId }, "VIEWER");
  const fetched = await fetchAllLedgerRowsForAnalytics({
    organizationId: scope.organizationId,
    buildingId: null,
    from: opts.from,
    to: opts.to,
  });

  return buildWaterSummaryFromEntries({
    scope: "ORGANIZATION",
    organizationId: scope.organizationId,
    buildingId: null,
    entries: fetched.entries,
    periodStart: opts.from ?? null,
    periodEnd: opts.to ?? null,
    canViewFinancials: canRoleViewWaterFinancials(scope.effectiveRole),
    openingStorageL: opts.openingStorageL,
    observedClosingStorageL: opts.observedClosingStorageL,
    benchmarkTankerRatePaisaPerKl: opts.benchmarkTankerRatePaisaPerKl,
    benchmarkRateProvenance: opts.benchmarkRateProvenance,
    completenessVerified: fetched.completenessVerified,
    completenessWarning: fetched.truncationReason,
  });
}

export async function getBuildingWaterSummaryAuthorized(
  actorId: string,
  buildingId: string,
  opts: {
    from?: string | null;
    to?: string | null;
    openingStorageL?: number;
    observedClosingStorageL?: number | null;
    benchmarkTankerRatePaisaPerKl?: number | null;
    benchmarkRateProvenance?: string | null;
  } = {}
): Promise<OrganizationWaterSummary> {
  const scope = await resolveScopeAuthorization(actorId, { buildingId }, "VIEWER");
  const fetched = await fetchAllLedgerRowsForAnalytics({
    organizationId: null,
    buildingId: scope.buildingId,
    from: opts.from,
    to: opts.to,
  });

  return buildWaterSummaryFromEntries({
    scope: "BUILDING",
    organizationId: scope.organizationId,
    buildingId: scope.buildingId,
    entries: fetched.entries,
    periodStart: opts.from ?? null,
    periodEnd: opts.to ?? null,
    canViewFinancials: canRoleViewWaterFinancials(scope.effectiveRole),
    openingStorageL: opts.openingStorageL,
    observedClosingStorageL: opts.observedClosingStorageL,
    benchmarkTankerRatePaisaPerKl: opts.benchmarkTankerRatePaisaPerKl,
    benchmarkRateProvenance: opts.benchmarkRateProvenance,
    completenessVerified: fetched.completenessVerified,
    completenessWarning: fetched.truncationReason,
  });
}

export async function getOrganizationWaterTrendsAuthorized(
  actorId: string,
  organizationId: string,
  opts: {
    period?: WaterTrendPeriod;
    buildingId?: string | null;
    from?: string | null;
    to?: string | null;
  } = {}
): Promise<{
  organizationId: string;
  buildingId: string | null;
  period: WaterTrendPeriod;
  buckets: WaterTrendBucket[];
  financialsRedacted: boolean;
  completenessVerified: boolean;
  completenessWarning: string | null;
}> {
  const scope = await resolveScopeAuthorization(
    actorId,
    { organizationId, buildingId: opts.buildingId ?? null },
    "VIEWER"
  );
  const canViewFinancials = canRoleViewWaterFinancials(scope.effectiveRole);
  const period = opts.period ?? "MONTHLY";

  const fetched = await fetchAllLedgerRowsForAnalytics({
    organizationId: scope.organizationId,
    buildingId: scope.buildingId,
    from: opts.from,
    to: opts.to,
  });

  const buckets = aggregateWaterTrends(fetched.entries, period).map((b) =>
    canViewFinancials
      ? b
      : {
        ...b,
        tankerSpendPaisa: "0",
        totalSpendPaisa: "0",
      }
  );

  return {
    organizationId: scope.organizationId!,
    buildingId: scope.buildingId,
    period,
    buckets,
    financialsRedacted: !canViewFinancials,
    completenessVerified: fetched.completenessVerified,
    completenessWarning: fetched.truncationReason,
  };
}

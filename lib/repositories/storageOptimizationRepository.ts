import type { BuildingRecord } from "../domain/buildingTypes";
import { DEMO_KOLKATA_MONSOON_MONTHLY_MM, runStorageOptimizationAnalysis } from "../domain/storageOptimizer";
import { validateStorageScenarioRequest } from "../domain/storageOptimizationValidation";
import type {
  StorageOptimizationAnalysisResult,
  StorageScenarioRequestInput,
} from "../domain/storageOptimizationTypes";
import type { OrganizationRecord, WaterAssetRecord } from "../domain/societyTypes";
import { getBuildingByIdAuthorized, mapRowToBuildingRecord } from "./buildingRepository";
import { getOrganizationByIdAuthorized } from "./organizationRepository";
import {
  InvalidBuildingPayloadError,
  UUID_REGEX,
  requirePgPool as sharedRequirePgPool,
  wrapDbError as sharedWrapDbError,
} from "./shared";

function requirePgPool() {
  return sharedRequirePgPool(
    "Persistent storage (PostgreSQL) is currently offline. Building and organization storage analysis cannot access persisted asset records."
  );
}

function wrapDbError(err: unknown): never {
  return sharedWrapDbError(err, "PostgreSQL storage analysis failed");
}

interface WaterAssetRow {
  id: string;
  organization_id: string | null;
  building_id: string | null;
  is_shared_asset: boolean;
  ownership_scope: string;
  name: string;
  asset_type: string;
  capacity_l: number | null;
  current_level_l: number | null;
  status: string;
  notes: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

function mapAssetRow(r: WaterAssetRow): WaterAssetRecord {
  return {
    id: r.id,
    organizationId: r.organization_id,
    buildingId: r.building_id,
    isSharedAsset: Boolean(r.is_shared_asset),
    ownershipScope:
      r.ownership_scope === "ORGANIZATION_SHARED" ? "ORGANIZATION_SHARED" : "BUILDING",
    name: r.name,
    assetType: r.asset_type as WaterAssetRecord["assetType"],
    capacityL: r.capacity_l != null ? Number(r.capacity_l) : null,
    currentLevelL: r.current_level_l != null ? Number(r.current_level_l) : null,
    status: (r.status || "OPERATIONAL") as WaterAssetRecord["status"],
    notes: r.notes ?? null,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
  };
}

async function fetchCompleteLedgerAggregates(params: {
  organizationId?: string | null;
  buildingId?: string | null;
}): Promise<{
  recordedCaptureL: number | null;
  recordedReuseL: number | null;
  recordedPeriodDemandL: number | null;
}> {
  const pool = requirePgPool();
  const whereClause = params.buildingId
    ? `wl.building_id = $1::uuid`
    : `wl.organization_id = $1::uuid`;
  const idParam = params.buildingId ?? params.organizationId;
  if (!idParam || !UUID_REGEX.test(idParam)) {
    return { recordedCaptureL: null, recordedReuseL: null, recordedPeriodDemandL: null };
  }

  try {
    const res = await pool.query<{
      capture_l: string | null;
      reuse_l: string | null;
      demand_l: string | null;
    }>(
      `SELECT
         SUM(CASE
           WHEN (wl.category = 'RAINWATER_CAPTURE' AND wl.transaction_type = 'INFLOW')
             OR (wl.transaction_type = 'CORRECTION' AND orig.category = 'RAINWATER_CAPTURE' AND orig.transaction_type = 'INFLOW')
           THEN wl.volume_l ELSE 0 END)::text AS capture_l,
         SUM(CASE
           WHEN (wl.category = 'RAINWATER_REUSE' OR wl.transaction_type = 'REUSE')
             OR (wl.transaction_type = 'CORRECTION' AND (orig.category = 'RAINWATER_REUSE' OR orig.transaction_type = 'REUSE'))
           THEN wl.volume_l ELSE 0 END)::text AS reuse_l,
         SUM(CASE
           WHEN (wl.transaction_type = 'CONSUMPTION')
             OR (wl.transaction_type = 'CORRECTION' AND orig.transaction_type = 'CONSUMPTION')
           THEN wl.volume_l ELSE 0 END)::text AS demand_l
       FROM water_ledger_entries wl
       LEFT JOIN water_ledger_entries orig ON orig.id = wl.corrects_entry_id
       WHERE ${whereClause}
         AND wl.quality_state NOT IN ('DUPLICATE_EXCLUDED', 'MISSING', 'INVALID', 'INSUFFICIENT_EVIDENCE')
         AND wl.provenance_class NOT IN ('SIMULATED', 'PREDICTED')
         AND (orig.id IS NULL OR (
           orig.quality_state NOT IN ('DUPLICATE_EXCLUDED', 'MISSING', 'INVALID', 'INSUFFICIENT_EVIDENCE')
           AND orig.provenance_class NOT IN ('SIMULATED', 'PREDICTED')
         ))`,
      [idParam]
    );
    const row = res.rows[0];
    const toPosOrNull = (val: string | null | undefined) => {
      if (val == null) return null;
      const n = Number(val);
      return Number.isFinite(n) && n > 0 ? n : null;
    };
    return {
      recordedCaptureL: toPosOrNull(row?.capture_l),
      recordedReuseL: toPosOrNull(row?.reuse_l),
      recordedPeriodDemandL: toPosOrNull(row?.demand_l),
    };
  } catch (err) {
    wrapDbError(err);
  }
}

async function saveScenarioSnapshot(params: {
  actorId: string;
  analysis: StorageOptimizationAnalysisResult;
  request: StorageScenarioRequestInput;
}): Promise<string> {
  const pool = requirePgPool();
  try {
    const res = await pool.query<{ id: string }>(
      `INSERT INTO storage_optimization_scenarios (
        organization_id, building_id, scope_type, scenario_hash,
        rainfall_mode, rainfall_total_mm, installed_storage_l,
        candidate_capacities_l, input_snapshot, result_snapshot,
        provenance_class, data_quality_state, created_by
      ) VALUES (
        $1::uuid, $2::uuid, $3, $4,
        $5, $6, $7,
        $8::jsonb, $9::jsonb, $10::jsonb,
        'SIMULATED', $11, $12
      )
      RETURNING id`,
      [
        params.analysis.organizationId,
        params.analysis.buildingId,
        params.analysis.scope,
        params.analysis.scenarioHash,
        params.analysis.capture.rainfallInputMode,
        params.analysis.capture.rainfallMm ?? 0,
        params.analysis.storage.installedStorageCapacityL,
        JSON.stringify(params.analysis.candidateScenarios.map((c) => c.candidateCapacityL)),
        JSON.stringify(params.request),
        JSON.stringify(params.analysis),
        params.analysis.capture.dataQualityState,
        params.actorId,
      ]
    );
    return res.rows[0].id;
  } catch (err) {
    wrapDbError(err);
  }
}

export async function getBuildingStorageAnalysisAuthorized(
  actorId: string,
  buildingIdOrKey: string,
  opts: { rainfallMm?: number | null; periodDays?: number; useDefaultMonsoon?: boolean } = {}
): Promise<{
  building: BuildingRecord;
  analysis: StorageOptimizationAnalysisResult;
}> {
  const building = await getBuildingByIdAuthorized(actorId, buildingIdOrKey, "VIEWER");
  const pool = requirePgPool();

  try {
    const assetsRes = await pool.query<WaterAssetRow>(
      `SELECT * FROM water_assets
       WHERE building_id = $1::uuid
          OR ($2::uuid IS NOT NULL AND organization_id = $2::uuid AND ownership_scope = 'ORGANIZATION_SHARED')
       ORDER BY created_at DESC`,
      [building.id, building.organizationId ?? null]
    );
    const assets = assetsRes.rows.map(mapAssetRow);
    const ledgerStats = await fetchCompleteLedgerAggregates({ buildingId: building.id });

    // Check latest building assessment for prior rainfall series if caller didn't pass one
    const latestAssessRes = await pool.query<{
      rainfall_input_mode: string;
      rainfall_mm: number;
      input_snapshot: unknown;
    }>(
      `SELECT rainfall_input_mode, rainfall_mm, input_snapshot
       FROM building_assessments
       WHERE building_id = $1::uuid
       ORDER BY created_at DESC
       LIMIT 1`,
      [building.id]
    );
    const latest = latestAssessRes.rows[0];

    let rainfallMm: number | null = opts.rainfallMm ?? null;
    let monthlyRainfallMm: number[] | null = null;
    if (rainfallMm === null) {
      if (latest?.rainfall_input_mode === "MONTHLY_SERIES") {
        const snap = latest.input_snapshot as { monthlyRainfallMm?: unknown } | null;
        if (Array.isArray(snap?.monthlyRainfallMm) && snap.monthlyRainfallMm.length === 12) {
          monthlyRainfallMm = snap.monthlyRainfallMm as number[];
        }
      } else if (latest && Number.isFinite(latest.rainfall_mm)) {
        rainfallMm = Number(latest.rainfall_mm);
      } else if (opts.useDefaultMonsoon) {
        monthlyRainfallMm = DEMO_KOLKATA_MONSOON_MONTHLY_MM;
      }
    }

    const analysis = runStorageOptimizationAnalysis({
      scope: "BUILDING",
      buildings: [building],
      waterAssets: assets,
      request: {
        rainfallMm,
        monthlyRainfallMm,
        periodDays: opts.periodDays,
        recordedCaptureL: ledgerStats.recordedCaptureL,
        recordedReuseL: ledgerStats.recordedReuseL,
        recordedPeriodDemandL: ledgerStats.recordedPeriodDemandL,
      },
    });

    return { building, analysis };
  } catch (err) {
    wrapDbError(err);
  }
}

export async function runBuildingStorageScenariosAuthorized(
  actorId: string,
  buildingIdOrKey: string,
  rawBody: unknown
): Promise<{
  building: BuildingRecord;
  analysis: StorageOptimizationAnalysisResult;
  savedScenarioId: string | null;
}> {
  let req: StorageScenarioRequestInput;
  try {
    req = validateStorageScenarioRequest(rawBody);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Invalid storage scenario payload";
    throw new InvalidBuildingPayloadError(msg);
  }

  const building = await getBuildingByIdAuthorized(
    actorId,
    buildingIdOrKey,
    req.persist ? "FACILITY_MANAGER" : "VIEWER"
  );
  const pool = requirePgPool();

  try {
    const assetsRes = await pool.query<WaterAssetRow>(
      `SELECT * FROM water_assets
       WHERE building_id = $1::uuid
          OR ($2::uuid IS NOT NULL AND organization_id = $2::uuid AND ownership_scope = 'ORGANIZATION_SHARED')
       ORDER BY created_at DESC`,
      [building.id, building.organizationId ?? null]
    );
    const assets = assetsRes.rows.map(mapAssetRow);
    const ledgerStats = await fetchCompleteLedgerAggregates({ buildingId: building.id });

    const analysis = runStorageOptimizationAnalysis({
      scope: "BUILDING",
      buildings: [building],
      waterAssets: assets,
      request: {
        ...req,
        recordedCaptureL: req.recordedCaptureL ?? ledgerStats.recordedCaptureL,
        recordedReuseL: req.recordedReuseL ?? ledgerStats.recordedReuseL,
        recordedPeriodDemandL: req.recordedPeriodDemandL ?? ledgerStats.recordedPeriodDemandL,
      },
    });

    let savedScenarioId: string | null = null;
    if (req.persist) {
      savedScenarioId = await saveScenarioSnapshot({
        actorId,
        analysis,
        request: req,
      });
    }

    return { building, analysis, savedScenarioId };
  } catch (err) {
    wrapDbError(err);
  }
}

export async function getOrganizationStorageAnalysisAuthorized(
  actorId: string,
  orgIdOrKey: string,
  opts: { rainfallMm?: number | null; periodDays?: number; useDefaultMonsoon?: boolean } = {}
): Promise<{
  organization: OrganizationRecord;
  analysis: StorageOptimizationAnalysisResult;
}> {
  const organization = await getOrganizationByIdAuthorized(actorId, orgIdOrKey, "VIEWER");
  const pool = requirePgPool();

  try {
    const [bRes, aRes, ledgerStats] = await Promise.all([
      pool.query(`SELECT * FROM buildings WHERE organization_id = $1::uuid ORDER BY name ASC`, [
        organization.id,
      ]),
      pool.query<WaterAssetRow>(
        `SELECT * FROM water_assets WHERE organization_id = $1::uuid ORDER BY is_shared_asset DESC, created_at DESC`,
        [organization.id]
      ),
      fetchCompleteLedgerAggregates({ organizationId: organization.id }),
    ]);

    const buildings = bRes.rows.map(mapRowToBuildingRecord);
    const assets = aRes.rows.map(mapAssetRow);

    const analysis = runStorageOptimizationAnalysis({
      scope: "ORGANIZATION",
      organization,
      buildings,
      waterAssets: assets,
      request: {
        rainfallMm: opts.rainfallMm ?? null,
        monthlyRainfallMm:
          opts.rainfallMm == null && opts.useDefaultMonsoon
            ? DEMO_KOLKATA_MONSOON_MONTHLY_MM
            : null,
        periodDays: opts.periodDays,
        recordedCaptureL: ledgerStats.recordedCaptureL,
        recordedReuseL: ledgerStats.recordedReuseL,
        recordedPeriodDemandL: ledgerStats.recordedPeriodDemandL,
      },
    });

    return { organization, analysis };
  } catch (err) {
    wrapDbError(err);
  }
}

export async function runOrganizationStorageScenariosAuthorized(
  actorId: string,
  orgIdOrKey: string,
  rawBody: unknown
): Promise<{
  organization: OrganizationRecord;
  analysis: StorageOptimizationAnalysisResult;
  savedScenarioId: string | null;
}> {
  let req: StorageScenarioRequestInput;
  try {
    req = validateStorageScenarioRequest(rawBody);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Invalid organization storage scenario payload";
    throw new InvalidBuildingPayloadError(msg);
  }

  const organization = await getOrganizationByIdAuthorized(
    actorId,
    orgIdOrKey,
    req.persist ? "FACILITY_MANAGER" : "VIEWER"
  );
  const pool = requirePgPool();

  try {
    const [bRes, aRes, ledgerStats] = await Promise.all([
      pool.query(`SELECT * FROM buildings WHERE organization_id = $1::uuid ORDER BY name ASC`, [
        organization.id,
      ]),
      pool.query<WaterAssetRow>(
        `SELECT * FROM water_assets WHERE organization_id = $1::uuid ORDER BY is_shared_asset DESC, created_at DESC`,
        [organization.id]
      ),
      fetchCompleteLedgerAggregates({ organizationId: organization.id }),
    ]);

    const buildings = bRes.rows.map(mapRowToBuildingRecord);
    const assets = aRes.rows.map(mapAssetRow);

    const analysis = runStorageOptimizationAnalysis({
      scope: "ORGANIZATION",
      organization,
      buildings,
      waterAssets: assets,
      request: {
        ...req,
        recordedCaptureL: req.recordedCaptureL ?? ledgerStats.recordedCaptureL,
        recordedReuseL: req.recordedReuseL ?? ledgerStats.recordedReuseL,
        recordedPeriodDemandL: req.recordedPeriodDemandL ?? ledgerStats.recordedPeriodDemandL,
      },
    });

    let savedScenarioId: string | null = null;
    if (req.persist) {
      savedScenarioId = await saveScenarioSnapshot({
        actorId,
        analysis,
        request: req,
      });
    }

    return { organization, analysis, savedScenarioId };
  } catch (err) {
    wrapDbError(err);
  }
}

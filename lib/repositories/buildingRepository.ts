import crypto from "node:crypto";
import { assessBuildingRainwater } from "../domain/buildingAssessment";
import {
  BuildingCreateSchema,
  BuildingPatchSchema,
  validateBuildingAssessmentInputs,
} from "../domain/buildingAssessmentValidation";
import type {
  BuildingAssessmentResult,
  BuildingCategory,
  BuildingParameterProvenance,
  BuildingProfileInput,
  BuildingRainfallInput,
  BuildingRecord,
  RoofMaterial,
} from "../domain/buildingTypes";
import {
  authorizeBuildingAccess,
  authorizeOrgAction,
  type OrganizationMembershipRecord,
  type OrganizationRole,
} from "../security/orgAuth";

import {
  EntityNotFoundError,
  ForbiddenTenantAccessError,
  InvalidBuildingPayloadError,
  PersistenceUnavailableError,
  UUID_REGEX,
  requirePgPool as sharedRequirePgPool,
  wrapDbError as sharedWrapDbError,
} from "./shared";

export {
  PersistenceUnavailableError,
  ForbiddenTenantAccessError,
  EntityNotFoundError,
  InvalidBuildingPayloadError,
};

function requirePgPool() {
  return sharedRequirePgPool(
    "Persistent storage (PostgreSQL) is currently offline. Data cannot be read or persisted."
  );
}

function wrapDbError(err: unknown): never {
  return sharedWrapDbError(err, "PostgreSQL operation failed");
}

interface BuildingDbRow {
  id: string;
  building_key: string;
  organization_id: string | null;
  owner_actor_id: string;
  name: string;
  category: string;
  location_address: string;
  ward_number: number | null;
  latitude: number | null;
  longitude: number | null;
  roof_area_sq_m: number;
  open_ground_area_sq_m: number;
  roof_material: string;
  runoff_coefficient: number;
  collection_efficiency: number;
  has_existing_rwh: boolean;
  has_filtration: boolean;
  has_first_flush: boolean;
  has_gutters_downpipes: boolean;
  has_overflow_arrangement: boolean;
  has_recharge_structure: boolean;
  existing_storage_capacity_l: number;
  current_storage_level_l: number | null;
  daily_non_potable_demand_l: number;
  floors: number | null;
  unit_count: number | null;
  soil_infiltration_rate_mm_hr: number | null;
  depth_to_water_table_m: number | null;
  parameter_provenance: unknown;
  created_at: Date | string;
  updated_at: Date | string;
}

export function mapRowToBuildingRecord(row: BuildingDbRow): BuildingRecord {
  const rawProv =
    typeof row.parameter_provenance === "string"
      ? (JSON.parse(row.parameter_provenance) as Partial<BuildingParameterProvenance>)
      : ((row.parameter_provenance || {}) as Partial<BuildingParameterProvenance>);

  return {
    id: row.id,
    buildingKey: row.building_key,
    organizationId: row.organization_id,
    ownerActorId: row.owner_actor_id,
    name: row.name,
    category: row.category as BuildingCategory,
    locationAddress: row.location_address,
    wardNumber: row.ward_number !== null ? Number(row.ward_number) : null,
    latitude: row.latitude !== null ? Number(row.latitude) : null,
    longitude: row.longitude !== null ? Number(row.longitude) : null,
    roofAreaSqM: Number(row.roof_area_sq_m),
    openGroundAreaSqM: Number(row.open_ground_area_sq_m ?? 0),
    roofMaterial: row.roof_material as RoofMaterial,
    runoffCoefficient: Number(row.runoff_coefficient),
    collectionEfficiency: Number(row.collection_efficiency),
    hasExistingRwh: Boolean(row.has_existing_rwh),
    hasFiltration: Boolean(row.has_filtration),
    hasFirstFlush: Boolean(row.has_first_flush),
    hasGuttersDownpipes: Boolean(row.has_gutters_downpipes),
    hasOverflowArrangement: Boolean(row.has_overflow_arrangement),
    hasRechargeStructure: Boolean(row.has_recharge_structure),
    existingStorageCapacityL: Number(row.existing_storage_capacity_l),
    currentStorageLevelL:
      row.current_storage_level_l !== null && row.current_storage_level_l !== undefined
        ? Number(row.current_storage_level_l)
        : null,
    dailyNonPotableDemandL: Number(row.daily_non_potable_demand_l),
    floors: row.floors !== null ? Number(row.floors) : null,
    unitCount: row.unit_count !== null ? Number(row.unit_count) : null,
    soilInfiltrationRateMmHr:
      row.soil_infiltration_rate_mm_hr !== null ? Number(row.soil_infiltration_rate_mm_hr) : null,
    depthToWaterTableM:
      row.depth_to_water_table_m !== null ? Number(row.depth_to_water_table_m) : null,
    parameterProvenance: {
      roofArea: rawProv.roofArea || "USER_PROVIDED",
      runoffCoefficient: rawProv.runoffCoefficient || "ASSUMED",
      collectionEfficiency: rawProv.collectionEfficiency || "ASSUMED",
      existingStorageCapacity: rawProv.existingStorageCapacity || "USER_PROVIDED",
      currentStorageLevel:
        row.current_storage_level_l !== null ? rawProv.currentStorageLevel || "USER_PROVIDED" : "MISSING",
      dailyNonPotableDemand: rawProv.dailyNonPotableDemand || "USER_PROVIDED",
      rainfall: rawProv.rainfall || "USER_PROVIDED",
      hydrogeology: rawProv.hydrogeology || "ASSUMED",
    },
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

async function fetchActorMemberships(actorId: string): Promise<OrganizationMembershipRecord[]> {
  const pool = requirePgPool();
  try {
    const res = await pool.query<{
      organization_id: string;
      actor_id: string;
      role: string;
      status: string;
    }>(
      `SELECT organization_id, actor_id, role, status
       FROM organization_memberships
       WHERE actor_id = $1 AND status = 'ACTIVE'`,
      [actorId]
    );

    return res.rows.map((r) => ({
      organizationId: r.organization_id,
      actorId: r.actor_id,
      role: r.role as OrganizationRole,
      status: r.status as "ACTIVE" | "SUSPENDED" | "REVOKED",
    }));
  } catch (err) {
    wrapDbError(err);
  }
}

async function findBuildingRowRaw(idOrKey: string): Promise<BuildingDbRow | null> {
  const pool = requirePgPool();
  try {
    const isUuid = UUID_REGEX.test(idOrKey);
    const query = isUuid
      ? `SELECT * FROM buildings WHERE id = $1 OR building_key = $2 LIMIT 1`
      : `SELECT * FROM buildings WHERE building_key = $1 LIMIT 1`;
    const params = isUuid ? [idOrKey, idOrKey] : [idOrKey];
    const res = await pool.query<BuildingDbRow>(query, params);
    return res.rows[0] || null;
  } catch (err) {
    wrapDbError(err);
  }
}

export async function listAccessibleBuildings(
  actorId: string,
  organizationId?: string | null
): Promise<BuildingRecord[]> {
  const pool = requirePgPool();
  const memberships = await fetchActorMemberships(actorId);

  if (organizationId) {
    if (!UUID_REGEX.test(organizationId)) {
      throw new InvalidBuildingPayloadError("Invalid organizationId UUID format.", [
        { field: "organizationId", message: "Must be a valid UUID" },
      ]);
    }
    const authCheck = authorizeOrgAction({
      actorId,
      organizationId,
      memberships,
      minimumRole: "VIEWER",
    });
    if (!authCheck.allowed) {
      throw new ForbiddenTenantAccessError(authCheck.reason);
    }

    try {
      const res = await pool.query<BuildingDbRow>(
        `SELECT * FROM buildings WHERE organization_id = $1 ORDER BY created_at DESC`,
        [organizationId]
      );
      return res.rows.map(mapRowToBuildingRecord);
    } catch (err) {
      wrapDbError(err);
    }
  }

  const orgIds = memberships.map((m) => m.organizationId);
  try {
    const res = await pool.query<BuildingDbRow>(
      `SELECT * FROM buildings
       WHERE (organization_id IS NULL AND owner_actor_id = $1)
          OR (organization_id IS NOT NULL AND organization_id = ANY($2::uuid[]))
       ORDER BY created_at DESC`,
      [actorId, orgIds]
    );
    return res.rows.map(mapRowToBuildingRecord);
  } catch (err) {
    wrapDbError(err);
  }
}

export async function createBuildingRecord(
  actorId: string,
  rawInput: unknown
): Promise<BuildingRecord> {
  const parsed = BuildingCreateSchema.safeParse(rawInput);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => ({
      field: i.path.join(".") || "body",
      message: i.message,
    }));
    throw new InvalidBuildingPayloadError(details[0]?.message || "Invalid building data", details);
  }

  const input = parsed.data;
  const pool = requirePgPool();

  if (input.organizationId) {
    const memberships = await fetchActorMemberships(actorId);
    const authCheck = authorizeOrgAction({
      actorId,
      organizationId: input.organizationId,
      memberships,
      minimumRole: "FACILITY_MANAGER",
    });
    if (!authCheck.allowed) {
      throw new ForbiddenTenantAccessError(authCheck.reason);
    }
  }

  const buildingKey = `bldg-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
  const provenancePayload = input.parameterProvenance || {
    roofArea: "USER_PROVIDED",
    runoffCoefficient: "ASSUMED",
    collectionEfficiency: "ASSUMED",
    existingStorageCapacity: "USER_PROVIDED",
    currentStorageLevel:
      input.currentStorageLevelL !== null && input.currentStorageLevelL !== undefined
        ? "USER_PROVIDED"
        : "MISSING",
    dailyNonPotableDemand: "USER_PROVIDED",
  };

  try {
    const res = await pool.query<BuildingDbRow>(
      `INSERT INTO buildings (
        building_key, organization_id, owner_actor_id, name, category, location_address,
        ward_number, latitude, longitude, roof_area_sq_m, open_ground_area_sq_m,
        roof_material, runoff_coefficient, collection_efficiency,
        has_existing_rwh, has_filtration, has_first_flush, has_gutters_downpipes,
        has_overflow_arrangement, has_recharge_structure,
        existing_storage_capacity_l, current_storage_level_l, daily_non_potable_demand_l,
        floors, unit_count, soil_infiltration_rate_mm_hr, depth_to_water_table_m,
        parameter_provenance
      ) VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, $8, $9, $10, $11,
        $12, $13, $14,
        $15, $16, $17, $18,
        $19, $20,
        $21, $22, $23,
        $24, $25, $26, $27,
        $28::jsonb
      )
      RETURNING *`,
      [
        buildingKey,
        input.organizationId ?? null,
        actorId,
        input.name,
        input.category,
        input.locationAddress,
        input.wardNumber ?? null,
        input.latitude ?? null,
        input.longitude ?? null,
        input.roofAreaSqM,
        input.openGroundAreaSqM ?? 0,
        input.roofMaterial,
        input.runoffCoefficient,
        input.collectionEfficiency,
        input.hasExistingRwh,
        input.hasFiltration ?? false,
        input.hasFirstFlush ?? false,
        input.hasGuttersDownpipes ?? true,
        input.hasOverflowArrangement ?? false,
        input.hasRechargeStructure ?? false,
        input.existingStorageCapacityL,
        input.currentStorageLevelL ?? null,
        input.dailyNonPotableDemandL,
        input.floors ?? null,
        input.unitCount ?? null,
        input.soilInfiltrationRateMmHr ?? null,
        input.depthToWaterTableM ?? null,
        JSON.stringify(provenancePayload),
      ]
    );
    return mapRowToBuildingRecord(res.rows[0]);
  } catch (err) {
    wrapDbError(err);
  }
}

export async function getBuildingByIdAuthorized(
  actorId: string,
  buildingIdOrKey: string,
  minimumOrgRole: OrganizationRole = "VIEWER"
): Promise<BuildingRecord> {
  const row = await findBuildingRowRaw(buildingIdOrKey);
  if (!row) {
    throw new EntityNotFoundError(`Building '${buildingIdOrKey}' was not found.`);
  }

  const memberships = await fetchActorMemberships(actorId);
  const access = authorizeBuildingAccess({
    actorId,
    building: {
      id: row.id,
      organizationId: row.organization_id,
      ownerActorId: row.owner_actor_id,
    },
    memberships,
    minimumOrgRole,
  });

  if (!access.allowed) {
    throw new ForbiddenTenantAccessError(access.reason);
  }

  return mapRowToBuildingRecord(row);
}

export async function updateBuildingAuthorized(
  actorId: string,
  buildingIdOrKey: string,
  rawPatch: unknown
): Promise<BuildingRecord> {
  const parsed = BuildingPatchSchema.safeParse(rawPatch);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => ({
      field: i.path.join(".") || "body",
      message: i.message,
    }));
    throw new InvalidBuildingPayloadError(details[0]?.message || "Invalid building update payload", details);
  }

  const existing = await getBuildingByIdAuthorized(actorId, buildingIdOrKey, "FACILITY_MANAGER");
  const patch = parsed.data;

  const merged: BuildingProfileInput = {
    ...existing,
    ...patch,
    parameterProvenance: {
      ...existing.parameterProvenance,
      ...(patch.parameterProvenance || {}),
    },
  };

  if (
    merged.currentStorageLevelL !== null &&
    merged.currentStorageLevelL !== undefined &&
    merged.currentStorageLevelL > merged.existingStorageCapacityL
  ) {
    throw new InvalidBuildingPayloadError("Current storage level cannot exceed existing tank capacity.", [
      { field: "currentStorageLevelL", message: "Exceeds existingStorageCapacityL" },
    ]);
  }

  const pool = requirePgPool();
  try {
    const res = await pool.query<BuildingDbRow>(
      `UPDATE buildings SET
        name = $2,
        category = $3,
        location_address = $4,
        ward_number = $5,
        latitude = $6,
        longitude = $7,
        roof_area_sq_m = $8,
        open_ground_area_sq_m = $9,
        roof_material = $10,
        runoff_coefficient = $11,
        collection_efficiency = $12,
        has_existing_rwh = $13,
        has_filtration = $14,
        has_first_flush = $15,
        has_gutters_downpipes = $16,
        has_overflow_arrangement = $17,
        has_recharge_structure = $18,
        existing_storage_capacity_l = $19,
        current_storage_level_l = $20,
        daily_non_potable_demand_l = $21,
        floors = $22,
        unit_count = $23,
        soil_infiltration_rate_mm_hr = $24,
        depth_to_water_table_m = $25,
        parameter_provenance = $26::jsonb,
        updated_at = clock_timestamp()
      WHERE id = $1
      RETURNING *`,
      [
        existing.id,
        merged.name,
        merged.category,
        merged.locationAddress,
        merged.wardNumber ?? null,
        merged.latitude ?? null,
        merged.longitude ?? null,
        merged.roofAreaSqM,
        merged.openGroundAreaSqM ?? 0,
        merged.roofMaterial,
        merged.runoffCoefficient,
        merged.collectionEfficiency,
        merged.hasExistingRwh,
        merged.hasFiltration ?? false,
        merged.hasFirstFlush ?? false,
        merged.hasGuttersDownpipes ?? true,
        merged.hasOverflowArrangement ?? false,
        merged.hasRechargeStructure ?? false,
        merged.existingStorageCapacityL,
        merged.currentStorageLevelL ?? null,
        merged.dailyNonPotableDemandL,
        merged.floors ?? null,
        merged.unitCount ?? null,
        merged.soilInfiltrationRateMmHr ?? null,
        merged.depthToWaterTableM ?? null,
        JSON.stringify(merged.parameterProvenance || {}),
      ]
    );

    return mapRowToBuildingRecord(res.rows[0]);
  } catch (err) {
    wrapDbError(err);
  }
}

interface AssessmentDbRow {
  id: string;
  building_id: string;
  organization_id: string | null;
  scenario_hash: string;
  calculation_version: string;
  model_version: string;
  assessment_date: Date | string;
  result_snapshot: unknown;
}

export async function listBuildingAssessmentsAuthorized(
  actorId: string,
  buildingIdOrKey: string,
  limit = 20
): Promise<{
  building: BuildingRecord;
  assessments: BuildingAssessmentResult[];
  hasMore: boolean;
  limit: number;
}> {
  const building = await getBuildingByIdAuthorized(actorId, buildingIdOrKey, "VIEWER");
  const pool = requirePgPool();
  const safeLimit = Math.max(1, Math.min(50, limit));

  try {
    const res = await pool.query<AssessmentDbRow>(
      `SELECT id, building_id, organization_id, scenario_hash, calculation_version,
              model_version, assessment_date, result_snapshot
       FROM building_assessments
       WHERE building_id = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [building.id, safeLimit + 1]
    );

    const hasMore = res.rows.length > safeLimit;
    const assessments = res.rows.slice(0, safeLimit).map((r) => {
      const snap =
        typeof r.result_snapshot === "string"
          ? (JSON.parse(r.result_snapshot) as BuildingAssessmentResult)
          : (r.result_snapshot as BuildingAssessmentResult);
      return {
        ...snap,
        assessmentId: r.id,
        scenarioHash: r.scenario_hash,
      };
    });

    return { building, assessments, hasMore, limit: safeLimit };
  } catch (err) {
    wrapDbError(err);
  }
}

export async function createBuildingAssessmentAuthorized(
  actorId: string,
  buildingIdOrKey: string,
  rainfallRaw: unknown
): Promise<{ building: BuildingRecord; assessment: BuildingAssessmentResult }> {
  const building = await getBuildingByIdAuthorized(actorId, buildingIdOrKey, "FACILITY_MANAGER");
  const validation = validateBuildingAssessmentInputs(building, rainfallRaw);

  if (!validation.valid) {
    throw new InvalidBuildingPayloadError(
      validation.errors[0]?.message || "Invalid assessment input parameters.",
      validation.errors
    );
  }

  const assessment = assessBuildingRainwater(building, validation.sanitizedRainfall as BuildingRainfallInput);
  const pool = requirePgPool();

  try {
    const res = await pool.query<{ id: string }>(
      `INSERT INTO building_assessments (
        building_id, organization_id, scenario_hash, calculation_version, model_version,
        assessment_date, rainfall_input_mode, rainfall_mm, gross_rainfall_l,
        potential_harvest_l, estimated_capture_l, actual_measured_capture_l,
        monthly_potential_l, annual_potential_l, uncollected_runoff_l,
        existing_storage_capacity_l, estimated_available_storage_l,
        estimated_reuse_l, actual_measured_reuse_l, potential_overflow_l,
        recharge_suitability, demand_offset_pct, proposed_improvements,
        input_snapshot, result_snapshot, provenance_summary,
        data_quality_state, created_by
      ) VALUES (
        $1, $2, $3, $4, $5,
        $6::timestamptz, $7, $8, $9,
        $10, $11, $12,
        $13::jsonb, $14, $15,
        $16, $17,
        $18, $19, $20,
        $21, $22, $23::jsonb,
        $24::jsonb, $25::jsonb, $26::jsonb,
        $27, $28
      )
      RETURNING id`,
      [
        building.id,
        building.organizationId ?? null,
        assessment.scenarioHash,
        assessment.calculationVersion,
        assessment.modelVersion,
        assessment.assessmentDate,
        assessment.rainfallInputMode,
        assessment.rainfallMm,
        assessment.metrics.grossRainfallL,
        assessment.metrics.potentialHarvestL,
        assessment.metrics.estimatedCaptureL,
        assessment.metrics.actualMeasuredCaptureL,
        assessment.monthlyPotential ? JSON.stringify(assessment.monthlyPotential) : null,
        assessment.annualSummary?.annualEstimatedCaptureL ?? null,
        assessment.metrics.uncollectedRunoffL,
        assessment.metrics.existingStorageCapacityL,
        assessment.metrics.estimatedAvailableStorageL,
        assessment.metrics.estimatedReuseL,
        assessment.metrics.actualMeasuredReuseL,
        assessment.metrics.potentialOverflowL,
        assessment.rechargeAssessment.suitabilityClass,
        assessment.metrics.freshwaterDemandOffsetPct,
        JSON.stringify(assessment.comparison.proposed),
        JSON.stringify({ building, rainfall: validation.sanitizedRainfall }),
        JSON.stringify(assessment),
        JSON.stringify(assessment.provenanceSummary),
        assessment.qualitySummary.overallQualityState,
        actorId,
      ]
    );

    return {
      building,
      assessment: {
        ...assessment,
        assessmentId: res.rows[0].id,
      },
    };
  } catch (err) {
    wrapDbError(err);
  }
}

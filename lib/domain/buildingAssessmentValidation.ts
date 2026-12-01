import { z } from "zod";
import { sanitizeString } from "@/lib/security/sanitize";
import type { DataQualityState, ModelApplicabilityState } from "./scientificValidation";
import {
  BUILDING_CATEGORIES,
  ROOF_MATERIALS,
  ROOF_MATERIAL_DEFAULTS,
  type BuildingProfileInput,
  type BuildingRainfallInput,
  type DataProvenanceClass,
} from "./buildingTypes";

export const DataProvenanceClassSchema = z.enum([
  "MEASURED",
  "USER_PROVIDED",
  "SIMULATED",
  "PREDICTED",
  "ASSUMED",
  "DEMONSTRATION",
]);

export const BuildingParameterProvenanceValueSchema = z.union([
  DataProvenanceClassSchema,
  z.literal("MISSING"),
]);

const BuildingBaseSchema = z.object({
  id: z.string().optional(),
  buildingKey: z.string().optional(),
  organizationId: z.string().uuid().nullable().optional(),
  name: z.string().trim().min(2, "Building name must be at least 2 characters").max(160),
  category: z.enum(BUILDING_CATEGORIES),
  locationAddress: z.string().trim().min(3, "Location / address is required").max(300),
  wardNumber: z.number().int().min(1).max(144).nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  roofAreaSqM: z.number().finite().min(0, "Rooftop area cannot be negative").max(1_000_000),
  openGroundAreaSqM: z.number().finite().min(0, "Open ground area cannot be negative").max(2_000_000).optional(),
  roofMaterial: z.enum(ROOF_MATERIALS),
  runoffCoefficient: z
    .number()
    .finite()
    .min(0.1, "Runoff coefficient must be at least 0.10")
    .max(1.0, "Runoff coefficient cannot exceed 1.00"),
  collectionEfficiency: z
    .number()
    .finite()
    .min(0.5, "Collection efficiency must be between 0.50 and 1.00")
    .max(1.0, "Collection efficiency cannot exceed 1.00"),
  hasExistingRwh: z.boolean(),
  hasFiltration: z.boolean().optional(),
  hasFirstFlush: z.boolean().optional(),
  hasGuttersDownpipes: z.boolean().optional(),
  hasOverflowArrangement: z.boolean().optional(),
  hasRechargeStructure: z.boolean().optional(),
  existingStorageCapacityL: z
    .number()
    .finite()
    .min(0, "Existing storage capacity cannot be negative")
    .max(100_000_000),
  currentStorageLevelL: z
    .number()
    .finite()
    .min(0, "Current storage level cannot be negative")
    .max(100_000_000)
    .nullable()
    .optional(),
  dailyNonPotableDemandL: z
    .number()
    .finite()
    .min(0, "Daily non-potable demand cannot be negative")
    .max(50_000_000),
  floors: z.number().int().min(1).max(200).nullable().optional(),
  unitCount: z.number().int().min(1).max(20_000).nullable().optional(),
  soilInfiltrationRateMmHr: z.number().finite().min(0.1).max(500).nullable().optional(),
  depthToWaterTableM: z.number().finite().min(0).max(200).nullable().optional(),
  parameterProvenance: z
    .record(z.string(), BuildingParameterProvenanceValueSchema)
    .refine((obj) => Object.keys(obj).length <= 64, "Too many provenance entries")
    .optional(),
});

export const BuildingCreateSchema = BuildingBaseSchema.superRefine((data, ctx) => {
  if (
    data.currentStorageLevelL !== undefined &&
    data.currentStorageLevelL !== null &&
    data.currentStorageLevelL > data.existingStorageCapacityL
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["currentStorageLevelL"],
      message: "Current storage level cannot exceed existing tank capacity.",
    });
  }
});

export const BuildingPatchSchema = BuildingBaseSchema.partial();

export const BuildingAssessmentRequestSchema = z.object({
  rainfallEventMm: z.number().finite().min(0, "Rainfall cannot be negative").max(1000).nullable().optional(),
  monthlyRainfallMm: z
    .array(z.number().finite().min(0, "Monthly rainfall cannot be negative").max(2500))
    .length(12, "Monthly rainfall series must contain exactly 12 monthly depths (Jan-Dec)")
    .nullable()
    .optional(),
  rainfallForecastMm: z.number().finite().min(0).max(1000).nullable().optional(),
  rainfallProvenance: DataProvenanceClassSchema.optional(),
  actualCapturedWaterL: z.number().finite().min(0, "Actual captured volume cannot be negative").nullable().optional(),
  actualReusedWaterL: z.number().finite().min(0, "Actual reused volume cannot be negative").nullable().optional(),
  actualMeasurementsProvenance: z.enum(["MEASURED", "USER_PROVIDED", "DEMONSTRATION"]).optional(),
  addedProposedStorageL: z.number().finite().min(0).max(50_000_000).optional(),
  proposedCollectionEfficiency: z.number().finite().min(0.5).max(0.95).optional(),
  enableProposedRecharge: z.boolean().optional(),
});

export interface BuildingValidationReport {
  valid: boolean;
  qualityState: DataQualityState;
  applicabilityState: ModelApplicabilityState;
  errors: Array<{ field: string; message: string }>;
  warnings: string[];
  assumptions: string[];
  sanitizedBuilding: BuildingProfileInput;
  sanitizedRainfall: BuildingRainfallInput;
}

/**
 * Validates building physical attributes and assessment rainfall inputs.
 * Preserves strict separation between Data Provenance and Data Quality,
 * and refuses to silently fabricate missing rainfall inputs.
 */
export function validateBuildingAssessmentInputs(
  buildingRaw: unknown,
  rainfallRaw: unknown
): BuildingValidationReport {
  const errors: Array<{ field: string; message: string }> = [];
  const warnings: string[] = [];
  const assumptions: string[] = [];

  let overallQuality: DataQualityState = "VALID";
  let applicabilityState: ModelApplicabilityState = "WITHIN_VALID_REGIME";

  const parsedBuilding = BuildingCreateSchema.safeParse(buildingRaw);
  if (!parsedBuilding.success) {
    for (const issue of parsedBuilding.error.issues) {
      errors.push({
        field: issue.path.join(".") || "building",
        message: issue.message,
      });
    }
    overallQuality = "INVALID";
  }

  const parsedRainfall = BuildingAssessmentRequestSchema.safeParse(rainfallRaw ?? {});
  if (!parsedRainfall.success) {
    for (const issue of parsedRainfall.error.issues) {
      errors.push({
        field: issue.path.join(".") || "rainfall",
        message: issue.message,
      });
    }
    overallQuality = "INVALID";
  }

  const b = (parsedBuilding.success ? parsedBuilding.data : (buildingRaw as Partial<BuildingProfileInput>)) || {};
  const r = (parsedRainfall.success ? parsedRainfall.data : (rainfallRaw as Partial<BuildingRainfallInput>)) || {};

  const roofMaterial = b.roofMaterial ?? "RCC_CONCRETE";
  const materialDefault = ROOF_MATERIAL_DEFAULTS[roofMaterial];
  const runoffCoeff = typeof b.runoffCoefficient === "number" ? b.runoffCoefficient : materialDefault.runoffCoefficient;

  if (Math.abs(runoffCoeff - materialDefault.runoffCoefficient) < 1e-6) {
    assumptions.push(
      `Runoff coefficient C = ${runoffCoeff.toFixed(2)} applied from ${materialDefault.label} standard baseline (ASSUMED).`
    );
  } else {
    assumptions.push(
      `Custom runoff coefficient C = ${runoffCoeff.toFixed(2)} provided by operator (${
        b.parameterProvenance?.runoffCoefficient || "USER_PROVIDED"
      }).`
    );
  }

  const efficiency = typeof b.collectionEfficiency === "number" ? b.collectionEfficiency : 0.85;
  assumptions.push(
    `Collection efficiency η = ${(efficiency * 100).toFixed(0)}% (${
      b.parameterProvenance?.collectionEfficiency || "ASSUMED"
    }).`
  );

  // Check current storage level explicitly (never pretend unknown current storage is measured)
  if (b.currentStorageLevelL === null || b.currentStorageLevelL === undefined) {
    warnings.push(
      "Current tank storage level not provided; mass balance initialized at 0 L (dry tank baseline, ASSUMED)."
    );
    assumptions.push("Initial tank storage assumed 0 L because live tank level is unmeasured (MISSING).");
    if (overallQuality === "VALID") {
      overallQuality = "ESTIMATED";
    }
  }

  // Check rainfall presence: missing rainfall must NOT be treated as 0 mm
  const hasEventRain = r.rainfallEventMm !== undefined && r.rainfallEventMm !== null;
  const hasMonthlyRain = Array.isArray(r.monthlyRainfallMm) && r.monthlyRainfallMm.length === 12;
  const hasForecastRain = r.rainfallForecastMm !== undefined && r.rainfallForecastMm !== null;

  if (!hasEventRain && !hasMonthlyRain && !hasForecastRain) {
    errors.push({
      field: "rainfallEventMm",
      message: "Rainfall depth or 12-month rainfall series is required. Missing rainfall is never assumed to be 0 mm.",
    });
    overallQuality = "MISSING";
  } else {
    const activeEventMm = hasEventRain
      ? Number(r.rainfallEventMm)
      : hasForecastRain
      ? Number(r.rainfallForecastMm)
      : 0;

    if (!hasMonthlyRain) {
      warnings.push(
        "Single rainfall depth supplied without multi-day/monthly time-series; tank sizing adequacy is marked as an estimate."
      );
      if (overallQuality === "VALID") {
        overallQuality = "ESTIMATED";
      }
    }

    if ((hasEventRain || hasForecastRain) && activeEventMm > 0 && activeEventMm < 1.0) {
      applicabilityState = "SUB_THRESHOLD_STORM";
      warnings.push("Rainfall depth < 1.0 mm is near initial wetting threshold; effective capture may be negligible.");
    } else if ((hasEventRain || hasForecastRain) && activeEventMm > 250.0) {
      applicabilityState = "EXTRAPOLATION_WARNING";
      warnings.push(
        "Extreme event > 250 mm exceeds standard Rational Method linear bounds; surface surcharge risk rises sharply."
      );
    }
  }

  // Check hydrogeology parameters if provided vs omitted
  if (
    b.soilInfiltrationRateMmHr === undefined ||
    b.soilInfiltrationRateMmHr === null ||
    b.depthToWaterTableM === undefined ||
    b.depthToWaterTableM === null
  ) {
    assumptions.push(
      "Site soil infiltration or water table depth omitted; conservative Kolkata basin defaults (10 mm/hr, 4.0 m) applied for preliminary recharge screening (ASSUMED)."
    );
  } else if (b.depthToWaterTableM < 1.0) {
    applicabilityState = "HYDROGEOLOGICALLY_RESTRICTED";
    warnings.push(
      "Depth to water table < 1.0 m MSL restricts subsurface recharge to avoid localized waterlogging."
    );
  }

  // Check actual vs potential measurement coherence
  if (
    (r.actualCapturedWaterL !== undefined && r.actualCapturedWaterL !== null) &&
    typeof b.roofAreaSqM === "number" &&
    b.roofAreaSqM === 0 &&
    r.actualCapturedWaterL > 0
  ) {
    warnings.push("Recorded actual captured volume > 0 while rooftop catchment area is 0 m².");
  }

  const sanitizedBuilding: BuildingProfileInput = {
    id: b.id,
    buildingKey: b.buildingKey,
    organizationId: b.organizationId ?? null,
    name: sanitizeString(b.name || "", 160, "Unnamed Building"),
    category: b.category ?? "OTHER",
    locationAddress: sanitizeString(b.locationAddress || "", 300, "Unspecified Location"),
    wardNumber: b.wardNumber ?? null,
    latitude: b.latitude ?? null,
    longitude: b.longitude ?? null,
    roofAreaSqM: Number(b.roofAreaSqM ?? 0),
    openGroundAreaSqM: Number(b.openGroundAreaSqM ?? 0),
    roofMaterial,
    runoffCoefficient: runoffCoeff,
    collectionEfficiency: efficiency,
    hasExistingRwh: Boolean(b.hasExistingRwh),
    hasFiltration: Boolean(b.hasFiltration),
    hasFirstFlush: Boolean(b.hasFirstFlush),
    hasGuttersDownpipes: b.hasGuttersDownpipes ?? true,
    hasOverflowArrangement: Boolean(b.hasOverflowArrangement),
    hasRechargeStructure: Boolean(b.hasRechargeStructure),
    existingStorageCapacityL: Number(b.existingStorageCapacityL ?? 0),
    currentStorageLevelL: b.currentStorageLevelL ?? null,
    dailyNonPotableDemandL: Number(b.dailyNonPotableDemandL ?? 0),
    floors: b.floors ?? null,
    unitCount: b.unitCount ?? null,
    soilInfiltrationRateMmHr: b.soilInfiltrationRateMmHr ?? null,
    depthToWaterTableM: b.depthToWaterTableM ?? null,
    parameterProvenance: (b.parameterProvenance || {}) as Partial<Record<never, DataProvenanceClass>>,
  };

  const sanitizedRainfall: BuildingRainfallInput = {
    rainfallEventMm: r.rainfallEventMm ?? null,
    monthlyRainfallMm: r.monthlyRainfallMm ?? null,
    rainfallForecastMm: r.rainfallForecastMm ?? null,
    rainfallProvenance: r.rainfallProvenance ?? (hasForecastRain && !hasEventRain ? "PREDICTED" : "USER_PROVIDED"),
    actualCapturedWaterL: r.actualCapturedWaterL ?? null,
    actualReusedWaterL: r.actualReusedWaterL ?? null,
    actualMeasurementsProvenance: r.actualMeasurementsProvenance ?? "USER_PROVIDED",
    addedProposedStorageL: r.addedProposedStorageL,
    proposedCollectionEfficiency: r.proposedCollectionEfficiency,
    enableProposedRecharge: r.enableProposedRecharge,
  };

  return {
    valid: errors.length === 0,
    qualityState: errors.length > 0 ? overallQuality : overallQuality,
    applicabilityState,
    errors,
    warnings,
    assumptions,
    sanitizedBuilding,
    sanitizedRainfall,
  };
}

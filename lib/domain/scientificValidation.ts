/**
 * JALNETRA Scientific Validation & Data Quality Guardrails
 * Enforces physical validity domains, numerical sanity checks,
 * explicit missing-vs-zero distinctions, and model applicability flags.
 */

export type DataQualityState =
  | "VALID"
  | "ESTIMATED"
  | "MISSING"
  | "STALE"
  | "OUTLIER"
  | "INVALID"
  | "INSUFFICIENT_EVIDENCE";

export type ModelApplicabilityState =
  | "WITHIN_VALID_REGIME"
  | "SUB_THRESHOLD_STORM"
  | "EXTRAPOLATION_WARNING"
  | "HYDROGEOLOGICALLY_RESTRICTED";

export interface ScientificValidationInput {
  wardNumber?: number;
  rainfallEventMm?: number;
  addedStorageCapacityL?: number;
  permeablePavementFractionPct?: number;
  activeRechargeWells?: boolean;
  captureEfficiencyBoostPct?: number;
  siteId?: string;
  depthToWaterTableM?: number;
  rechargeSuitability?: string;
}

export interface ScientificValidationResult {
  valid: boolean;
  qualityState: DataQualityState;
  applicabilityState: ModelApplicabilityState;
  errors: Array<{ field: string; message: string }>;
  warnings: string[];
  assumptions: string[];
}

/**
 * Validates scientific inputs before passing to hydrological solvers or persistence engines.
 */
export function validateScientificInputs(
  input: ScientificValidationInput
): ScientificValidationResult {
  const errors: Array<{ field: string; message: string }> = [];
  const warnings: string[] = [];
  const assumptions: string[] = [];

  let qualityState: DataQualityState = "VALID";
  let applicabilityState: ModelApplicabilityState = "WITHIN_VALID_REGIME";

  // 1. Rainfall Validation
  if (input.rainfallEventMm !== undefined && input.rainfallEventMm !== null) {
    if (typeof input.rainfallEventMm !== "number" || !Number.isFinite(input.rainfallEventMm)) {
      errors.push({ field: "rainfallEventMm", message: "Rainfall must be a finite numerical value." });
      qualityState = "INVALID";
    } else if (input.rainfallEventMm < 0) {
      errors.push({ field: "rainfallEventMm", message: "Rainfall event depth cannot be negative." });
      qualityState = "INVALID";
    } else if (input.rainfallEventMm < 1.0) {
      // Sub-threshold storm (<1.0mm)
      applicabilityState = "SUB_THRESHOLD_STORM";
      warnings.push("Precipitation < 1.0mm is below physical runoff threshold; initial depression storage absorbs total depth.");
      assumptions.push("Zero harvestable runoff generated below 1.0mm initial canopy/depression interception.");
    } else if (input.rainfallEventMm > 250.0) {
      // Extreme cyclone deluge (>250mm in acute event)
      applicabilityState = "EXTRAPOLATION_WARNING";
      warnings.push(
        "Event precipitation > 250mm exceeds linear Rational Method boundary. 2D hydrodynamic surcharge and canal backflow dominate."
      );
      assumptions.push("Extrapolation warning: Lumped hydrological balance may understate surface ponding during >250mm events.");
    } else {
      assumptions.push("Rainfall event modeled within certified Rational Method envelope (1.0mm - 250.0mm).");
    }
  } else {
    // Missing input is NOT treated as 0mm
    warnings.push("Rainfall parameter not provided; using calibrated median monsoon baseline (65.0mm).");
    qualityState = "ESTIMATED";
    assumptions.push("Default 65.0mm event precipitation applied as benchmark design storm.");
  }

  // 2. Added Storage Capacity Validation
  if (input.addedStorageCapacityL !== undefined && input.addedStorageCapacityL !== null) {
    if (typeof input.addedStorageCapacityL !== "number" || !Number.isFinite(input.addedStorageCapacityL)) {
      errors.push({ field: "addedStorageCapacityL", message: "Storage capacity must be a finite numerical value." });
      qualityState = "INVALID";
    } else if (input.addedStorageCapacityL < 0) {
      errors.push({ field: "addedStorageCapacityL", message: "Added storage capacity cannot be negative." });
      qualityState = "INVALID";
    } else if (input.addedStorageCapacityL > 10_000_000) {
      warnings.push("Requested added storage exceeds 10,000,000 L (10 ML); verify single-site structural engineering feasibility.");
    }
  }

  // 3. Permeable Pavement Fraction Validation
  if (input.permeablePavementFractionPct !== undefined && input.permeablePavementFractionPct !== null) {
    if (typeof input.permeablePavementFractionPct !== "number" || !Number.isFinite(input.permeablePavementFractionPct)) {
      errors.push({ field: "permeablePavementFractionPct", message: "Permeable pavement fraction must be a finite number." });
      qualityState = "INVALID";
    } else if (input.permeablePavementFractionPct < 0 || input.permeablePavementFractionPct > 100) {
      errors.push({
        field: "permeablePavementFractionPct",
        message: "Permeable pavement fraction must be between 0% and 100%.",
      });
      qualityState = "INVALID";
    } else if (input.permeablePavementFractionPct > 0) {
      assumptions.push(
        `Permeable pavement retrofit of ${input.permeablePavementFractionPct}% reduces effective impervious runoff coefficient by up to 45%.`
      );
    }
  }

  // 4. Efficiency Boost Validation
  if (input.captureEfficiencyBoostPct !== undefined && input.captureEfficiencyBoostPct !== null) {
    if (typeof input.captureEfficiencyBoostPct !== "number" || !Number.isFinite(input.captureEfficiencyBoostPct)) {
      errors.push({ field: "captureEfficiencyBoostPct", message: "Efficiency boost must be a finite number." });
      qualityState = "INVALID";
    } else if (input.captureEfficiencyBoostPct < 0 || input.captureEfficiencyBoostPct > 50) {
      errors.push({
        field: "captureEfficiencyBoostPct",
        message: "Capture efficiency boost must be between 0% and 50%.",
      });
      qualityState = "INVALID";
    }
  }

  // 5. Hydrogeological Safety Constraints
  if (input.activeRechargeWells) {
    if (input.depthToWaterTableM !== undefined && input.depthToWaterTableM < 1.0) {
      applicabilityState = "HYDROGEOLOGICALLY_RESTRICTED";
      warnings.push(
        "Water table is critically shallow (<1.0m below ground level). Artificial groundwater recharge is restricted to prevent root zone waterlogging."
      );
      assumptions.push("Subsurface infiltration throttled to 0 L due to high water table.");
    } else if (input.rechargeSuitability === "UNSUITABLE") {
      applicabilityState = "HYDROGEOLOGICALLY_RESTRICTED";
      warnings.push("Site is hydrogeologically classified as UNSUITABLE for deep recharge. Diverting harvest to cistern storage.");
      assumptions.push("Subsurface infiltration throttled to 0 L due to impermeable deltaic clay stratum.");
    } else {
      assumptions.push("Artificial recharge modeled via vadose percolation shafts with 0.6 Darcy safety clearance factor.");
    }
  }

  // Baseline standard assumptions
  assumptions.push("Hydrological balance assumes 6-hour acute storm drainage evacuation window.");
  assumptions.push("Avoided economic damage benchmarked at ₹ 2.4 Lakhs per Million Litres of mitigated flood runoff.");

  return {
    valid: errors.length === 0,
    qualityState: errors.length > 0 ? "INVALID" : qualityState,
    applicabilityState,
    errors,
    warnings,
    assumptions,
  };
}

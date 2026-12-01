import { calculateHarvestableVolume } from "./rainwaterEngine";
import { computeStorageMassBalance } from "./storageBalance";
import {
  DEFAULT_INSTITUTIONAL_PROFILE,
  EDUCATIONAL_CAMPUS_PROFILE,
  HOSPITAL_CAMPUS_PROFILE,
  MUNICIPAL_OFFICE_PROFILE,
  matchNonPotableDemand,
} from "./demandMatcher";
import { assessRechargeSuitability } from "./rechargeSuitability";
import { calculateWaterCircularityScore } from "./waterCircularityScore";
import type { CatchmentSite, DemandProfile } from "./types";
import { SCENARIO_MODEL_VERSION } from "./scenarioCache";
import {
  validateBuildingAssessmentInputs,
} from "./buildingAssessmentValidation";
import type {
  BuildingAssessmentResult,
  BuildingCategory,
  BuildingParameterProvenance,
  BuildingProfileInput,
  BuildingRainfallInput,
  BuildingRecommendationItem,
  MonthlyPotentialEntry,
  ScenarioSnapshotSummary,
} from "./buildingTypes";

export const BUILDING_ASSESSMENT_CALC_VERSION = "1.0.0-bldg";

const MONTHS = [
  { label: "Jan", days: 31 },
  { label: "Feb", days: 28 },
  { label: "Mar", days: 31 },
  { label: "Apr", days: 30 },
  { label: "May", days: 31 },
  { label: "Jun", days: 30 },
  { label: "Jul", days: 31 },
  { label: "Aug", days: 31 },
  { label: "Sep", days: 30 },
  { label: "Oct", days: 31 },
  { label: "Nov", days: 30 },
  { label: "Dec", days: 31 },
];

const RESIDENTIAL_DEMAND_PROFILE: DemandProfile = {
  name: "Urban Residential / Housing Society Baseline",
  toiletFlushingPct: 55,
  landscapeIrrigationPct: 20,
  coolingHvacPct: 10,
  streetCleaningPct: 15,
  provenance: "ASSUMED",
};

const INDUSTRIAL_DEMAND_PROFILE: DemandProfile = {
  name: "Industrial Non-Potable Cooling & Washdown",
  toiletFlushingPct: 20,
  landscapeIrrigationPct: 10,
  coolingHvacPct: 45,
  streetCleaningPct: 25,
  provenance: "ASSUMED",
};

/**
 * Selects an ASSUMED non-potable demand allocation profile matching the building category.
 */
export function selectDemandProfileForCategory(category: BuildingCategory): DemandProfile {
  switch (category) {
    case "RESIDENTIAL_HIGH_RISE":
    case "HOUSING_SOCIETY":
    case "INDIVIDUAL_RESIDENTIAL":
      return RESIDENTIAL_DEMAND_PROFILE;
    case "HOSPITAL":
      return HOSPITAL_CAMPUS_PROFILE;
    case "EDUCATIONAL_INSTITUTION":
      return EDUCATIONAL_CAMPUS_PROFILE;
    case "GOVERNMENT_BUILDING":
      return MUNICIPAL_OFFICE_PROFILE;
    case "INDUSTRIAL_FACILITY":
      return INDUSTRIAL_DEMAND_PROFILE;
    case "COMMERCIAL_BUILDING":
    case "OTHER":
    default:
      return DEFAULT_INSTITUTIONAL_PROFILE;
  }
}

/**
 * Adapts a BuildingProfileInput into the canonical CatchmentSite contract consumed
 * by rainwaterEngine.ts, storageBalance.ts, demandMatcher.ts, and rechargeSuitability.ts.
 */
export function buildingToCatchmentSite(building: BuildingProfileInput): CatchmentSite {
  const openArea = Math.max(0, building.openGroundAreaSqM ?? 0);
  const roofArea = Math.max(0, building.roofAreaSqM);
  const infiltration = building.soilInfiltrationRateMmHr ?? 10.0;
  const waterTable = building.depthToWaterTableM ?? 4.0;

  return {
    id: building.id || building.buildingKey || "building-preview",
    wardNumber: building.wardNumber ?? 0,
    wardName: building.wardNumber ? `Ward ${building.wardNumber}` : "Building Footprint",
    borough: "Building Intelligence",
    siteName: building.name,
    siteType:
      building.category === "HOSPITAL"
        ? "HOSPITAL_CAMPUS"
        : building.category === "EDUCATIONAL_INSTITUTION"
        ? "UNIVERSITY_CAMPUS"
        : building.category === "RESIDENTIAL_HIGH_RISE" ||
          building.category === "HOUSING_SOCIETY" ||
          building.category === "INDIVIDUAL_RESIDENTIAL"
        ? "RESIDENTIAL_CLUSTER"
        : building.category === "GOVERNMENT_BUILDING"
        ? "PUBLIC_INSTITUTION"
        : "COMMERCIAL_DEPOT",
    coordinates: [building.latitude ?? 22.5726, building.longitude ?? 88.3639],
    roofAreaSqM: roofArea,
    openGroundAreaSqM: openArea,
    totalCatchmentAreaSqM: roofArea + openArea,
    runoffCoefficient: building.runoffCoefficient,
    collectionEfficiency: building.collectionEfficiency,
    existingTankCapacityL: Math.max(0, building.existingStorageCapacityL),
    currentTankStorageL: Math.max(
      0,
      Math.min(building.existingStorageCapacityL, building.currentStorageLevelL ?? 0)
    ),
    dailyNonPotableDemandL: Math.max(0, building.dailyNonPotableDemandL),
    soilInfiltrationRateMmHr: infiltration,
    depthToWaterTableM: waterTable,
    rechargeSuitability: "MEDIUM",
    provenance: {
      roofArea: "ASSUMED",
      runoffCoefficient: "ASSUMED",
      demand: "ASSUMED",
      existingTankCapacity: "MEASURED",
      soilInfiltrationRate: "ASSUMED",
    },
  };
}

/**
 * Pure TypeScript FIPS 180-4 SHA-256 digest (runs identically in Node.js and browser).
 */
export function sha256Hex(message: string): string {
  const bytes = new TextEncoder().encode(message);
  const bitLen = bytes.length * 8;
  const withOne = new Uint8Array(bytes.length + 1);
  withOne.set(bytes);
  withOne[bytes.length] = 0x80;

  const padLen = (56 - (withOne.length % 64) + 64) % 64;
  const padded = new Uint8Array(withOne.length + padLen + 8);
  padded.set(withOne);

  const view = new DataView(padded.buffer);
  const high = Math.floor(bitLen / 0x100000000);
  const low = bitLen >>> 0;
  view.setUint32(padded.length - 8, high, false);
  view.setUint32(padded.length - 4, low, false);

  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  const ror = (v: number, n: number) => (v >>> n) | (v << (32 - n));

  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = ror(w[i - 15], 7) ^ ror(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = ror(w[i - 2], 17) ^ ror(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ror(e, 6) ^ ror(e, 11) ^ ror(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = ror(a, 2) ^ ror(a, 13) ^ ror(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((x) => x.toString(16).padStart(8, "0"))
    .join("");
}

/**
 * Generates a reproducible 24-char SHA-256 scenario hash binding all building physical
 * geometry, hydraulic parameters, rainfall inputs, and calculation versions.
 */
export function computeBuildingAssessmentHash(
  building: BuildingProfileInput,
  rainfall: BuildingRainfallInput,
  calculationVersion: string = BUILDING_ASSESSMENT_CALC_VERSION,
  modelVersion: string = SCENARIO_MODEL_VERSION
): string {
  const canonicalPayload: Record<string, unknown> = {
    addedProposedStorageL: Math.round(rainfall.addedProposedStorageL ?? 0),
    buildingId: building.id || building.buildingKey || building.name,
    calculationVersion,
    category: building.category,
    collectionEfficiency: Number(building.collectionEfficiency.toFixed(4)),
    currentStorageLevelL: building.currentStorageLevelL ?? null,
    dailyNonPotableDemandL: Math.round(building.dailyNonPotableDemandL),
    depthToWaterTableM: building.depthToWaterTableM ?? null,
    enableProposedRecharge: Boolean(rainfall.enableProposedRecharge ?? true),
    existingStorageCapacityL: Math.round(building.existingStorageCapacityL),
    hasExistingRwh: Boolean(building.hasExistingRwh),
    hasFiltration: Boolean(building.hasFiltration),
    hasFirstFlush: Boolean(building.hasFirstFlush),
    hasGuttersDownpipes: Boolean(building.hasGuttersDownpipes ?? true),
    hasOverflowArrangement: Boolean(building.hasOverflowArrangement),
    hasRechargeStructure: Boolean(building.hasRechargeStructure),
    modelVersion,
    monthlyRainfallMm: rainfall.monthlyRainfallMm
      ? rainfall.monthlyRainfallMm.map((v) => Number(v.toFixed(2)))
      : null,
    openGroundAreaSqM: Number((building.openGroundAreaSqM ?? 0).toFixed(2)),
    proposedCollectionEfficiency: rainfall.proposedCollectionEfficiency ?? null,
    rainfallEventMm:
      rainfall.rainfallEventMm !== undefined && rainfall.rainfallEventMm !== null
        ? Number(rainfall.rainfallEventMm.toFixed(2))
        : null,
    rainfallForecastMm:
      rainfall.rainfallForecastMm !== undefined && rainfall.rainfallForecastMm !== null
        ? Number(rainfall.rainfallForecastMm.toFixed(2))
        : null,
    roofAreaSqM: Number(building.roofAreaSqM.toFixed(2)),
    runoffCoefficient: Number(building.runoffCoefficient.toFixed(4)),
    soilInfiltrationRateMmHr: building.soilInfiltrationRateMmHr ?? null,
  };

  const sortedKeys = Object.keys(canonicalPayload).sort();
  const ordered: Record<string, unknown> = {};
  for (const k of sortedKeys) {
    ordered[k] = canonicalPayload[k];
  }
  return sha256Hex(JSON.stringify(ordered)).substring(0, 24);
}

/**
 * Resolves full parameter provenance for transparent reporting.
 */
function buildParameterProvenance(
  building: BuildingProfileInput,
  rainfall: BuildingRainfallInput
): BuildingParameterProvenance {
  const p = building.parameterProvenance || {};
  return {
    roofArea: p.roofArea || "USER_PROVIDED",
    runoffCoefficient: p.runoffCoefficient || "ASSUMED",
    collectionEfficiency: p.collectionEfficiency || "ASSUMED",
    existingStorageCapacity: p.existingStorageCapacity || "USER_PROVIDED",
    currentStorageLevel:
      building.currentStorageLevelL !== null && building.currentStorageLevelL !== undefined
        ? p.currentStorageLevel || "USER_PROVIDED"
        : "MISSING",
    dailyNonPotableDemand: p.dailyNonPotableDemand || "USER_PROVIDED",
    rainfall: rainfall.rainfallProvenance || p.rainfall || "USER_PROVIDED",
    actualCapturedWater:
      rainfall.actualCapturedWaterL !== null && rainfall.actualCapturedWaterL !== undefined
        ? rainfall.actualMeasurementsProvenance || "USER_PROVIDED"
        : "MISSING",
    actualReusedWater:
      rainfall.actualReusedWaterL !== null && rainfall.actualReusedWaterL !== undefined
        ? rainfall.actualMeasurementsProvenance || "USER_PROVIDED"
        : "MISSING",
    hydrogeology:
      building.soilInfiltrationRateMmHr !== null &&
      building.soilInfiltrationRateMmHr !== undefined &&
      building.depthToWaterTableM !== null &&
      building.depthToWaterTableM !== undefined
        ? p.hydrogeology || "USER_PROVIDED"
        : "ASSUMED",
  };
}

/**
 * Generates actionable building-specific engineering recommendations based on
 * infrastructure gaps, storage utilization, overflow, and hydrogeology.
 */
function buildRecommendations(params: {
  building: BuildingProfileInput;
  baselineStorageCapacityL: number;
  baselineOverflowL: number;
  baselineCaptureL: number;
  recommendedStorageBandL: number;
  rechargeSuitabilityClass: string;
  demandOffsetPct: number;
}): BuildingRecommendationItem[] {
  const recs: BuildingRecommendationItem[] = [];
  const { building, baselineOverflowL, baselineCaptureL, recommendedStorageBandL, rechargeSuitabilityClass } = params;

  if (!building.hasGuttersDownpipes) {
    recs.push({
      id: "rec-gutters",
      priority: "HIGH",
      category: "COLLECTION",
      title: "Install Roof Perimeter Gutters & Downpipes",
      rationale: "Without dedicated conveyance gutters and downpipes, rooftop runoff enters storm drains uncaptured.",
      provenance: "ASSUMED",
    });
  }

  if (!building.hasFirstFlush) {
    recs.push({
      id: "rec-first-flush",
      priority: "HIGH",
      category: "FILTRATION",
      title: "Add First-Flush Diverter Assembly",
      rationale: "Diverting initial roof washout prevents dust and particulate fouling of storage tanks and improves effective filter uptime.",
      provenance: "ASSUMED",
    });
  }

  if (!building.hasFiltration) {
    recs.push({
      id: "rec-filtration",
      priority: "MEDIUM",
      category: "FILTRATION",
      title: "Install Dual-Media Mesh & Sand/Carbon RWH Filter",
      rationale: "Proper filtration supports safe non-potable reuse (flushing, cooling, landscaping) and raises reliable collection efficiency.",
      provenance: "ASSUMED",
    });
  }

  if (recommendedStorageBandL > building.existingStorageCapacityL && baselineOverflowL > 0) {
    const gapL = Math.round(recommendedStorageBandL - building.existingStorageCapacityL);
    recs.push({
      id: "rec-storage-expansion",
      priority: baselineOverflowL > building.existingStorageCapacityL * 0.25 ? "HIGH" : "MEDIUM",
      category: "STORAGE",
      title: `Expand Cistern Storage (+${(gapL / 1000).toFixed(1)} kL Modeled Target)`,
      rationale: `Event/period overflow of ${baselineOverflowL.toLocaleString()} L indicates current tank capacity (${building.existingStorageCapacityL.toLocaleString()} L) spills harvestable rainwater.`,
      provenance: "SIMULATED",
    });
  }

  if (!building.hasOverflowArrangement) {
    recs.push({
      id: "rec-overflow",
      priority: "HIGH",
      category: "OVERFLOW",
      title: "Construct Dedicated Tank Overflow & Backflow Screen",
      rationale: "Controlled overflow routing prevents structural surcharge near building foundations during intense downpours.",
      provenance: "ASSUMED",
    });
  }

  if (
    !building.hasRechargeStructure &&
    rechargeSuitabilityClass !== "UNSUITABLE" &&
    rechargeSuitabilityClass !== "LOW" &&
    (building.openGroundAreaSqM ?? 0) >= 15
  ) {
    recs.push({
      id: "rec-recharge-pit",
      priority: "MEDIUM",
      category: "RECHARGE",
      title: "Install Settled-Silt Groundwater Recharge Pit / Trench",
      rationale: `Hydrogeological screening indicates ${rechargeSuitabilityClass} recharge suitability to absorb overflow and replenish shallow aquifers.`,
      provenance: "SIMULATED",
    });
  }

  if (params.demandOffsetPct < 40 && baselineCaptureL > 0 && building.dailyNonPotableDemandL > 0) {
    recs.push({
      id: "rec-reuse-piping",
      priority: "LOW",
      category: "REUSE",
      title: "Route Harvested Tank Supply to Dual Non-Potable Lines",
      rationale: "Connecting overhead flushing and landscape lines increases daily tank turnover and frees headroom before subsequent storms.",
      provenance: "ASSUMED",
    });
  }

  return recs;
}

/**
 * Executes a complete, deterministic Building Rainwater Harvesting & Storage Assessment.
 * Strictly reuses rainwaterEngine.ts, storageBalance.ts, demandMatcher.ts,
 * rechargeSuitability.ts, and waterCircularityScore.ts without parallel formulas.
 */
export function assessBuildingRainwater(
  buildingInput: BuildingProfileInput,
  rainfallInput: BuildingRainfallInput,
  options?: { assessmentId?: string }
): BuildingAssessmentResult {
  const validation = validateBuildingAssessmentInputs(buildingInput, rainfallInput);
  if (!validation.valid) {
    const details = validation.errors.map((e) => `${e.field}: ${e.message}`).join("; ");
    throw new Error(`Invalid building assessment input: ${details}`);
  }

  const building = validation.sanitizedBuilding;
  const rainfall = validation.sanitizedRainfall;
  const site = buildingToCatchmentSite(building);
  const demandProfile = selectDemandProfileForCategory(building.category);

  const hasMonthlySeries = Array.isArray(rainfall.monthlyRainfallMm) && rainfall.monthlyRainfallMm.length === 12;
  const effectiveSingleEventMm =
    rainfall.rainfallEventMm !== undefined && rainfall.rainfallEventMm !== null
      ? rainfall.rainfallEventMm
      : rainfall.rainfallForecastMm !== undefined && rainfall.rainfallForecastMm !== null
      ? rainfall.rainfallForecastMm
      : 0;

  // Determine the period rainfall depth for event-mode vs monthly-series mode
  const totalSeriesRainMm = hasMonthlySeries
    ? Number(rainfall.monthlyRainfallMm!.reduce((a, b) => a + b, 0).toFixed(2))
    : effectiveSingleEventMm;
  const activeEvalRainMm = hasMonthlySeries ? totalSeriesRainMm : effectiveSingleEventMm;

  // Base hydrological computations reusing rainwaterEngine.ts & rechargeSuitability.ts
  const eventOpportunity = calculateHarvestableVolume(site, activeEvalRainMm);
  const rechargeEval = assessRechargeSuitability(site);

  // Separate theoretical Potential Harvest vs modeled Estimated Capture
  // Potential Harvest = P * A * C (before collection losses eta)
  // Estimated Capture = rainwaterEngine.calculateHarvestableVolume (P * A * C * eta)
  let grossRainfallL = Math.round(activeEvalRainMm * site.roofAreaSqM);
  let potentialHarvestL = Math.round(activeEvalRainMm * site.roofAreaSqM * site.runoffCoefficient);
  let estimatedCaptureL = eventOpportunity.harvestableVolumeL;
  let estimatedUncollectedRunoffL = Math.max(0, grossRainfallL - estimatedCaptureL);

  const initialStorageL = Math.max(
    0,
    Math.min(building.existingStorageCapacityL, building.currentStorageLevelL ?? 0)
  );

  // Monthly time-series vs single-event storage routing using storageBalance.ts
  let monthlyPotential: MonthlyPotentialEntry[] | null = null;
  let annualSummary: BuildingAssessmentResult["annualSummary"] = null;
  let baselineReuseL = 0;
  let baselineRechargeL = 0;
  let baselineOverflowL = 0;
  let baselineEndStorageL = initialStorageL;
  let baselineBalancePeriodDemandL = building.dailyNonPotableDemandL;

  if (hasMonthlySeries) {
    let rollingStorageL = initialStorageL;
    let annGross = 0;
    let annPotential = 0;
    let annCapture = 0;
    let annReuse = 0;
    let annOverflow = 0;
    let annRecharge = 0;

    monthlyPotential = rainfall.monthlyRainfallMm!.map((rainMm, idx) => {
      const mMeta = MONTHS[idx];
      const monthOpp = calculateHarvestableVolume(site, rainMm);
      const monthGrossL = Math.round(rainMm * site.roofAreaSqM);
      const monthPotentialL = Math.round(rainMm * site.roofAreaSqM * site.runoffCoefficient);
      const monthDemandL = building.dailyNonPotableDemandL * mMeta.days;
      const monthMaxRechargeL = building.hasRechargeStructure
        ? rechargeEval.maxDailyRechargeCapacityL * Math.min(10, Math.round(rainMm / 10))
        : 0;

      const bal = computeStorageMassBalance({
        previousStorageL: rollingStorageL,
        inflowL: monthOpp.harvestableVolumeL,
        reuseWithdrawalL: monthDemandL,
        rechargeInfiltrationL: monthMaxRechargeL,
        tankCapacityL: building.existingStorageCapacityL,
      });

      rollingStorageL = bal.currentStorageL;
      annGross += monthGrossL;
      annPotential += monthPotentialL;
      annCapture += bal.inflowL;
      annReuse += bal.reuseWithdrawalL;
      annOverflow += bal.overflowL;
      annRecharge += bal.rechargeInfiltrationL;

      return {
        monthIndex: idx + 1,
        monthLabel: mMeta.label,
        days: mMeta.days,
        rainfallMm: Number(rainMm.toFixed(1)),
        grossRainfallL: monthGrossL,
        potentialHarvestL: monthPotentialL,
        estimatedCaptureL: bal.inflowL,
        estimatedReuseL: bal.reuseWithdrawalL,
        potentialOverflowL: bal.overflowL,
        endStorageL: bal.currentStorageL,
      };
    });

    annualSummary = {
      annualRainfallMm: totalSeriesRainMm,
      annualGrossRainfallL: annGross,
      annualPotentialHarvestL: annPotential,
      annualEstimatedCaptureL: annCapture,
      annualEstimatedReuseL: annReuse,
      annualPotentialOverflowL: annOverflow,
    };

    // Reconcile period totals exactly with 12-month series sums for strict mass-balance closure
    grossRainfallL = annGross;
    potentialHarvestL = annPotential;
    estimatedCaptureL = annCapture;
    estimatedUncollectedRunoffL = Math.max(0, annGross - annCapture);

    baselineReuseL = annReuse;
    baselineRechargeL = annRecharge;
    baselineOverflowL = annOverflow;
    baselineEndStorageL = rollingStorageL;
    baselineBalancePeriodDemandL = building.dailyNonPotableDemandL * 365;
  } else {
    const baselineBalance = computeStorageMassBalance({
      previousStorageL: initialStorageL,
      inflowL: estimatedCaptureL,
      reuseWithdrawalL: building.dailyNonPotableDemandL,
      rechargeInfiltrationL: building.hasRechargeStructure ? rechargeEval.maxDailyRechargeCapacityL * 0.4 : 0,
      tankCapacityL: building.existingStorageCapacityL,
    });
    baselineReuseL = baselineBalance.reuseWithdrawalL;
    baselineRechargeL = baselineBalance.rechargeInfiltrationL;
    baselineOverflowL = baselineBalance.overflowL;
    baselineEndStorageL = baselineBalance.currentStorageL;
    baselineBalancePeriodDemandL = building.dailyNonPotableDemandL;
  }

  // Mass-balance closure check for physical integrity verification
  const expectedFinalSum =
    initialStorageL + estimatedCaptureL - baselineReuseL - baselineRechargeL - baselineOverflowL;
  const massBalanceClosureDeltaL = Number(Math.abs(expectedFinalSum - baselineEndStorageL).toFixed(6));

  const baselineRemainingHeadroomL = Math.max(0, building.existingStorageCapacityL - baselineEndStorageL);
  const baselineUtilPct =
    building.existingStorageCapacityL > 0
      ? Number(((baselineEndStorageL / building.existingStorageCapacityL) * 100).toFixed(1))
      : 0;
  const demandOffsetPct =
    baselineBalancePeriodDemandL > 0
      ? Math.min(100, Number(((baselineReuseL / baselineBalancePeriodDemandL) * 100).toFixed(1)))
      : 0;

  // Demand allocation breakdown reusing demandMatcher.ts
  const demandMatch = matchNonPotableDemand(site, baselineReuseL, demandProfile);

  // Baseline circularity reusing waterCircularityScore.ts
  const baselineCircularity = calculateWaterCircularityScore({
    harvestRatio: grossRainfallL > 0 ? estimatedCaptureL / grossRainfallL : 0,
    reuseDemandFulfillmentRatio: demandOffsetPct / 100,
    rechargeScore: building.hasRechargeStructure ? rechargeEval.rechargeScore ?? 65 : 20,
    runoffAvoidanceRatio:
      grossRainfallL > 0 ? Math.min(1, (estimatedCaptureL + baselineRechargeL) / grossRainfallL) : 0,
  });

  // Actual measured capture & reuse strictly separated from estimates
  const actualMeasuredCaptureL =
    rainfall.actualCapturedWaterL !== undefined && rainfall.actualCapturedWaterL !== null
      ? Number(rainfall.actualCapturedWaterL)
      : null;
  const actualMeasuredReuseL =
    rainfall.actualReusedWaterL !== undefined && rainfall.actualReusedWaterL !== null
      ? Number(rainfall.actualReusedWaterL)
      : null;
  // Adjustment 1: Actual harvesting efficiency ONLY computed when suitable measurements exist
  const actualCollectionEfficiencyPct =
    actualMeasuredCaptureL !== null && potentialHarvestL > 0
      ? Number(Math.min(100, (actualMeasuredCaptureL / potentialHarvestL) * 100).toFixed(1))
      : null;

  // Recommended storage band (derived from rainwaterEngine's 3-day demand or 50mm capture)
  const recommendedStorageBandL = eventOpportunity.recommendedStorageL ?? Math.max(building.dailyNonPotableDemandL * 3, 0);

  // --- PROPOSED IMPROVEMENT SCENARIO ---
  const proposedEfficiency = Math.min(
    0.95,
    Math.max(
      building.collectionEfficiency,
      rainfall.proposedCollectionEfficiency ?? Math.min(0.9, building.collectionEfficiency + 0.08)
    )
  );
  const autoAddedStorageL =
    baselineOverflowL > 0
      ? Math.max(0, Math.round(Math.min(baselineOverflowL, Math.max(0, recommendedStorageBandL - building.existingStorageCapacityL))))
      : 0;
  const addedProposedStorageL =
    rainfall.addedProposedStorageL !== undefined ? Math.max(0, rainfall.addedProposedStorageL) : autoAddedStorageL;
  const proposedStorageCapacityL = building.existingStorageCapacityL + addedProposedStorageL;
  const enableProposedRecharge =
    rainfall.enableProposedRecharge !== undefined
      ? rainfall.enableProposedRecharge
      : rechargeEval.suitabilityClass !== "UNSUITABLE" && (building.openGroundAreaSqM ?? 0) >= 15;

  const proposedSite: CatchmentSite = {
    ...site,
    collectionEfficiency: proposedEfficiency,
    existingTankCapacityL: proposedStorageCapacityL,
  };
  const proposedOpp = calculateHarvestableVolume(proposedSite, activeEvalRainMm);
  let proposedEstimatedCaptureL = proposedOpp.harvestableVolumeL;

  let proposedReuseL = 0;
  let proposedRechargeL = 0;
  let proposedOverflowL = 0;
  let proposedEndStorageL = initialStorageL;

  if (hasMonthlySeries) {
    let rollingPropStorage = initialStorageL;
    let proposedAnnualCapture = 0;
    for (let idx = 0; idx < 12; idx++) {
      const rainMm = rainfall.monthlyRainfallMm![idx];
      const mMeta = MONTHS[idx];
      const mOpp = calculateHarvestableVolume(proposedSite, rainMm);
      const mDemand = building.dailyNonPotableDemandL * mMeta.days;
      const mRecharge = enableProposedRecharge
        ? rechargeEval.maxDailyRechargeCapacityL * Math.min(10, Math.round(rainMm / 10))
        : 0;
      const bal = computeStorageMassBalance({
        previousStorageL: rollingPropStorage,
        inflowL: mOpp.harvestableVolumeL,
        reuseWithdrawalL: mDemand,
        rechargeInfiltrationL: mRecharge,
        tankCapacityL: proposedStorageCapacityL,
      });
      rollingPropStorage = bal.currentStorageL;
      proposedAnnualCapture += bal.inflowL;
      proposedReuseL += bal.reuseWithdrawalL;
      proposedRechargeL += bal.rechargeInfiltrationL;
      proposedOverflowL += bal.overflowL;
    }
    proposedEstimatedCaptureL = proposedAnnualCapture;
    proposedEndStorageL = rollingPropStorage;
  } else {
    const bal = computeStorageMassBalance({
      previousStorageL: initialStorageL,
      inflowL: proposedEstimatedCaptureL,
      reuseWithdrawalL: building.dailyNonPotableDemandL,
      rechargeInfiltrationL: enableProposedRecharge ? rechargeEval.maxDailyRechargeCapacityL * 0.4 : 0,
      tankCapacityL: proposedStorageCapacityL,
    });
    proposedReuseL = bal.reuseWithdrawalL;
    proposedRechargeL = bal.rechargeInfiltrationL;
    proposedOverflowL = bal.overflowL;
    proposedEndStorageL = bal.currentStorageL;
  }

  const proposedDemandOffsetPct =
    baselineBalancePeriodDemandL > 0
      ? Math.min(100, Number(((proposedReuseL / baselineBalancePeriodDemandL) * 100).toFixed(1)))
      : 0;
  const proposedCircularity = calculateWaterCircularityScore({
    harvestRatio: grossRainfallL > 0 ? proposedEstimatedCaptureL / grossRainfallL : 0,
    reuseDemandFulfillmentRatio: proposedDemandOffsetPct / 100,
    rechargeScore: enableProposedRecharge ? rechargeEval.rechargeScore ?? 65 : 20,
    runoffAvoidanceRatio:
      grossRainfallL > 0 ? Math.min(1, (proposedEstimatedCaptureL + proposedRechargeL) / grossRainfallL) : 0,
  });

  const baselineSnapshot: ScenarioSnapshotSummary = {
    label: "EXISTING_SYSTEM",
    collectionEfficiency: building.collectionEfficiency,
    storageCapacityL: building.existingStorageCapacityL,
    grossRainfallL,
    potentialHarvestL,
    estimatedCaptureL,
    uncollectedRunoffL: estimatedUncollectedRunoffL,
    estimatedReuseL: baselineReuseL,
    rechargeAllocationL: baselineRechargeL,
    potentialOverflowL: baselineOverflowL,
    endStorageL: baselineEndStorageL,
    remainingHeadroomL: baselineRemainingHeadroomL,
    storageUtilizationPct: baselineUtilPct,
    demandOffsetPct,
    circularityScore: baselineCircularity,
    provenance: "SIMULATED",
  };

  const proposedSnapshot: ScenarioSnapshotSummary = {
    label: "PROPOSED_IMPROVEMENT",
    collectionEfficiency: proposedEfficiency,
    storageCapacityL: proposedStorageCapacityL,
    grossRainfallL,
    potentialHarvestL,
    estimatedCaptureL: proposedEstimatedCaptureL,
    uncollectedRunoffL: Math.max(0, grossRainfallL - proposedEstimatedCaptureL),
    estimatedReuseL: proposedReuseL,
    rechargeAllocationL: proposedRechargeL,
    potentialOverflowL: proposedOverflowL,
    endStorageL: proposedEndStorageL,
    remainingHeadroomL: Math.max(0, proposedStorageCapacityL - proposedEndStorageL),
    storageUtilizationPct:
      proposedStorageCapacityL > 0
        ? Number(((proposedEndStorageL / proposedStorageCapacityL) * 100).toFixed(1))
        : 0,
    demandOffsetPct: proposedDemandOffsetPct,
    circularityScore: proposedCircularity,
    provenance: "SIMULATED",
  };

  const provenanceInputs = buildParameterProvenance(building, rainfall);
  const scenarioHash = computeBuildingAssessmentHash(building, rainfall);
  const bufferCoverageDays =
    building.dailyNonPotableDemandL > 0
      ? Number((building.existingStorageCapacityL / building.dailyNonPotableDemandL).toFixed(1))
      : 0;

  const recommendations = buildRecommendations({
    building,
    baselineStorageCapacityL: building.existingStorageCapacityL,
    baselineOverflowL,
    baselineCaptureL: estimatedCaptureL,
    recommendedStorageBandL,
    rechargeSuitabilityClass: rechargeEval.suitabilityClass,
    demandOffsetPct,
  });

  return {
    assessmentId: options?.assessmentId,
    scenarioHash,
    calculationVersion: BUILDING_ASSESSMENT_CALC_VERSION,
    modelVersion: SCENARIO_MODEL_VERSION,
    assessmentDate: new Date().toISOString(),
    buildingId: building.id || building.buildingKey || "building-preview",
    buildingName: building.name,
    buildingCategory: building.category,
    rainfallInputMode: hasMonthlySeries ? "MONTHLY_SERIES" : "SINGLE_EVENT",
    rainfallMm: activeEvalRainMm,
    storageSizingBasis: hasMonthlySeries ? "MONTHLY_WATER_BALANCE" : "ESTIMATED_SINGLE_EVENT",
    metrics: {
      grossRainfallL,
      potentialHarvestL,
      estimatedCaptureL,
      actualMeasuredCaptureL,
      actualCollectionEfficiencyPct,
      estimatedCollectionEfficiencyPct: Number((building.collectionEfficiency * 100).toFixed(1)),
      uncollectedRunoffL: estimatedUncollectedRunoffL,
      existingStorageCapacityL: building.existingStorageCapacityL,
      initialStorageLevelL: initialStorageL,
      estimatedAvailableStorageL: baselineEndStorageL,
      remainingHeadroomL: baselineRemainingHeadroomL,
      estimatedReuseL: baselineReuseL,
      actualMeasuredReuseL,
      rechargeAllocationL: baselineRechargeL,
      potentialOverflowL: baselineOverflowL,
      recommendedStorageBandL,
      bufferCoverageDays,
      freshwaterDemandOffsetPct: demandOffsetPct,
      massBalanceClosureDeltaL,
    },
    monthlyPotential,
    annualSummary,
    demandAllocation: {
      profile: demandProfile,
      applications: demandMatch.applications,
    },
    rechargeAssessment: rechargeEval,
    comparison: {
      baseline: baselineSnapshot,
      proposed: proposedSnapshot,
      deltas: {
        additionalCaptureL: Math.max(0, proposedEstimatedCaptureL - estimatedCaptureL),
        additionalReuseL: Math.max(0, proposedReuseL - baselineReuseL),
        overflowReductionL: Math.max(0, baselineOverflowL - proposedOverflowL),
        addedStorageCapacityL: addedProposedStorageL,
        demandOffsetGainPct: Number((proposedDemandOffsetPct - demandOffsetPct).toFixed(1)),
        circularityScoreGain:
          (proposedCircularity.compositeScore ?? 0) - (baselineCircularity.compositeScore ?? 0),
      },
    },
    recommendations,
    provenanceSummary: {
      buildingInputs: provenanceInputs,
      harvestPotential: "SIMULATED",
      estimatedCapture: "SIMULATED",
      actualCapture:
        actualMeasuredCaptureL !== null
          ? rainfall.actualMeasurementsProvenance || "USER_PROVIDED"
          : "MISSING",
      estimatedReuse: "SIMULATED",
      actualReuse:
        actualMeasuredReuseL !== null
          ? rainfall.actualMeasurementsProvenance || "USER_PROVIDED"
          : "MISSING",
      storageBalance: "SIMULATED",
      demandProfile: "ASSUMED",
      rechargeAssessment: "SIMULATED",
      proposedComparison: "SIMULATED",
    },
    qualitySummary: {
      overallQualityState: validation.qualityState,
      applicabilityState: validation.applicabilityState,
      currentStorageQuality:
        building.currentStorageLevelL !== null && building.currentStorageLevelL !== undefined
          ? "VALID"
          : "MISSING",
      rainfallQuality: "VALID",
      actualMeasurementQuality: actualMeasuredCaptureL !== null ? "VALID" : "INSUFFICIENT_EVIDENCE",
      hydrogeologyQuality:
        building.soilInfiltrationRateMmHr !== null &&
        building.soilInfiltrationRateMmHr !== undefined &&
        building.depthToWaterTableM !== null &&
        building.depthToWaterTableM !== undefined
          ? "VALID"
          : "ESTIMATED",
    },
    assumptions: validation.assumptions,
    warnings: validation.warnings,
  };
}

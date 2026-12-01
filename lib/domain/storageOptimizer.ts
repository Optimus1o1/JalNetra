import {
  buildingToCatchmentSite,
  selectDemandProfileForCategory,
} from "./buildingAssessment";
import type { BuildingRecord, DataQualityState } from "./buildingTypes";
import { calculateHarvestableVolume } from "./rainwaterEngine";
import { computeStorageMassBalance } from "./storageBalance";
import { matchNonPotableDemand, validateDemandProfile } from "./demandMatcher";
import { assessRechargeSuitability } from "./rechargeSuitability";
import {
  buildDemoGreenResidencyDashboard,
  deduplicateBuildings,
  deduplicateWaterAssets,
} from "./societyAggregation";
import type { OrganizationRecord, WaterAssetRecord } from "./societyTypes";
import type { CatchmentSite, DemandProfile, RechargeAssessment } from "./types";
import {
  buildBuildingCatchments,
  buildOrganizationCatchments,
  evaluateRainwaterCapture,
} from "./captureOptimizer";
import {
  computeStorageOptimizationHash,
} from "./storageOptimizationValidation";
import type {
  CandidateScenarioKind,
  DemandCategoryMatch,
  DemandMatchingResult,
  OptimizationRecommendation,
  RainwaterCaptureSummary,
  StorageCapacitySummary,
  StorageInfrastructureItem,
  StorageOptimizationAnalysisResult,
  StorageScenarioRequestInput,
  StorageScenarioResult,
} from "./storageOptimizationTypes";

export const STORAGE_OPTIMIZATION_CALC_VERSION = "1.0.0-cp4";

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

const TANK_ASSET_TYPES = new Set([
  "STORAGE_TANK",
  "UNDERGROUND_CISTERN",
  "OVERHEAD_TANK",
  "SHARED_SUMP",
]);
const RECHARGE_ASSET_TYPES = new Set(["RECHARGE_PIT", "PERCOLATION_TRENCH"]);

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/**
 * Inspects storage inventory strictly respecting ownership boundaries:
 * - BUILDING scope includes ONLY the building's own capacity and building-scoped tanks.
 *   Org-shared tanks are reported as notes/context and NEVER attributed without explicit rules.
 * - ORGANIZATION scope deduplicates buildings and assets so shared tanks are counted strictly once.
 */
export function buildStorageCapacitySummary(params: {
  scope: "BUILDING" | "ORGANIZATION";
  buildings: BuildingRecord[];
  waterAssets: WaterAssetRecord[];
  enableRecharge?: boolean;
}): StorageCapacitySummary {
  const uniqueBuildings = deduplicateBuildings(params.buildings);
  const uniqueAssets = deduplicateWaterAssets(params.waterAssets);
  const buildingNameById = new Map(uniqueBuildings.map((b) => [b.id, b.name]));

  const assets: StorageInfrastructureItem[] = [];
  const notes: string[] = [];
  const deduplicatedAssetIds: string[] = [];

  let buildingOwnedCapacityL = 0;
  let organizationSharedCapacityL = 0;
  let recordedCurrentStorageSum = 0;
  let recordedStorageCoverageCount = 0;
  let totalStorageUnitsCount = 0;

  for (const b of uniqueBuildings) {
    const cap = Math.max(0, b.existingStorageCapacityL);
    const hasLevel = typeof b.currentStorageLevelL === "number" && Number.isFinite(b.currentStorageLevelL);
    const clampedLevel = hasLevel ? Math.min(cap, Math.max(0, b.currentStorageLevelL!)) : null;

    buildingOwnedCapacityL += cap;
    totalStorageUnitsCount += 1;
    if (clampedLevel !== null) {
      recordedCurrentStorageSum += clampedLevel;
      recordedStorageCoverageCount += 1;
    }

    assets.push({
      id: `bldg-declared-tank-${b.id}`,
      name: `${b.name} Installed RWH Storage`,
      assetType: "DECLARED_BUILDING_STORAGE",
      ownershipScope: "BUILDING",
      buildingId: b.id,
      buildingName: b.name,
      installedCapacityL: cap,
      recordedCurrentStorageL: clampedLevel,
      availableHeadroomL: clampedLevel !== null ? Math.max(0, cap - clampedLevel) : null,
      attributionRule: "100% direct building ownership",
      provenance: clampedLevel !== null ? "RECORDED" : "MISSING DATA",
      hasMissingTelemetry: clampedLevel === null,
    });
  }

  for (const asset of uniqueAssets) {
    if (!TANK_ASSET_TYPES.has(asset.assetType)) continue;
    if (params.scope === "BUILDING" && asset.ownershipScope === "ORGANIZATION_SHARED") {
      notes.push(
        `Shared asset '${asset.name}' (${(asset.capacityL ?? 0).toLocaleString("en-IN")} L) belongs to ORGANIZATION_SHARED scope and is excluded from individual building capacity until an explicit society attribution share is configured.`
      );
      continue;
    }

    const cap = Math.max(0, asset.capacityL ?? 0);
    const hasLevel = typeof asset.currentLevelL === "number" && Number.isFinite(asset.currentLevelL);
    const clampedLevel = hasLevel ? Math.min(cap, Math.max(0, asset.currentLevelL!)) : null;

    deduplicatedAssetIds.push(asset.id);
    if (asset.ownershipScope === "ORGANIZATION_SHARED") {
      organizationSharedCapacityL += cap;
    } else {
      buildingOwnedCapacityL += cap;
    }

    totalStorageUnitsCount += 1;
    if (clampedLevel !== null) {
      recordedCurrentStorageSum += clampedLevel;
      recordedStorageCoverageCount += 1;
    }

    assets.push({
      id: asset.id,
      name: asset.name,
      assetType: asset.assetType,
      ownershipScope: asset.ownershipScope,
      buildingId: asset.buildingId,
      buildingName: asset.buildingId ? buildingNameById.get(asset.buildingId) ?? null : null,
      installedCapacityL: cap,
      recordedCurrentStorageL: clampedLevel,
      availableHeadroomL: clampedLevel !== null ? Math.max(0, cap - clampedLevel) : null,
      attributionRule:
        asset.ownershipScope === "ORGANIZATION_SHARED"
          ? "Society-level shared cistern (counted strictly once across portfolio)"
          : "Direct building-scoped storage asset",
      provenance: clampedLevel !== null ? "RECORDED" : "MISSING DATA",
      hasMissingTelemetry: clampedLevel === null,
    });
  }

  const installedStorageCapacityL = buildingOwnedCapacityL + organizationSharedCapacityL;
  const recordedCurrentStorageL =
    recordedStorageCoverageCount > 0 ? round3(recordedCurrentStorageSum) : null;
  const availableStorageHeadroomL =
    recordedCurrentStorageL !== null
      ? round3(Math.max(0, installedStorageCapacityL - recordedCurrentStorageL))
      : null;

  const utilizationStatus: StorageCapacitySummary["utilizationStatus"] =
    recordedStorageCoverageCount === 0
      ? "MISSING DATA"
      : recordedStorageCoverageCount === totalStorageUnitsCount
      ? "RECORDED"
      : "PARTIAL";

  const recordedStorageUtilizationPct =
    recordedCurrentStorageL !== null && installedStorageCapacityL > 0
      ? Math.min(100, Math.round((recordedCurrentStorageL / installedStorageCapacityL) * 1000) / 10)
      : null;

  if (recordedCurrentStorageL === null) {
    notes.push(
      "Current tank storage gauge telemetry is missing across assets; reported as MISSING DATA rather than assuming empty tanks."
    );
  }

  // Recharge suitability evaluation from existing rechargeSuitability.ts
  const hasRechargeInfrastructure =
    uniqueBuildings.some((b) => b.hasRechargeStructure) ||
    uniqueAssets.some((a) => RECHARGE_ASSET_TYPES.has(a.assetType));

  let rechargeAssessment: RechargeAssessment | null = null;
  if ((params.enableRecharge ?? true) && uniqueBuildings.length > 0) {
    const primary = uniqueBuildings[0];
    const totalOpenGround = uniqueBuildings.reduce(
      (sum, b) => sum + Math.max(0, b.openGroundAreaSqM ?? 0),
      0
    );
    const site: CatchmentSite = {
      ...buildingToCatchmentSite(primary),
      openGroundAreaSqM: totalOpenGround,
    };
    rechargeAssessment = assessRechargeSuitability(site);
  }

  return {
    scope: params.scope,
    installedStorageCapacityL,
    buildingOwnedCapacityL,
    organizationSharedCapacityL,
    recordedCurrentStorageL,
    availableStorageHeadroomL,
    recordedStorageCoverageCount,
    totalStorageUnitsCount,
    utilizationStatus,
    recordedStorageUtilizationPct,
    hasRechargeInfrastructure,
    rechargeAssessment,
    deduplicatedAssetIds,
    assets,
    notes,
  };
}

/**
 * Reuses demandMatcher.ts (matchNonPotableDemand) and enforces water-quality gates (filtration for HVAC),
 * strict non-potable boundary, and separation of RECORDED vs ASSUMED demand.
 */
export function evaluateDemandMatching(params: {
  availableRainwaterL: number;
  overflowL: number;
  dailyAssumedDemandL: number;
  periodDays: number;
  profile: DemandProfile;
  hvacCoolingPermitted: boolean;
  recordedPeriodDemandL?: number | null;
  recordedReuseL?: number | null;
}): DemandMatchingResult {
  const validation = validateDemandProfile(params.profile);
  if (!validation.valid) {
    throw new Error(`Invalid demand profile: ${validation.reason}`);
  }

  const periodDays = Math.max(1, Math.trunc(params.periodDays));
  const hasRecordedDemand =
    typeof params.recordedPeriodDemandL === "number" &&
    Number.isFinite(params.recordedPeriodDemandL) &&
    params.recordedPeriodDemandL > 0;

  const estimatedPeriodDemandL =
    params.dailyAssumedDemandL > 0 ? round3(params.dailyAssumedDemandL * periodDays) : null;
  const recordedPeriodDemandL = hasRecordedDemand ? round3(params.recordedPeriodDemandL!) : null;

  const effectiveDailyDemandL = hasRecordedDemand
    ? params.recordedPeriodDemandL! / periodDays
    : Math.max(0, params.dailyAssumedDemandL);

  const demandProvenance: DemandMatchingResult["demandProvenance"] =
    hasRecordedDemand && estimatedPeriodDemandL !== null
      ? "MIXED"
      : hasRecordedDemand
      ? "RECORDED"
      : estimatedPeriodDemandL !== null
      ? "ASSUMED"
      : "MISSING DATA";

  const notes: string[] = [];
  const potableExclusionNote =
    "Safety boundary: Harvested rainwater is strictly restricted to non-potable uses unless certified potable treatment is installed.";

  if (effectiveDailyDemandL <= 0) {
    notes.push("Non-potable demand evidence is zero or missing; demand matching cannot allocate reuse.");
    return {
      status: "INSUFFICIENT_EVIDENCE",
      demandProvenance: "MISSING DATA",
      periodDays,
      recordedPeriodDemandL: null,
      estimatedPeriodDemandL: null,
      eligibleNonPotableDemandL: 0,
      availableRainwaterL: round3(Math.max(0, params.availableRainwaterL)),
      allocatedReuseL: 0,
      remainingUnmetDemandL: 0,
      unusedRainwaterL: round3(Math.max(0, params.availableRainwaterL)),
      potentialOverflowL: round3(Math.max(0, params.overflowL)),
      demandOffsetPct: null,
      recordedLedgerOffsetPct: null,
      hvacCoolingPermitted: params.hvacCoolingPermitted,
      potableExclusionNote,
      categories: [],
      notes,
    };
  }

  const syntheticSite: CatchmentSite = {
    id: "demand-match-site",
    wardNumber: 0,
    wardName: "Demand Boundary",
    borough: "Building Intelligence",
    siteName: "Demand Boundary",
    siteType: "RESIDENTIAL_CLUSTER",
    coordinates: [22.5726, 88.3639],
    roofAreaSqM: 0,
    openGroundAreaSqM: 0,
    totalCatchmentAreaSqM: 0,
    runoffCoefficient: 0.85,
    collectionEfficiency: 0.85,
    existingTankCapacityL: 0,
    currentTankStorageL: 0,
    dailyNonPotableDemandL: effectiveDailyDemandL,
    soilInfiltrationRateMmHr: 10,
    depthToWaterTableM: 4,
    rechargeSuitability: "MEDIUM",
    provenance: {
      roofArea: "ASSUMED",
      runoffCoefficient: "ASSUMED",
      demand: hasRecordedDemand ? "MEASURED" : "ASSUMED",
      existingTankCapacity: "MEASURED",
      soilInfiltrationRate: "ASSUMED",
    },
  };

  // Compute daily eligible allocation percentages via demandMatcher.ts
  const effectiveProfile: DemandProfile = params.hvacCoolingPermitted
    ? params.profile
    : {
        ...params.profile,
        // Keep other percentages untouched and gate HVAC separately
      };

  const dailyAvailableL = Math.max(0, params.availableRainwaterL) / periodDays;
  const baseMatch = matchNonPotableDemand(syntheticSite, dailyAvailableL, effectiveProfile);

  const rawPeriodDemands: Array<{
    category: DemandCategoryMatch["category"];
    label: string;
    eligible: boolean;
    ineligibilityReason: string | null;
    dailyDemandL: number;
    periodDemandL: number;
  }> = [
    {
      category: "TOILET_FLUSHING",
      label: "Toilet Flushing",
      eligible: true,
      ineligibilityReason: null,
      dailyDemandL: round3((effectiveDailyDemandL * params.profile.toiletFlushingPct) / 100),
      periodDemandL: round3(((effectiveDailyDemandL * params.profile.toiletFlushingPct) / 100) * periodDays),
    },
    {
      category: "LANDSCAPE_IRRIGATION",
      label: "Landscape Irrigation",
      eligible: true,
      ineligibilityReason: null,
      dailyDemandL: round3((effectiveDailyDemandL * params.profile.landscapeIrrigationPct) / 100),
      periodDemandL: round3(
        ((effectiveDailyDemandL * params.profile.landscapeIrrigationPct) / 100) * periodDays
      ),
    },
    {
      category: "CLEANING",
      label: "Common Area & Surface Cleaning",
      eligible: true,
      ineligibilityReason: null,
      dailyDemandL: round3((effectiveDailyDemandL * params.profile.streetCleaningPct) / 100),
      periodDemandL: round3(((effectiveDailyDemandL * params.profile.streetCleaningPct) / 100) * periodDays),
    },
    {
      category: "COOLING_HVAC",
      label: "HVAC Cooling Makeup",
      eligible: params.hvacCoolingPermitted,
      ineligibilityReason: params.hvacCoolingPermitted
        ? null
        : "Filtration/treatment not verified for HVAC cooling loops",
      dailyDemandL: round3((effectiveDailyDemandL * params.profile.coolingHvacPct) / 100),
      periodDemandL: round3(((effectiveDailyDemandL * params.profile.coolingHvacPct) / 100) * periodDays),
    },
  ];

  const eligibleDemandTotal = rawPeriodDemands
    .filter((d) => d.eligible)
    .reduce((sum, d) => sum + d.periodDemandL, 0);

  let remainingPoolL = Math.max(0, params.availableRainwaterL);
  const categories: DemandCategoryMatch[] = rawPeriodDemands.map((d) => {
    const allocated = d.eligible ? round3(Math.min(remainingPoolL, d.periodDemandL)) : 0;
    remainingPoolL = round3(Math.max(0, remainingPoolL - allocated));
    return {
      ...d,
      demandProvenance: hasRecordedDemand ? "RECORDED" : "ASSUMED",
      allocatedReuseL: allocated,
      remainingDemandL: round3(Math.max(0, d.periodDemandL - allocated)),
    };
  });

  const allocatedReuseL = round3(
    Math.min(
      Math.max(0, params.availableRainwaterL),
      eligibleDemandTotal,
      categories.reduce((sum, c) => sum + c.allocatedReuseL, 0)
    )
  );
  const remainingUnmetDemandL = round3(Math.max(0, eligibleDemandTotal - allocatedReuseL));
  const unusedRainwaterL = round3(Math.max(0, params.availableRainwaterL - allocatedReuseL));

  const demandOffsetPct =
    eligibleDemandTotal > 0
      ? Math.min(100, Math.round((allocatedReuseL / eligibleDemandTotal) * 1000) / 10)
      : null;

  const recordedLedgerOffsetPct =
    hasRecordedDemand && params.recordedReuseL != null && Number.isFinite(params.recordedReuseL)
      ? Math.min(100, Math.round((Math.max(0, params.recordedReuseL) / recordedPeriodDemandL!) * 1000) / 10)
      : null;

  if (!params.hvacCoolingPermitted && params.profile.coolingHvacPct > 0) {
    notes.push(
      `HVAC cooling (${params.profile.coolingHvacPct}%) withheld pending verified filtration/water-quality suitability.`
    );
  }
  if (baseMatch.provenance === "ASSUMED" && !hasRecordedDemand) {
    notes.push("Demand allocation uses typology non-potable baseline assumptions rather than metered demand.");
  }

  return {
    status: hasRecordedDemand ? "SUFFICIENT" : "PARTIAL",
    demandProvenance,
    periodDays,
    recordedPeriodDemandL,
    estimatedPeriodDemandL,
    eligibleNonPotableDemandL: round3(eligibleDemandTotal),
    availableRainwaterL: round3(Math.max(0, params.availableRainwaterL)),
    allocatedReuseL,
    remainingUnmetDemandL,
    unusedRainwaterL,
    potentialOverflowL: round3(Math.max(0, params.overflowL)),
    demandOffsetPct,
    recordedLedgerOffsetPct,
    hvacCoolingPermitted: params.hvacCoolingPermitted,
    potableExclusionNote,
    categories,
    notes,
  };
}

/**
 * Simulates a single candidate storage capacity over single-event OR 12-month series
 * strictly reusing computeStorageMassBalance() and rainwaterEngine.calculateHarvestableVolume().
 */
export function simulateStorageScenario(params: {
  scenarioId: string;
  label: string;
  kind: CandidateScenarioKind;
  candidateCapacityL: number;
  installedCapacityL: number;
  initialStorageL: number | null;
  capture: RainwaterCaptureSummary;
  monthlyRainfallMm?: number[] | null;
  periodDays: number;
  dailyAssumedDemandL: number;
  recordedPeriodDemandL?: number | null;
  recordedReuseL?: number | null;
  profile: DemandProfile;
  hvacCoolingPermitted: boolean;
  rechargeAssessment: RechargeAssessment | null;
  enableRecharge: boolean;
  hasRechargeInfrastructure: boolean;
}): StorageScenarioResult {
  const capacityL = Math.max(0, params.candidateCapacityL);
  const addedCapacityL = Math.max(0, capacityL - params.installedCapacityL);
  const startStorageL =
    params.initialStorageL !== null
      ? Math.min(capacityL, Math.max(0, params.initialStorageL))
      : 0;
  const qualityLimitations: string[] = [];

  if (params.initialStorageL === null) {
    qualityLimitations.push(
      "Initial recorded tank level missing; simulation starts from 0 L baseline for comparison."
    );
  }
  if (params.capture.dataQualityState === "INSUFFICIENT_EVIDENCE") {
    qualityLimitations.push("Missing rainfall or catchment parameters prevent inflow simulation.");
  }

  const effectiveDailyDemandL =
    params.recordedPeriodDemandL != null && params.recordedPeriodDemandL > 0
      ? params.recordedPeriodDemandL / Math.max(1, params.periodDays)
      : Math.max(0, params.dailyAssumedDemandL);

  const dailyEligibleFraction = params.hvacCoolingPermitted
    ? 1
    : Math.max(0, 1 - params.profile.coolingHvacPct / 100);
  const eligibleDailyDemandL = effectiveDailyDemandL * dailyEligibleFraction;

  const dailyRechargeCapL =
    params.enableRecharge && params.hasRechargeInfrastructure && params.rechargeAssessment
      ? params.rechargeAssessment.maxDailyRechargeCapacityL
      : 0;

  let totalInflowL = 0;
  let totalReuseL = 0;
  let totalRechargeL = 0;
  let totalOverflowL = 0;
  let peakStorageL = startStorageL;
  let runningStorageL = startStorageL;

  const useSeries =
    Array.isArray(params.monthlyRainfallMm) &&
    params.monthlyRainfallMm.length === 12 &&
    params.capture.effectiveCatchmentAreaSqM > 0 &&
    params.capture.weightedRunoffCoefficient !== null &&
    params.capture.weightedCollectionEfficiency !== null;

  if (useSeries && params.monthlyRainfallMm) {
    const area = params.capture.effectiveCatchmentAreaSqM;
    const c = params.capture.weightedRunoffCoefficient!;
    const eta = params.capture.weightedCollectionEfficiency!;
    const syntheticCatchment: CatchmentSite = {
      id: "scenario-series-site",
      wardNumber: 0,
      wardName: "Series",
      borough: "Optimization",
      siteName: "Series",
      siteType: "RESIDENTIAL_CLUSTER",
      coordinates: [22.5726, 88.3639],
      roofAreaSqM: area,
      openGroundAreaSqM: 0,
      totalCatchmentAreaSqM: area,
      runoffCoefficient: c,
      collectionEfficiency: eta,
      existingTankCapacityL: capacityL,
      currentTankStorageL: startStorageL,
      dailyNonPotableDemandL: eligibleDailyDemandL,
      soilInfiltrationRateMmHr: 10,
      depthToWaterTableM: 4,
      rechargeSuitability: "MEDIUM",
      provenance: {
        roofArea: "ASSUMED",
        runoffCoefficient: "ASSUMED",
        demand: "ASSUMED",
        existingTankCapacity: "MEASURED",
        soilInfiltrationRate: "ASSUMED",
      },
    };

    for (let m = 0; m < 12; m++) {
      const monthRainMm = Math.max(0, params.monthlyRainfallMm[m]);
      const monthDays = MONTHS[m].days;
      const harvest = calculateHarvestableVolume(syntheticCatchment, monthRainMm);
      const monthInflowL = harvest.harvestableVolumeL;
      const monthDemandL = eligibleDailyDemandL * monthDays;
      const monthRechargeCapL = dailyRechargeCapL * monthDays;

      const bal = computeStorageMassBalance({
        previousStorageL: runningStorageL,
        inflowL: monthInflowL,
        reuseWithdrawalL: monthDemandL,
        rechargeInfiltrationL: monthRechargeCapL,
        lossesL: 0,
        tankCapacityL: capacityL,
      });

      totalInflowL += bal.inflowL;
      totalReuseL += bal.reuseWithdrawalL;
      totalRechargeL += bal.rechargeInfiltrationL;
      totalOverflowL += bal.overflowL;
      runningStorageL = bal.currentStorageL;
      if (bal.currentStorageL > peakStorageL) peakStorageL = bal.currentStorageL;
    }
  } else {
    const singleInflow = params.capture.expectedCaptureL ?? 0;
    const periodDays = Math.max(1, params.periodDays);
    const bal = computeStorageMassBalance({
      previousStorageL: startStorageL,
      inflowL: singleInflow,
      reuseWithdrawalL: eligibleDailyDemandL * periodDays,
      rechargeInfiltrationL: dailyRechargeCapL * periodDays,
      lossesL: 0,
      tankCapacityL: capacityL,
    });
    totalInflowL = bal.inflowL;
    totalReuseL = bal.reuseWithdrawalL;
    totalRechargeL = bal.rechargeInfiltrationL;
    totalOverflowL = bal.overflowL;
    runningStorageL = bal.currentStorageL;
    peakStorageL = bal.currentStorageL;
  }

  const finalStorageL = round3(runningStorageL);
  totalInflowL = round3(totalInflowL);
  totalReuseL = round3(totalReuseL);
  totalRechargeL = round3(totalRechargeL);
  totalOverflowL = round3(totalOverflowL);
  const lossesL = 0;

  // Conservation check: Initial + Inflows = Reuse + Recharge + Losses + Overflow + Final
  const lhs = startStorageL + totalInflowL;
  const rhs = totalReuseL + totalRechargeL + lossesL + totalOverflowL + finalStorageL;
  const massBalanceErrorL = round3(Math.abs(lhs - rhs));
  const massBalanceClosed = massBalanceErrorL < 1; // within 1 L rounding tolerance across 12 months

  const simPeriodDays = useSeries ? 365 : Math.max(1, params.periodDays);
  const demandMatching = evaluateDemandMatching({
    availableRainwaterL: startStorageL + totalInflowL - totalOverflowL,
    overflowL: totalOverflowL,
    dailyAssumedDemandL: params.dailyAssumedDemandL,
    periodDays: simPeriodDays,
    profile: params.profile,
    hvacCoolingPermitted: params.hvacCoolingPermitted,
    recordedPeriodDemandL: params.recordedPeriodDemandL,
    recordedReuseL: params.recordedReuseL,
  });

  // Override demandMatching.allocatedReuseL strictly from physical mass balance when storage limits withdrawals
  const boundedAllocatedReuseL = round3(Math.min(totalReuseL, demandMatching.eligibleNonPotableDemandL));
  const boundedUnmetDemandL = round3(
    Math.max(0, demandMatching.eligibleNonPotableDemandL - boundedAllocatedReuseL)
  );
  const alignedDemandMatching: DemandMatchingResult = {
    ...demandMatching,
    allocatedReuseL: boundedAllocatedReuseL,
    remainingUnmetDemandL: boundedUnmetDemandL,
    unusedRainwaterL: round3(Math.max(0, runningStorageL)),
    demandOffsetPct:
      demandMatching.eligibleNonPotableDemandL > 0
        ? Math.min(
            100,
            Math.round((boundedAllocatedReuseL / demandMatching.eligibleNonPotableDemandL) * 1000) / 10
          )
        : null,
  };

  const simulatedStorageUtilizationPct =
    capacityL > 0 ? Math.min(100, Math.round((peakStorageL / capacityL) * 1000) / 10) : 0;

  const captureRetentionPct =
    totalInflowL > 0
      ? Math.min(100, Math.round(((totalInflowL - totalOverflowL) / totalInflowL) * 1000) / 10)
      : null;

  const offsetScore = alignedDemandMatching.demandOffsetPct ?? 0;
  const retentionScore = captureRetentionPct ?? 0;
  const utilScore = simulatedStorageUtilizationPct;
  const rankingScore = Math.round((0.45 * offsetScore + 0.35 * retentionScore + 0.2 * utilScore) * 10) / 10;

  const rankingCriteriaNote = useSeries
    ? "Heuristic feasibility score (45% demand offset, 35% capture retention, 20% storage utilization) over 12-month series; not a financial minimum-cost optimum without capital cost curves."
    : "Heuristic feasibility score from single-event analysis; multi-month verified time series required to verify long-term sizing optimality.";

  const suitabilitySummary =
    capacityL <= 0
      ? "No installed storage capacity in this candidate; all runoff overflows without retention."
      : totalOverflowL > totalInflowL * 0.25 && boundedUnmetDemandL > 0
      ? "Significant overflow coincides with unmet demand; additional storage retention can capture surplus rainfall."
      : boundedUnmetDemandL === 0 && demandMatching.eligibleNonPotableDemandL > 0
      ? "Candidate storage satisfies full eligible non-potable demand under the modeled scenario."
      : "Balanced storage capacity relative to inflow and demand under modeled inputs.";

  return {
    scenarioId: params.scenarioId,
    label: params.label,
    kind: params.kind,
    candidateCapacityL: round3(capacityL),
    addedCapacityL: round3(addedCapacityL),
    provenance: "SIMULATED",
    dataQualityState:
      qualityLimitations.length > 0 ? ("PARTIAL" as unknown as DataQualityState) : "VALID",
    qualityLimitations,
    harvestablePotentialL: params.capture.harvestablePotentialL,
    expectedCapturedInflowL: totalInflowL,
    initialStorageL: round3(startStorageL),
    allocatedReuseL: boundedAllocatedReuseL,
    rechargeInfiltrationL: totalRechargeL,
    lossesL,
    expectedOverflowL: totalOverflowL,
    finalStorageL,
    massBalanceErrorL,
    massBalanceClosed,
    simulatedStorageUtilizationPct,
    utilizationProvenance: useSeries ? "SIMULATED_TIME_SERIES" : "SIMULATED_SINGLE_EVENT",
    captureUtilizationPct: params.capture.captureUtilizationPct,
    unmetNonPotableDemandL: boundedUnmetDemandL,
    rainwaterDemandOffsetPct: alignedDemandMatching.demandOffsetPct,
    rankingScore,
    rankingCriteriaNote,
    suitabilitySummary,
    demandMatching: alignedDemandMatching,
  };
}

function buildRecommendations(params: {
  scope: "BUILDING" | "ORGANIZATION";
  capture: RainwaterCaptureSummary;
  storage: StorageCapacitySummary;
  baseline: StorageScenarioResult;
  candidates: StorageScenarioResult[];
  hvacCoolingPermitted: boolean;
  sharedAssetsPresent: boolean;
}): OptimizationRecommendation[] {
  const recs: OptimizationRecommendation[] = [];
  const disclaimer = "Decision-support output — not a certified structural or hydraulic engineering design.";

  if (params.capture.dataQualityState === "INSUFFICIENT_EVIDENCE") {
    recs.push({
      id: "rec-incomplete-catchment",
      code: "INCOMPLETE_CATCHMENT_DATA",
      priority: "HIGH",
      title: "Roof Catchment or Rainfall Inputs Incomplete",
      summary: `Missing required capture inputs (${params.capture.missingFields.join(", ")}). Provide verified roof catchment geometry and rainfall depth/series before sizing storage upgrades.`,
      supportingInputs: [`Missing fields: ${params.capture.missingFields.join(", ")}`],
      assumptions: ["Zero missing values are never fabricated into 0 L harvest silently."],
      disclaimer,
    });
  }

  if (params.baseline.demandMatching.status === "INSUFFICIENT_EVIDENCE") {
    recs.push({
      id: "rec-insufficient-demand",
      code: "INSUFFICIENT_DEMAND_EVIDENCE",
      priority: "HIGH",
      title: "Demand Records Insufficient for Reliable Allocation",
      summary: "No recorded or daily non-potable demand rate is available. Add water-ledger demand records or building daily demand baselines.",
      supportingInputs: ["Eligible non-potable demand = 0 L"],
      assumptions: ["Rainwater cannot be allocated without verified or stated demand targets."],
      disclaimer,
    });
  }

  if (params.scope === "BUILDING" && params.sharedAssetsPresent) {
    recs.push({
      id: "rec-shared-attribution",
      code: "SHARED_STORAGE_ATTRIBUTION_REQUIRED",
      priority: "MEDIUM",
      title: "Shared Society Storage Excluded Pending Attribution",
      summary: "Organization-shared tanks exist for this society and are NOT attributed to this single building's capacity to avoid double-counting across towers.",
      supportingInputs: [`Installed building-owned capacity: ${params.storage.buildingOwnedCapacityL.toLocaleString("en-IN")} L`],
      assumptions: ["Shared society cisterns require an explicit society-level allocation rule."],
      disclaimer,
    });
  }

  if (!params.hvacCoolingPermitted) {
    recs.push({
      id: "rec-filtration-hvac",
      code: "FILTRATION_REQUIRED_FOR_HVAC",
      priority: "INFO",
      title: "Filtration Required Before HVAC Cooling Allocation",
      summary: "HVAC cooling tower makeup demand is currently marked ineligible until verified filtration/treatment infrastructure is active.",
      supportingInputs: ["hvacCoolingPermitted = false"],
      assumptions: ["Raw/unfiltered rainwater is excluded from potable and sensitive HVAC loops."],
      disclaimer,
    });
  }

  const bestCandidate = [...params.candidates].sort((a, b) => b.rankingScore - a.rankingScore)[0];
  const improvedReuse =
    bestCandidate && bestCandidate.allocatedReuseL > params.baseline.allocatedReuseL * 1.05;
  const reducedOverflowRetained =
    bestCandidate &&
    params.baseline.expectedOverflowL > 0 &&
    bestCandidate.expectedOverflowL < params.baseline.expectedOverflowL * 0.9 &&
    bestCandidate.finalStorageL > params.baseline.finalStorageL;

  if (
    params.capture.dataQualityState !== "INSUFFICIENT_EVIDENCE" &&
    bestCandidate &&
    bestCandidate.kind !== "EXISTING" &&
    (improvedReuse || reducedOverflowRetained)
  ) {
    const gainL = round3(bestCandidate.allocatedReuseL - params.baseline.allocatedReuseL);
    const overflowDropL = round3(Math.max(0, params.baseline.expectedOverflowL - bestCandidate.expectedOverflowL));
    const retainedGainL = round3(Math.max(0, bestCandidate.finalStorageL - params.baseline.finalStorageL));
    recs.push({
      id: "rec-add-storage",
      code: "ADDITIONAL_STORAGE_USEFUL",
      priority: "HIGH",
      title: `Additional Storage (${bestCandidate.label}) May Improve Retention`,
      summary:
        gainL > 0
          ? `Expanding storage to ${bestCandidate.candidateCapacityL.toLocaleString("en-IN")} L increases modeled reuse by +${gainL.toLocaleString("en-IN")} L and reduces overflow by ${overflowDropL.toLocaleString("en-IN")} L under the selected scenario.`
          : `Expanding storage to ${bestCandidate.candidateCapacityL.toLocaleString("en-IN")} L captures ${overflowDropL.toLocaleString("en-IN")} L of storm overflow into retained tank storage (+${retainedGainL.toLocaleString("en-IN")} L carryover) under the selected scenario.`,
      supportingInputs: [
        `Baseline overflow: ${params.baseline.expectedOverflowL.toLocaleString("en-IN")} L`,
        `Candidate overflow: ${bestCandidate.expectedOverflowL.toLocaleString("en-IN")} L (carryover: ${bestCandidate.finalStorageL.toLocaleString("en-IN")} L)`,
      ],
      assumptions: [
        "Comparison derived from deterministic mass-balance simulation (SIMULATED), not metered future performance.",
      ],
      disclaimer,
    });
  } else if (params.capture.dataQualityState !== "INSUFFICIENT_EVIDENCE") {
    recs.push({
      id: "rec-existing-sufficient",
      code: "EXISTING_STORAGE_SUFFICIENT",
      priority: "INFO",
      title: "Existing Storage May Be Sufficient Under Selected Scenario",
      summary: `Current installed storage (${params.storage.installedStorageCapacityL.toLocaleString("en-IN")} L) captures available inflows with minimal additional gain from larger candidate tanks under this rainfall scenario.`,
      supportingInputs: [
        `Baseline reuse: ${params.baseline.allocatedReuseL.toLocaleString("en-IN")} L`,
        `Baseline overflow: ${params.baseline.expectedOverflowL.toLocaleString("en-IN")} L`,
      ],
      assumptions: ["Valid strictly for the configured single-event or monthly rainfall inputs."],
      disclaimer,
    });
  }

  if (
    params.storage.rechargeAssessment &&
    (params.storage.rechargeAssessment.suitabilityClass === "HIGH" ||
      params.storage.rechargeAssessment.suitabilityClass === "MEDIUM") &&
    params.baseline.expectedOverflowL > 0
  ) {
    recs.push({
      id: "rec-recharge-opp",
      code: "RECHARGE_OPPORTUNITY",
      priority: "MEDIUM",
      title: "Divert Overflow to Groundwater Recharge Infrastructure",
      summary: `Site recharge suitability is ${params.storage.rechargeAssessment.suitabilityClass} (up to ${params.storage.rechargeAssessment.maxDailyRechargeCapacityL.toLocaleString("en-IN")} L/day). Routing overflow to recharge shafts lowers surface runoff.`,
      supportingInputs: [
        `Suitability class: ${params.storage.rechargeAssessment.suitabilityClass}`,
        `Baseline overflow: ${params.baseline.expectedOverflowL.toLocaleString("en-IN")} L`,
      ],
      assumptions: ["Derived from rechargeSuitability.ts parameters."],
      disclaimer,
    });
  }

  return recs;
}

/**
 * Full deterministic Building or Society Storage, Capture & Demand Optimization entry point.
 */
export function runStorageOptimizationAnalysis(params: {
  scope: "BUILDING" | "ORGANIZATION";
  organization?: OrganizationRecord | null;
  buildings: BuildingRecord[];
  waterAssets: WaterAssetRecord[];
  request?: StorageScenarioRequestInput;
  isDemo?: boolean;
}): StorageOptimizationAnalysisResult {
  const req = params.request ?? {};
  const uniqueBuildings = deduplicateBuildings(params.buildings);
  const primaryBuilding = uniqueBuildings[0] ?? null;

  const catchments =
    params.scope === "BUILDING" && primaryBuilding
      ? buildBuildingCatchments(primaryBuilding, req.additionalCatchments)
      : buildOrganizationCatchments(uniqueBuildings, req.additionalCatchments);

  const capture = evaluateRainwaterCapture({
    scope: params.scope,
    catchments,
    templateBuilding: primaryBuilding,
    rainfallMm: req.rainfallMm,
    monthlyRainfallMm: req.monthlyRainfallMm,
    actualMeasuredCaptureL: req.recordedCaptureL ?? null,
  });

  const storage = buildStorageCapacitySummary({
    scope: params.scope,
    buildings: uniqueBuildings,
    waterAssets: params.waterAssets,
    enableRecharge: req.enableRecharge ?? true,
  });

  const sharedAssetsPresent = deduplicateWaterAssets(params.waterAssets).some(
    (a) => a.ownershipScope === "ORGANIZATION_SHARED"
  );

  const dailyAssumedDemandL = uniqueBuildings.reduce(
    (sum, b) => sum + Math.max(0, b.dailyNonPotableDemandL),
    0
  );

  const profile: DemandProfile =
    req.demandProfile ??
    (primaryBuilding
      ? selectDemandProfileForCategory(primaryBuilding.category)
      : {
          name: "Housing Society Non-Potable Baseline",
          toiletFlushingPct: 55,
          landscapeIrrigationPct: 20,
          coolingHvacPct: 10,
          streetCleaningPct: 15,
          provenance: "ASSUMED",
        });

  const hvacCoolingPermitted =
    req.hvacCoolingPermitted ?? uniqueBuildings.some((b) => Boolean(b.hasFiltration));

  const installedCap = storage.installedStorageCapacityL;
  const candidateDefs: Array<{
    id: string;
    label: string;
    kind: CandidateScenarioKind;
    capacityL: number;
  }> = [
    {
      id: "cand-existing",
      label: "Existing Capacity",
      kind: "EXISTING",
      capacityL: installedCap,
    },
  ];

  const includeMultipliers = req.includeStandardMultipliers ?? true;
  if (includeMultipliers) {
    candidateDefs.push(
      {
        id: "cand-plus-10",
        label: "Existing +10%",
        kind: "PLUS_10_PCT",
        capacityL: Math.round(installedCap * 1.1),
      },
      {
        id: "cand-plus-25",
        label: "Existing +25%",
        kind: "PLUS_25_PCT",
        capacityL: Math.round(installedCap * 1.25),
      },
      {
        id: "cand-plus-50",
        label: "Existing +50%",
        kind: "PLUS_50_PCT",
        capacityL: Math.round(installedCap * 1.5),
      }
    );
  }

  if (typeof req.customCapacityL === "number" && Number.isFinite(req.customCapacityL)) {
    candidateDefs.push({
      id: "cand-custom",
      label: `Custom (${(req.customCapacityL / 1000).toLocaleString("en-IN", { maximumFractionDigits: 1 })} kL)`,
      kind: "USER_DEFINED",
      capacityL: Math.round(req.customCapacityL),
    });
  }

  if (Array.isArray(req.candidateCapacitiesL)) {
    req.candidateCapacitiesL.forEach((cap, idx) => {
      candidateDefs.push({
        id: `cand-user-${idx + 1}`,
        label: `Candidate ${(cap / 1000).toLocaleString("en-IN", { maximumFractionDigits: 1 })} kL`,
        kind: "USER_DEFINED",
        capacityL: Math.round(cap),
      });
    });
  }

  const periodDays =
    Array.isArray(req.monthlyRainfallMm) && req.monthlyRainfallMm.length === 12
      ? 365
      : Math.max(1, req.periodDays ?? 7);

  const candidateScenarios = candidateDefs.map((cand) =>
    simulateStorageScenario({
      scenarioId: cand.id,
      label: cand.label,
      kind: cand.kind,
      candidateCapacityL: cand.capacityL,
      installedCapacityL: installedCap,
      initialStorageL: storage.recordedCurrentStorageL,
      capture,
      monthlyRainfallMm: req.monthlyRainfallMm,
      periodDays,
      dailyAssumedDemandL,
      recordedPeriodDemandL: req.recordedPeriodDemandL ?? null,
      recordedReuseL: req.recordedReuseL ?? null,
      profile,
      hvacCoolingPermitted,
      rechargeAssessment: storage.rechargeAssessment,
      enableRecharge: req.enableRecharge ?? true,
      hasRechargeInfrastructure: storage.hasRechargeInfrastructure,
    })
  );

  const baselineScenario = candidateScenarios[0];
  const recommendations = buildRecommendations({
    scope: params.scope,
    capture,
    storage,
    baseline: baselineScenario,
    candidates: candidateScenarios,
    hvacCoolingPermitted,
    sharedAssetsPresent,
  });

  const scopeName =
    params.scope === "ORGANIZATION"
      ? params.organization?.name ?? "Housing Society Portfolio"
      : primaryBuilding?.name ?? "Building Profile";

  const scenarioHash = computeStorageOptimizationHash({
    calcVersion: STORAGE_OPTIMIZATION_CALC_VERSION,
    scope: params.scope,
    orgId: params.organization?.id ?? null,
    buildingId: primaryBuilding?.id ?? null,
    rainfallMm: capture.rainfallMm,
    installedStorageL: installedCap,
    candidates: candidateDefs.map((c) => c.capacityL),
  });

  return {
    scope: params.scope,
    organizationId: params.organization?.id ?? primaryBuilding?.organizationId ?? null,
    buildingId: params.scope === "BUILDING" ? primaryBuilding?.id ?? null : null,
    scopeName,
    scenarioHash,
    calculationVersion: STORAGE_OPTIMIZATION_CALC_VERSION,
    analyzedAt: new Date().toISOString(),
    isDemo: Boolean(params.isDemo),
    demoLabel: params.isDemo ? "DEMO" : null,
    capture,
    storage,
    baselineScenario,
    candidateScenarios,
    recommendations,
    safeguardsNotice: [
      "Scenario outputs are SIMULATED estimates, not measured tank telemetry.",
      "Estimated harvestable potential is not actual water supply or actual captured water.",
      "Shared society storage assets are counted once and never double-counted per building.",
      "No physical pumps, valves, or sluices are controlled by JALNETRA.",
      "No simulated storage scenario implies realized tanker cost savings.",
    ],
  };
}

/**
 * Calibrated Kolkata monsoon 12-month synthetic demo baseline for Green Residency,
 * visibly flagged with `isDemo: true` and `demoLabel: "DEMO"`.
 */
export const DEMO_KOLKATA_MONSOON_MONTHLY_MM = [
  14, 22, 34, 58, 138, 295, 390, 345, 278, 128, 24, 10,
];

export function getDemoGreenResidencyPortfolio(): {
  organization: OrganizationRecord;
  buildings: BuildingRecord[];
  waterAssets: WaterAssetRecord[];
} {
  const dash = buildDemoGreenResidencyDashboard();
  const buildings = dash.buildingSummaries.map((s) => s.building);
  const waterAssets = [
    ...dash.sharedAssets,
    ...dash.buildingSummaries.flatMap((s) => s.buildingOwnedAssets),
  ];
  return {
    organization: dash.organization,
    buildings,
    waterAssets,
  };
}

export function buildDemoGreenResidencyStorageOptimization(
  overrides: Partial<StorageScenarioRequestInput> = {}
): StorageOptimizationAnalysisResult {
  const demo = getDemoGreenResidencyPortfolio();
  const request: StorageScenarioRequestInput = {
    monthlyRainfallMm:
      overrides.rainfallMm != null
        ? null
        : overrides.monthlyRainfallMm ?? DEMO_KOLKATA_MONSOON_MONTHLY_MM,
    rainfallMm: overrides.rainfallMm ?? null,
    includeStandardMultipliers: overrides.includeStandardMultipliers ?? true,
    customCapacityL: overrides.customCapacityL ?? null,
    enableRecharge: overrides.enableRecharge ?? true,
    hvacCoolingPermitted: overrides.hvacCoolingPermitted ?? true,
  };

  return runStorageOptimizationAnalysis({
    scope: "ORGANIZATION",
    organization: demo.organization,
    buildings: demo.buildings,
    waterAssets: demo.waterAssets,
    request,
    isDemo: true,
  });
}

import type { DataQualityState, ModelApplicabilityState } from "./scientificValidation";
import type { DemandProfile, RechargeAssessment, WaterCircularityScore } from "./types";

/**
 * Separated Data Provenance (origin of information) vs Data Quality (reliability state).
 * DataQualityState is reused directly from scientificValidation.ts without duplicating enums.
 */
export type DataProvenanceClass =
  | "MEASURED"
  | "USER_PROVIDED"
  | "SIMULATED"
  | "PREDICTED"
  | "ASSUMED"
  | "DEMONSTRATION";

export type { DataQualityState, ModelApplicabilityState };

export const BUILDING_CATEGORIES = [
  "RESIDENTIAL_HIGH_RISE",
  "HOUSING_SOCIETY",
  "INDIVIDUAL_RESIDENTIAL",
  "HOSPITAL",
  "EDUCATIONAL_INSTITUTION",
  "COMMERCIAL_BUILDING",
  "INDUSTRIAL_FACILITY",
  "GOVERNMENT_BUILDING",
  "OTHER",
] as const;

export type BuildingCategory = (typeof BUILDING_CATEGORIES)[number];

export const BUILDING_CATEGORY_LABELS: Record<BuildingCategory, string> = {
  RESIDENTIAL_HIGH_RISE: "Residential High-Rise",
  HOUSING_SOCIETY: "Housing Society",
  INDIVIDUAL_RESIDENTIAL: "Individual Residential",
  HOSPITAL: "Hospital",
  EDUCATIONAL_INSTITUTION: "Educational Institution",
  COMMERCIAL_BUILDING: "Commercial Building",
  INDUSTRIAL_FACILITY: "Industrial Facility",
  GOVERNMENT_BUILDING: "Government Building",
  OTHER: "Other",
};

export const ROOF_MATERIALS = [
  "RCC_CONCRETE",
  "METAL_SHEET",
  "CLAY_TILE",
  "PAVED_TERRACE",
  "GREEN_ROOF",
  "MIXED_OTHER",
] as const;

export type RoofMaterial = (typeof ROOF_MATERIALS)[number];

export const ROOF_MATERIAL_DEFAULTS: Record<
  RoofMaterial,
  { label: string; runoffCoefficient: number; notes: string }
> = {
  RCC_CONCRETE: {
    label: "RCC / Concrete Slab",
    runoffCoefficient: 0.85,
    notes: "Standard urban impervious concrete roof (C = 0.85, ASSUMED).",
  },
  METAL_SHEET: {
    label: "Corrugated Metal / GI Sheet",
    runoffCoefficient: 0.9,
    notes: "Smooth pitched metal sheet roof (C = 0.90, ASSUMED).",
  },
  CLAY_TILE: {
    label: "Clay / Mangalore Tile",
    runoffCoefficient: 0.75,
    notes: "Porous pitched tile roofing (C = 0.75, ASSUMED).",
  },
  PAVED_TERRACE: {
    label: "Brick / Stone Paved Terrace",
    runoffCoefficient: 0.8,
    notes: "Mortared brick/stone terrace finish (C = 0.80, ASSUMED).",
  },
  GREEN_ROOF: {
    label: "Vegetated / Green Roof",
    runoffCoefficient: 0.35,
    notes: "Soil substrate retention lowers direct runoff (C = 0.35, ASSUMED).",
  },
  MIXED_OTHER: {
    label: "Mixed / Unclassified Surface",
    runoffCoefficient: 0.75,
    notes: "Conservative mixed terrace runoff factor (C = 0.75, ASSUMED).",
  },
};

export const DEFAULT_COLLECTION_EFFICIENCY_BASELINE = 0.85;

export interface BuildingParameterProvenance {
  roofArea: DataProvenanceClass;
  runoffCoefficient: DataProvenanceClass;
  collectionEfficiency: DataProvenanceClass;
  existingStorageCapacity: DataProvenanceClass;
  currentStorageLevel: DataProvenanceClass | "MISSING";
  dailyNonPotableDemand: DataProvenanceClass;
  rainfall: DataProvenanceClass;
  actualCapturedWater?: DataProvenanceClass | "MISSING";
  actualReusedWater?: DataProvenanceClass | "MISSING";
  hydrogeology: DataProvenanceClass;
}

export interface BuildingProfileInput {
  id?: string;
  buildingKey?: string;
  organizationId?: string | null;
  name: string;
  category: BuildingCategory;
  locationAddress: string;
  wardNumber?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  roofAreaSqM: number;
  openGroundAreaSqM?: number;
  roofMaterial: RoofMaterial;
  runoffCoefficient: number;
  collectionEfficiency: number;
  hasExistingRwh: boolean;
  hasFiltration?: boolean;
  hasFirstFlush?: boolean;
  hasGuttersDownpipes?: boolean;
  hasOverflowArrangement?: boolean;
  hasRechargeStructure?: boolean;
  existingStorageCapacityL: number;
  currentStorageLevelL?: number | null;
  dailyNonPotableDemandL: number;
  floors?: number | null;
  unitCount?: number | null;
  soilInfiltrationRateMmHr?: number | null;
  depthToWaterTableM?: number | null;
  parameterProvenance?: Partial<BuildingParameterProvenance>;
}

export interface BuildingRecord extends BuildingProfileInput {
  id: string;
  buildingKey: string;
  ownerActorId: string;
  openGroundAreaSqM: number;
  hasFiltration: boolean;
  hasFirstFlush: boolean;
  hasGuttersDownpipes: boolean;
  hasOverflowArrangement: boolean;
  hasRechargeStructure: boolean;
  parameterProvenance: BuildingParameterProvenance;
  createdAt: string;
  updatedAt: string;
}

export interface BuildingRainfallInput {
  rainfallEventMm?: number | null;
  monthlyRainfallMm?: number[] | null;
  rainfallForecastMm?: number | null;
  rainfallProvenance?: DataProvenanceClass;
  actualCapturedWaterL?: number | null;
  actualReusedWaterL?: number | null;
  actualMeasurementsProvenance?: "MEASURED" | "USER_PROVIDED" | "DEMONSTRATION";
  addedProposedStorageL?: number;
  proposedCollectionEfficiency?: number;
  enableProposedRecharge?: boolean;
}

export interface MonthlyPotentialEntry {
  monthIndex: number; // 1..12
  monthLabel: string;
  days: number;
  rainfallMm: number;
  grossRainfallL: number;
  potentialHarvestL: number;
  estimatedCaptureL: number;
  estimatedReuseL: number;
  potentialOverflowL: number;
  endStorageL: number;
}

export interface ScenarioSnapshotSummary {
  label: "EXISTING_SYSTEM" | "PROPOSED_IMPROVEMENT";
  collectionEfficiency: number;
  storageCapacityL: number;
  grossRainfallL: number;
  potentialHarvestL: number;
  estimatedCaptureL: number;
  uncollectedRunoffL: number;
  estimatedReuseL: number;
  rechargeAllocationL: number;
  potentialOverflowL: number;
  endStorageL: number;
  remainingHeadroomL: number;
  storageUtilizationPct: number;
  demandOffsetPct: number;
  circularityScore: WaterCircularityScore;
  provenance: "SIMULATED";
}

export interface BuildingRecommendationItem {
  id: string;
  priority: "HIGH" | "MEDIUM" | "LOW";
  category: "COLLECTION" | "FILTRATION" | "STORAGE" | "REUSE" | "RECHARGE" | "OVERFLOW";
  title: string;
  rationale: string;
  provenance: "SIMULATED" | "ASSUMED";
}

export interface BuildingAssessmentResult {
  assessmentId?: string;
  scenarioHash: string;
  calculationVersion: string;
  modelVersion: string;
  assessmentDate: string;
  buildingId: string;
  buildingName: string;
  buildingCategory: BuildingCategory;
  rainfallInputMode: "SINGLE_EVENT" | "MONTHLY_SERIES";
  rainfallMm: number;
  storageSizingBasis: "MONTHLY_WATER_BALANCE" | "ESTIMATED_SINGLE_EVENT";
  metrics: {
    grossRainfallL: number;
    potentialHarvestL: number;
    estimatedCaptureL: number;
    actualMeasuredCaptureL: number | null;
    actualCollectionEfficiencyPct: number | null;
    estimatedCollectionEfficiencyPct: number;
    uncollectedRunoffL: number;
    existingStorageCapacityL: number;
    initialStorageLevelL: number;
    estimatedAvailableStorageL: number;
    remainingHeadroomL: number;
    estimatedReuseL: number;
    actualMeasuredReuseL: number | null;
    rechargeAllocationL: number;
    potentialOverflowL: number;
    recommendedStorageBandL: number;
    bufferCoverageDays: number;
    freshwaterDemandOffsetPct: number;
    massBalanceClosureDeltaL: number;
  };
  monthlyPotential: MonthlyPotentialEntry[] | null;
  annualSummary: {
    annualRainfallMm: number;
    annualGrossRainfallL: number;
    annualPotentialHarvestL: number;
    annualEstimatedCaptureL: number;
    annualEstimatedReuseL: number;
    annualPotentialOverflowL: number;
  } | null;
  demandAllocation: {
    profile: DemandProfile;
    applications: {
      toiletFlushingL: number;
      landscapeIrrigationL: number;
      coolingHvacL: number;
      streetCleaningL: number;
    };
  };
  rechargeAssessment: RechargeAssessment;
  comparison: {
    baseline: ScenarioSnapshotSummary;
    proposed: ScenarioSnapshotSummary;
    deltas: {
      additionalCaptureL: number;
      additionalReuseL: number;
      overflowReductionL: number;
      addedStorageCapacityL: number;
      demandOffsetGainPct: number;
      circularityScoreGain: number;
    };
  };
  recommendations: BuildingRecommendationItem[];
  provenanceSummary: {
    buildingInputs: BuildingParameterProvenance;
    harvestPotential: DataProvenanceClass;
    estimatedCapture: DataProvenanceClass;
    actualCapture: DataProvenanceClass | "MISSING";
    estimatedReuse: DataProvenanceClass;
    actualReuse: DataProvenanceClass | "MISSING";
    storageBalance: DataProvenanceClass;
    demandProfile: DataProvenanceClass;
    rechargeAssessment: DataProvenanceClass;
    proposedComparison: DataProvenanceClass;
  };
  qualitySummary: {
    overallQualityState: DataQualityState;
    applicabilityState: ModelApplicabilityState;
    currentStorageQuality: DataQualityState;
    rainfallQuality: DataQualityState;
    actualMeasurementQuality: DataQualityState;
    hydrogeologyQuality: DataQualityState;
  };
  assumptions: string[];
  warnings: string[];
}

/**
 * Calibrated demonstration template matching the Tower A reference case.
 * Must always remain explicitly tagged as DEMONSTRATION when loaded in the UI.
 */
export const DEMO_TOWER_A_TEMPLATE: BuildingProfileInput & {
  demoRainfallEventMm: number;
  demoMonthlyRainfallMm: number[];
} = {
  name: "Tower A — Green Residency (DEMO)",
  category: "RESIDENTIAL_HIGH_RISE",
  locationAddress: "EM Bypass Sector V Corridor, Kolkata (Ward 108)",
  wardNumber: 108,
  latitude: 22.5675,
  longitude: 88.4312,
  roofAreaSqM: 1850,
  openGroundAreaSqM: 420,
  roofMaterial: "RCC_CONCRETE",
  runoffCoefficient: 0.85,
  collectionEfficiency: 0.82,
  hasExistingRwh: true,
  hasFiltration: false,
  hasFirstFlush: true,
  hasGuttersDownpipes: true,
  hasOverflowArrangement: true,
  hasRechargeStructure: false,
  existingStorageCapacityL: 100_000,
  currentStorageLevelL: 24_000,
  dailyNonPotableDemandL: 18_500,
  floors: 14,
  unitCount: 112,
  soilInfiltrationRateMmHr: 12.5,
  depthToWaterTableM: 4.6,
  parameterProvenance: {
    roofArea: "DEMONSTRATION",
    runoffCoefficient: "ASSUMED",
    collectionEfficiency: "ASSUMED",
    existingStorageCapacity: "DEMONSTRATION",
    currentStorageLevel: "DEMONSTRATION",
    dailyNonPotableDemand: "ASSUMED",
    rainfall: "DEMONSTRATION",
    hydrogeology: "DEMONSTRATION",
  },
  demoRainfallEventMm: 65,
  demoMonthlyRainfallMm: [14, 22, 34, 58, 138, 295, 365, 348, 285, 145, 24, 9],
};

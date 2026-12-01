import type { BuildingRecord, DataProvenanceClass, DataQualityState } from "./buildingTypes";
import type { OrganizationRecord, WaterAssetRecord } from "./societyTypes";
import type { DemandProfile, RechargeAssessment } from "./types";

export type ProvenanceLabel =
  | DataProvenanceClass
  | "RECORDED"
  | "ESTIMATED"
  | "MISSING DATA";

export interface CatchmentSurfaceInput {
  id: string;
  label: string;
  scope: "BUILDING" | "ORGANIZATION_SHARED";
  buildingId: string | null;
  roofAreaSqM: number;
  runoffCoefficient: number;
  collectionEfficiency: number;
  provenance: ProvenanceLabel;
}

export interface CatchmentCaptureBreakdown {
  catchmentId: string;
  label: string;
  scope: "BUILDING" | "ORGANIZATION_SHARED";
  buildingId: string | null;
  roofAreaSqM: number;
  runoffCoefficient: number;
  collectionEfficiency: number;
  grossRainfallL: number | null;
  /** Rainfall * Area * C (theoretical runoff before filter/first-flush loss). */
  harvestablePotentialL: number | null;
  /** Rainfall * Area * C * eta via rainwaterEngine.ts (expected capture). */
  expectedCaptureL: number | null;
  /** Losses at gutters / first-flush / filter screen. */
  uncollectedRunoffL: number | null;
  provenance: ProvenanceLabel;
}

export interface RainwaterCaptureSummary {
  scope: "BUILDING" | "ORGANIZATION";
  rainfallInputMode: "SINGLE_EVENT" | "MONTHLY_SERIES" | "MISSING_RAINFALL";
  rainfallMm: number | null;
  periodLabel: string;
  catchmentCount: number;
  effectiveCatchmentAreaSqM: number;
  weightedRunoffCoefficient: number | null;
  weightedCollectionEfficiency: number | null;
  grossRainfallL: number | null;
  /** Theoretical roof runoff before collection losses (Rainfall * Area * C). */
  harvestablePotentialL: number | null;
  /** Modeled capture after collection efficiency via rainwaterEngine.ts (Rainfall * Area * C * eta). */
  expectedCaptureL: number | null;
  /** Recorded actual capture from water ledger telemetry, or null if absent. */
  actualMeasuredCaptureL: number | null;
  /** Capture Utilization = expectedCaptureL (or actual when measured matching period exists) / harvestablePotentialL * 100. */
  captureUtilizationPct: number | null;
  actualCaptureEfficiencyPct: number | null;
  catchments: CatchmentCaptureBreakdown[];
  assumptions: string[];
  dataQualityState: DataQualityState;
  missingFields: string[];
}

export interface StorageInfrastructureItem {
  id: string;
  name: string;
  assetType: string;
  ownershipScope: "BUILDING" | "ORGANIZATION_SHARED";
  buildingId: string | null;
  buildingName: string | null;
  installedCapacityL: number;
  recordedCurrentStorageL: number | null;
  availableHeadroomL: number | null;
  attributionRule: string;
  provenance: ProvenanceLabel;
  hasMissingTelemetry: boolean;
}

export interface StorageCapacitySummary {
  scope: "BUILDING" | "ORGANIZATION";
  installedStorageCapacityL: number;
  buildingOwnedCapacityL: number;
  organizationSharedCapacityL: number;
  /** Recorded current storage across tanks where telemetry/reading exists; null if NO tanks have recorded levels. */
  recordedCurrentStorageL: number | null;
  /** Available storage headroom where installed capacity & current level are known. */
  availableStorageHeadroomL: number | null;
  recordedStorageCoverageCount: number;
  totalStorageUnitsCount: number;
  utilizationStatus: "RECORDED" | "MISSING DATA" | "PARTIAL";
  recordedStorageUtilizationPct: number | null;
  hasRechargeInfrastructure: boolean;
  rechargeAssessment: RechargeAssessment | null;
  deduplicatedAssetIds: string[];
  assets: StorageInfrastructureItem[];
  notes: string[];
}

export interface DemandCategoryMatch {
  category:
    | "TOILET_FLUSHING"
    | "LANDSCAPE_IRRIGATION"
    | "CLEANING"
    | "COOLING_HVAC"
    | "OTHER_NON_POTABLE";
  label: string;
  eligible: boolean;
  ineligibilityReason: string | null;
  dailyDemandL: number;
  periodDemandL: number;
  demandProvenance: "RECORDED" | "ESTIMATED" | "ASSUMED";
  allocatedReuseL: number;
  remainingDemandL: number;
}

export interface DemandMatchingResult {
  status: "SUFFICIENT" | "PARTIAL" | "INSUFFICIENT_EVIDENCE";
  demandProvenance: "RECORDED" | "ASSUMED" | "MIXED" | "MISSING DATA";
  periodDays: number;
  recordedPeriodDemandL: number | null;
  estimatedPeriodDemandL: number | null;
  eligibleNonPotableDemandL: number;
  availableRainwaterL: number;
  allocatedReuseL: number;
  remainingUnmetDemandL: number;
  unusedRainwaterL: number;
  potentialOverflowL: number;
  /** Simulated or recorded offset bounded in [0, 100]. */
  demandOffsetPct: number | null;
  recordedLedgerOffsetPct: number | null;
  hvacCoolingPermitted: boolean;
  potableExclusionNote: string;
  categories: DemandCategoryMatch[];
  notes: string[];
}

export type CandidateScenarioKind =
  | "EXISTING"
  | "PLUS_10_PCT"
  | "PLUS_25_PCT"
  | "PLUS_50_PCT"
  | "USER_DEFINED";

export interface StorageScenarioResult {
  scenarioId: string;
  label: string;
  kind: CandidateScenarioKind;
  candidateCapacityL: number;
  addedCapacityL: number;
  provenance: "SIMULATED";
  dataQualityState: DataQualityState;
  qualityLimitations: string[];
  harvestablePotentialL: number | null;
  expectedCapturedInflowL: number;
  initialStorageL: number;
  allocatedReuseL: number;
  rechargeInfiltrationL: number;
  lossesL: number;
  expectedOverflowL: number;
  finalStorageL: number;
  /** Verifies |initial + inflow - reuse - recharge - losses - overflow - final| < 1e-3 */
  massBalanceErrorL: number;
  massBalanceClosed: boolean;
  /** Peak or end-of-period simulated storage utilization %. */
  simulatedStorageUtilizationPct: number;
  utilizationProvenance: "SIMULATED_TIME_SERIES" | "SIMULATED_SINGLE_EVENT";
  captureUtilizationPct: number | null;
  unmetNonPotableDemandL: number;
  rainwaterDemandOffsetPct: number | null;
  /** Transparent documented feasibility score (0-100); NOT a claim of absolute mathematical optimality unless verified time-series data exists. */
  rankingScore: number;
  rankingCriteriaNote: string;
  suitabilitySummary: string;
  demandMatching: DemandMatchingResult;
}

export interface OptimizationRecommendation {
  id: string;
  code:
    | "ADDITIONAL_STORAGE_USEFUL"
    | "EXISTING_STORAGE_SUFFICIENT"
    | "INCOMPLETE_CATCHMENT_DATA"
    | "INSUFFICIENT_DEMAND_EVIDENCE"
    | "SHARED_STORAGE_ATTRIBUTION_REQUIRED"
    | "RECHARGE_OPPORTUNITY"
    | "FILTRATION_REQUIRED_FOR_HVAC";
  priority: "HIGH" | "MEDIUM" | "INFO";
  title: string;
  summary: string;
  supportingInputs: string[];
  assumptions: string[];
  disclaimer: string;
}

export interface StorageOptimizationAnalysisResult {
  scope: "BUILDING" | "ORGANIZATION";
  organizationId: string | null;
  buildingId: string | null;
  scopeName: string;
  scenarioHash: string;
  calculationVersion: string;
  analyzedAt: string;
  isDemo: boolean;
  demoLabel: "DEMO" | null;
  capture: RainwaterCaptureSummary;
  storage: StorageCapacitySummary;
  baselineScenario: StorageScenarioResult | null;
  candidateScenarios: StorageScenarioResult[];
  recommendations: OptimizationRecommendation[];
  safeguardsNotice: string[];
}

export interface StorageScenarioRequestInput {
  rainfallMm?: number | null;
  monthlyRainfallMm?: number[] | null;
  periodDays?: number;
  candidateCapacitiesL?: number[];
  customCapacityL?: number | null;
  includeStandardMultipliers?: boolean;
  hvacCoolingPermitted?: boolean;
  demandProfile?: DemandProfile;
  recordedPeriodDemandL?: number | null;
  recordedCaptureL?: number | null;
  recordedReuseL?: number | null;
  enableRecharge?: boolean;
  additionalCatchments?: CatchmentSurfaceInput[];
  persist?: boolean;
}

export interface DemoGreenResidencyOptimizationFixture {
  organization: OrganizationRecord;
  buildings: BuildingRecord[];
  waterAssets: WaterAssetRecord[];
  defaultMonthlyRainfallMm: number[];
}

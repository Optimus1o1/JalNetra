import type { BuildingRecord } from "./buildingTypes";
import type {
  AssetInspectionRecord,
  MaintenanceScheduleRecord,
  MaintenanceWaterAssetRecord,
  MaintenanceWorkOrderRecord,
} from "./maintenanceTypes";
import type { OrganizationRecord } from "./societyTypes";
import type { WaterLedgerEntryRecord } from "./waterLedgerTypes";

export type RatingStatus = "RATED" | "NOT_RATED" | "UNDER_REVIEW";

export type RatingScopeType = "BUILDING" | "ORGANIZATION";

export type RatingDimensionKey =
  | "CAPTURE_EFFECTIVENESS"
  | "REUSE_DEMAND_OFFSET"
  | "STORAGE_WATER_BALANCE"
  | "INFRASTRUCTURE_CONDITION"
  | "MAINTENANCE_RELIABILITY";

export type EvidenceProvenanceTag =
  | "MEASURED"
  | "RECORDED"
  | "USER_PROVIDED"
  | "ESTIMATED"
  | "PREDICTED"
  | "SIMULATED"
  | "ASSUMED"
  | "DEMONSTRATION"
  | "MISSING DATA";

export type EvidenceVerificationStatus =
  | "INDEPENDENTLY_VERIFIED"
  | "DOCUMENTED_RECORD"
  | "SELF_REPORTED_UNVERIFIED"
  | "DEMONSTRATION"
  | "UNVERIFIED";

export interface RatingDimensionWeightConfig {
  key: RatingDimensionKey;
  label: string;
  weightPct: number;
  weightRationale: string;
}

export interface RatingBandDefinition {
  stars: 1 | 2 | 3 | 4 | 5;
  minScore: number;
  maxScore: number;
  label: string;
}

export interface RatingMethodologyConfig {
  methodologyVersion: string;
  calculationVersion: string;
  title: string;
  statusNote: string;
  isProvisional: true;
  minimumEligibleDimensions: number;
  minimumEvidenceCoveragePct: number;
  requireCoreWaterFlowDimension: boolean;
  weights: RatingDimensionWeightConfig[];
  bands: RatingBandDefinition[];
  roundingRule: string;
  unassessedDimensionPolicy: string;
}

export interface DimensionEvidenceItem {
  fieldKey: string;
  label: string;
  provenance: EvidenceProvenanceTag;
  sourceProvenanceClass?: string | null;
  verificationStatus?: EvidenceVerificationStatus;
  eligibleForOperationalRating: boolean;
  originalSource?: string | null;
  recordedBy?: string | null;
  recordedAt: string | null;
  measurementTimestamp?: string | null;
  sourceDescription: string;
}

export interface EvidenceCoverageReport {
  requiredDataFields: string[];
  availableDataFields: string[];
  eligibleDataFields: string[];
  missingDataFields: string[];
  estimatedOnlyFields: string[];
  simulatedOnlyFields: string[];
  reportingPeriodStart: string;
  reportingPeriodEnd: string;
  reportingPeriodCompatible: boolean;
  reportingPeriodCoveragePct: number;
  evidenceCoveragePct: number;
  eligibleDimensionCount: number;
  totalDimensions: number;
  meetsMinimumEvidenceRequirements: boolean;
  ineligibilityReasons: string[];
  evidenceItems: DimensionEvidenceItem[];
}

export interface DimensionScoreResult {
  key: RatingDimensionKey;
  label: string;
  weightPct: number;
  status: "ELIGIBLE_SCORED" | "EXCLUDED_INSUFFICIENT_EVIDENCE" | "EXCLUDED_SIMULATED_ONLY" | "UNDER_REVIEW";
  /** Intermediate unrounded score in [0, 100], or null when excluded/unrated. */
  rawScore: number | null;
  /** Rounded display score in [0, 100], or null when excluded/unrated. */
  score: number | null;
  /** Weighted contribution = rawScore * (weightPct / 100), keeping zero silent weight inflation. */
  weightedContribution: number | null;
  provenanceSummary: string;
  verificationStatus?: EvidenceVerificationStatus;
  positiveContributors: string[];
  negativeContributors: string[];
  exclusionReason: string | null;
  assumptions: string[];
}

export interface RatingRecommendationItem {
  id: string;
  priority: "HIGH" | "MEDIUM" | "INFO";
  linkedDimension: RatingDimensionKey | "EVIDENCE_COVERAGE";
  title: string;
  rationale: string;
  triggerMetric: string;
}

export interface PerformanceRatingResult {
  ratingId?: string;
  branding: "PROVISIONAL JALNETRA PERFORMANCE ASSESSMENT";
  disclaimer: string;
  scope: RatingScopeType;
  organizationId: string | null;
  buildingId: string | null;
  scopeName: string;
  reportingPeriodStart: string;
  reportingPeriodEnd: string;
  ratingStatus: RatingStatus;
  overallScore: number | null;
  incompleteWeightedSubtotal?: number | null;
  assessedWeightPct?: number;
  missingDimensions?: RatingDimensionKey[];
  completenessVerified?: boolean;
  starRating: 1 | 2 | 3 | 4 | 5 | null;
  starBandLabel: string | null;
  methodologyVersion: string;
  calculationVersion: string;
  inputHash: string;
  calculatedAt: string;
  isDemo: boolean;
  demoBanner: "DEMO — NOT A CUSTOMER RATING" | null;
  dimensions: DimensionScoreResult[];
  evidenceCoverage: EvidenceCoverageReport;
  recommendations: RatingRecommendationItem[];
  exclusionReasons: string[];
  limitations: string[];
  provenanceSummary: Record<RatingDimensionKey, EvidenceProvenanceTag | "MIXED">;
  societyVsBuildingAverageNote: string | null;
  persistedSnapshotId?: string | null;
}

export interface EvaluatePerformanceRatingInput {
  scope: RatingScopeType;
  organization?: OrganizationRecord | null;
  buildings: BuildingRecord[];
  waterAssets: MaintenanceWaterAssetRecord[];
  ledgerEntries: WaterLedgerEntryRecord[];
  inspections: AssetInspectionRecord[];
  workOrders: MaintenanceWorkOrderRecord[];
  schedules: MaintenanceScheduleRecord[];
  reportingPeriodStart: string;
  reportingPeriodEnd: string;
  /** Observed rainfall (mm) strictly over the identical reporting period & boundary. */
  periodRainfallMm: number | null;
  periodRainfallProvenance: EvidenceProvenanceTag;
  periodRainfallSource?: string | null;
  /** Optional catch-level period range if capture observations differ from overall period (for period mismatch detection). */
  capturePeriodStart?: string | null;
  capturePeriodEnd?: string | null;
  demandPeriodStart?: string | null;
  demandPeriodEnd?: string | null;
  openingStorageL?: number | null;
  observedClosingStorageL?: number | null;
  observedClosingStorageTimestamp?: string | null;
  observedClosingStorageProvenance?: EvidenceProvenanceTag;
  hvacCoolingPermitted?: boolean;
  methodologyVersion?: string;
  isDemo?: boolean;
  /** Allows DEMO/synthetic entries solely for preview showcase — never allowed for customer persisted ratings. */
  allowDemoEvidence?: boolean;
  /** Completeness metadata from query layer (F-07); false blocks RATED status. */
  dataCompletenessVerified?: boolean;
  dataCompletenessNotes?: string[];
  periodRainfallRecordedBy?: string | null;
  periodRainfallRecordedAt?: string | null;
  periodRainfallMeasuredAt?: string | null;
  observedClosingStorageSource?: string | null;
  observedClosingStorageRecordedBy?: string | null;
  observedClosingStorageRecordedAt?: string | null;
}

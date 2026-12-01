import type { DataProvenanceClass, DataQualityState } from "./buildingTypes";

export type WaterSourceCategory =
  | "MUNICIPAL"
  | "TANKER"
  | "RAINWATER_CAPTURE"
  | "RAINWATER_REUSE"
  | "BOREWELL"
  | "GROUNDWATER_EXTRACTION"
  | "RECYCLED_STP"
  | "CORRECTION";

export type WaterTransactionType =
  | "INFLOW"
  | "CONSUMPTION"
  | "REUSE"
  | "DISCHARGE"
  | "OVERFLOW"
  | "RECHARGE"
  | "METER_READING"
  | "CORRECTION";

export type WaterUsageCategory =
  | "FLUSHING"
  | "LANDSCAPING"
  | "COOLING"
  | "FLOOR_CLEANING"
  | "DOMESTIC_NON_POTABLE"
  | "GENERAL_DOMESTIC"
  | "MIXED_BUILDING_USE"
  | "UNSPECIFIED";

export type WaterVolumeUnit = "L" | "KL";

export type WaterMeasurementMethod =
  | "FLOW_METER"
  | "TANKER_INVOICE"
  | "UTILITY_BILL"
  | "DIPSTICK_GAUGE"
  | "MANUAL_LOG"
  | "ESTIMATED_PROXY";

export type WaterPaymentStatus =
  | "PAID"
  | "PENDING"
  | "INVOICED"
  | "NOT_APPLICABLE";

export type WaterTrendPeriod =
  | "DAILY"
  | "WEEKLY"
  | "MONTHLY"
  | "QUARTERLY"
  | "ANNUAL";

export type WaterLedgerQualityState = DataQualityState | "DUPLICATE_EXCLUDED";

export type EvidenceStatus =
  | "SUFFICIENT"
  | "PARTIAL"
  | "INSUFFICIENT_EVIDENCE";

export interface WaterLedgerEntryRecord {
  id: string;
  organizationId: string | null;
  buildingId: string | null;
  buildingName?: string | null;
  waterAssetId: string | null;
  waterAssetName?: string | null;
  waterAssetScope?: "ORGANIZATION_SHARED" | "BUILDING_OWNED" | null;
  entryDate: string; // ISO-8601 date/timestamp
  recordedAt: string;
  category: WaterSourceCategory;
  transactionType: WaterTransactionType;
  usageCategory: WaterUsageCategory | null;
  volumeL: number;
  volumeUnit: WaterVolumeUnit;
  sourceLabel: string;
  /** Integer paisa (1 INR = 100 paisa). Masked/null when redacted for unauthorized roles. */
  costPaisa: number | null;
  tankerCapacityL: number | null;
  paymentStatus: WaterPaymentStatus | null;
  measurementMethod: WaterMeasurementMethod;
  meterRef: string | null;
  supplierRef: string | null;
  supportingRef: string | null;
  correctsEntryId: string | null;
  notes: string | null;
  provenanceClass: DataProvenanceClass;
  qualityState: WaterLedgerQualityState;
  idempotencyKey: string | null;
  fingerprintHash: string;
  createdBy: string;
  createdAt: string;
  isRedactedFinancials?: boolean;
}

export interface TankerDependencyResult {
  status: EvidenceStatus;
  tankerDependencyPct: number | null;
  tankerVolumeL: number;
  totalSupplyInflowL: number;
  municipalInflowL: number;
  rainwaterCaptureL: number;
  borewellInflowL: number;
  stpRecycledInflowL: number;
  excludedEntryCount: number;
  provenanceLabel: DataProvenanceClass | "MIXED" | "MISSING_DATA";
  notes: string[];
}

export interface RainwaterDemandOffsetResult {
  status: EvidenceStatus;
  /** Overall recorded reuse / total consumption (%). Capped at 100% with surplus flag if >100%. */
  rainwaterDemandOffsetPct: number | null;
  /** Strictly MEASURED reuse / total consumption (%). */
  measuredDemandOffsetPct: number | null;
  /** Strictly ESTIMATED reuse / total consumption (%). */
  estimatedDemandOffsetPct: number | null;
  rainwaterReuseL: number;
  measuredReuseL: number;
  estimatedReuseL: number;
  totalConsumptionL: number;
  surplusReuseDetected: boolean;
  surplusReuseL: number;
  provenanceLabel: "MEASURED" | "ESTIMATED" | "MIXED" | "MISSING_DATA";
  notes: string[];
}

export interface CostAvoidanceEligibility {
  eligible: boolean;
  hasVerifiedReuseVolume: boolean;
  hasTankerOrBenchmarkRate: boolean;
  hasExplicitRateProvenance: boolean;
  hasEstimatedDisclaimer: boolean;
  reasons: string[];
}

export interface WaterCostAnalysisResult {
  /** Exact total tanker spend in integer paisa (formatted string from BigInt). */
  tankerSpendPaisa: string;
  /** Exact total municipal spend in integer paisa (formatted string from BigInt). */
  municipalSpendPaisa: string;
  /** Exact total water expenditure across all paid sources in integer paisa. */
  totalWaterSpendPaisa: string;
  tankerDeliveriesCount: number;
  tankerTotalVolumeL: number;
  /** Effective cost per kL based purely on recorded tanker spend / tanker delivered kL. */
  averageTankerRatePaisaPerKl: number | null;
  averageTankerRateInrPerKl: number | null;
  /** Benchmark or derived tanker unit rate used for avoidance estimation. */
  avoidanceBenchmarkRatePaisaPerKl: number | null;
  avoidanceBenchmarkSource:
    | "RECORDED_TANKER_AVERAGE"
    | "CONFIGURED_BENCHMARK"
    | "UNAVAILABLE";
  /** Label is always ESTIMATED TANKER COST AVOIDANCE — never "actual savings". */
  avoidanceLabel: "ESTIMATED TANKER COST AVOIDANCE";
  estimatedTankerCostAvoidancePaisa: string | null;
  estimatedTankerCostAvoidanceInr: number | null;
  eligibility: CostAvoidanceEligibility;
  disclaimer: string;
}

export interface WaterAccountingBalanceResult {
  openingStorageL: number;
  recordedInflowsL: number;
  recordedOutflowsL: number;
  expectedClosingStorageL: number;
  observedClosingStorageL: number | null;
  unaccountedDifferenceL: number | null;
  unaccountedPctOfInflow: number | null;
  hasObservedClosing: boolean;
  deduplicatedAssetIds: string[];
  sharedAssetInflowL: number;
  buildingOwnedInflowL: number;
  provenanceClass: "SIMULATED" | "MEASURED" | "MIXED" | "MISSING_DATA";
  notes: string[];
}

export type WaterAlertSeverity = "INFO" | "WARNING" | "CRITICAL";

export interface WaterAlertItem {
  id: string;
  code:
    | "HIGH_TANKER_DEPENDENCY"
    | "SEVERE_TANKER_DEPENDENCY"
    | "HIGH_MONTHLY_TANKER_SPEND"
    | "LOW_RAINWATER_OFFSET"
    | "TANKER_DELIVERY_CAPACITY_ANOMALY"
    | "UNACCOUNTED_WATER_LOSS"
    | "MISSING_METER_EVIDENCE";
  severity: WaterAlertSeverity;
  title: string;
  detail: string;
  metricValue: string;
  thresholdValue: string;
}

export interface WaterAlertThresholds {
  highTankerDependencyPct: number;
  severeTankerDependencyPct: number;
  highMonthlyTankerSpendPaisa: number;
  lowRainwaterOffsetPct: number;
  unaccountedLossPct: number;
}

export const DEFAULT_WATER_ALERT_THRESHOLDS: WaterAlertThresholds = {
  highTankerDependencyPct: 30,
  severeTankerDependencyPct: 50,
  highMonthlyTankerSpendPaisa: 7500000, // ₹75,000/month
  lowRainwaterOffsetPct: 10,
  unaccountedLossPct: 12,
};

export interface WaterTrendBucket {
  bucketKey: string;
  bucketLabel: string;
  startDate: string;
  endDate: string;
  municipalInflowL: number;
  tankerInflowL: number;
  rainwaterCaptureL: number;
  rainwaterReuseL: number;
  borewellInflowL: number;
  totalInflowL: number;
  totalConsumptionL: number;
  tankerDependencyPct: number | null;
  rainwaterOffsetPct: number | null;
  tankerSpendPaisa: string;
  totalSpendPaisa: string;
  entryCount: number;
}

export interface SourceDistributionRow {
  category: WaterSourceCategory;
  label: string;
  volumeL: number;
  sharePct: number;
  spendPaisa: string;
  entryCount: number;
  provenanceBreakdown: Record<string, number>;
}

export interface ConsumptionBreakdownRow {
  usageCategory: WaterUsageCategory;
  label: string;
  volumeL: number;
  sharePct: number;
  entryCount: number;
}

export interface OrganizationWaterSummary {
  scope: "ORGANIZATION" | "BUILDING";
  organizationId: string | null;
  buildingId: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  isDemonstrationBaseline: boolean;
  ledgerEntryCount: number;
  tankerDependency: TankerDependencyResult;
  demandOffset: RainwaterDemandOffsetResult;
  costAnalysis: WaterCostAnalysisResult;
  accountingBalance: WaterAccountingBalanceResult;
  sourceDistribution: SourceDistributionRow[];
  consumptionBreakdown: ConsumptionBreakdownRow[];
  alerts: WaterAlertItem[];
  financialsRedacted: boolean;
  completenessVerified?: boolean;
  completenessWarning?: string | null;
}

/**
 * Explicit synthetic demonstration dataset for Green Residency when no persisted DB
 * water ledger exists yet. Explicitly labeled `isDemonstrationBaseline = true` and
 * never inserted automatically into persisted database tables.
 */
export const DEMO_GREEN_RESIDENCY_WATER_LEDGER: WaterLedgerEntryRecord[] = [
  {
    id: "demo-wl-001",
    organizationId: "demo-org-green-residency",
    buildingId: "demo-bldg-tower-a",
    buildingName: "Tower A",
    waterAssetId: "demo-asset-shared-ug",
    waterAssetName: "Common Sump Infrastructure",
    waterAssetScope: "ORGANIZATION_SHARED",
    entryDate: "2026-10-02T08:30:00.000Z",
    recordedAt: "2026-10-02T08:35:00.000Z",
    category: "MUNICIPAL",
    transactionType: "INFLOW",
    usageCategory: null,
    volumeL: 95000,
    volumeUnit: "KL",
    sourceLabel: "KMC Bulk Water Main — East Meter",
    costPaisa: 142500, // ₹1,425.00
    tankerCapacityL: null,
    paymentStatus: "INVOICED",
    measurementMethod: "FLOW_METER",
    meterRef: "KMC-MTR-EAST-01",
    supplierRef: "Kolkata Municipal Corporation",
    supportingRef: "KMC-BILL-2026-10A",
    correctsEntryId: null,
    notes: "October week 1 municipal bulk inflow",
    provenanceClass: "MEASURED",
    qualityState: "VALID",
    idempotencyKey: "demo-wl-001",
    fingerprintHash: "demo-fp-001",
    createdBy: "demo-manager",
    createdAt: "2026-10-02T08:35:00.000Z",
  },
  {
    id: "demo-wl-002",
    organizationId: "demo-org-green-residency",
    buildingId: "demo-bldg-tower-a",
    buildingName: "Tower A",
    waterAssetId: null,
    waterAssetName: null,
    waterAssetScope: null,
    entryDate: "2026-10-05T11:15:00.000Z",
    recordedAt: "2026-10-05T11:20:00.000Z",
    category: "TANKER",
    transactionType: "INFLOW",
    usageCategory: null,
    volumeL: 48000,
    volumeUnit: "KL",
    sourceLabel: "Private Potable Tanker Lot (4 × 12 kL)",
    costPaisa: 624000, // ₹6,240.00 (₹130/kL)
    tankerCapacityL: 48000,
    paymentStatus: "PAID",
    measurementMethod: "TANKER_INVOICE",
    meterRef: null,
    supplierRef: "Bengal Aqua Logistics",
    supportingRef: "INV-BAL-8841",
    correctsEntryId: null,
    notes: "Delivered to common underground sump",
    provenanceClass: "USER_PROVIDED",
    qualityState: "VALID",
    idempotencyKey: "demo-wl-002",
    fingerprintHash: "demo-fp-002",
    createdBy: "demo-manager",
    createdAt: "2026-10-05T11:20:00.000Z",
  },
  {
    id: "demo-wl-003",
    organizationId: "demo-org-green-residency",
    buildingId: "demo-bldg-tower-b",
    buildingName: "Tower B",
    waterAssetId: "demo-asset-bldg-b-rwh",
    waterAssetName: "Tower B Rooftop Storage",
    waterAssetScope: "BUILDING_OWNED",
    entryDate: "2026-10-08T18:00:00.000Z",
    recordedAt: "2026-10-08T18:05:00.000Z",
    category: "RAINWATER_CAPTURE",
    transactionType: "INFLOW",
    usageCategory: null,
    volumeL: 36000,
    volumeUnit: "KL",
    sourceLabel: "Post-Monsoon First-Flush Validated Capture",
    costPaisa: 0,
    tankerCapacityL: null,
    paymentStatus: "NOT_APPLICABLE",
    measurementMethod: "FLOW_METER",
    meterRef: "RWH-FM-TB-02",
    supplierRef: null,
    supportingRef: "LOG-RWH-1008",
    correctsEntryId: null,
    notes: "Measured on Tower B downcomer ultrasonic meter",
    provenanceClass: "MEASURED",
    qualityState: "VALID",
    idempotencyKey: "demo-wl-003",
    fingerprintHash: "demo-fp-003",
    createdBy: "demo-manager",
    createdAt: "2026-10-08T18:05:00.000Z",
  },
  {
    id: "demo-wl-004",
    organizationId: "demo-org-green-residency",
    buildingId: "demo-bldg-tower-b",
    buildingName: "Tower B",
    waterAssetId: "demo-asset-bldg-b-rwh",
    waterAssetName: "Tower B Rooftop Storage",
    waterAssetScope: "BUILDING_OWNED",
    entryDate: "2026-10-12T09:00:00.000Z",
    recordedAt: "2026-10-12T09:10:00.000Z",
    category: "RAINWATER_REUSE",
    transactionType: "REUSE",
    usageCategory: "FLUSHING",
    volumeL: 28000,
    volumeUnit: "KL",
    sourceLabel: "Dual-Plumbing Flushing Reuse Loop",
    costPaisa: 0,
    tankerCapacityL: null,
    paymentStatus: "NOT_APPLICABLE",
    measurementMethod: "FLOW_METER",
    meterRef: "REUSE-FM-TB-01",
    supplierRef: null,
    supportingRef: null,
    correctsEntryId: null,
    notes: "Verified non-potable flushing offset",
    provenanceClass: "MEASURED",
    qualityState: "VALID",
    idempotencyKey: "demo-wl-004",
    fingerprintHash: "demo-fp-004",
    createdBy: "demo-manager",
    createdAt: "2026-10-12T09:10:00.000Z",
  },
  {
    id: "demo-wl-005",
    organizationId: "demo-org-green-residency",
    buildingId: "demo-bldg-clubhouse",
    buildingName: "Clubhouse",
    waterAssetId: null,
    waterAssetName: null,
    waterAssetScope: null,
    entryDate: "2026-10-15T16:30:00.000Z",
    recordedAt: "2026-10-15T16:35:00.000Z",
    category: "RAINWATER_REUSE",
    transactionType: "REUSE",
    usageCategory: "LANDSCAPING",
    volumeL: 14000,
    volumeUnit: "KL",
    sourceLabel: "Park & Clubhouse Landscape Irrigation",
    costPaisa: 0,
    tankerCapacityL: null,
    paymentStatus: "NOT_APPLICABLE",
    measurementMethod: "ESTIMATED_PROXY",
    meterRef: null,
    supplierRef: null,
    supportingRef: "IRR-SCHEDULE-10",
    correctsEntryId: null,
    notes: "Estimated from pump runtime hours",
    provenanceClass: "ASSUMED",
    qualityState: "ESTIMATED",
    idempotencyKey: "demo-wl-005",
    fingerprintHash: "demo-fp-005",
    createdBy: "demo-manager",
    createdAt: "2026-10-15T16:35:00.000Z",
  },
  {
    id: "demo-wl-006",
    organizationId: "demo-org-green-residency",
    buildingId: "demo-bldg-tower-a",
    buildingName: "Tower A",
    waterAssetId: null,
    waterAssetName: null,
    waterAssetScope: null,
    entryDate: "2026-10-20T19:00:00.000Z",
    recordedAt: "2026-10-20T19:10:00.000Z",
    category: "MUNICIPAL",
    transactionType: "CONSUMPTION",
    usageCategory: "GENERAL_DOMESTIC",
    volumeL: 165000,
    volumeUnit: "KL",
    sourceLabel: "Society Domestic & Flushing Metered Demand",
    costPaisa: 0,
    tankerCapacityL: null,
    paymentStatus: "NOT_APPLICABLE",
    measurementMethod: "FLOW_METER",
    meterRef: "DEMAND-MTR-ALL",
    supplierRef: null,
    supportingRef: null,
    correctsEntryId: null,
    notes: "October cumulative domestic consumption meter reading",
    provenanceClass: "MEASURED",
    qualityState: "VALID",
    idempotencyKey: "demo-wl-006",
    fingerprintHash: "demo-fp-006",
    createdBy: "demo-manager",
    createdAt: "2026-10-20T19:10:00.000Z",
  },
  {
    id: "demo-wl-007",
    organizationId: "demo-org-green-residency",
    buildingId: "demo-bldg-tower-c",
    buildingName: "Tower C",
    waterAssetId: null,
    waterAssetName: null,
    waterAssetScope: null,
    entryDate: "2026-10-24T14:00:00.000Z",
    recordedAt: "2026-10-24T14:05:00.000Z",
    category: "TANKER",
    transactionType: "INFLOW",
    usageCategory: null,
    volumeL: 36000,
    volumeUnit: "KL",
    sourceLabel: "Emergency Tanker Supplement (3 × 12 kL)",
    costPaisa: 486000, // ₹4,860.00 (₹135/kL)
    tankerCapacityL: 36000,
    paymentStatus: "PAID",
    measurementMethod: "TANKER_INVOICE",
    meterRef: null,
    supplierRef: "Ganga Tanker Services",
    supportingRef: "INV-GTS-4412",
    correctsEntryId: null,
    notes: "Peak dry-spell tanker procurement",
    provenanceClass: "USER_PROVIDED",
    qualityState: "VALID",
    idempotencyKey: "demo-wl-007",
    fingerprintHash: "demo-fp-007",
    createdBy: "demo-manager",
    createdAt: "2026-10-24T14:05:00.000Z",
  },
];

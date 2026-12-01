import type { DataProvenanceClass } from "./buildingTypes";
import type {
  OrganizationRecord,
  WaterAssetOwnershipScope,
  WaterAssetStatus,
  WaterAssetType,
} from "./societyTypes";

export const ASSET_CONDITION_STATES = [
  "EXCELLENT",
  "GOOD",
  "FAIR",
  "POOR",
  "CRITICAL",
  "UNKNOWN",
] as const;

export type AssetConditionState = (typeof ASSET_CONDITION_STATES)[number];

export const INSPECTION_CATEGORIES = [
  "ROUTINE",
  "PRE_MONSOON",
  "POST_MONSOON",
  "FILTER_INSPECTION",
  "TANK_INSPECTION",
  "PIPELINE_INSPECTION",
  "PUMP_INSPECTION",
  "RECHARGE_SYSTEM_INSPECTION",
  "INCIDENT_BASED",
  "OTHER",
] as const;

export type InspectionCategory = (typeof INSPECTION_CATEGORIES)[number];

export const INSPECTION_SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
export type InspectionSeverity = (typeof INSPECTION_SEVERITIES)[number];

export const WORK_ORDER_STATUSES = [
  "OPEN",
  "ASSIGNED",
  "IN_PROGRESS",
  "ON_HOLD",
  "COMPLETED",
  "CANCELLED",
] as const;

export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number];

export const WORK_ORDER_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
export type WorkOrderPriority = (typeof WORK_ORDER_PRIORITIES)[number];

export const MAINTENANCE_RECURRENCE_KINDS = [
  "ONE_TIME",
  "MONTHLY",
  "QUARTERLY",
  "HALF_YEARLY",
  "ANNUAL",
  "CUSTOM_DAYS",
] as const;

export type MaintenanceRecurrenceKind = (typeof MAINTENANCE_RECURRENCE_KINDS)[number];

export interface MaintenanceWaterAssetRecord {
  id: string;
  organizationId: string | null;
  buildingId: string | null;
  buildingName?: string | null;
  isSharedAsset: boolean;
  ownershipScope: WaterAssetOwnershipScope;
  name: string;
  assetType: WaterAssetType;
  capacityL: number | null;
  currentLevelL: number | null;
  status: WaterAssetStatus;
  conditionState: AssetConditionState;
  installDate: string | null;
  manufacturer: string | null;
  model: string | null;
  expectedServiceLifeYears: number | null;
  warrantyExpiry: string | null;
  documentationRef: string | null;
  lastInspectionDate: string | null;
  lastMaintenanceDate: string | null;
  nextScheduledMaintenanceDate: string | null;
  lastConditionUpdatedBy: string | null;
  lastConditionUpdatedAt: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssetInspectionRecord {
  id: string;
  waterAssetId: string;
  assetName?: string | null;
  organizationId: string | null;
  buildingId: string | null;
  buildingName?: string | null;
  inspectionDate: string;
  inspectorActorId: string;
  inspectionCategory: InspectionCategory;
  observedCondition: AssetConditionState;
  operationalStatus: WaterAssetStatus;
  identifiedDefects: string | null;
  severity: InspectionSeverity;
  recommendedAction: string | null;
  notes: string | null;
  evidenceRef: string | null;
  nextInspectionDate: string | null;
  provenanceClass: DataProvenanceClass;
  createdAt: string;
}

export interface WorkOrderStatusHistoryEntry {
  fromStatus: WorkOrderStatus | null;
  toStatus: WorkOrderStatus;
  changedBy: string;
  changedAt: string;
  reason: string | null;
}

export interface MaintenanceWorkOrderRecord {
  id: string;
  waterAssetId: string;
  assetName?: string | null;
  ownershipScope?: WaterAssetOwnershipScope | null;
  organizationId: string | null;
  buildingId: string | null;
  buildingName?: string | null;
  title: string;
  description: string | null;
  priority: WorkOrderPriority;
  status: WorkOrderStatus;
  reportedIssue: string | null;
  assignedTo: string | null;
  targetCompletionDate: string | null;
  actualCompletionDate: string | null;
  resolutionNotes: string | null;
  /** Integer paisa (budget estimate, NEVER treated as incurred expenditure). */
  estimatedCostPaisa: number | null;
  /** Integer paisa (recorded incurred expenditure). */
  actualCostPaisa: number | null;
  supportingEvidence: string | null;
  statusHistory: WorkOrderStatusHistoryEntry[];
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  isRedactedFinancials?: boolean;
}

export interface MaintenanceScheduleRecord {
  id: string;
  waterAssetId: string;
  assetName?: string | null;
  ownershipScope?: WaterAssetOwnershipScope | null;
  organizationId: string | null;
  buildingId: string | null;
  buildingName?: string | null;
  title: string;
  description: string | null;
  recurrenceKind: MaintenanceRecurrenceKind;
  intervalDays: number | null;
  nextDueDate: string;
  lastExecutedDate: string | null;
  active: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type MaintenanceAlertCode =
  | "MAINTENANCE_OVERDUE"
  | "MAINTENANCE_DUE_SOON"
  | "INSPECTION_OVERDUE"
  | "ASSET_DEGRADED"
  | "ASSET_OUT_OF_SERVICE"
  | "OPEN_URGENT_WORK_ORDER"
  | "WARRANTY_EXPIRING"
  | "MISSING_ASSET_INFORMATION";

export interface MaintenanceAlertItem {
  id: string;
  code: MaintenanceAlertCode;
  alertNature: "ADMINISTRATIVE_REMINDER" | "OPERATIONAL_FAULT";
  severity: "INFO" | "WARNING" | "CRITICAL";
  assetId: string | null;
  assetName: string | null;
  ownershipScope: WaterAssetOwnershipScope | null;
  buildingId: string | null;
  organizationId: string | null;
  title: string;
  triggeringCondition: string;
  recommendedAction: string;
  createdAt: string;
  provenance: "RECORDED" | "DETERMINISTIC_RULE";
  resolutionStatus: "UNRESOLVED";
}

export interface BuildingMaintenanceSummaryRow {
  buildingId: string;
  buildingName: string;
  assetCount: number;
  criticalOrPoorCount: number;
  outOfServiceCount: number;
  overdueSchedulesCount: number;
  openWorkOrdersCount: number;
  recordedExpenditurePaisa: string;
}

export interface RepeatedlyFailingAssetItem {
  assetId: string;
  assetName: string;
  ownershipScope: WaterAssetOwnershipScope;
  buildingId: string | null;
  incidentOrDefectCount: number;
  urgentWorkOrderCount: number;
  currentCondition: AssetConditionState;
  currentOperationalStatus: WaterAssetStatus;
  basisNote: string;
}

export interface MaintenanceIntelligenceSummary {
  scope: "BUILDING" | "ORGANIZATION";
  organizationId: string | null;
  buildingId: string | null;
  scopeName: string;
  asOfDate: string;
  isDemo: boolean;
  demoLabel: "DEMO" | null;
  financialsRedacted: boolean;
  overview: {
    totalRegisteredAssets: number;
    buildingOwnedAssets: number;
    organizationSharedAssets: number;
    operationalAssets: number;
    degradedAssets: number;
    underMaintenanceAssets: number;
    outOfServiceAssets: number;
    criticalConditionAssets: number;
    criticalUnavailableAssets: number;
    overdueSchedulesCount: number;
    dueSoonSchedulesCount: number;
    openWorkOrdersCount: number;
    urgentOpenWorkOrdersCount: number;
    completedWorkOrdersCount: number;
    completionRatePct: number | null;
    recordedExpenditurePaisa: string;
    estimatedBudgetPaisa: string;
    sharedAssetExpenditurePaisa: string;
  };
  conditionBreakdown: Record<AssetConditionState, number>;
  operationalBreakdown: Record<WaterAssetStatus, number>;
  buildingSummaries: BuildingMaintenanceSummaryRow[];
  repeatedlyFailingAssets: RepeatedlyFailingAssetItem[];
  alerts: MaintenanceAlertItem[];
  notes: string[];
}

export interface DemoMaintenanceBundle {
  organization: OrganizationRecord;
  assets: MaintenanceWaterAssetRecord[];
  inspections: AssetInspectionRecord[];
  workOrders: MaintenanceWorkOrderRecord[];
  schedules: MaintenanceScheduleRecord[];
}

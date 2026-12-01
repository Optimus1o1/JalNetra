import type {
  BuildingAssessmentResult,
  BuildingRecord,
  DataProvenanceClass,
  DataQualityState,
} from "./buildingTypes";
import type {
  OrganizationMembershipStatus,
  OrganizationRole,
} from "@/lib/security/orgAuth";

export const ORGANIZATION_TYPES = [
  "HOUSING_SOCIETY",
  "RESIDENTIAL_COMPLEX",
  "INSTITUTIONAL_CAMPUS",
  "COMMERCIAL_CAMPUS",
  "INDUSTRIAL_FACILITY",
  "GOVERNMENT_PROPERTY",
] as const;

export type OrganizationType = (typeof ORGANIZATION_TYPES)[number];

export const ORGANIZATION_TYPE_LABELS: Record<OrganizationType, string> = {
  HOUSING_SOCIETY: "Housing Society",
  RESIDENTIAL_COMPLEX: "Residential Complex",
  INSTITUTIONAL_CAMPUS: "Institutional Campus",
  COMMERCIAL_CAMPUS: "Commercial Campus",
  INDUSTRIAL_FACILITY: "Industrial Facility",
  GOVERNMENT_PROPERTY: "Government Property",
};

export const WATER_ASSET_OWNERSHIP_SCOPES = [
  "BUILDING",
  "ORGANIZATION_SHARED",
] as const;

export type WaterAssetOwnershipScope = (typeof WATER_ASSET_OWNERSHIP_SCOPES)[number];

export const WATER_ASSET_TYPES = [
  "ROOF_COLLECTION_SYSTEM",
  "ROOF_GUTTER",
  "DOWNPIPE",
  "FIRST_FLUSH",
  "FILTRATION_UNIT",
  "STORAGE_TANK",
  "UNDERGROUND_CISTERN",
  "RECHARGE_PIT",
  "RECHARGE_WELL",
  "OVERFLOW_PIPE",
  "DISTRIBUTION_PIPE",
  "COLLECTION_PIPELINE",
  "WATER_PUMP",
  "WATER_METER",
  "SENSOR",
  "OTHER",
] as const;

export type WaterAssetType = (typeof WATER_ASSET_TYPES)[number];

export const WATER_ASSET_TYPE_LABELS: Record<WaterAssetType, string> = {
  ROOF_COLLECTION_SYSTEM: "Rooftop Collection System",
  ROOF_GUTTER: "Roof Gutter",
  DOWNPIPE: "Downpipe",
  FIRST_FLUSH: "First-Flush System",
  FILTRATION_UNIT: "Filtration Unit",
  STORAGE_TANK: "Storage Tank / Sump",
  UNDERGROUND_CISTERN: "Underground Cistern",
  RECHARGE_PIT: "Recharge Pit",
  RECHARGE_WELL: "Recharge Well",
  OVERFLOW_PIPE: "Overflow Arrangement",
  DISTRIBUTION_PIPE: "Distribution Pipe",
  COLLECTION_PIPELINE: "Collection Pipeline",
  WATER_PUMP: "Water Pump",
  WATER_METER: "Water Flow Meter",
  SENSOR: "Telemetry Sensor",
  OTHER: "Other Water Infrastructure",
};

export const WATER_ASSET_STATUSES = [
  "OPERATIONAL",
  "NEEDS_INSPECTION",
  "DEGRADED",
  "UNDER_MAINTENANCE",
  "OUT_OF_SERVICE",
  "OFFLINE",
  "DECOMMISSIONED",
  "UNKNOWN",
] as const;

export type WaterAssetStatus = (typeof WATER_ASSET_STATUSES)[number];

export interface OrganizationProfileInput {
  name: string;
  orgType: OrganizationType;
  address: string;
  city: string;
  state: string;
  postalCode: string;
  primaryAdminActor: string;
  wardNumber?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  expectedBuildingCount?: number | null;
  totalUnits?: number | null;
  propertyManagementInfo?: string | null;
  description?: string | null;
}

export interface OrganizationRecord extends OrganizationProfileInput {
  id: string;
  orgKey: string;
  createdBy: string;
  actorRole?: OrganizationRole;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationMemberRecord {
  id: string;
  organizationId: string;
  actorId: string;
  userId?: string | null;
  displayName?: string | null;
  emailMasked?: string | null;
  role: OrganizationRole;
  status?: OrganizationMembershipStatus;
  createdAt: string;
  updatedAt?: string;
}

export interface OrganizationInvitationRecord {
  id: string;
  organizationId: string;
  invitedEmailMasked: string;
  role: OrganizationRole;
  invitedByActorId: string;
  status: "PENDING" | "ACCEPTED" | "REVOKED" | "EXPIRED";
  expiresAt: string;
  createdAt: string;
  acceptedAt?: string | null;
  revokedAt?: string | null;
}

export interface WaterAssetInput {
  organizationId: string | null;
  buildingId: string | null;
  ownershipScope: WaterAssetOwnershipScope;
  name: string;
  assetType: WaterAssetType;
  capacityL?: number | null;
  currentLevelL?: number | null;
  status?: WaterAssetStatus;
  notes?: string | null;
}

export interface WaterAssetRecord extends WaterAssetInput {
  id: string;
  isSharedAsset: boolean;
  status: WaterAssetStatus;
  createdAt: string;
  updatedAt: string;
}

export interface SocietyMetricValue<T = number> {
  value: T | null;
  unit: string;
  provenance: DataProvenanceClass;
  quality: DataQualityState;
  period: string;
  dataSource: string;
}

export interface SocietyBuildingSummaryItem {
  building: BuildingRecord;
  latestAssessment: BuildingAssessmentResult | null;
  buildingOwnedAssets: WaterAssetRecord[];
  buildingOwnedAssetStorageL: number;
  effectiveStorageCapacityL: number;
  infrastructureChecklistCount: number;
  infrastructureChecklistTotal: number;
  operationalEvidenceStatus: "ACTUALS_RECORDED" | "INSUFFICIENT_OPERATIONAL_EVIDENCE";
}

export interface SocietyStorageBreakdown {
  buildingDeclaredStorageCapacityL: number;
  buildingOwnedAssetStorageCapacityL: number;
  organizationSharedStorageCapacityL: number;
  totalUniqueStorageCapacityL: number;
  uniqueBuildingCount: number;
  uniqueBuildingAssetCount: number;
  uniqueSharedAssetCount: number;
  deduplicatedAssetIds: string[];
}

export interface SocietyDashboardSummary {
  organization: OrganizationRecord;
  calculationVersion: string;
  aggregatedAt: string;
  periodComparability: "COMPATIBLE" | "MIXED_ASSESSMENT_PERIODS" | "NO_ASSESSMENTS";
  comparabilityWarnings: string[];
  dataCoverage: {
    buildingsTotal: number;
    buildingsWithAssessment: number;
    buildingsWithCurrentStorage: number;
    buildingsWithMeasuredCapture: number;
  };
  kpis: {
    totalRegisteredBuildings: SocietyMetricValue<number>;
    totalRooftopAreaSqM: SocietyMetricValue<number>;
    aggregateHarvestingPotentialL: SocietyMetricValue<number>;
    totalInstalledStorageCapacityL: SocietyMetricValue<number>;
    currentAvailableStorageL: SocietyMetricValue<number>;
    estimatedRainwaterOverflowL: SocietyMetricValue<number>;
    measuredRainwaterCollectionL: SocietyMetricValue<number>;
    estimatedFreshwaterDemandOffsetPct: SocietyMetricValue<number>;
    sharedInfrastructureCount: SocietyMetricValue<number>;
  };
  storageBreakdown: SocietyStorageBreakdown;
  sharedAssets: WaterAssetRecord[];
  buildingSummaries: SocietyBuildingSummaryItem[];
}

export interface BuildingComparisonEntry {
  buildingId: string;
  buildingName: string;
  category: BuildingRecord["category"];
  roofAreaSqM: number;
  storageCapacityL: number;
  estimatedCaptureL: number | null;
  estimatedReuseL: number | null;
  potentialOverflowL: number | null;
  demandOffsetPct: number | null;
  infrastructureChecklistCount: number;
  infrastructureChecklistTotal: number;
  rainfallInputMode: string | null;
  rainfallMm: number | null;
  calculationVersion: string | null;
}

export interface SocietyBuildingComparisonResult {
  comparable: boolean;
  comparabilityWarnings: string[];
  entries: BuildingComparisonEntry[];
  provenance: DataProvenanceClass;
}

export const DEMO_GREEN_RESIDENCY_ORG: OrganizationRecord = {
  id: "00000000-0000-4000-8000-000000000101",
  orgKey: "org-demo-green-residency",
  name: "Green Residency Housing Society (DEMO)",
  orgType: "HOUSING_SOCIETY",
  address: "Plot 14, EM Bypass Sector V Corridor",
  city: "Kolkata",
  state: "West Bengal",
  postalCode: "700091",
  wardNumber: 108,
  primaryAdminActor: "DEMO_SOCIETY_ADMIN",
  expectedBuildingCount: 5,
  totalUnits: 348,
  propertyManagementInfo: "Green Residency RWA Estate Office (SYNTHETIC DEMO)",
  description:
    "Calibrated synthetic housing society demonstration portfolio with 5 buildings and shared underground storage infrastructure.",
  createdBy: "DEMO_SOCIETY_ADMIN",
  actorRole: "OWNER_ADMIN",
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
};

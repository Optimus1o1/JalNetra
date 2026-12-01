import { z } from "zod";
import { sanitizeString } from "@/lib/security/sanitize";
import {
  ORGANIZATION_TYPES,
  WATER_ASSET_OWNERSHIP_SCOPES,
  WATER_ASSET_STATUSES,
  WATER_ASSET_TYPES,
  type OrganizationProfileInput,
  type WaterAssetInput,
} from "./societyTypes";

export const OrganizationBaseSchema = z.object({
  name: z.string().trim().min(2, "Organization name must be at least 2 characters").max(180),
  orgType: z.enum(ORGANIZATION_TYPES),
  address: z.string().trim().min(3, "Organization address is required").max(300),
  city: z.string().trim().min(2, "City is required").max(100),
  state: z.string().trim().min(2, "State is required").max(100),
  postalCode: z.string().trim().min(3, "Postal code is required").max(20),
  primaryAdminActor: z.string().trim().min(2, "Primary administrator identifier is required").max(80).optional(),
  wardNumber: z.number().int().min(1).max(144).nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  expectedBuildingCount: z.number().int().min(1).max(500).nullable().optional(),
  totalUnits: z.number().int().min(1).max(50_000).nullable().optional(),
  propertyManagementInfo: z.string().trim().max(300).nullable().optional(),
  description: z.string().trim().max(1000).nullable().optional(),
});

export const OrganizationCreateSchema = OrganizationBaseSchema;
export const OrganizationPatchSchema = OrganizationBaseSchema.omit({ primaryAdminActor: true }).partial();

export const WaterAssetBaseSchema = z.object({
  organizationId: z.string().uuid().nullable().optional(),
  buildingId: z.string().uuid().nullable().optional(),
  ownershipScope: z.enum(WATER_ASSET_OWNERSHIP_SCOPES),
  name: z.string().trim().min(2, "Asset name must be at least 2 characters").max(160),
  assetType: z.enum(WATER_ASSET_TYPES),
  capacityL: z.number().finite().min(0, "Asset capacity cannot be negative").max(100_000_000).nullable().optional(),
  currentLevelL: z.number().finite().min(0, "Current level cannot be negative").max(100_000_000).nullable().optional(),
  status: z.enum(WATER_ASSET_STATUSES).optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const WaterAssetCreateSchema = WaterAssetBaseSchema.superRefine((data, ctx) => {
  if (data.ownershipScope === "ORGANIZATION_SHARED") {
    if (!data.organizationId) {
      ctx.addIssue({
        code: "custom",
        path: ["organizationId"],
        message: "Shared assets must belong to an organization.",
      });
    }
    if (data.buildingId) {
      ctx.addIssue({
        code: "custom",
        path: ["buildingId"],
        message: "Organization-shared assets cannot be bound to a single building (prevents double-counting).",
      });
    }
  } else if (data.ownershipScope === "BUILDING") {
    if (!data.buildingId) {
      ctx.addIssue({
        code: "custom",
        path: ["buildingId"],
        message: "Building-owned assets must specify a valid buildingId.",
      });
    }
  }

  if (
    data.currentLevelL !== null &&
    data.currentLevelL !== undefined &&
    data.capacityL !== null &&
    data.capacityL !== undefined &&
    data.currentLevelL > data.capacityL
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["currentLevelL"],
      message: "Current storage level cannot exceed asset capacity.",
    });
  }
});

export const OrganizationMemberUpsertSchema = z.object({
  actorId: z.string().trim().min(2, "Actor identifier is required").max(80),
  role: z.enum(["OWNER_ADMIN", "FACILITY_MANAGER", "MAINTENANCE_OPERATOR", "VIEWER"]),
});

export function sanitizeOrganizationInput(
  raw: z.infer<typeof OrganizationCreateSchema>,
  authenticatedActor: string
): OrganizationProfileInput {
  return {
    name: sanitizeString(raw.name, 180),
    orgType: raw.orgType,
    address: sanitizeString(raw.address, 300),
    city: sanitizeString(raw.city, 100),
    state: sanitizeString(raw.state, 100),
    postalCode: sanitizeString(raw.postalCode, 20),
    primaryAdminActor: sanitizeString(raw.primaryAdminActor || authenticatedActor, 80, authenticatedActor),
    wardNumber: raw.wardNumber ?? null,
    latitude: raw.latitude ?? null,
    longitude: raw.longitude ?? null,
    expectedBuildingCount: raw.expectedBuildingCount ?? null,
    totalUnits: raw.totalUnits ?? null,
    propertyManagementInfo: raw.propertyManagementInfo
      ? sanitizeString(raw.propertyManagementInfo, 300)
      : null,
    description: raw.description ? sanitizeString(raw.description, 1000) : null,
  };
}

export function sanitizeWaterAssetInput(
  raw: z.infer<typeof WaterAssetCreateSchema>,
  orgIdFallback: string
): WaterAssetInput {
  return {
    organizationId: raw.organizationId ?? orgIdFallback,
    buildingId: raw.ownershipScope === "ORGANIZATION_SHARED" ? null : raw.buildingId ?? null,
    ownershipScope: raw.ownershipScope,
    name: sanitizeString(raw.name, 160),
    assetType: raw.assetType,
    capacityL: raw.capacityL ?? null,
    currentLevelL: raw.currentLevelL ?? null,
    status: raw.status ?? "OPERATIONAL",
    notes: raw.notes ? sanitizeString(raw.notes, 500) : null,
  };
}

import { z } from "zod";
import { inrToPaisaInteger } from "./waterLedgerValidation";
import {
  WATER_ASSET_OWNERSHIP_SCOPES,
  WATER_ASSET_STATUSES,
  WATER_ASSET_TYPES,
  type WaterAssetStatus,
} from "./societyTypes";
import {
  ASSET_CONDITION_STATES,
  INSPECTION_CATEGORIES,
  INSPECTION_SEVERITIES,
  MAINTENANCE_RECURRENCE_KINDS,
  WORK_ORDER_PRIORITIES,
  WORK_ORDER_STATUSES,
  type MaintenanceRecurrenceKind,
  type MaintenanceWorkOrderRecord,
  type WorkOrderStatus,
} from "./maintenanceTypes";
import type { OrganizationRole } from "@/lib/security/orgAuth";

const optionalIsoDateSchema = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), "Invalid ISO timestamp")
  .nullable()
  .optional();

export const ExtendedWaterAssetCreateSchema = z
  .object({
    organizationId: z.string().uuid().nullable().optional(),
    buildingId: z.string().uuid().nullable().optional(),
    ownershipScope: z.enum(WATER_ASSET_OWNERSHIP_SCOPES),
    name: z.string().trim().min(2, "Asset name is required").max(160),
    assetType: z.enum(WATER_ASSET_TYPES),
    capacityL: z.number().finite().min(0).max(100_000_000).nullable().optional(),
    currentLevelL: z.number().finite().min(0).max(100_000_000).nullable().optional(),
    status: z.enum(WATER_ASSET_STATUSES).default("OPERATIONAL"),
    conditionState: z.enum(ASSET_CONDITION_STATES).default("UNKNOWN"),
    installDate: optionalIsoDateSchema,
    manufacturer: z.string().trim().max(120).nullable().optional(),
    model: z.string().trim().max(120).nullable().optional(),
    expectedServiceLifeYears: z.number().int().min(1).max(100).nullable().optional(),
    warrantyExpiry: optionalIsoDateSchema,
    documentationRef: z.string().trim().max(240).nullable().optional(),
    notes: z.string().trim().max(600).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.ownershipScope === "ORGANIZATION_SHARED") {
      if (!data.organizationId) {
        ctx.addIssue({
          code: "custom",
          path: ["organizationId"],
          message: "Shared assets require organizationId.",
        });
      }
      if (data.buildingId) {
        ctx.addIssue({
          code: "custom",
          path: ["buildingId"],
          message: "Organization-shared assets cannot be bound to a single building.",
        });
      }
    } else if (!data.buildingId) {
      ctx.addIssue({
        code: "custom",
        path: ["buildingId"],
        message: "Building-owned assets require a valid buildingId.",
      });
    }

    if (
      data.capacityL != null &&
      data.currentLevelL != null &&
      data.currentLevelL > data.capacityL
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["currentLevelL"],
        message: "Current tank level cannot exceed installed capacity.",
      });
    }
  });

export const CreateAssetInspectionSchema = z.object({
  inspectionDate: z
    .string()
    .refine((v) => !Number.isNaN(Date.parse(v)), "Valid inspectionDate ISO string is required"),
  inspectionCategory: z.enum(INSPECTION_CATEGORIES),
  observedCondition: z.enum(ASSET_CONDITION_STATES),
  operationalStatus: z.enum(WATER_ASSET_STATUSES),
  identifiedDefects: z.string().trim().max(500).nullable().optional(),
  severity: z.enum(INSPECTION_SEVERITIES).default("LOW"),
  recommendedAction: z.string().trim().max(400).nullable().optional(),
  notes: z.string().trim().max(800).nullable().optional(),
  evidenceRef: z.string().trim().max(240).nullable().optional(),
  nextInspectionDate: optionalIsoDateSchema,
  provenanceClass: z
    .enum(["MEASURED", "USER_PROVIDED", "ASSUMED", "DEMONSTRATION"])
    .default("USER_PROVIDED"),
});

export const CreateWorkOrderSchema = z
  .object({
    title: z.string().trim().min(3, "Work-order title must be at least 3 characters").max(180),
    description: z.string().trim().max(1000).nullable().optional(),
    priority: z.enum(WORK_ORDER_PRIORITIES).default("MEDIUM"),
    reportedIssue: z.string().trim().max(500).nullable().optional(),
    assignedTo: z.string().trim().max(100).nullable().optional(),
    targetCompletionDate: optionalIsoDateSchema,
    estimatedCostPaisa: z.number().int().nonnegative().nullable().optional(),
    estimatedCostInr: z.number().finite().nonnegative().nullable().optional(),
    supportingEvidence: z.string().trim().max(240).nullable().optional(),
  })
  .strict();

export const PatchWorkOrderSchema = z
  .object({
    status: z.enum(WORK_ORDER_STATUSES).optional(),
    priority: z.enum(WORK_ORDER_PRIORITIES).optional(),
    assignedTo: z.string().trim().max(100).nullable().optional(),
    targetCompletionDate: optionalIsoDateSchema,
    actualCompletionDate: optionalIsoDateSchema,
    resolutionNotes: z.string().trim().max(800).nullable().optional(),
    estimatedCostPaisa: z.number().int().nonnegative().nullable().optional(),
    estimatedCostInr: z.number().finite().nonnegative().nullable().optional(),
    actualCostPaisa: z.number().int().nonnegative().nullable().optional(),
    actualCostInr: z.number().finite().nonnegative().nullable().optional(),
    supportingEvidence: z.string().trim().max(240).nullable().optional(),
    reason: z.string().trim().max(400).nullable().optional(),
    reopenWithAudit: z.boolean().optional(),
  })
  .strict();

export const CreateMaintenanceScheduleSchema = z
  .object({
    title: z.string().trim().min(3, "Schedule title is required").max(180),
    description: z.string().trim().max(600).nullable().optional(),
    recurrenceKind: z.enum(MAINTENANCE_RECURRENCE_KINDS).default("QUARTERLY"),
    intervalDays: z.number().int().min(1).max(3650).nullable().optional(),
    nextDueDate: z
      .string()
      .refine((v) => !Number.isNaN(Date.parse(v)), "Valid nextDueDate ISO string is required"),
    active: z.boolean().default(true),
  })
  .superRefine((data, ctx) => {
    if (data.recurrenceKind === "CUSTOM_DAYS" && (data.intervalDays == null || data.intervalDays < 1)) {
      ctx.addIssue({
        code: "custom",
        path: ["intervalDays"],
        message: "CUSTOM_DAYS schedule requires positive intervalDays.",
      });
    }
  });

export function resolveScheduleIntervalDays(
  kind: MaintenanceRecurrenceKind,
  customDays?: number | null
): number | null {
  switch (kind) {
    case "ONE_TIME":
      return null;
    case "MONTHLY":
      return customDays ?? 30;
    case "QUARTERLY":
      return customDays ?? 90;
    case "HALF_YEARLY":
      return customDays ?? 182;
    case "ANNUAL":
      return customDays ?? 365;
    case "CUSTOM_DAYS":
      return customDays ?? null;
  }
}

export function resolveCostPaisaInput(
  paisa: number | null | undefined,
  inr: number | null | undefined
): number | null {
  if (paisa !== undefined && paisa !== null) {
    if (!Number.isSafeInteger(paisa) || paisa < 0) {
      throw new Error("Cost in paisa must be a non-negative safe integer.");
    }
    return paisa;
  }
  if (inr !== undefined && inr !== null) {
    return inrToPaisaInteger(inr);
  }
  return null;
}

const STANDARD_WORK_ORDER_TRANSITIONS: Record<WorkOrderStatus, WorkOrderStatus[]> = {
  OPEN: ["ASSIGNED", "IN_PROGRESS", "ON_HOLD", "COMPLETED", "CANCELLED"],
  ASSIGNED: ["IN_PROGRESS", "ON_HOLD", "COMPLETED", "CANCELLED"],
  IN_PROGRESS: ["ON_HOLD", "COMPLETED", "CANCELLED"],
  ON_HOLD: ["ASSIGNED", "IN_PROGRESS", "COMPLETED", "CANCELLED"],
  COMPLETED: [], // Requires explicit audited reopen by manager/admin
  CANCELLED: [], // Requires explicit audited reopen by manager/admin
};

/**
 * Enforces explicit work-order lifecycle integrity & role checks:
 * - COMPLETED or CANCELLED work orders cannot silently return to OPEN.
 * - Reopening requires `reopenWithAudit: true`, `OWNER_ADMIN` or `FACILITY_MANAGER`, and `reason >= 10 chars`.
 */
export function validateWorkOrderTransition(params: {
  fromStatus: WorkOrderStatus;
  toStatus: WorkOrderStatus;
  actorRole: OrganizationRole;
  reason?: string | null;
  reopenWithAudit?: boolean;
}): { allowed: boolean; isReopenAudit: boolean; reason?: string } {
  if (params.fromStatus === params.toStatus) {
    return { allowed: true, isReopenAudit: false };
  }

  if (params.fromStatus === "COMPLETED" || params.fromStatus === "CANCELLED") {
    if (params.toStatus !== "OPEN") {
      return {
        allowed: false,
        isReopenAudit: false,
        reason: `Cannot transition directly from ${params.fromStatus} to ${params.toStatus}. Reopen with explicit audit first.`,
      };
    }
    if (params.actorRole !== "OWNER_ADMIN" && params.actorRole !== "FACILITY_MANAGER") {
      return {
        allowed: false,
        isReopenAudit: false,
        reason: `Role ${params.actorRole} cannot reopen a ${params.fromStatus} work order.`,
      };
    }
    if (!params.reopenWithAudit || !params.reason || params.reason.trim().length < 10) {
      return {
        allowed: false,
        isReopenAudit: false,
        reason: `Reopening a ${params.fromStatus} work order requires reopenWithAudit=true and an audit reason (>= 10 characters).`,
      };
    }
    return { allowed: true, isReopenAudit: true };
  }

  if (
    params.toStatus === "CANCELLED" &&
    params.actorRole !== "OWNER_ADMIN" &&
    params.actorRole !== "FACILITY_MANAGER"
  ) {
    return {
      allowed: false,
      isReopenAudit: false,
      reason: `Role ${params.actorRole} cannot cancel maintenance work orders.`,
    };
  }

  const allowedTargets = STANDARD_WORK_ORDER_TRANSITIONS[params.fromStatus] ?? [];
  if (!allowedTargets.includes(params.toStatus)) {
    return {
      allowed: false,
      isReopenAudit: false,
      reason: `Invalid work-order transition from ${params.fromStatus} to ${params.toStatus}.`,
    };
  }

  return { allowed: true, isReopenAudit: false };
}

export function canRoleViewMaintenanceFinancials(role: OrganizationRole | null): boolean {
  return role === "OWNER_ADMIN" || role === "FACILITY_MANAGER";
}

export function redactWorkOrderFinancials(
  wo: MaintenanceWorkOrderRecord,
  canViewFinancials: boolean
): MaintenanceWorkOrderRecord {
  if (canViewFinancials) {
    return { ...wo, isRedactedFinancials: false };
  }
  return {
    ...wo,
    estimatedCostPaisa: null,
    actualCostPaisa: null,
    supportingEvidence: wo.supportingEvidence ? "[REDACTED]" : null,
    isRedactedFinancials: true,
  };
}

export function isOperationalStatusValid(s: string): s is WaterAssetStatus {
  return (WATER_ASSET_STATUSES as readonly string[]).includes(s);
}

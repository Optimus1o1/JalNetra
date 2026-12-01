import { z } from "zod";
import { sha256Hex } from "./buildingAssessment";
import type {
  WaterLedgerEntryRecord,
  WaterLedgerQualityState,
  WaterMeasurementMethod,
  WaterPaymentStatus,
  WaterSourceCategory,
  WaterTransactionType,
  WaterUsageCategory,
  WaterVolumeUnit,
} from "./waterLedgerTypes";
import type { DataProvenanceClass } from "./buildingTypes";

export const WATER_SOURCE_CATEGORIES = [
  "MUNICIPAL",
  "TANKER",
  "RAINWATER_CAPTURE",
  "RAINWATER_REUSE",
  "BOREWELL",
  "GROUNDWATER_EXTRACTION",
  "RECYCLED_STP",
  "CORRECTION",
] as const;

export const WATER_TRANSACTION_TYPES = [
  "INFLOW",
  "CONSUMPTION",
  "REUSE",
  "DISCHARGE",
  "OVERFLOW",
  "RECHARGE",
  "METER_READING",
  "CORRECTION",
] as const;

export const WATER_USAGE_CATEGORIES = [
  "FLUSHING",
  "LANDSCAPING",
  "COOLING",
  "FLOOR_CLEANING",
  "DOMESTIC_NON_POTABLE",
  "GENERAL_DOMESTIC",
  "MIXED_BUILDING_USE",
  "UNSPECIFIED",
] as const;

export const WATER_MEASUREMENT_METHODS = [
  "FLOW_METER",
  "TANKER_INVOICE",
  "UTILITY_BILL",
  "DIPSTICK_GAUGE",
  "MANUAL_LOG",
  "ESTIMATED_PROXY",
] as const;

export const WATER_PAYMENT_STATUSES = [
  "PAID",
  "PENDING",
  "INVOICED",
  "NOT_APPLICABLE",
] as const;

export const WATER_PROVENANCE_CLASSES = [
  "MEASURED",
  "USER_PROVIDED",
  "SIMULATED",
  "PREDICTED",
  "ASSUMED",
  "DEMONSTRATION",
] as const;

export const WATER_QUALITY_STATES = [
  "VALID",
  "ESTIMATED",
  "MISSING",
  "STALE",
  "OUTLIER",
  "INVALID",
  "INSUFFICIENT_EVIDENCE",
  "DUPLICATE_EXCLUDED",
] as const;

export function normalizeVolumeToLitres(
  volume: number,
  unit: WaterVolumeUnit = "L"
): number {
  if (!Number.isFinite(volume)) {
    throw new Error("Volume must be a finite number");
  }
  const factor = unit === "KL" ? 1000 : 1;
  return Math.round(volume * factor * 1000) / 1000;
}

/**
 * Converts INR decimal (e.g. 1425.50) to exact integer paisa without retaining floats.
 */
export function inrToPaisaInteger(inrAmount: number): number {
  if (!Number.isFinite(inrAmount)) {
    throw new Error("Currency amount must be a finite number");
  }
  if (inrAmount < 0) {
    throw new Error("Currency amount cannot be negative");
  }
  const paisa = Math.round(inrAmount * 100);
  if (!Number.isSafeInteger(paisa)) {
    throw new Error("Currency amount exceeds safe integer precision");
  }
  return paisa;
}

export function formatPaisaToInr(paisaInput: bigint | number | string | null | undefined): string {
  if (paisaInput === null || paisaInput === undefined) return "—";
  const paisa =
    typeof paisaInput === "bigint"
      ? paisaInput
      : BigInt(typeof paisaInput === "string" ? paisaInput : Math.trunc(paisaInput));
  const negative = paisa < BigInt(0);
  const absPaisa = negative ? -paisa : paisa;
  const rupees = absPaisa / BigInt(100);
  const rem = absPaisa % BigInt(100);
  const formattedRupees = Number(rupees).toLocaleString("en-IN");
  const remStr = rem.toString().padStart(2, "0");
  return `${negative ? "-" : ""}₹${formattedRupees}.${remStr}`;
}

export function buildWaterLedgerFingerprint(input: {
  organizationId: string | null;
  buildingId: string | null;
  waterAssetId: string | null;
  entryDate: string;
  category: WaterSourceCategory;
  transactionType: WaterTransactionType;
  volumeL: number;
  costPaisa: number | null;
  sourceLabel: string;
  supportingRef: string | null;
}): string {
  const canonical = JSON.stringify({
    organizationId: input.organizationId ?? "",
    buildingId: input.buildingId ?? "",
    waterAssetId: input.waterAssetId ?? "",
    entryDate: input.entryDate.slice(0, 19),
    category: input.category,
    transactionType: input.transactionType,
    volumeL: Math.round(input.volumeL * 1000) / 1000,
    costPaisa: input.costPaisa ?? null,
    sourceLabel: input.sourceLabel.trim().toLowerCase(),
    supportingRef: input.supportingRef?.trim().toLowerCase() ?? "",
  });
  return sha256Hex(canonical);
}

const isoDateStringSchema = z
  .string()
  .min(8, "Entry date is required")
  .refine((val) => !Number.isNaN(Date.parse(val)), "Invalid ISO date string");

export const CreateWaterLedgerEntrySchema = z
  .object({
    organizationId: z.string().min(1).nullable().optional(),
    buildingId: z.string().min(1).nullable().optional(),
    waterAssetId: z.string().min(1).nullable().optional(),
    entryDate: isoDateStringSchema,
    category: z.enum(WATER_SOURCE_CATEGORIES),
    transactionType: z.enum(WATER_TRANSACTION_TYPES).default("INFLOW"),
    usageCategory: z.enum(WATER_USAGE_CATEGORIES).nullable().optional(),
    volume: z.number().finite().positive("Water volume must be strictly greater than zero"),
    volumeUnit: z.enum(["L", "KL"]).default("L"),
    sourceLabel: z.string().trim().min(2, "Source label is required").max(160),
    costPaisa: z
      .number()
      .int("Cost must be stored in integer paisa")
      .nonnegative("Cost cannot be negative")
      .max(Number.MAX_SAFE_INTEGER)
      .nullable()
      .optional(),
    costInr: z
      .number()
      .finite()
      .nonnegative("Cost cannot be negative")
      .nullable()
      .optional(),
    tankerCapacityL: z
      .number()
      .finite()
      .positive("Tanker capacity must be positive")
      .nullable()
      .optional(),
    paymentStatus: z.enum(WATER_PAYMENT_STATUSES).nullable().optional(),
    measurementMethod: z.enum(WATER_MEASUREMENT_METHODS).default("MANUAL_LOG"),
    meterRef: z.string().trim().max(80).nullable().optional(),
    supplierRef: z.string().trim().max(120).nullable().optional(),
    supportingRef: z.string().trim().max(120).nullable().optional(),
    notes: z.string().trim().max(600).nullable().optional(),
    provenanceClass: z.enum(WATER_PROVENANCE_CLASSES).default("USER_PROVIDED"),
    qualityState: z.enum(WATER_QUALITY_STATES).default("VALID"),
    idempotencyKey: z.string().trim().min(4).max(128).nullable().optional(),
    allowFutureDates: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    if (!data.organizationId && !data.buildingId) {
      ctx.addIssue({
        code: "custom",
        message: "Either organizationId or buildingId must be provided",
        path: ["organizationId"],
      });
    }
    if (data.category === "CORRECTION" || data.transactionType === "CORRECTION") {
      ctx.addIssue({
        code: "custom",
        message: "Use the dedicated /corrections endpoint for ledger corrections",
        path: ["transactionType"],
      });
    }
    if (!data.allowFutureDates) {
      const parsedMs = Date.parse(data.entryDate);
      const maxAllowedMs = Date.now() + 24 * 60 * 60 * 1000;
      if (parsedMs > maxAllowedMs) {
        ctx.addIssue({
          code: "custom",
          message: "Future dates beyond 24 hours are not allowed for recorded entries",
          path: ["entryDate"],
        });
      }
    }
    if (data.costPaisa != null && data.costInr != null) {
      const converted = inrToPaisaInteger(data.costInr);
      if (Math.abs(converted - data.costPaisa) > 1) {
        ctx.addIssue({
          code: "custom",
          message: "Conflicting costPaisa and costInr values provided",
          path: ["costPaisa"],
        });
      }
    }
  });

export type CreateWaterLedgerEntryInput = z.infer<typeof CreateWaterLedgerEntrySchema>;

export const CreateWaterLedgerCorrectionSchema = z
  .object({
    volumeDelta: z.number().finite().refine((v) => v !== 0, "Adjustment volume cannot be zero"),
    volumeUnit: z.enum(["L", "KL"]).default("L"),
    costDeltaPaisa: z.number().int().nullable().optional(),
    costDeltaInr: z.number().finite().nullable().optional(),
    entryDate: isoDateStringSchema.optional(),
    reason: z.string().trim().min(5, "Correction reason must be at least 5 characters").max(400),
    supportingRef: z.string().trim().max(120).nullable().optional(),
    idempotencyKey: z.string().trim().min(4).max(128).nullable().optional(),
  })
  .strict();

export type CreateWaterLedgerCorrectionInput = z.infer<typeof CreateWaterLedgerCorrectionSchema>;

/**
 * Pure agreement check mirroring PostgreSQL CHECK constraint `water_ledger_volume_signed_rule_chk`:
 * - Ordinary entries must have non-CORRECTION category/type, no correctsEntryId, and volumeL > 0.
 * - CORRECTION entries must have CORRECTION category/type, non-null correctsEntryId, and non-zero signed volumeL.
 */
export function assertWaterLedgerConstraintAgreement(record: {
  category: string;
  transactionType: string;
  volumeL: number;
  correctsEntryId: string | null | undefined;
}): { valid: boolean; reason?: string } {
  const isCorrection =
    record.transactionType === "CORRECTION" || record.category === "CORRECTION";

  if (!Number.isFinite(record.volumeL)) {
    return { valid: false, reason: "volumeL must be finite." };
  }

  if (isCorrection) {
    if (record.transactionType !== "CORRECTION" || record.category !== "CORRECTION") {
      return {
        valid: false,
        reason: "CORRECTION entries must set both category and transactionType to CORRECTION.",
      };
    }
    if (!record.correctsEntryId) {
      return {
        valid: false,
        reason: "CORRECTION entries must reference an original correctsEntryId.",
      };
    }
    if (record.volumeL === 0) {
      return {
        valid: false,
        reason: "CORRECTION volumeL cannot be zero.",
      };
    }
    return { valid: true };
  }

  if (record.correctsEntryId) {
    return {
      valid: false,
      reason: "Ordinary non-correction entries cannot set correctsEntryId.",
    };
  }
  if (record.volumeL <= 0) {
    return {
      valid: false,
      reason: "Ordinary non-correction entries require volumeL > 0.",
    };
  }
  return { valid: true };
}

export interface NormalizedWaterLedgerPayload {
  organizationId: string | null;
  buildingId: string | null;
  waterAssetId: string | null;
  entryDate: string;
  category: WaterSourceCategory;
  transactionType: WaterTransactionType;
  usageCategory: WaterUsageCategory | null;
  volumeL: number;
  volumeUnit: WaterVolumeUnit;
  sourceLabel: string;
  costPaisa: number | null;
  tankerCapacityL: number | null;
  paymentStatus: WaterPaymentStatus | null;
  measurementMethod: WaterMeasurementMethod;
  meterRef: string | null;
  supplierRef: string | null;
  supportingRef: string | null;
  notes: string | null;
  provenanceClass: DataProvenanceClass;
  qualityState: WaterLedgerQualityState;
  idempotencyKey: string | null;
  fingerprintHash: string;
  warnings: string[];
}

export function validateAndNormalizeWaterLedgerInput(
  raw: unknown
): NormalizedWaterLedgerPayload {
  const parsed = CreateWaterLedgerEntrySchema.parse(raw);
  const volumeL = normalizeVolumeToLitres(parsed.volume, parsed.volumeUnit);
  if (volumeL <= 0) {
    throw new Error("Normalized water volume must be strictly greater than zero litres.");
  }
  const resolvedCostPaisa =
    parsed.costPaisa !== undefined
      ? parsed.costPaisa
      : parsed.costInr !== undefined && parsed.costInr !== null
      ? inrToPaisaInteger(parsed.costInr)
      : null;

  const warnings: string[] = [];
  if (
    parsed.category === "TANKER" &&
    parsed.tankerCapacityL != null &&
    volumeL > parsed.tankerCapacityL
  ) {
    warnings.push(
      `Delivered volume (${volumeL.toLocaleString("en-IN")} L) exceeds nominal tanker capacity (${parsed.tankerCapacityL.toLocaleString("en-IN")} L).`
    );
  }
  if (parsed.provenanceClass === "SIMULATED" || parsed.provenanceClass === "PREDICTED") {
    warnings.push(
      "Modeled/simulated entries are excluded from recorded physical inflow totals."
    );
  }

  const entryDateIso = new Date(parsed.entryDate).toISOString();
  const fingerprintHash = buildWaterLedgerFingerprint({
    organizationId: parsed.organizationId ?? null,
    buildingId: parsed.buildingId ?? null,
    waterAssetId: parsed.waterAssetId ?? null,
    entryDate: entryDateIso,
    category: parsed.category,
    transactionType: parsed.transactionType,
    volumeL,
    costPaisa: resolvedCostPaisa,
    sourceLabel: parsed.sourceLabel,
    supportingRef: parsed.supportingRef ?? null,
  });

  return {
    organizationId: parsed.organizationId ?? null,
    buildingId: parsed.buildingId ?? null,
    waterAssetId: parsed.waterAssetId ?? null,
    entryDate: entryDateIso,
    category: parsed.category,
    transactionType: parsed.transactionType,
    usageCategory: parsed.usageCategory ?? null,
    volumeL,
    volumeUnit: parsed.volumeUnit,
    sourceLabel: parsed.sourceLabel,
    costPaisa: resolvedCostPaisa,
    tankerCapacityL: parsed.tankerCapacityL ?? null,
    paymentStatus:
      parsed.paymentStatus ??
      (resolvedCostPaisa != null && resolvedCostPaisa > 0 ? "INVOICED" : "NOT_APPLICABLE"),
    measurementMethod: parsed.measurementMethod,
    meterRef: parsed.meterRef ?? null,
    supplierRef: parsed.supplierRef ?? null,
    supportingRef: parsed.supportingRef ?? null,
    notes: parsed.notes ?? null,
    provenanceClass: parsed.provenanceClass,
    qualityState: parsed.qualityState,
    idempotencyKey: parsed.idempotencyKey ?? null,
    fingerprintHash,
    warnings,
  };
}

export function isRecordedPhysicalQuality(entry: WaterLedgerEntryRecord): boolean {
  if (
    entry.qualityState === "DUPLICATE_EXCLUDED" ||
    entry.qualityState === "MISSING" ||
    entry.qualityState === "INVALID" ||
    entry.qualityState === "INSUFFICIENT_EVIDENCE"
  ) {
    return false;
  }
  // Never automatically include purely modeled simulation outputs in actual recorded totals
  if (entry.provenanceClass === "SIMULATED" || entry.provenanceClass === "PREDICTED") {
    return false;
  }
  return true;
}

export function redactSensitiveFinancialFields(
  entry: WaterLedgerEntryRecord,
  canViewFinancials: boolean
): WaterLedgerEntryRecord {
  if (canViewFinancials) {
    return { ...entry, isRedactedFinancials: false };
  }
  return {
    ...entry,
    costPaisa: null,
    supplierRef: entry.supplierRef ? "[REDACTED]" : null,
    supportingRef: entry.supportingRef ? "[REDACTED]" : null,
    paymentStatus: null,
    isRedactedFinancials: true,
  };
}

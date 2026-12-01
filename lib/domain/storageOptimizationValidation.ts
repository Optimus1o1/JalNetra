import { z } from "zod";
import { sha256Hex } from "./buildingAssessment";
import { validateDemandProfile } from "./demandMatcher";
import type { StorageScenarioRequestInput } from "./storageOptimizationTypes";

export const CatchmentSurfaceInputSchema = z.object({
  id: z.string().min(1).max(80),
  label: z.string().trim().min(1).max(160),
  scope: z.enum(["BUILDING", "ORGANIZATION_SHARED"]),
  buildingId: z.string().nullable(),
  roofAreaSqM: z.number().finite().positive("Catchment roof area must be greater than zero"),
  runoffCoefficient: z
    .number()
    .finite()
    .min(0.1, "Runoff coefficient must be >= 0.10")
    .max(1.0, "Runoff coefficient cannot exceed 1.00"),
  collectionEfficiency: z
    .number()
    .finite()
    .min(0.5, "Collection efficiency must be >= 0.50")
    .max(1.0, "Collection efficiency cannot exceed 1.00"),
  provenance: z.enum([
    "MEASURED",
    "USER_PROVIDED",
    "SIMULATED",
    "PREDICTED",
    "ASSUMED",
    "DEMONSTRATION",
    "RECORDED",
    "ESTIMATED",
    "MISSING DATA",
  ]),
});

const DemandProfileSchema = z
  .object({
    name: z.string().min(1).max(120),
    toiletFlushingPct: z.number().finite().min(0).max(100),
    landscapeIrrigationPct: z.number().finite().min(0).max(100),
    coolingHvacPct: z.number().finite().min(0).max(100),
    streetCleaningPct: z.number().finite().min(0).max(100),
    provenance: z.literal("ASSUMED").default("ASSUMED"),
  })
  .superRefine((profile, ctx) => {
    const check = validateDemandProfile(profile);
    if (!check.valid) {
      ctx.addIssue({
        code: "custom",
        message: check.reason || "Invalid demand profile percentages",
      });
    }
  });

export const StorageScenarioRequestSchema = z
  .object({
    rainfallMm: z.number().finite().nonnegative("Rainfall cannot be negative").max(5000).nullable().optional(),
    monthlyRainfallMm: z
      .array(z.number().finite().nonnegative("Monthly rainfall cannot be negative").max(3000))
      .length(12, "Monthly rainfall series must contain exactly 12 monthly values")
      .nullable()
      .optional(),
    periodDays: z.number().int().min(1).max(366).optional(),
    candidateCapacitiesL: z
      .array(z.number().finite().nonnegative("Candidate capacity cannot be negative").max(100_000_000))
      .max(10, "At most 10 explicit candidate storage capacities may be evaluated per request")
      .optional(),
    customCapacityL: z
      .number()
      .finite()
      .nonnegative("Custom storage capacity cannot be negative")
      .max(100_000_000)
      .nullable()
      .optional(),
    includeStandardMultipliers: z.boolean().optional(),
    hvacCoolingPermitted: z.boolean().optional(),
    demandProfile: DemandProfileSchema.optional(),
    recordedPeriodDemandL: z.number().finite().nonnegative().nullable().optional(),
    recordedCaptureL: z.number().finite().nonnegative().nullable().optional(),
    recordedReuseL: z.number().finite().nonnegative().nullable().optional(),
    enableRecharge: z.boolean().optional(),
    additionalCatchments: z.array(CatchmentSurfaceInputSchema).max(20).optional(),
    persist: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.rainfallMm != null && data.monthlyRainfallMm != null) {
      ctx.addIssue({
        code: "custom",
        message: "Supply either single-event rainfallMm or 12-month monthlyRainfallMm, not both.",
        path: ["rainfallMm"],
      });
    }
  });

export function validateStorageScenarioRequest(raw: unknown): StorageScenarioRequestInput {
  return StorageScenarioRequestSchema.parse(raw ?? {});
}

export function computeStorageOptimizationHash(payload: Record<string, unknown>): string {
  const canonical = JSON.stringify(payload, Object.keys(payload).sort());
  return sha256Hex(canonical).slice(0, 24);
}

import { z } from "zod";
import { sha256Hex } from "./buildingAssessment";
import { RATING_METHODOLOGY_REGISTRY, DEFAULT_METHODOLOGY_VERSION } from "./ratingMethodology";

const isoDateSchema = z
  .string()
  .min(8, "ISO date string is required")
  .refine((v) => !Number.isNaN(Date.parse(v)), "Invalid ISO date string");

export const EvaluatePerformanceRatingRequestSchema = z
  .object({
    reportingPeriodStart: isoDateSchema.optional(),
    reportingPeriodEnd: isoDateSchema.optional(),
    periodRainfallMm: z
      .number()
      .finite()
      .nonnegative("Period rainfall cannot be negative")
      .max(10_000)
      .nullable()
      .optional(),
    periodRainfallProvenance: z
      .enum([
        "MEASURED",
        "RECORDED",
        "USER_PROVIDED",
        "ESTIMATED",
        "PREDICTED",
        "SIMULATED",
        "ASSUMED",
        "DEMONSTRATION",
        "MISSING DATA",
      ])
      .optional(),
    periodRainfallSource: z.string().trim().max(180).nullable().optional(),
    openingStorageL: z.number().finite().nonnegative().nullable().optional(),
    observedClosingStorageL: z.number().finite().nonnegative().nullable().optional(),
    observedClosingStorageTimestamp: isoDateSchema.nullable().optional(),
    observedClosingStorageProvenance: z
      .enum([
        "MEASURED",
        "RECORDED",
        "USER_PROVIDED",
        "ESTIMATED",
        "PREDICTED",
        "SIMULATED",
        "ASSUMED",
        "DEMONSTRATION",
        "MISSING DATA",
      ])
      .optional(),
    hvacCoolingPermitted: z.boolean().optional(),
    methodologyVersion: z
      .string()
      .refine((v) => Boolean(RATING_METHODOLOGY_REGISTRY[v]), "Unknown methodology version")
      .default(DEFAULT_METHODOLOGY_VERSION),
    persist: z.boolean().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.reportingPeriodStart && data.reportingPeriodEnd) {
      if (Date.parse(data.reportingPeriodEnd) < Date.parse(data.reportingPeriodStart)) {
        ctx.addIssue({
          code: "custom",
          path: ["reportingPeriodEnd"],
          message: "reportingPeriodEnd must be on or after reportingPeriodStart.",
        });
      }
    }
  });

export type EvaluatePerformanceRatingRequest = z.infer<
  typeof EvaluatePerformanceRatingRequestSchema
>;

export function validateEvaluateRatingRequest(raw: unknown): EvaluatePerformanceRatingRequest {
  return EvaluatePerformanceRatingRequestSchema.parse(raw ?? {});
}

export function computeRatingInputHash(payload: Record<string, unknown>): string {
  const canonical = JSON.stringify(payload, Object.keys(payload).sort());
  return sha256Hex(canonical).slice(0, 32);
}

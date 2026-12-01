/**
 * JALNETRA Phase 18 — Shadow Evaluation Engine
 *
 * Runs non-blocking parallel comparison between deterministic reference
 * and certified surrogate inference for eligible in-domain scenarios.
 *
 * Fault Isolation Guarantee:
 * Surrogate failure or divergence NEVER disrupts or modifies the authoritative
 * primary deterministic result.
 *
 * Agency: CIPHER — Decode. Build. Evolve.
 */

import {
  runSurrogateInference,
  isWithinSurrogateDomain,
  type SurrogateFeatureInput,
  type SurrogateInferenceResult,
} from "./surrogateInference.ts";
import {
  surrogateTelemetry,
  type ShadowComparisonRecord,
} from "./surrogateTelemetry.ts";
import { shouldExecuteShadowEvaluation } from "./inferencePolicy.ts";

export interface ShadowEvaluationResult {
  executed: boolean;
  reason?: string;
  comparison?: ShadowComparisonRecord;
  surrogateResult?: SurrogateInferenceResult;
}

export const DISAGREEMENT_TOLERANCE_ML = 0.05; // 50,000 Liters MAE gate from Phase 17

/**
 * Executes a shadow comparison against a reference deterministic result.
 * Completely isolated from primary request lifecycle.
 */
export function evaluateShadowExecution(params: {
  input: SurrogateFeatureInput;
  deterministicAvoidedML: number;
  deterministicCapturedML: number;
  scenarioHash?: string;
}): ShadowEvaluationResult {
  const startTime = performance.now();

  try {
    // 1. Verify eligibility
    const domainCheck = isWithinSurrogateDomain(params.input);
    if (!shouldExecuteShadowEvaluation({ isWithinDomain: domainCheck.isWithin })) {
      return {
        executed: false,
        reason: domainCheck.isWithin
          ? "POLICY_NOT_SHADOW"
          : "DOMAIN_RESTRICTION",
      };
    }

    // 2. Execute candidate surrogate inference
    const surrogateRes = runSurrogateInference(params.input);

    if (surrogateRes.engine !== "SURROGATE") {
      // Surrogate did not produce a candidate prediction (e.g. artifact missing or fell back)
      surrogateTelemetry.recordShadowFailure();
      return {
        executed: false,
        reason: surrogateRes.domainViolations?.[0] || "SURROGATE_FALLBACK_TRIGGERED",
      };
    }

    // 3. Compute disagreement metrics
    const avoidedDiffML = Number(
      Math.abs(params.deterministicAvoidedML - surrogateRes.runoffAvoidedML).toFixed(4)
    );
    const capturedDiffML = Number(
      Math.abs(params.deterministicCapturedML - surrogateRes.capturedVolumeML).toFixed(4)
    );

    const baseAvoided = Math.max(0.001, params.deterministicAvoidedML);
    const relativeErrorPct = Number(
      Math.min(100.0, (avoidedDiffML / baseAvoided) * 100).toFixed(2)
    );

    const withinTolerance = avoidedDiffML <= DISAGREEMENT_TOLERANCE_ML;
    const latencyMs = Number((performance.now() - startTime).toFixed(3));

    const record: ShadowComparisonRecord = {
      timestamp: new Date().toISOString(),
      scenarioHash: params.scenarioHash,
      rainfallDepthMm: params.input.rainfallDepthMm,
      catchmentAreaSqM: params.input.catchmentAreaSqM,
      deterministicAvoidedML: params.deterministicAvoidedML,
      surrogateAvoidedML: surrogateRes.runoffAvoidedML,
      avoidedDiffML,
      deterministicCapturedML: params.deterministicCapturedML,
      surrogateCapturedML: surrogateRes.capturedVolumeML,
      capturedDiffML,
      relativeErrorPct,
      withinTolerance,
      physicalConstraintsSatisfied: surrogateRes.physicalConstraintsSatisfied,
      latencyMs,
    };

    // 4. Log to telemetry ring buffer
    surrogateTelemetry.recordShadowComparison(record);

    return {
      executed: true,
      comparison: record,
      surrogateResult: surrogateRes,
    };
  } catch (err: unknown) {
    // Zero-impact failure isolation
    const errMessage = err instanceof Error ? err.message : "Unknown error";
    console.warn("[Shadow Evaluator] Isolated shadow failure:", errMessage);
    surrogateTelemetry.recordShadowFailure();
    return {
      executed: false,
      reason: `SHADOW_EXCEPTION: ${errMessage}`,
    };
  }
}

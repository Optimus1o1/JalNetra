/**
 * JALNETRA Phase 18 — Lightweight Surrogate Telemetry & Observability Buffer
 *
 * Tracks live inference metrics, shadow comparisons, disagreement rates,
 * and fallback activations in a bounded in-memory ring buffer (zero external monitoring stack required).
 *
 * Agency: CIPHER — Decode. Build. Evolve.
 */

import type { FallbackReasonCode, InferenceRoutingPolicy } from "./inferencePolicy.ts";

export interface ShadowComparisonRecord {
  timestamp: string;
  scenarioHash?: string;
  rainfallDepthMm: number;
  catchmentAreaSqM: number;
  deterministicAvoidedML: number;
  surrogateAvoidedML: number;
  avoidedDiffML: number;
  deterministicCapturedML: number;
  surrogateCapturedML: number;
  capturedDiffML: number;
  relativeErrorPct: number;
  withinTolerance: boolean; // diff <= 0.05 ML
  physicalConstraintsSatisfied: boolean;
  latencyMs: number;
}

export interface SurrogateTelemetrySnapshot {
  policy: InferenceRoutingPolicy;
  emergencyDisabled: boolean;
  totalInferenceRequests: number;
  surrogateSuccessCount: number;
  fallbackCount: number;
  shadowComparisonCount: number;
  disagreementCount: number; // Comparisons exceeding 0.05 ML tolerance
  shadowFailureCount: number;
  runningAvoidedMAE: number;
  runningCapturedMAE: number;
  runningAvoidedBias: number;
  maxAvoidedDiffML: number;
  fallbackReasons: Record<string, number>;
  recentComparisonsCount: number;
  lastComparisonTimestamp?: string;
}

const MAX_RING_BUFFER_SIZE = 100;

class SurrogateTelemetryStore {
  private totalInferenceRequests = 0;
  private surrogateSuccessCount = 0;
  private fallbackCount = 0;
  private shadowComparisonCount = 0;
  private disagreementCount = 0;
  private shadowFailureCount = 0;

  private totalAvoidedAbsErrorSum = 0;
  private totalCapturedAbsErrorSum = 0;
  private totalAvoidedBiasSum = 0;
  private maxAvoidedDiffML = 0;

  private fallbackReasons: Record<string, number> = {
    DOMAIN_RESTRICTION: 0,
    ARTIFACT_UNAVAILABLE: 0,
    ARTIFACT_CHECKSUM_MISMATCH: 0,
    OUTPUT_VALIDATION_FAILURE: 0,
    POLICY_DISABLED: 0,
    INFERENCE_FAILURE: 0,
  };

  private ringBuffer: ShadowComparisonRecord[] = [];

  recordRequest(): void {
    this.totalInferenceRequests++;
  }

  recordSurrogateSuccess(): void {
    this.surrogateSuccessCount++;
  }

  recordFallback(reason: FallbackReasonCode): void {
    this.fallbackCount++;
    this.fallbackReasons[reason] = (this.fallbackReasons[reason] || 0) + 1;
  }

  recordShadowFailure(): void {
    this.shadowFailureCount++;
  }

  recordShadowComparison(record: ShadowComparisonRecord): void {
    this.shadowComparisonCount++;
    if (!record.withinTolerance) {
      this.disagreementCount++;
    }

    this.totalAvoidedAbsErrorSum += record.avoidedDiffML;
    this.totalCapturedAbsErrorSum += record.capturedDiffML;
    this.totalAvoidedBiasSum += record.surrogateAvoidedML - record.deterministicAvoidedML;

    if (record.avoidedDiffML > this.maxAvoidedDiffML) {
      this.maxAvoidedDiffML = record.avoidedDiffML;
    }

    // Add to bounded FIFO ring buffer
    this.ringBuffer.push(record);
    if (this.ringBuffer.length > MAX_RING_BUFFER_SIZE) {
      this.ringBuffer.shift(); // Remove oldest to preserve memory
    }
  }

  getSnapshot(activePolicy: InferenceRoutingPolicy, emergencyDisabled: boolean): SurrogateTelemetrySnapshot {
    const validCount = Math.max(1, this.shadowComparisonCount);
    return {
      policy: activePolicy,
      emergencyDisabled,
      totalInferenceRequests: this.totalInferenceRequests,
      surrogateSuccessCount: this.surrogateSuccessCount,
      fallbackCount: this.fallbackCount,
      shadowComparisonCount: this.shadowComparisonCount,
      disagreementCount: this.disagreementCount,
      shadowFailureCount: this.shadowFailureCount,
      runningAvoidedMAE: Number((this.totalAvoidedAbsErrorSum / validCount).toFixed(5)),
      runningCapturedMAE: Number((this.totalCapturedAbsErrorSum / validCount).toFixed(5)),
      runningAvoidedBias: Number((this.totalAvoidedBiasSum / validCount).toFixed(5)),
      maxAvoidedDiffML: Number(this.maxAvoidedDiffML.toFixed(5)),
      fallbackReasons: { ...this.fallbackReasons },
      recentComparisonsCount: this.ringBuffer.length,
      lastComparisonTimestamp: this.ringBuffer[this.ringBuffer.length - 1]?.timestamp,
    };
  }

  getRecentComparisons(limit = 20): ShadowComparisonRecord[] {
    return this.ringBuffer.slice(-Math.min(limit, MAX_RING_BUFFER_SIZE));
  }

  reset(): void {
    this.totalInferenceRequests = 0;
    this.surrogateSuccessCount = 0;
    this.fallbackCount = 0;
    this.shadowComparisonCount = 0;
    this.disagreementCount = 0;
    this.shadowFailureCount = 0;
    this.totalAvoidedAbsErrorSum = 0;
    this.totalCapturedAbsErrorSum = 0;
    this.totalAvoidedBiasSum = 0;
    this.maxAvoidedDiffML = 0;
    this.fallbackReasons = {
      DOMAIN_RESTRICTION: 0,
      ARTIFACT_UNAVAILABLE: 0,
      ARTIFACT_CHECKSUM_MISMATCH: 0,
      OUTPUT_VALIDATION_FAILURE: 0,
      POLICY_DISABLED: 0,
      INFERENCE_FAILURE: 0,
    };
    this.ringBuffer = [];
  }
}

export const surrogateTelemetry = new SurrogateTelemetryStore();

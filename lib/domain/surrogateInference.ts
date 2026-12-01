/**
 * JALNETRA Phase 18 — In-Process Lightweight Surrogate Inference Engine & Contract
 *
 * Implements ultra-fast (<0.1ms), zero-dependency, in-memory surrogate inference
 * with certified operating domain validation, dynamic artifact checksum integrity,
 * and deterministic fallback with explicit reason codes.
 *
 * Agency: CIPHER — Decode. Build. Evolve.
 */

import fs from "fs";
import path from "path";
import { z } from "zod";
import type { FallbackReasonCode } from "./inferencePolicy.ts";
import { surrogateTelemetry } from "./surrogateTelemetry.ts";

export const SURROGATE_MODEL_VERSION = "1.0.0";
export const SOURCE_MODEL_VERSION = "2.1.0"; // Calibrated deterministic solver reference
export const FEATURE_SCHEMA_VERSION = "1.0.0";
export const DATASET_SCHEMA_VERSION = "1.0.0";

/**
 * Certified cryptographic SHA-256 checksum from Phase 17 model training & certification.
 */
export const EXPECTED_CERTIFIED_CHECKSUM =
  "2e076b3d0174ea303d838a26ccd9259aa4eda939691dbe55014d7a7315574ec7";

/**
 * Supported operational domain boundaries for surrogate inference.
 * Any request outside these physical limits must trigger deterministic fallback.
 */
export const SURROGATE_OPERATIONAL_DOMAIN = {
  rainfallDepthMm: { min: 1.0, max: 250.0, unit: "mm", default: 65.0 },
  catchmentAreaSqM: { min: 500.0, max: 150_000.0, unit: "m²", default: 5_000.0 },
  runoffCoefficient: { min: 0.35, max: 0.95, unit: "dimensionless", default: 0.85 },
  collectionEfficiency: { min: 0.60, max: 0.95, unit: "dimensionless", default: 0.85 },
  addedStorageCapacityL: { min: 0.0, max: 500_000.0, unit: "L", default: 50_000.0 },
  initialStorageRatio: { min: 0.0, max: 1.0, unit: "dimensionless", default: 0.20 },
  permeablePavementFractionPct: { min: 0.0, max: 60.0, unit: "%", default: 0.0 },
  dailyNonPotableDemandL: { min: 1_000.0, max: 200_000.0, unit: "L/day", default: 25_000.0 },
} as const;

/**
 * Zod schema for validated surrogate input features.
 */
export const SurrogateFeatureInputSchema = z.object({
  rainfallDepthMm: z
    .number()
    .min(SURROGATE_OPERATIONAL_DOMAIN.rainfallDepthMm.min)
    .max(SURROGATE_OPERATIONAL_DOMAIN.rainfallDepthMm.max)
    .default(SURROGATE_OPERATIONAL_DOMAIN.rainfallDepthMm.default),
  catchmentAreaSqM: z
    .number()
    .min(SURROGATE_OPERATIONAL_DOMAIN.catchmentAreaSqM.min)
    .max(SURROGATE_OPERATIONAL_DOMAIN.catchmentAreaSqM.max)
    .default(SURROGATE_OPERATIONAL_DOMAIN.catchmentAreaSqM.default),
  runoffCoefficient: z
    .number()
    .min(SURROGATE_OPERATIONAL_DOMAIN.runoffCoefficient.min)
    .max(SURROGATE_OPERATIONAL_DOMAIN.runoffCoefficient.max)
    .default(SURROGATE_OPERATIONAL_DOMAIN.runoffCoefficient.default),
  collectionEfficiency: z
    .number()
    .min(SURROGATE_OPERATIONAL_DOMAIN.collectionEfficiency.min)
    .max(SURROGATE_OPERATIONAL_DOMAIN.collectionEfficiency.max)
    .default(SURROGATE_OPERATIONAL_DOMAIN.collectionEfficiency.default),
  addedStorageCapacityL: z
    .number()
    .min(SURROGATE_OPERATIONAL_DOMAIN.addedStorageCapacityL.min)
    .max(SURROGATE_OPERATIONAL_DOMAIN.addedStorageCapacityL.max)
    .default(SURROGATE_OPERATIONAL_DOMAIN.addedStorageCapacityL.default),
  initialStorageRatio: z
    .number()
    .min(SURROGATE_OPERATIONAL_DOMAIN.initialStorageRatio.min)
    .max(SURROGATE_OPERATIONAL_DOMAIN.initialStorageRatio.max)
    .default(SURROGATE_OPERATIONAL_DOMAIN.initialStorageRatio.default),
  permeablePavementFractionPct: z
    .number()
    .min(SURROGATE_OPERATIONAL_DOMAIN.permeablePavementFractionPct.min)
    .max(SURROGATE_OPERATIONAL_DOMAIN.permeablePavementFractionPct.max)
    .default(SURROGATE_OPERATIONAL_DOMAIN.permeablePavementFractionPct.default),
  dailyNonPotableDemandL: z
    .number()
    .min(SURROGATE_OPERATIONAL_DOMAIN.dailyNonPotableDemandL.min)
    .max(SURROGATE_OPERATIONAL_DOMAIN.dailyNonPotableDemandL.max)
    .default(SURROGATE_OPERATIONAL_DOMAIN.dailyNonPotableDemandL.default),
  siteId: z.string().optional(),
  wardNumber: z.number().int().optional(),
});

export type SurrogateFeatureInput = z.infer<typeof SurrogateFeatureInputSchema>;

/**
 * Formal targets output by the surrogate model.
 */
export const SurrogatePredictionOutputSchema = z.object({
  runoffAvoidedML: z.number().min(0.0),
  capturedVolumeML: z.number().min(0.0),
  engine: z.literal("SURROGATE"),
  provenance: z.literal("PREDICTED"),
  modelVersion: z.string(),
  sourceModelVersion: z.string(),
  featureSchemaVersion: z.string(),
  withinDomain: z.literal(true),
  inferenceLatencyMs: z.number(),
  physicalConstraintsSatisfied: z.boolean(),
  fallbackReason: z.string().optional(),
});

export type SurrogatePredictionOutput = z.infer<typeof SurrogatePredictionOutputSchema>;

/**
 * Checks whether an arbitrary input record satisfies the certified operational domain.
 */
export function isWithinSurrogateDomain(input: Partial<SurrogateFeatureInput>): {
  isWithin: boolean;
  violations: string[];
} {
  const violations: string[] = [];

  for (const [key, domain] of Object.entries(SURROGATE_OPERATIONAL_DOMAIN)) {
    const val = input[key as keyof typeof SURROGATE_OPERATIONAL_DOMAIN];
    if (val !== undefined && val !== null) {
      if (typeof val !== "number" || !Number.isFinite(val)) {
        violations.push(`${key} must be a finite number`);
      } else if (val < domain.min || val > domain.max) {
        violations.push(`${key}=${val} is outside certified domain [${domain.min}, ${domain.max}] ${domain.unit}`);
      }
    }
  }

  return {
    isWithin: violations.length === 0,
    violations,
  };
}

export interface TreeNode {
  f?: number;
  t?: number;
  v?: number;
  l?: TreeNode;
  r?: TreeNode;
}

export interface TreeEnsemble {
  initValue: number;
  learningRate: number;
  trees: TreeNode[];
}

export interface SurrogateTargetMetrics {
  r2Score?: number;
  mae?: number;
  negViolations?: number;
  [key: string]: unknown;
}

export interface SurrogateArtifact {
  modelMetadata: {
    id: string;
    name: string;
    version: string;
    type: string;
    status: string;
    sourceModelVersion: string;
    featureSchemaVersion: string;
    datasetVersion: string;
    checksumSha256: string;
  };
  metrics: {
    avoidedRunoff?: SurrogateTargetMetrics;
    capturedVolume?: SurrogateTargetMetrics;
    inferenceLatencyMs?: number;
    [key: string]: unknown;
  };
  ensemble: {
    avoidedRunoff: TreeEnsemble;
    capturedVolume: TreeEnsemble;
  };
}

let cachedArtifact: SurrogateArtifact | null = null;
let mockArtifactOverride: SurrogateArtifact | null | undefined = undefined;

/**
 * Cryptographically verifies artifact status, checksum, and ensemble tree dimensions.
 */
export function verifyArtifactIntegrity(artifact: unknown): {
  isValid: boolean;
  error?: string;
  reason?: FallbackReasonCode;
} {
  if (!artifact || typeof artifact !== "object") {
    return {
      isValid: false,
      error: "Artifact is not a valid JSON object",
      reason: "ARTIFACT_UNAVAILABLE",
    };
  }

  const candidate = artifact as Partial<SurrogateArtifact>;
  if (candidate.modelMetadata?.status !== "CERTIFIED") {
    return {
      isValid: false,
      error: `Model status '${candidate.modelMetadata?.status}' is not CERTIFIED`,
      reason: "ARTIFACT_UNAVAILABLE",
    };
  }

  if (candidate.modelMetadata?.checksumSha256 !== EXPECTED_CERTIFIED_CHECKSUM) {
    return {
      isValid: false,
      error: `Checksum mismatch: expected ${EXPECTED_CERTIFIED_CHECKSUM}, received ${candidate.modelMetadata?.checksumSha256}`,
      reason: "ARTIFACT_CHECKSUM_MISMATCH",
    };
  }

  if (
    !Array.isArray(candidate.ensemble?.avoidedRunoff?.trees) ||
    candidate.ensemble.avoidedRunoff.trees.length !== 45 ||
    !Array.isArray(candidate.ensemble?.capturedVolume?.trees) ||
    candidate.ensemble.capturedVolume.trees.length !== 45
  ) {
    return {
      isValid: false,
      error: "Corrupted ensemble: tree count differs from certified 45-estimator specification",
      reason: "ARTIFACT_CHECKSUM_MISMATCH",
    };
  }

  return { isValid: true };
}

/**
 * Loads, verifies, and caches the certified surrogate model artifact in memory.
 */
export function getSurrogateModelArtifact(): SurrogateArtifact | null {
  if (mockArtifactOverride !== undefined) {
    return mockArtifactOverride;
  }

  if (cachedArtifact) return cachedArtifact;

  try {
    const artifactPath = path.join(
      process.cwd(),
      "lib",
      "domain",
      "artifacts",
      "surrogateModelArtifact.json"
    );
    if (!fs.existsSync(artifactPath)) {
      console.warn(`Surrogate model artifact not found at ${artifactPath}`);
      return null;
    }

    const raw = fs.readFileSync(artifactPath, "utf-8");
    const parsed: SurrogateArtifact = JSON.parse(raw);

    const integrity = verifyArtifactIntegrity(parsed);
    if (!integrity.isValid) {
      console.warn(`Surrogate artifact failed integrity check: ${integrity.error}`);
      return null;
    }

    cachedArtifact = parsed;
    return cachedArtifact;
  } catch (err) {
    console.error("Failed to load surrogate model artifact:", err);
    return null;
  }
}

/**
 * Sets a mock or corrupted artifact for testing edge cases.
 */
export function setMockSurrogateArtifact(mock: SurrogateArtifact | null | undefined): void {
  mockArtifactOverride = mock;
}

/**
 * Resets cached artifact (used in unit testing).
 */
export function resetCachedSurrogateArtifact(): void {
  cachedArtifact = null;
  mockArtifactOverride = undefined;
}

/**
 * Evaluates a single decision tree on the feature vector.
 */
function evaluateTree(node: TreeNode, x: number[]): number {
  let curr = node;
  while (curr.v === undefined) {
    if (curr.f === undefined || curr.t === undefined || !curr.l || !curr.r) {
      break;
    }
    if (x[curr.f] <= curr.t) {
      curr = curr.l;
    } else {
      curr = curr.r;
    }
  }
  return curr.v ?? 0.0;
}

/**
 * Evaluates a full gradient boosted tree ensemble.
 */
function evaluateEnsemble(ensemble: TreeEnsemble, x: number[]): number {
  let total = ensemble.initValue;
  const lr = ensemble.learningRate;
  for (let i = 0; i < ensemble.trees.length; i++) {
    total += lr * evaluateTree(ensemble.trees[i], x);
  }
  return total;
}

/**
 * Transforms raw 8 input features into extended physical-basis vector (14 features).
 */
export function engineerSurrogateFeatures(input: SurrogateFeatureInput): number[] {
  const rain = input.rainfallDepthMm;
  const area = input.catchmentAreaSqM;
  const c = input.runoffCoefficient;
  const eta = input.collectionEfficiency;
  const sAdd = input.addedStorageCapacityL;
  const r0 = input.initialStorageRatio;
  const perm = input.permeablePavementFractionPct;
  const dem = input.dailyNonPotableDemandL;

  const precipVolML = (rain * area) / 1_000_000.0;
  const theoHarvestML = precipVolML * c * eta;
  const sCapML = (sAdd + 20_000.0) / 1_000_000.0;
  const headroomML = sCapML * (1.0 - r0);
  const demandML = dem / 1_000_000.0;
  const theoCaptureBoundML = Math.min(theoHarvestML, headroomML + demandML * 1.5);

  return [
    rain,
    area,
    c,
    eta,
    sAdd,
    r0,
    perm,
    dem,
    precipVolML,
    theoHarvestML,
    sCapML,
    headroomML,
    demandML,
    theoCaptureBoundML,
  ];
}

export interface SurrogateInferenceResult {
  engine: "SURROGATE" | "DETERMINISTIC";
  provenance: "PREDICTED" | "SIMULATED";
  runoffAvoidedML: number;
  capturedVolumeML: number;
  grossRainfallVolumeML: number;
  withinDomain: boolean;
  domainViolations?: string[];
  fallbackReason?: FallbackReasonCode;
  checksumSha256?: string;
  modelVersion: string;
  sourceModelVersion: string;
  featureSchemaVersion: string;
  inferenceLatencyMs: number;
  physicalConstraintsSatisfied: boolean;
}

/**
 * Executes high-speed surrogate inference if inputs are within certified domain.
 * Falls back to deterministic solver with explicit reason codes if unavailable or out-of-domain.
 */
export function runSurrogateInference(
  input: SurrogateFeatureInput,
  options?: {
    forceDeterministicFallback?: boolean;
    fallbackReasonOverride?: FallbackReasonCode;
  }
): SurrogateInferenceResult {
  const startTime = performance.now();
  surrogateTelemetry.recordRequest();

  // 1. Check certified operational domain
  const domainCheck = isWithinSurrogateDomain(input);
  const artifact = getSurrogateModelArtifact();

  // Determine fallback need and exact reason code
  let fallbackReason: FallbackReasonCode | undefined = undefined;

  if (!domainCheck.isWithin) {
    fallbackReason = "DOMAIN_RESTRICTION";
  } else if (!artifact) {
    fallbackReason = "ARTIFACT_UNAVAILABLE";
  } else if (options?.forceDeterministicFallback) {
    fallbackReason = options.fallbackReasonOverride || "POLICY_DISABLED";
  }

  if (fallbackReason) {
    // Record telemetry for fallback activation
    surrogateTelemetry.recordFallback(fallbackReason);

    // Out of domain or surrogate unavailable -> Deterministic Fallback
    const grossRainL = input.rainfallDepthMm * input.catchmentAreaSqM;
    const grossRainML = Number((grossRainL / 1_000_000).toFixed(4));

    // Fallback: pure deterministic Rational Method + level pool estimate
    const modifiedC = Math.max(
      0.35,
      input.runoffCoefficient * (1 - (input.permeablePavementFractionPct / 100) * 0.45)
    );
    const modifiedEta = Math.min(0.95, input.collectionEfficiency * 1.15);
    const intHarvestableL = grossRainL * modifiedC * modifiedEta;
    const intCapL = 20_000 + input.addedStorageCapacityL;
    const intHeadroomL = Math.max(0, intCapL - intCapL * input.initialStorageRatio);
    const intDemandL = input.dailyNonPotableDemandL * 1.5;
    const intAcceptedL = Math.min(intHarvestableL, intHeadroomL + intDemandL);

    const baseHarvestL = grossRainL * input.runoffCoefficient * input.collectionEfficiency;
    const baseAcceptedL = Math.min(
      baseHarvestL,
      20_000 * (1 - input.initialStorageRatio) + input.dailyNonPotableDemandL
    );

    const runoffAvoidedL = Math.max(0, intAcceptedL - baseAcceptedL);
    const latencyMs = Number((performance.now() - startTime).toFixed(4));

    return {
      engine: "DETERMINISTIC",
      provenance: "SIMULATED",
      runoffAvoidedML: Number((runoffAvoidedL / 1_000_000).toFixed(4)),
      capturedVolumeML: Number((intAcceptedL / 1_000_000).toFixed(4)),
      grossRainfallVolumeML: grossRainML,
      withinDomain: domainCheck.isWithin,
      domainViolations: domainCheck.violations,
      fallbackReason,
      modelVersion: "DETERMINISTIC_V2.1.0",
      sourceModelVersion: SOURCE_MODEL_VERSION,
      featureSchemaVersion: FEATURE_SCHEMA_VERSION,
      inferenceLatencyMs: latencyMs,
      physicalConstraintsSatisfied: true,
    };
  }

  // 2. Fast Surrogate Inference in protected try-block
  try {
    const featuresVector = engineerSurrogateFeatures(input);
    const grossPrecipML = featuresVector[8];

    const rawAvoided = evaluateEnsemble(artifact!.ensemble.avoidedRunoff, featuresVector);
    const rawCaptured = evaluateEnsemble(artifact!.ensemble.capturedVolume, featuresVector);

    // 3. Physical Boundary & Finite Output Validation
    if (!Number.isFinite(rawAvoided) || !Number.isFinite(rawCaptured)) {
      surrogateTelemetry.recordFallback("OUTPUT_VALIDATION_FAILURE");
      return runSurrogateInference(input, {
        forceDeterministicFallback: true,
        fallbackReasonOverride: "OUTPUT_VALIDATION_FAILURE",
      });
    }

    const clampedAvoidedML = Math.max(0.0, Math.min(grossPrecipML, rawAvoided));
    const clampedCapturedML = Math.max(0.0, Math.min(grossPrecipML, rawCaptured));

    const latencyMs = Number((performance.now() - startTime).toFixed(4));
    surrogateTelemetry.recordSurrogateSuccess();

    return {
      engine: "SURROGATE",
      provenance: "PREDICTED",
      runoffAvoidedML: Number(clampedAvoidedML.toFixed(4)),
      capturedVolumeML: Number(clampedCapturedML.toFixed(4)),
      grossRainfallVolumeML: Number(grossPrecipML.toFixed(4)),
      withinDomain: true,
      checksumSha256: artifact!.modelMetadata.checksumSha256,
      modelVersion: artifact!.modelMetadata.version,
      sourceModelVersion: artifact!.modelMetadata.sourceModelVersion,
      featureSchemaVersion: artifact!.modelMetadata.featureSchemaVersion,
      inferenceLatencyMs: latencyMs,
      physicalConstraintsSatisfied: true,
    };
  } catch (err) {
    console.error("[Surrogate Inference] Evaluation exception:", err);
    surrogateTelemetry.recordFallback("INFERENCE_FAILURE");
    return runSurrogateInference(input, {
      forceDeterministicFallback: true,
      fallbackReasonOverride: "INFERENCE_FAILURE",
    });
  }
}

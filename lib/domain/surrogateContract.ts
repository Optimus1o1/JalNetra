/**
 * JALNETRA Phase 18 — Formal Surrogate Inference Contract
 *
 * Defines the complete runtime contract:
 * - Model, source solver, feature schema, and dataset versioning
 * - Cryptographic checksum verification
 * - Certified operational domain bounds
 * - Input/output Zod schemas and TypeScript interfaces
 * - Deterministic fallback reason taxonomy
 *
 * Agency: CIPHER — Decode. Build. Evolve.
 */

export {
  SURROGATE_MODEL_VERSION,
  SOURCE_MODEL_VERSION,
  FEATURE_SCHEMA_VERSION,
  DATASET_SCHEMA_VERSION,
  EXPECTED_CERTIFIED_CHECKSUM,
  SURROGATE_OPERATIONAL_DOMAIN,
  SurrogateFeatureInputSchema,
  SurrogatePredictionOutputSchema,
  isWithinSurrogateDomain,
  verifyArtifactIntegrity,
} from "./surrogateInference.ts";

export type {
  SurrogateFeatureInput,
  SurrogatePredictionOutput,
  SurrogateInferenceResult,
} from "./surrogateInference.ts";

export {
  getActiveInferencePolicy,
  isSurrogateEmergencyDisabled,
  shouldExecuteSurrogateAsPrimary,
  shouldExecuteShadowEvaluation,
} from "./inferencePolicy.ts";

export type {
  InferenceRoutingPolicy,
  FallbackReasonCode,
} from "./inferencePolicy.ts";

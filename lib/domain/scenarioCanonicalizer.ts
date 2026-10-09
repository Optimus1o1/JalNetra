/**
 * Re-exports from scenarioCache.ts for backward compatibility and clean canonicalization access.
 */
export {
  SCENARIO_CALCULATION_VERSION,
  SCENARIO_MODEL_VERSION,
  computeSiteFingerprint,
  canonicalizeScenarioInputs,
  serializeCanonicalScenario,
  computeCanonicalScenarioHash,
  generateScenarioHash,
} from "./scenarioCache";

export type {
  RawScenarioInput,
  CanonicalScenarioInputs,
} from "./scenarioCache";

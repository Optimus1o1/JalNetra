/**
 * JALNETRA Phase 18 — Production Model-Selection Policy Manager
 *
 * Manages the deployment lifecycle and execution policy for JALNETRA's surrogate model:
 * - DETERMINISTIC_ONLY: Conservative default; pure Rational Method + mass balance.
 * - SHADOW: Deterministic produces primary output; surrogate runs in parallel, logging divergence.
 * - SURROGATE_OPT_IN: Surrogate is selected only when explicitly requested (body.useSurrogate).
 * - SURROGATE_PRIMARY: Surrogate is the primary evaluation engine for certified in-domain requests.
 *
 * Supports instant zero-redeploy emergency rollback via DISABLE_SURROGATE=true.
 *
 * Agency: CIPHER — Decode. Build. Evolve.
 */

export type InferenceRoutingPolicy =
  | "DETERMINISTIC_ONLY"
  | "SHADOW"
  | "SURROGATE_OPT_IN"
  | "SURROGATE_PRIMARY";

export type FallbackReasonCode =
  | "DOMAIN_RESTRICTION"
  | "ARTIFACT_UNAVAILABLE"
  | "ARTIFACT_CHECKSUM_MISMATCH"
  | "OUTPUT_VALIDATION_FAILURE"
  | "POLICY_DISABLED"
  | "INFERENCE_FAILURE";

let runtimePolicyOverride: InferenceRoutingPolicy | null = null;
let runtimeKillSwitchOverride: boolean | null = null;

/**
 * Determines the active inference policy from environment variables or runtime overrides.
 */
export function getActiveInferencePolicy(): InferenceRoutingPolicy {
  // 1. Emergency kill switch check
  if (isSurrogateEmergencyDisabled()) {
    return "DETERMINISTIC_ONLY";
  }

  // 2. Runtime override (e.g. for testing or administrative staging)
  if (runtimePolicyOverride) {
    return runtimePolicyOverride;
  }

  // 3. Environment variable configuration
  const envPolicy = process.env.SURROGATE_ROUTING_POLICY?.trim().toUpperCase();
  if (
    envPolicy === "DETERMINISTIC_ONLY" ||
    envPolicy === "SHADOW" ||
    envPolicy === "SURROGATE_OPT_IN" ||
    envPolicy === "SURROGATE_PRIMARY"
  ) {
    return envPolicy as InferenceRoutingPolicy;
  }

  // 4. Safe default: SURROGATE_OPT_IN (surrogate runs only when explicitly requested)
  return "SURROGATE_OPT_IN";
}

/**
 * Checks whether surrogate inference is disabled via emergency kill-switch.
 */
export function isSurrogateEmergencyDisabled(): boolean {
  if (runtimeKillSwitchOverride !== null) {
    return runtimeKillSwitchOverride;
  }
  const envDisable = process.env.DISABLE_SURROGATE?.trim().toLowerCase();
  return envDisable === "true" || envDisable === "1";
}

/**
 * Sets a runtime policy override (useful for test harnesses and controlled staging).
 */
export function setRuntimePolicyOverride(policy: InferenceRoutingPolicy | null): void {
  runtimePolicyOverride = policy;
}

/**
 * Sets an emergency kill-switch override.
 */
export function setRuntimeKillSwitchOverride(disabled: boolean | null): void {
  runtimeKillSwitchOverride = disabled;
}

/**
 * Resets all runtime overrides back to environment defaults.
 */
export function resetRuntimePolicyOverrides(): void {
  runtimePolicyOverride = null;
  runtimeKillSwitchOverride = null;
}

/**
 * Evaluates whether a given request should execute the surrogate as its primary engine.
 */
export function shouldExecuteSurrogateAsPrimary(options: {
  isOptInRequested?: boolean;
  isWithinDomain: boolean;
}): {
  executePrimary: boolean;
  policy: InferenceRoutingPolicy;
  fallbackReason?: FallbackReasonCode;
} {
  const policy = getActiveInferencePolicy();

  if (isSurrogateEmergencyDisabled() || policy === "DETERMINISTIC_ONLY") {
    return {
      executePrimary: false,
      policy,
      fallbackReason: "POLICY_DISABLED",
    };
  }

  if (policy === "SHADOW") {
    // In shadow mode, deterministic is ALWAYS primary; surrogate runs in background/shadow only.
    return {
      executePrimary: false,
      policy,
    };
  }

  if (policy === "SURROGATE_OPT_IN") {
    if (!options.isOptInRequested) {
      return {
        executePrimary: false,
        policy,
      };
    }
    if (!options.isWithinDomain) {
      return {
        executePrimary: false,
        policy,
        fallbackReason: "DOMAIN_RESTRICTION",
      };
    }
    return {
      executePrimary: true,
      policy,
    };
  }

  if (policy === "SURROGATE_PRIMARY") {
    if (!options.isWithinDomain) {
      return {
        executePrimary: false,
        policy,
        fallbackReason: "DOMAIN_RESTRICTION",
      };
    }
    return {
      executePrimary: true,
      policy,
    };
  }

  return {
    executePrimary: false,
    policy,
  };
}

/**
 * Evaluates whether a given request is eligible for shadow evaluation.
 */
export function shouldExecuteShadowEvaluation(options: {
  isWithinDomain: boolean;
}): boolean {
  if (isSurrogateEmergencyDisabled()) return false;
  const policy = getActiveInferencePolicy();
  return policy === "SHADOW" && options.isWithinDomain;
}

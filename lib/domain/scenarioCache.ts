import crypto from "crypto";
import type { CatchmentSite, InterventionScenarioComparison } from "./types";

export const SCENARIO_CALCULATION_VERSION = "2.1.0";
export const SCENARIO_MODEL_VERSION = "1.4.0";

export interface RawScenarioInput {
  wardNumber?: number | string | null;
  rainfallEventMm?: number | string | null;
  addedStorageCapacityL?: number | string | null;
  permeablePavementFractionPct?: number | string | null;
  activeRechargeWells?: boolean | string | number | null;
  captureEfficiencyBoostPct?: number | string | null;
  siteId?: string | null;
  interventionId?: string | null;
  site?: Partial<CatchmentSite> | null;
}

export interface CanonicalScenarioInputs {
  activeRechargeWells: boolean;
  addedStorageCapacityL: number;
  calculationVersion: string;
  captureEfficiencyBoostPct: number;
  interventionId: string;
  modelVersion: string;
  permeablePavementFractionPct: number;
  rainfallEventMm: number;
  siteFingerprint: string;
  siteId: string;
  wardNumber: number;
}

/**
 * Computes a deterministic cryptographic fingerprint of a catchment site's physical parameters.
 * If the physical roof area, runoff coefficient, or initial storage changes in PostgreSQL,
 * this fingerprint changes, ensuring zero stale calculation reuse.
 */
export function computeSiteFingerprint(site?: Partial<CatchmentSite> | null): string {
  if (!site) return "default";

  const parts = [
    `roof:${Math.round(site.roofAreaSqM ?? 0)}`,
    `open:${Math.round(site.openGroundAreaSqM ?? 0)}`,
    `c:${Number(site.runoffCoefficient ?? 0.85).toFixed(3)}`,
    `eta:${Number(site.collectionEfficiency ?? 0.85).toFixed(3)}`,
    `cap:${Math.round(site.existingTankCapacityL ?? 0)}`,
    `s0:${Math.round(site.currentTankStorageL ?? 0)}`,
    `dem:${Math.round(site.dailyNonPotableDemandL ?? 0)}`,
    `inf:${Number(site.soilInfiltrationRateMmHr ?? 12).toFixed(1)}`,
    `gw:${Number(site.depthToWaterTableM ?? 4.5).toFixed(2)}`,
  ];

  return crypto.createHash("sha256").update(parts.join("|")).digest("hex").substring(0, 12);
}

/**
 * Normalizes, canonicalizes, and fills explicit defaults for scenario simulation inputs.
 * Guarantees:
 * 1. Reordered keys yield the identical canonical structure.
 * 2. Equivalent numeric representations (70 vs 70.0 vs "70") yield identical numbers.
 * 3. Omitted optional fields acquire their explicit design defaults.
 * 4. Site physical baseline attributes are fingerprinted into the canonical contract.
 */
export function canonicalizeScenarioInputs(
  rawInput: RawScenarioInput,
  options?: {
    calculationVersion?: string;
    modelVersion?: string;
    site?: Partial<CatchmentSite> | null;
  }
): CanonicalScenarioInputs {
  // Ward Number: integer, bounded 1-144, default 66
  const parsedWard =
    rawInput.wardNumber !== undefined && rawInput.wardNumber !== null
      ? parseInt(String(rawInput.wardNumber), 10)
      : 66;
  const wardNumber = Number.isFinite(parsedWard) ? Math.min(144, Math.max(1, parsedWard)) : 66;

  // Rainfall: float, rounded to 1 decimal place, default 65.0
  const parsedRain =
    rawInput.rainfallEventMm !== undefined && rawInput.rainfallEventMm !== null
      ? parseFloat(String(rawInput.rainfallEventMm))
      : 65.0;
  const rainfallEventMm = Number.isFinite(parsedRain) ? Number(Math.max(0, parsedRain).toFixed(1)) : 65.0;

  // Added Storage: integer Litres, rounded, default 80,000
  const parsedStorage =
    rawInput.addedStorageCapacityL !== undefined && rawInput.addedStorageCapacityL !== null
      ? parseFloat(String(rawInput.addedStorageCapacityL))
      : 80_000;
  const addedStorageCapacityL = Number.isFinite(parsedStorage)
    ? Math.round(Math.max(0, parsedStorage))
    : 80_000;

  // Permeable Pavement Fraction: float %, rounded to 1 decimal place, default 25.0
  const parsedPavement =
    rawInput.permeablePavementFractionPct !== undefined && rawInput.permeablePavementFractionPct !== null
      ? parseFloat(String(rawInput.permeablePavementFractionPct))
      : 25.0;
  const permeablePavementFractionPct = Number.isFinite(parsedPavement)
    ? Number(Math.min(100, Math.max(0, parsedPavement)).toFixed(1))
    : 25.0;

  // Active Recharge Wells: boolean, default true
  let activeRechargeWells = true;
  if (rawInput.activeRechargeWells !== undefined && rawInput.activeRechargeWells !== null) {
    activeRechargeWells =
      rawInput.activeRechargeWells === true ||
      rawInput.activeRechargeWells === "true" ||
      rawInput.activeRechargeWells === 1 ||
      rawInput.activeRechargeWells === "1";
  }

  // Capture Efficiency Boost: float %, rounded to 1 decimal place, default 15.0
  const parsedBoost =
    rawInput.captureEfficiencyBoostPct !== undefined && rawInput.captureEfficiencyBoostPct !== null
      ? parseFloat(String(rawInput.captureEfficiencyBoostPct))
      : 15.0;
  const captureEfficiencyBoostPct = Number.isFinite(parsedBoost)
    ? Number(Math.min(50, Math.max(0, parsedBoost)).toFixed(1))
    : 15.0;

  // Identifiers: trimmed strings
  const siteId = rawInput.siteId ? String(rawInput.siteId).trim() : "";
  const interventionId = rawInput.interventionId ? String(rawInput.interventionId).trim() : "";

  // Site fingerprint
  const siteObject = options?.site || rawInput.site;
  const siteFingerprint = computeSiteFingerprint(siteObject);

  const calculationVersion = options?.calculationVersion || SCENARIO_CALCULATION_VERSION;
  const modelVersion = options?.modelVersion || SCENARIO_MODEL_VERSION;

  return {
    activeRechargeWells,
    addedStorageCapacityL,
    calculationVersion,
    captureEfficiencyBoostPct,
    interventionId,
    modelVersion,
    permeablePavementFractionPct,
    rainfallEventMm,
    siteFingerprint,
    siteId,
    wardNumber,
  };
}

/**
 * Serializes canonical scenario inputs to a deterministic JSON string with keys strictly sorted.
 */
export function serializeCanonicalScenario(canonical: CanonicalScenarioInputs): string {
  const sortedKeys = Object.keys(canonical).sort() as Array<keyof CanonicalScenarioInputs>;
  const orderedObj: Record<string, unknown> = {};
  for (const k of sortedKeys) {
    orderedObj[k] = canonical[k];
  }
  return JSON.stringify(orderedObj);
}

/**
 * Generates a collision-resistant 24-character hexadecimal SHA-256 hash from canonical scenario inputs.
 */
export function computeCanonicalScenarioHash(canonical: CanonicalScenarioInputs): string {
  const serialized = serializeCanonicalScenario(canonical);
  return crypto.createHash("sha256").update(serialized).digest("hex").substring(0, 24);
}

/**
 * Generates a deterministic SHA-256 hash string for an intervention scenario configuration.
 * Binds all result-changing parameters, canonical defaults, site physical baseline fingerprint,
 * and calculation versions to guarantee zero stale result leakage and complete collision resistance.
 */
export function generateScenarioHash(
  config: RawScenarioInput,
  calculationVersion: string = SCENARIO_CALCULATION_VERSION,
  modelVersion: string = SCENARIO_MODEL_VERSION
): string {
  const canonical = canonicalizeScenarioInputs(config, {
    calculationVersion,
    modelVersion,
    site: config.site,
  });
  return computeCanonicalScenarioHash(canonical);
}

export interface CacheEntry {
  hash: string;
  result: InterventionScenarioComparison;
  inputs?: Record<string, unknown>;
  createdAt: number;
  calculationVersion: string;
  modelVersion: string;
}

const MAX_CACHE_SIZE = 100;
const scenarioCache = new Map<string, CacheEntry>();

/**
 * Retrieves a cached scenario result if present.
 */
export function getCachedScenario(hash: string): InterventionScenarioComparison | null {
  const entry = scenarioCache.get(hash);
  if (!entry) return null;
  return entry.result;
}

/**
 * Retrieves a cached scenario full entry including stored inputs if present.
 */
export function getCachedScenarioEntry(hash: string): CacheEntry | null {
  return scenarioCache.get(hash) || null;
}

/**
 * Stores a scenario result into the bounded scenario cache.
 */
export function storeCachedScenario(
  hash: string,
  result: InterventionScenarioComparison,
  calculationVersion: string = SCENARIO_CALCULATION_VERSION,
  modelVersion: string = SCENARIO_MODEL_VERSION,
  inputs?: Record<string, unknown>
): void {
  if (scenarioCache.size >= MAX_CACHE_SIZE) {
    // Evict oldest entry (FIFO)
    const oldestKey = scenarioCache.keys().next().value;
    if (oldestKey) {
      scenarioCache.delete(oldestKey);
    }
  }
  scenarioCache.set(hash, {
    hash,
    result,
    inputs,
    createdAt: Date.now(),
    calculationVersion,
    modelVersion,
  });
}

/**
 * Returns cache diagnostics including versioning tags.
 */
export function getScenarioCacheStats(): {
  size: number;
  maxSize: number;
  calculationVersion: string;
  modelVersion: string;
} {
  return {
    size: scenarioCache.size,
    maxSize: MAX_CACHE_SIZE,
    calculationVersion: SCENARIO_CALCULATION_VERSION,
    modelVersion: SCENARIO_MODEL_VERSION,
  };
}

/**
 * Returns recent in-memory cached scenarios sorted reverse chronologically.
 * Provides resilient operational fallback when PostgreSQL is unreachable.
 */
export function getRecentCachedScenarios(limit = 10): Array<{
  scenarioHash: string;
  scenarioName: string;
  wardNumber: number;
  rainfallEventMm: number;
  calculationVersion: string;
  modelVersion: string;
  inputs: Record<string, unknown>;
  results: Record<string, unknown>;
  provenance: string;
  createdAt: string;
}> {
  const entries = Array.from(scenarioCache.values());
  entries.sort((a, b) => b.createdAt - a.createdAt);
  return entries.slice(0, limit).map((e) => {
    const resultRecord = e.result as unknown as Record<string, unknown>;
    return {
      scenarioHash: e.hash,
      scenarioName: e.result.scenarioName,
      wardNumber: e.result.wardNumber,
      rainfallEventMm: e.result.rainfallEventMm || 65,
      calculationVersion: e.calculationVersion,
      modelVersion: e.modelVersion,
      inputs: e.inputs || {},
      results: resultRecord,
      provenance: typeof resultRecord.provenance === "string" ? resultRecord.provenance : "SIMULATED",
      createdAt: new Date(e.createdAt).toISOString(),
    };
  });
}

/**
 * Clears the cache (for testing and manual invalidation).
 */
export function clearScenarioCache(): void {
  scenarioCache.clear();
}

/**
 * JALNETRA Deterministic Sensitivity Analysis Engine
 * Evaluates the sensitivity of modeled stormwater capture and runoff reduction
 * to physical parameter variations without fabricating confidence intervals or probability distributions.
 */

import type { CatchmentSite } from "./types";

export interface ParameterVariation {
  parameter: string;
  lowFactor: number;
  highFactor: number;
  description: string;
}

export interface MetricSensitivityRange {
  nominal: number;
  min: number;
  max: number;
  swingPct: number;
}

export interface SensitivityAnalysisResult {
  nominalRainfallMm: number;
  harvestableVolumeMLRange: MetricSensitivityRange;
  runoffAvoidedMLRange: MetricSensitivityRange;
  parameterImpacts: Array<{
    parameter: string;
    lowCaseValueML: number;
    highCaseValueML: number;
    sensitivityRating: "HIGH" | "MEDIUM" | "LOW";
    narrative: string;
  }>;
  primaryDriver: string;
  methodology: string;
  provenance: "SIMULATED";
}

/**
 * Deterministically computes rooftop harvestable volume (Rational Method).
 * Formula: V = P * A * C * eta (in Litres).
 */
function computeHarvestL(site: CatchmentSite, rainfallMm: number): number {
  const safeRainfall = Math.max(0, rainfallMm);
  const safeRoofArea = Math.max(0, site.roofAreaSqM);
  const safeRunoffCoeff = Math.min(1.0, Math.max(0.1, site.runoffCoefficient));
  const safeEfficiency = Math.min(1.0, Math.max(0.5, site.collectionEfficiency));
  return Math.round(safeRainfall * safeRoofArea * safeRunoffCoeff * safeEfficiency);
}

/**
 * Executes a deterministic sensitivity perturbation across runoff coefficient,
 * collection efficiency, and rainfall depth.
 */
export function evaluateScenarioSensitivity(
  sites: CatchmentSite[],
  rainfallMm: number,
  nominalRunoffAvoidedML: number
): SensitivityAnalysisResult {
  const safeRain = Math.max(0, rainfallMm);

  // 1. Nominal total harvest
  const nominalHarvestL = sites.reduce(
    (sum, site) => sum + computeHarvestL(site, safeRain),
    0
  );
  const nominalHarvestML = Number((nominalHarvestL / 1_000_000).toFixed(3));

  // 2. Perturbation 1: Runoff Coefficient (+-15%)
  const lowCHarvestL = sites.reduce((sum, site) => {
    const perturbedSite: CatchmentSite = {
      ...site,
      runoffCoefficient: Math.max(0.2, site.runoffCoefficient * 0.85),
    };
    return sum + computeHarvestL(perturbedSite, safeRain);
  }, 0);
  const highCHarvestL = sites.reduce((sum, site) => {
    const perturbedSite: CatchmentSite = {
      ...site,
      runoffCoefficient: Math.min(1.0, site.runoffCoefficient * 1.15),
    };
    return sum + computeHarvestL(perturbedSite, safeRain);
  }, 0);

  // 3. Perturbation 2: Rainfall Event Depth (+-20%)
  const lowRainHarvestL = sites.reduce(
    (sum, site) => sum + computeHarvestL(site, safeRain * 0.80),
    0
  );
  const highRainHarvestL = sites.reduce(
    (sum, site) => sum + computeHarvestL(site, safeRain * 1.20),
    0
  );

  // 4. Perturbation 3: Collection / Filtration Efficiency (+-10%)
  const lowEtaHarvestL = sites.reduce((sum, site) => {
    const perturbedSite: CatchmentSite = {
      ...site,
      collectionEfficiency: Math.max(0.4, site.collectionEfficiency * 0.90),
    };
    return sum + computeHarvestL(perturbedSite, safeRain);
  }, 0);
  const highEtaHarvestL = sites.reduce((sum, site) => {
    const perturbedSite: CatchmentSite = {
      ...site,
      collectionEfficiency: Math.min(0.98, site.collectionEfficiency * 1.10),
    };
    return sum + computeHarvestL(perturbedSite, safeRain);
  }, 0);

  // Convert to ML
  const lowCML = Number((lowCHarvestL / 1_000_000).toFixed(3));
  const highCML = Number((highCHarvestL / 1_000_000).toFixed(3));
  const lowRainML = Number((lowRainHarvestL / 1_000_000).toFixed(3));
  const highRainML = Number((highRainHarvestL / 1_000_000).toFixed(3));
  const lowEtaML = Number((lowEtaHarvestL / 1_000_000).toFixed(3));
  const highEtaML = Number((highEtaHarvestL / 1_000_000).toFixed(3));

  // Determine overall min / max bounds
  const allHarvestVals = [nominalHarvestML, lowCML, highCML, lowRainML, highRainML, lowEtaML, highEtaML];
  const minHarvestML = Math.min(...allHarvestVals);
  const maxHarvestML = Math.max(...allHarvestVals);

  const harvestSwingPct =
    nominalHarvestML > 0
      ? Number((((maxHarvestML - minHarvestML) / nominalHarvestML) * 100).toFixed(1))
      : 0;

  // Runoff avoided proportional swing
  const avoidedRatio = nominalHarvestML > 0 ? nominalRunoffAvoidedML / nominalHarvestML : 1.0;
  const minAvoidedML = Number((minHarvestML * avoidedRatio).toFixed(3));
  const maxAvoidedML = Number((maxHarvestML * avoidedRatio).toFixed(3));
  const avoidedSwingPct =
    nominalRunoffAvoidedML > 0
      ? Number((((maxAvoidedML - minAvoidedML) / nominalRunoffAvoidedML) * 100).toFixed(1))
      : 0;

  const parameterImpacts = [
    {
      parameter: "Event Precipitation Depth (±20% storm variation)",
      lowCaseValueML: lowRainML,
      highCaseValueML: highRainML,
      sensitivityRating: "HIGH" as const,
      narrative: `Precipitation variability produces the largest outcome swing (${lowRainML} ML to ${highRainML} ML).`,
    },
    {
      parameter: "Runoff Coefficient C (±15% roof imperviousness)",
      lowCaseValueML: lowCML,
      highCaseValueML: highCML,
      sensitivityRating: "MEDIUM" as const,
      narrative: `Surface texture & glazing changes harvest by ±15% (${lowCML} ML to ${highCML} ML).`,
    },
    {
      parameter: "Collection Efficiency η (±10% filter maintenance)",
      lowCaseValueML: lowEtaML,
      highCaseValueML: highEtaML,
      sensitivityRating: "LOW" as const,
      narrative: `Filter leaf-clogging degrades capture from ${nominalHarvestML} ML down to ${lowEtaML} ML.`,
    },
  ];

  return {
    nominalRainfallMm: safeRain,
    harvestableVolumeMLRange: {
      nominal: nominalHarvestML,
      min: minHarvestML,
      max: maxHarvestML,
      swingPct: harvestSwingPct,
    },
    runoffAvoidedMLRange: {
      nominal: nominalRunoffAvoidedML,
      min: minAvoidedML,
      max: maxAvoidedML,
      swingPct: avoidedSwingPct,
    },
    parameterImpacts,
    primaryDriver: "Event Precipitation Depth (±20% storm depth variation)",
    methodology:
      "Deterministic local gradient perturbation across certified parameter bounds (C ±15%, η ±10%, P ±20%). No unverified Monte Carlo distributions.",
    provenance: "SIMULATED",
  };
}

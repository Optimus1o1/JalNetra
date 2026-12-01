import type { RatingMethodologyConfig } from "./ratingTypes";

export const PROVISIONAL_RATING_BRANDING = "PROVISIONAL JALNETRA PERFORMANCE ASSESSMENT" as const;

export const PROVISIONAL_RATING_DISCLAIMER =
  "This is a non-statutory decision-support assessment based on available records. It is not a government certification, regulatory compliance certificate or independent engineering audit." as const;

export const DEMO_RATING_BANNER = "DEMO — NOT A CUSTOMER RATING" as const;

export const DEFAULT_METHODOLOGY_VERSION = "PROVISIONAL-PILOT-v1.0.0";
export const RATING_CALCULATION_VERSION = "1.0.0-cp6";

/**
 * Versioned Methodology Registry.
 * Preserves historical scoring definitions so saved snapshots remain reproducible
 * even when future pilot methodologies evolve.
 */
export const RATING_METHODOLOGY_REGISTRY: Record<string, RatingMethodologyConfig> = {
  "PROVISIONAL-PILOT-v1.0.0": {
    methodologyVersion: "PROVISIONAL-PILOT-v1.0.0",
    calculationVersion: RATING_CALCULATION_VERSION,
    title: "Provisional 5-Dimension Rainwater & Infrastructure Operational Performance Methodology",
    statusNote:
      "Pilot decision-support weighting (not a scientifically calibrated universal standard or statutory code).",
    isProvisional: true,
    minimumEligibleDimensions: 3,
    minimumEvidenceCoveragePct: 50,
    requireCoreWaterFlowDimension: true,
    weights: [
      {
        key: "CAPTURE_EFFECTIVENESS",
        label: "Rainwater Capture Effectiveness",
        weightPct: 25,
        weightRationale:
          "Primary supply-side performance metric measuring actual recorded capture vs physical catchment potential.",
      },
      {
        key: "REUSE_DEMAND_OFFSET",
        label: "Rainwater Reuse & Demand Offset",
        weightPct: 25,
        weightRationale:
          "Equal priority with capture: captured rainwater reduces municipal/tanker demand only when reused for eligible non-potable uses.",
      },
      {
        key: "STORAGE_WATER_BALANCE",
        label: "Storage & Water-Balance Performance",
        weightPct: 20,
        weightRationale:
          "Evaluates storage telemetry availability, overflow retention, and verified mass-balance consistency.",
      },
      {
        key: "INFRASTRUCTURE_CONDITION",
        label: "Infrastructure Condition",
        weightPct: 20,
        weightRationale:
          "Verifies inspected physical condition and operational availability without treating uninspected or old tanks as defective or healthy.",
      },
      {
        key: "MAINTENANCE_RELIABILITY",
        label: "Maintenance Reliability",
        weightPct: 10,
        weightRationale:
          "Rewards documented preventive adherence and resolved work orders while penalizing unresolved recurring faults.",
      },
    ],
    bands: [
      { stars: 1, minScore: 0, maxScore: 19, label: "1 Star — Initial / Critical Operational Gap" },
      { stars: 2, minScore: 20, maxScore: 39, label: "2 Stars — Developing Operational Performance" },
      { stars: 3, minScore: 40, maxScore: 59, label: "3 Stars — Moderate Provisional Performance" },
      { stars: 4, minScore: 60, maxScore: 79, label: "4 Stars — Strong Operational Performance" },
      { stars: 5, minScore: 80, maxScore: 100, label: "5 Stars — High Verified Circularity Performance" },
    ],
    roundingRule:
      "Full floating-point precision is preserved across all intermediate dimension metrics and weighted products; overallScore is rounded to nearest integer (Math.round) in [0, 100] strictly when all 5 dimensions are complete and eligible.",
    unassessedDimensionPolicy:
      "Unassessed dimensions receive null score and 0 weighted contribution (weights of excluded dimensions are NEVER silently redistributed). Full RATED status and overall star bands require all 5 dimensions to be complete and eligible. When minimum pilot evidence (>=3 dimensions, >=1 core water-flow dimension, >=50% coverage) is met with <5 eligible dimensions, ratingStatus is UNDER_REVIEW with incompleteWeightedSubtotal reported separately and starRating = null. Below minimum evidence, ratingStatus becomes NOT_RATED.",
  },
};

export function getRatingMethodology(version: string = DEFAULT_METHODOLOGY_VERSION): RatingMethodologyConfig {
  const cfg = RATING_METHODOLOGY_REGISTRY[version];
  if (!cfg) {
    throw new Error(`Unsupported performance rating methodology version '${version}'.`);
  }
  const weightSum = cfg.weights.reduce((s, w) => s + w.weightPct, 0);
  if (Math.abs(weightSum - 100) > 1e-6) {
    throw new Error(`Invalid rating methodology '${version}': weights must sum to 100%.`);
  }
  return cfg;
}

export function mapScoreToStarBand(
  score: number,
  methodology: RatingMethodologyConfig
): { stars: 1 | 2 | 3 | 4 | 5; label: string } {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  for (const band of methodology.bands) {
    if (clamped >= band.minScore && clamped <= band.maxScore) {
      return { stars: band.stars, label: band.label };
    }
  }
  const last = methodology.bands[methodology.bands.length - 1];
  return { stars: last.stars, label: last.label };
}

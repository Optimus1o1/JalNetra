/**
 * JALNETRA Scientific Metric Dictionary & Semantic Contracts
 * Central source of truth for physical units, metric classifications,
 * delta sign conventions, and explicit modeling assumptions.
 */

export type MetricCategory =
  | "POTENTIAL"
  | "MODELED"
  | "PREDICTED"
  | "MEASURED"
  | "REALIZED"
  | "ASSUMED";

export type CanonicalUnit =
  | "mm"
  | "m²"
  | "L"
  | "ML"
  | "cumecs"
  | "mm/hr"
  | "m"
  | "INR"
  | "%"
  | "score_0_100";

export type DeltaSignificance = "BENEFICIAL" | "ADVERSE" | "NEUTRAL";

export interface MetricDefinition {
  key: string;
  name: string;
  description: string;
  canonicalUnit: CanonicalUnit;
  category: MetricCategory;
  calculationSource: string;
  formula?: string;
  assumptions: string[];
  governingPrinciple: string;
}

export const METRIC_DICTIONARY: Record<string, MetricDefinition> = {
  rainfallEventMm: {
    key: "rainfallEventMm",
    name: "Event Precipitation Depth",
    description: "Total storm precipitation incident across catchment area during the evaluation window.",
    canonicalUnit: "mm",
    category: "MEASURED",
    calculationSource: "KMC / IMD Telemetry or Scenario Input",
    formula: "P_event",
    assumptions: ["Uniform spatial distribution over focal catchment", "Standard 6-hour storm hyetograph envelope"],
    governingPrinciple: "Continuity of Atmospheric Precipitation",
  },
  grossPrecipitationL: {
    key: "grossPrecipitationL",
    name: "Gross Precipitation Volume",
    description: "Total volume of rain falling on the gross physical catchment footprint.",
    canonicalUnit: "L",
    category: "POTENTIAL",
    calculationSource: "Deterministic Catchment Multiplication",
    formula: "V_gross = Rainfall (mm) * Total Catchment Area (m²)",
    assumptions: ["Catchment boundaries verified by municipal GIS polygons"],
    governingPrinciple: "Conservation of Mass (1 mm over 1 m² = 1 Litre)",
  },
  harvestableVolumeL: {
    key: "harvestableVolumeL",
    name: "Modeled Harvestable Volume",
    description: "Volume of precipitation interceptable by rooftop gutters and first-flush diversion batteries.",
    canonicalUnit: "L",
    category: "MODELED",
    calculationSource: "Rational Method Rooftop Model",
    formula: "V_harvest = Rainfall (mm) * Roof Area (m²) * Runoff Coefficient (C) * Collection Efficiency (η)",
    assumptions: [
      "Impervious rooftop runoff coefficient C = 0.85 standard engineering baseline",
      "Collection efficiency η = 0.85 accounting for leaf traps and first-flush diversion",
    ],
    governingPrinciple: "Rational Method Runoff Generation",
  },
  uncontrolledRunoffL: {
    key: "uncontrolledRunoffL",
    name: "Uncontrolled Urban Runoff Volume",
    description: "Stormwater volume escaping detention or infiltration that enters municipal street gutters and canals.",
    canonicalUnit: "L",
    category: "MODELED",
    calculationSource: "Modified Level-Pool Hydrological Balance",
    formula: "V_runoff = max(0, V_gross - (V_captured + V_recharged))",
    assumptions: ["Silted drainage canals offer zero pre-inundation storage buffering"],
    governingPrinciple: "Hydrological Mass Conservation Balance",
  },
  runoffAvoidedML: {
    key: "runoffAvoidedML",
    name: "Avoided Stormwater Runoff",
    description: "Net volumetric reduction in unmitigated street runoff achieved by the circular intervention.",
    canonicalUnit: "ML",
    category: "MODELED",
    calculationSource: "Baseline vs Intervention Differential",
    formula: "ΔQ_avoided = Baseline Runoff - Intervention Runoff",
    assumptions: ["Baseline and Intervention evaluated under identical rainfall and antecedent moisture"],
    governingPrinciple: "Drainage Abatement Differential",
  },
  drainageReliefCumec: {
    key: "drainageReliefCumec",
    name: "Peak Canal Discharge Relief",
    description: "Average volumetric rate reduction of runoff entering KMC drainage canals over storm duration.",
    canonicalUnit: "cumecs",
    category: "MODELED",
    calculationSource: "Discharge Attenuation Model",
    formula: "ΔQ_cumec = (ΔQ_avoided_L / 1000) / (Storm Duration Hours * 3600)",
    assumptions: ["Standard 6.0-hour acute storm drainage evacuation window"],
    governingPrinciple: "Hydrodynamic Drainage Capacity Conservation",
  },
  waterCircularityScore: {
    key: "waterCircularityScore",
    name: "Water Circularity Index",
    description: "Multi-dimensional performance score (0-100) evaluating rainfall capture, reuse, recharge, and runoff abatement.",
    canonicalUnit: "score_0_100",
    category: "MODELED",
    calculationSource: "Weighted Multi-Criteria Decision Analysis",
    formula: "Score = 0.30 * Capture + 0.25 * Reuse + 0.20 * Recharge + 0.25 * Relief",
    assumptions: ["Equal municipal priority between flood abatement and water supply displacement"],
    governingPrinciple: "Circular Water Economy Paradigm",
  },
  dailyNonPotableDemandL: {
    key: "dailyNonPotableDemandL",
    name: "Daily Non-Potable Water Demand",
    description: "Daily baseline non-potable institutional requirement for flushing, cooling, and premises washdown.",
    canonicalUnit: "L",
    category: "ASSUMED",
    calculationSource: "KMC Municipal Benchmark / Survey Data",
    formula: "Empirical baseline or measured building meter record",
    assumptions: ["Institutional demand typologies: flushing 45-50%, irrigation 10-25%, HVAC 10-30%"],
    governingPrinciple: "Empirical Urban Water Demand Allocation",
  },
  maxDailyRechargeCapacityL: {
    key: "maxDailyRechargeCapacityL",
    name: "Daily Subsurface Recharge Capacity",
    description: "Maximum safe volumetric infiltration rate through artificial recharge shafts without waterlogging.",
    canonicalUnit: "L",
    category: "MODELED",
    calculationSource: "Darcy Infiltration Sizing with Safety Clearance",
    formula: "Q_recharge = Open Ground Area * Infiltration Rate * Safety Factor (0.60)",
    assumptions: [
      "Safety clearance to water table >= 1.0m MSL required",
      "Maximum single-site daily injection throttled to 250,000 L to prevent mounding",
    ],
    governingPrinciple: "Darcy Porous Media Hydrogeology",
  },
  avoidedLossCroresINR: {
    key: "avoidedLossCroresINR",
    name: "Avoided Flood Damage & Treated Water Economic Receipt",
    description: "Estimated economic damage avoidance and non-potable treated water substitution value derived from mitigated flood volume in Crores INR.",
    canonicalUnit: "INR",
    category: "ASSUMED",
    calculationSource: "KMC Municipal Loss Benchmark Differential",
    formula: "Avoided Loss (Crores) = (Avoided Runoff ML * 2.4 Lakhs) / 100 Lakhs",
    assumptions: [
      "Benchmark assumption of ₹ 2.4 Lakhs direct loss avoidance per Million Litres mitigated flood runoff",
      "Combines commercial interruption prevention and treated tanker water displacement savings",
      "Empirical benchmark; does not replace post-disaster insurance loss surveys",
    ],
    governingPrinciple: "Empirical Disaster Mitigation Unit Valuation",
  },
};

/**
 * Interprets a delta between Baseline and Intervention results according to physical and civil impact.
 * Strict Rule: A positive delta does NOT automatically equal beneficial;
 * - Runoff reduction is positive in delta avoided (Q_baseline - Q_intervention >= 0).
 * - Overflow or canal load reduction is beneficial when the raw value drops.
 */
export function interpretDelta(
  metricKey: string,
  deltaValue: number
): {
  sign: "+" | "-" | "0";
  significance: DeltaSignificance;
  narrative: string;
} {
  const sign = deltaValue > 0 ? "+" : deltaValue < 0 ? "-" : "0";

  switch (metricKey) {
    case "runoffAvoidedML":
    case "runoffReductionPct":
    case "capturedIncreaseML":
    case "reusedIncreaseML":
    case "rechargeIncreaseML":
    case "drainageReliefCumec":
    case "avoidedLossCroresINR":
      return {
        sign,
        significance: deltaValue > 0 ? "BENEFICIAL" : deltaValue < 0 ? "ADVERSE" : "NEUTRAL",
        narrative:
          deltaValue > 0
            ? `Achieves positive civic improvement (+${deltaValue}).`
            : deltaValue < 0
            ? `Adverse reduction in performance (${deltaValue}).`
            : "No net change from baseline.",
      };

    case "uncontrolledRunoffML":
    case "canalDrainageLoadCumec":
    case "overflowL":
    case "inundationExposureIndex":
      // For hazard metrics, a decrease is beneficial!
      return {
        sign,
        significance: deltaValue < 0 ? "BENEFICIAL" : deltaValue > 0 ? "ADVERSE" : "NEUTRAL",
        narrative:
          deltaValue < 0
            ? `Successfully mitigates hazard (${deltaValue}).`
            : deltaValue > 0
            ? `Warning: increases hazard load (+${deltaValue}).`
            : "No net change in hazard load.",
      };

    default:
      return {
        sign,
        significance: deltaValue > 0 ? "BENEFICIAL" : deltaValue < 0 ? "ADVERSE" : "NEUTRAL",
        narrative: `${metricKey} delta: ${deltaValue}`,
      };
  }
}

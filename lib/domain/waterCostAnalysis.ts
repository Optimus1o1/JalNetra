import { resolveEffectivePhysicalEntries } from "./tankerDependency";
import type {
  CostAvoidanceEligibility,
  WaterCostAnalysisResult,
  WaterLedgerEntryRecord,
} from "./waterLedgerTypes";

export interface WaterCostAnalysisOptions {
  /** Verified rainwater reuse volume in litres (if precomputed externally, else computed from entries). */
  rainwaterReuseL?: number;
  /** Explicit configured benchmark tanker unit rate in integer paisa per kL (1,000 L). */
  benchmarkTankerRatePaisaPerKl?: number | null;
  /** Provenance description when an external benchmark rate is supplied. */
  benchmarkRateProvenance?: string | null;
}

const AVOIDANCE_DISCLAIMER =
  "ESTIMATED TANKER COST AVOIDANCE — modeled avoided tanker procurement using verified rainwater reuse volume and historical/benchmark tanker cost per kL. Not audited cash savings or realized financial ROI.";

/**
 * Computes exact integer-paisa water expenditure totals (via BigInt accumulation) and evaluates
 * the four mandatory eligibility preconditions before reporting ESTIMATED TANKER COST AVOIDANCE.
 */
export function calculateWaterCostAnalysis(
  entries: WaterLedgerEntryRecord[],
  options: WaterCostAnalysisOptions = {}
): WaterCostAnalysisResult {
  const { effectiveEntries } = resolveEffectivePhysicalEntries(entries);

  let tankerSpendPaisa = BigInt(0);
  let municipalSpendPaisa = BigInt(0);
  let totalWaterSpendPaisa = BigInt(0);
  let tankerDeliveriesCount = 0;
  let tankerTotalVolumeL = 0;
  let computedReuseL = 0;

  for (const item of effectiveEntries) {
    const costBig = BigInt(Math.trunc(item.signedCostPaisa));
    totalWaterSpendPaisa += costBig;

    if (item.resolvedCategory === "TANKER") {
      tankerSpendPaisa += costBig;
      if (item.resolvedTransactionType === "INFLOW") {
        tankerTotalVolumeL += item.signedVolumeL;
        if (item.entry.transactionType !== "CORRECTION") {
          tankerDeliveriesCount += 1;
        }
      }
    } else if (item.resolvedCategory === "MUNICIPAL") {
      municipalSpendPaisa += costBig;
    }

    if (
      item.resolvedCategory === "RAINWATER_REUSE" ||
      item.resolvedTransactionType === "REUSE"
    ) {
      computedReuseL += item.signedVolumeL;
    }
  }

  if (tankerSpendPaisa < BigInt(0)) tankerSpendPaisa = BigInt(0);
  if (municipalSpendPaisa < BigInt(0)) municipalSpendPaisa = BigInt(0);
  if (totalWaterSpendPaisa < BigInt(0)) totalWaterSpendPaisa = BigInt(0);

  tankerTotalVolumeL = Math.max(0, Math.round(tankerTotalVolumeL * 1000) / 1000);
  const reuseVolumeL =
    options.rainwaterReuseL !== undefined
      ? Math.max(0, Math.round(options.rainwaterReuseL * 1000) / 1000)
      : Math.max(0, Math.round(computedReuseL * 1000) / 1000);

  // Integer paisa per kL = (spendPaisa * 1000) / volumeL
  let averageTankerRatePaisaPerKl: number | null = null;
  if (tankerTotalVolumeL > 0 && tankerSpendPaisa > BigInt(0)) {
    const scaledVolMlOrL = BigInt(Math.max(1, Math.round(tankerTotalVolumeL)));
    const rateBig = (tankerSpendPaisa * BigInt(1000)) / scaledVolMlOrL;
    averageTankerRatePaisaPerKl = Number(rateBig);
  }

  const configuredBenchmarkRate =
    options.benchmarkTankerRatePaisaPerKl != null &&
    Number.isInteger(options.benchmarkTankerRatePaisaPerKl) &&
    options.benchmarkTankerRatePaisaPerKl > 0
      ? options.benchmarkTankerRatePaisaPerKl
      : null;

  let avoidanceBenchmarkRatePaisaPerKl: number | null = null;
  let avoidanceBenchmarkSource: WaterCostAnalysisResult["avoidanceBenchmarkSource"] =
    "UNAVAILABLE";

  if (averageTankerRatePaisaPerKl != null && averageTankerRatePaisaPerKl > 0) {
    avoidanceBenchmarkRatePaisaPerKl = averageTankerRatePaisaPerKl;
    avoidanceBenchmarkSource = "RECORDED_TANKER_AVERAGE";
  } else if (configuredBenchmarkRate != null) {
    avoidanceBenchmarkRatePaisaPerKl = configuredBenchmarkRate;
    avoidanceBenchmarkSource = "CONFIGURED_BENCHMARK";
  }

  // Evaluate 4 mandatory preconditions for ESTIMATED TANKER COST AVOIDANCE
  const hasVerifiedReuseVolume = reuseVolumeL > 0;
  const hasTankerOrBenchmarkRate = avoidanceBenchmarkRatePaisaPerKl !== null;
  const hasExplicitRateProvenance =
    avoidanceBenchmarkSource === "RECORDED_TANKER_AVERAGE" ||
    (avoidanceBenchmarkSource === "CONFIGURED_BENCHMARK" &&
      Boolean(options.benchmarkRateProvenance && options.benchmarkRateProvenance.trim().length > 0));
  const hasEstimatedDisclaimer = true;

  const reasons: string[] = [];
  if (!hasVerifiedReuseVolume) {
    reasons.push("No positive rainwater reuse volume has been recorded yet.");
  }
  if (!hasTankerOrBenchmarkRate) {
    reasons.push("No recorded tanker rate or verified benchmark rate is available.");
  } else if (!hasExplicitRateProvenance) {
    reasons.push("Configured benchmark tanker rate is missing explicit provenance metadata.");
  }

  const eligible =
    hasVerifiedReuseVolume &&
    hasTankerOrBenchmarkRate &&
    hasExplicitRateProvenance &&
    hasEstimatedDisclaimer;

  let estimatedTankerCostAvoidancePaisa: string | null = null;
  let estimatedTankerCostAvoidanceInr: number | null = null;

  if (eligible && avoidanceBenchmarkRatePaisaPerKl !== null) {
    const reuseLitresInt = BigInt(Math.round(reuseVolumeL));
    const avoidancePaisaBig =
      (BigInt(avoidanceBenchmarkRatePaisaPerKl) * reuseLitresInt) / BigInt(1000);
    estimatedTankerCostAvoidancePaisa = avoidancePaisaBig.toString();
    estimatedTankerCostAvoidanceInr = Number(avoidancePaisaBig) / 100;
  }

  const eligibility: CostAvoidanceEligibility = {
    eligible,
    hasVerifiedReuseVolume,
    hasTankerOrBenchmarkRate,
    hasExplicitRateProvenance,
    hasEstimatedDisclaimer,
    reasons,
  };

  return {
    tankerSpendPaisa: tankerSpendPaisa.toString(),
    municipalSpendPaisa: municipalSpendPaisa.toString(),
    totalWaterSpendPaisa: totalWaterSpendPaisa.toString(),
    tankerDeliveriesCount,
    tankerTotalVolumeL,
    averageTankerRatePaisaPerKl,
    averageTankerRateInrPerKl:
      averageTankerRatePaisaPerKl !== null
        ? Math.round(averageTankerRatePaisaPerKl) / 100
        : null,
    avoidanceBenchmarkRatePaisaPerKl,
    avoidanceBenchmarkSource,
    avoidanceLabel: "ESTIMATED TANKER COST AVOIDANCE",
    estimatedTankerCostAvoidancePaisa,
    estimatedTankerCostAvoidanceInr,
    eligibility,
    disclaimer: AVOIDANCE_DISCLAIMER,
  };
}

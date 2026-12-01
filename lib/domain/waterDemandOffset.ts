import { resolveEffectivePhysicalEntries } from "./tankerDependency";
import type {
  RainwaterDemandOffsetResult,
  WaterLedgerEntryRecord,
} from "./waterLedgerTypes";

/**
 * Computes rainwater demand offset (%) strictly from recorded rainwater reuse and
 * recorded consumption. Distinguishes MEASURED vs ESTIMATED reuse, refuses to emit
 * misleading >100% offsets without surfacing a surplus warning, and returns
 * INSUFFICIENT_EVIDENCE when consumption records are missing or zero.
 */
export function calculateRainwaterDemandOffset(
  entries: WaterLedgerEntryRecord[]
): RainwaterDemandOffsetResult {
  const { effectiveEntries, excludedEntryCount } = resolveEffectivePhysicalEntries(entries);
  const notes: string[] = [];

  let measuredReuseL = 0;
  let estimatedReuseL = 0;
  let totalConsumptionL = 0;

  for (const item of effectiveEntries) {
    const isReuse =
      item.resolvedCategory === "RAINWATER_REUSE" ||
      item.resolvedTransactionType === "REUSE";
    if (isReuse) {
      if (item.entry.provenanceClass === "MEASURED") {
        measuredReuseL += item.signedVolumeL;
      } else {
        estimatedReuseL += item.signedVolumeL;
      }
      continue;
    }

    if (item.resolvedTransactionType === "CONSUMPTION") {
      totalConsumptionL += item.signedVolumeL;
    }
  }

  measuredReuseL = Math.max(0, Math.round(measuredReuseL * 1000) / 1000);
  estimatedReuseL = Math.max(0, Math.round(estimatedReuseL * 1000) / 1000);
  totalConsumptionL = Math.max(0, Math.round(totalConsumptionL * 1000) / 1000);

  const rainwaterReuseL = Math.round((measuredReuseL + estimatedReuseL) * 1000) / 1000;

  if (excludedEntryCount > 0) {
    notes.push(`${excludedEntryCount} non-physical or excluded ledger record(s) omitted.`);
  }

  if (totalConsumptionL <= 0) {
    notes.push(
      "Insufficient evidence: recorded water consumption is zero or missing; rainwater demand offset cannot be verified."
    );
    return {
      status: "INSUFFICIENT_EVIDENCE",
      rainwaterDemandOffsetPct: null,
      measuredDemandOffsetPct: null,
      estimatedDemandOffsetPct: null,
      rainwaterReuseL,
      measuredReuseL,
      estimatedReuseL,
      totalConsumptionL: 0,
      surplusReuseDetected: false,
      surplusReuseL: 0,
      provenanceLabel:
        measuredReuseL > 0 && estimatedReuseL > 0
          ? "MIXED"
          : measuredReuseL > 0
          ? "MEASURED"
          : estimatedReuseL > 0
          ? "ESTIMATED"
          : "MISSING_DATA",
      notes,
    };
  }

  const rawOffsetPct = (rainwaterReuseL / totalConsumptionL) * 100;
  const surplusReuseDetected = rainwaterReuseL > totalConsumptionL;
  const surplusReuseL = surplusReuseDetected
    ? Math.round((rainwaterReuseL - totalConsumptionL) * 1000) / 1000
    : 0;

  if (surplusReuseDetected) {
    notes.push(
      `Recorded rainwater reuse (${rainwaterReuseL.toLocaleString("en-IN")} L) exceeds logged consumption (${totalConsumptionL.toLocaleString("en-IN")} L) by ${surplusReuseL.toLocaleString("en-IN")} L; offset is capped at 100.0%. Check missing consumption logs.`
    );
  }

  const roundPct = (num: number): number =>
    Math.min(100, Math.round((num / totalConsumptionL) * 1000) / 10);

  const provenanceLabel =
    measuredReuseL > 0 && estimatedReuseL > 0
      ? "MIXED"
      : measuredReuseL > 0
      ? "MEASURED"
      : estimatedReuseL > 0
      ? "ESTIMATED"
      : "MISSING_DATA";

  return {
    status: excludedEntryCount > 0 || surplusReuseDetected ? "PARTIAL" : "SUFFICIENT",
    rainwaterDemandOffsetPct: Math.min(100, Math.round(rawOffsetPct * 10) / 10),
    measuredDemandOffsetPct: roundPct(measuredReuseL),
    estimatedDemandOffsetPct: roundPct(estimatedReuseL),
    rainwaterReuseL,
    measuredReuseL,
    estimatedReuseL,
    totalConsumptionL,
    surplusReuseDetected,
    surplusReuseL,
    provenanceLabel,
    notes,
  };
}

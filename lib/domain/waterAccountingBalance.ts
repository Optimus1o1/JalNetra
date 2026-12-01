import { resolveEffectivePhysicalEntries } from "./tankerDependency";
import type {
  WaterAccountingBalanceResult,
  WaterLedgerEntryRecord,
} from "./waterLedgerTypes";

export interface WaterBalanceOptions {
  openingStorageL?: number;
  observedClosingStorageL?: number | null;
}

/**
 * Evaluates physical mass-balance closure:
 *   Opening Storage + Recorded Inflows - Recorded Outflows = Expected Closing Storage
 * Deduplicates organization-shared vs building-owned asset flows and never hides
 * unaccounted losses by forcing zero closure.
 */
export function calculateWaterAccountingBalance(
  entries: WaterLedgerEntryRecord[],
  options: WaterBalanceOptions = {}
): WaterAccountingBalanceResult {
  const { effectiveEntries } = resolveEffectivePhysicalEntries(entries);
  const openingStorageL = Math.max(0, Math.round((options.openingStorageL ?? 0) * 1000) / 1000);

  let recordedInflowsL = 0;
  let recordedOutflowsL = 0;
  let sharedAssetInflowL = 0;
  let buildingOwnedInflowL = 0;

  const assetIdsSeen = new Set<string>();
  const sharedAssetIds = new Set<string>();
  const notes: string[] = [];

  for (const item of effectiveEntries) {
    if (item.entry.waterAssetId) {
      assetIdsSeen.add(item.entry.waterAssetId);
      if (item.entry.waterAssetScope === "ORGANIZATION_SHARED") {
        sharedAssetIds.add(item.entry.waterAssetId);
      }
    }

    if (item.resolvedTransactionType === "INFLOW") {
      recordedInflowsL += item.signedVolumeL;
      if (item.entry.waterAssetScope === "ORGANIZATION_SHARED") {
        sharedAssetInflowL += item.signedVolumeL;
      } else {
        buildingOwnedInflowL += item.signedVolumeL;
      }
    } else if (
      item.resolvedTransactionType === "CONSUMPTION" ||
      item.resolvedTransactionType === "REUSE" ||
      item.resolvedTransactionType === "DISCHARGE" ||
      item.resolvedTransactionType === "OVERFLOW" ||
      item.resolvedTransactionType === "RECHARGE"
    ) {
      recordedOutflowsL += item.signedVolumeL;
    }
  }

  recordedInflowsL = Math.max(0, Math.round(recordedInflowsL * 1000) / 1000);
  recordedOutflowsL = Math.max(0, Math.round(recordedOutflowsL * 1000) / 1000);
  sharedAssetInflowL = Math.max(0, Math.round(sharedAssetInflowL * 1000) / 1000);
  buildingOwnedInflowL = Math.max(0, Math.round(buildingOwnedInflowL * 1000) / 1000);

  const expectedClosingStorageL =
    Math.round((openingStorageL + recordedInflowsL - recordedOutflowsL) * 1000) / 1000;

  const observedClosingStorageL =
    options.observedClosingStorageL !== undefined && options.observedClosingStorageL !== null
      ? Math.max(0, Math.round(options.observedClosingStorageL * 1000) / 1000)
      : null;

  const hasObservedClosing = observedClosingStorageL !== null;
  let unaccountedDifferenceL: number | null = null;
  let unaccountedPctOfInflow: number | null = null;

  if (hasObservedClosing && observedClosingStorageL !== null) {
    unaccountedDifferenceL =
      Math.round((expectedClosingStorageL - observedClosingStorageL) * 1000) / 1000;
    if (recordedInflowsL > 0) {
      unaccountedPctOfInflow =
        Math.round((Math.abs(unaccountedDifferenceL) / recordedInflowsL) * 1000) / 10;
    }
    if (Math.abs(unaccountedDifferenceL) > 0) {
      notes.push(
        `Observed closing storage (${observedClosingStorageL.toLocaleString("en-IN")} L) differs from mass-balance expectation (${expectedClosingStorageL.toLocaleString("en-IN")} L) by ${unaccountedDifferenceL.toLocaleString("en-IN")} L.`
      );
    }
  } else {
    notes.push(
      "Observed closing tank gauge not supplied; reporting mass-balance expected closing storage without fabricating closure error."
    );
  }

  if (expectedClosingStorageL < 0) {
    notes.push(
      "Expected closing storage is negative, indicating unlogged inflows or missing opening tank reserve."
    );
  }

  if (sharedAssetIds.size > 0) {
    notes.push(
      `Includes ${sharedAssetIds.size} organization-shared infrastructure asset(s) counted once at society level.`
    );
  }

  const provenanceClass: WaterAccountingBalanceResult["provenanceClass"] =
    effectiveEntries.length === 0
      ? "MISSING_DATA"
      : effectiveEntries.every((e) => e.entry.provenanceClass === "MEASURED")
      ? "MEASURED"
      : "MIXED";

  return {
    openingStorageL,
    recordedInflowsL,
    recordedOutflowsL,
    expectedClosingStorageL,
    observedClosingStorageL,
    unaccountedDifferenceL,
    unaccountedPctOfInflow,
    hasObservedClosing,
    deduplicatedAssetIds: Array.from(assetIdsSeen),
    sharedAssetInflowL,
    buildingOwnedInflowL,
    provenanceClass,
    notes,
  };
}

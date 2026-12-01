import type { DataProvenanceClass } from "./buildingTypes";
import type {
  TankerDependencyResult,
  WaterLedgerEntryRecord,
  WaterSourceCategory,
} from "./waterLedgerTypes";
import { isRecordedPhysicalQuality } from "./waterLedgerValidation";

/**
 * Resolves effective volume adjustments across immutable append-only records,
 * skipping duplicate-excluded, missing, or purely modeled/simulated entries.
 */
export function resolveEffectivePhysicalEntries(entries: WaterLedgerEntryRecord[]): {
  effectiveEntries: Array<{
    entry: WaterLedgerEntryRecord;
    resolvedCategory: WaterSourceCategory;
    resolvedTransactionType: WaterLedgerEntryRecord["transactionType"];
    signedVolumeL: number;
    signedCostPaisa: number;
  }>;
  excludedEntryCount: number;
} {
  const byId = new Map<string, WaterLedgerEntryRecord>();
  for (const e of entries) {
    byId.set(e.id, e);
  }

  let excludedEntryCount = 0;
  const effectiveEntries: Array<{
    entry: WaterLedgerEntryRecord;
    resolvedCategory: WaterSourceCategory;
    resolvedTransactionType: WaterLedgerEntryRecord["transactionType"];
    signedVolumeL: number;
    signedCostPaisa: number;
  }> = [];

  for (const entry of entries) {
    if (!isRecordedPhysicalQuality(entry)) {
      excludedEntryCount += 1;
      continue;
    }

    if (entry.transactionType === "CORRECTION" && entry.correctsEntryId) {
      const target = byId.get(entry.correctsEntryId);
      if (target && !isRecordedPhysicalQuality(target)) {
        excludedEntryCount += 1;
        continue;
      }
      effectiveEntries.push({
        entry,
        resolvedCategory: target ? target.category : entry.category,
        resolvedTransactionType: target ? target.transactionType : "INFLOW",
        signedVolumeL: entry.volumeL,
        signedCostPaisa: entry.costPaisa ?? 0,
      });
      continue;
    }

    effectiveEntries.push({
      entry,
      resolvedCategory: entry.category,
      resolvedTransactionType: entry.transactionType,
      signedVolumeL: entry.volumeL,
      signedCostPaisa: entry.costPaisa ?? 0,
    });
  }

  return { effectiveEntries, excludedEntryCount };
}

function summarizeProvenance(classes: DataProvenanceClass[]): DataProvenanceClass | "MIXED" | "MISSING_DATA" {
  const unique = Array.from(new Set(classes));
  if (unique.length === 0) return "MISSING_DATA";
  if (unique.length === 1) return unique[0];
  return "MIXED";
}

/**
 * Computes tanker supply dependency strictly from recorded physical supply inflows.
 * Never includes modeled harvesting potential or missing/duplicate records.
 */
export function calculateTankerDependency(
  entries: WaterLedgerEntryRecord[]
): TankerDependencyResult {
  const { effectiveEntries, excludedEntryCount } = resolveEffectivePhysicalEntries(entries);
  const notes: string[] = [];

  let municipalInflowL = 0;
  let tankerVolumeL = 0;
  let rainwaterCaptureL = 0;
  let borewellInflowL = 0;
  let stpRecycledInflowL = 0;
  const provenanceUsed: DataProvenanceClass[] = [];

  for (const item of effectiveEntries) {
    if (item.resolvedTransactionType !== "INFLOW") {
      continue;
    }
    provenanceUsed.push(item.entry.provenanceClass);
    switch (item.resolvedCategory) {
      case "MUNICIPAL":
        municipalInflowL += item.signedVolumeL;
        break;
      case "TANKER":
        tankerVolumeL += item.signedVolumeL;
        break;
      case "RAINWATER_CAPTURE":
        rainwaterCaptureL += item.signedVolumeL;
        break;
      case "BOREWELL":
      case "GROUNDWATER_EXTRACTION":
        borewellInflowL += item.signedVolumeL;
        break;
      case "RECYCLED_STP":
        stpRecycledInflowL += item.signedVolumeL;
        break;
      default:
        break;
    }
  }

  const clampZero = (v: number, label: string): number => {
    if (v < 0) {
      notes.push(`${label} net adjustment went below zero (${v.toFixed(1)} L); clamped to 0 L.`);
      return 0;
    }
    return Math.round(v * 1000) / 1000;
  };

  municipalInflowL = clampZero(municipalInflowL, "Municipal inflow");
  tankerVolumeL = clampZero(tankerVolumeL, "Tanker inflow");
  rainwaterCaptureL = clampZero(rainwaterCaptureL, "Rainwater capture");
  borewellInflowL = clampZero(borewellInflowL, "Borewell/groundwater inflow");
  stpRecycledInflowL = clampZero(stpRecycledInflowL, "Recycled STP inflow");

  const totalSupplyInflowL =
    Math.round(
      (municipalInflowL +
        tankerVolumeL +
        rainwaterCaptureL +
        borewellInflowL +
        stpRecycledInflowL) *
        1000
    ) / 1000;

  if (excludedEntryCount > 0) {
    notes.push(
      `${excludedEntryCount} ledger record(s) excluded due to duplicate/missing quality state or modeled-only provenance.`
    );
  }

  if (totalSupplyInflowL <= 0) {
    notes.push("Insufficient evidence: no recorded supply inflows available to compute tanker dependency.");
    return {
      status: "INSUFFICIENT_EVIDENCE",
      tankerDependencyPct: null,
      tankerVolumeL: 0,
      totalSupplyInflowL: 0,
      municipalInflowL: 0,
      rainwaterCaptureL: 0,
      borewellInflowL: 0,
      stpRecycledInflowL: 0,
      excludedEntryCount,
      provenanceLabel: "MISSING_DATA",
      notes,
    };
  }

  const tankerDependencyPct = Math.min(
    100,
    Math.round((tankerVolumeL / totalSupplyInflowL) * 1000) / 10
  );

  return {
    status: excludedEntryCount > 0 ? "PARTIAL" : "SUFFICIENT",
    tankerDependencyPct,
    tankerVolumeL,
    totalSupplyInflowL,
    municipalInflowL,
    rainwaterCaptureL,
    borewellInflowL,
    stpRecycledInflowL,
    excludedEntryCount,
    provenanceLabel: summarizeProvenance(provenanceUsed),
    notes,
  };
}

import type { BuildingRecord } from "./buildingTypes";
import type {
  AssetInspectionRecord,
  MaintenanceScheduleRecord,
  MaintenanceWaterAssetRecord,
  MaintenanceWorkOrderRecord,
} from "./maintenanceTypes";
import type {
  DimensionEvidenceItem,
  EvaluatePerformanceRatingInput,
  EvidenceCoverageReport,
  EvidenceProvenanceTag,
  EvidenceVerificationStatus,
  RatingMethodologyConfig,
} from "./ratingTypes";
import type { WaterLedgerEntryRecord } from "./waterLedgerTypes";

export function isProvenanceEligibleForOperationalRating(
  tag: string | null | undefined,
  allowDemoEvidence: boolean = false
): boolean {
  if (!tag) return false;
  if (tag === "MEASURED" || tag === "RECORDED" || tag === "USER_PROVIDED") {
    return true;
  }
  if (allowDemoEvidence && tag === "DEMONSTRATION") {
    return true;
  }
  // ESTIMATED, SIMULATED, PREDICTED, ASSUMED, MISSING DATA are strictly excluded
  return false;
}

export function classifyScalarEvidenceProvenance(
  rawTag: string | null | undefined,
  allowDemoEvidence: boolean = false
): {
  eligible: boolean;
  provenance: EvidenceProvenanceTag;
  sourceProvenanceClass: string;
  verificationStatus: EvidenceVerificationStatus;
} {
  if (!rawTag) {
    return {
      eligible: false,
      provenance: "MISSING DATA",
      sourceProvenanceClass: "MISSING DATA",
      verificationStatus: "UNVERIFIED",
    };
  }
  if (rawTag === "MEASURED") {
    return {
      eligible: true,
      provenance: "MEASURED",
      sourceProvenanceClass: "MEASURED",
      verificationStatus: "INDEPENDENTLY_VERIFIED",
    };
  }
  if (rawTag === "RECORDED") {
    return {
      eligible: true,
      provenance: "RECORDED",
      sourceProvenanceClass: "RECORDED",
      verificationStatus: "DOCUMENTED_RECORD",
    };
  }
  // User-entered values are strictly classified as RECORDED (self-reported), NEVER promoted to MEASURED
  if (rawTag === "USER_PROVIDED") {
    return {
      eligible: true,
      provenance: "RECORDED",
      sourceProvenanceClass: "USER_PROVIDED",
      verificationStatus: "SELF_REPORTED_UNVERIFIED",
    };
  }
  if (rawTag === "DEMONSTRATION") {
    return allowDemoEvidence
      ? {
          eligible: true,
          provenance: "DEMONSTRATION",
          sourceProvenanceClass: "DEMONSTRATION",
          verificationStatus: "DEMONSTRATION",
        }
      : {
          eligible: false,
          provenance: "MISSING DATA",
          sourceProvenanceClass: "DEMONSTRATION",
          verificationStatus: "UNVERIFIED",
        };
  }
  return {
    eligible: false,
    provenance: (rawTag as EvidenceProvenanceTag) || "MISSING DATA",
    sourceProvenanceClass: rawTag,
    verificationStatus: "UNVERIFIED",
  };
}

export function classifyLedgerEntryProvenance(
  entry: WaterLedgerEntryRecord,
  allowDemoEvidence: boolean = false
): {
  eligible: boolean;
  provenance: EvidenceProvenanceTag;
  sourceProvenanceClass: string;
  verificationStatus: EvidenceVerificationStatus;
} {
  if (!isQualityEligibleForRating(entry) || entry.measurementMethod === "ESTIMATED_PROXY") {
    return {
      eligible: false,
      provenance: "ESTIMATED",
      sourceProvenanceClass: entry.provenanceClass,
      verificationStatus: "UNVERIFIED",
    };
  }

  if (entry.provenanceClass === "MEASURED") {
    return {
      eligible: true,
      provenance: "MEASURED",
      sourceProvenanceClass: "MEASURED",
      verificationStatus: "INDEPENDENTLY_VERIFIED",
    };
  }

  if (entry.provenanceClass === "USER_PROVIDED") {
    return {
      eligible: true,
      provenance: "RECORDED",
      sourceProvenanceClass: "USER_PROVIDED",
      verificationStatus:
        entry.measurementMethod === "TANKER_INVOICE" ||
        entry.measurementMethod === "UTILITY_BILL"
          ? "DOCUMENTED_RECORD"
          : "SELF_REPORTED_UNVERIFIED",
    };
  }

  return classifyScalarEvidenceProvenance(entry.provenanceClass, allowDemoEvidence);
}

export function isQualityEligibleForRating(entry: WaterLedgerEntryRecord): boolean {
  if (
    entry.qualityState === "DUPLICATE_EXCLUDED" ||
    entry.qualityState === "MISSING" ||
    entry.qualityState === "INVALID" ||
    entry.qualityState === "INSUFFICIENT_EVIDENCE" ||
    entry.qualityState === "ESTIMATED"
  ) {
    return false;
  }
  return true;
}

export function filterLedgerByPeriodAndBoundary(params: {
  entries: WaterLedgerEntryRecord[];
  scope: "BUILDING" | "ORGANIZATION";
  organizationId: string | null;
  buildingIds: Set<string>;
  periodStart: string;
  periodEnd: string;
  allowDemoEvidence?: boolean;
}): {
  eligibleEntries: WaterLedgerEntryRecord[];
  estimatedOnlyEntries: WaterLedgerEntryRecord[];
  simulatedOnlyEntries: WaterLedgerEntryRecord[];
  outOfPeriodCount: number;
} {
  const startMs = Date.parse(params.periodStart);
  const endMs = Date.parse(params.periodEnd);

  const eligibleEntries: WaterLedgerEntryRecord[] = [];
  const estimatedOnlyEntries: WaterLedgerEntryRecord[] = [];
  const simulatedOnlyEntries: WaterLedgerEntryRecord[] = [];
  let outOfPeriodCount = 0;

  for (const e of params.entries) {
    // Boundary verification
    if (params.scope === "BUILDING") {
      if (!e.buildingId || !params.buildingIds.has(e.buildingId)) {
        continue;
      }
      if (e.waterAssetScope === "ORGANIZATION_SHARED") {
        // Shared cistern ledger entries belong to society scope unless explicitly attributed
        continue;
      }
    } else if (params.organizationId && e.organizationId && e.organizationId !== params.organizationId) {
      continue;
    }

    const entryMs = Date.parse(e.entryDate);
    if (Number.isNaN(entryMs) || entryMs < startMs || entryMs > endMs) {
      outOfPeriodCount += 1;
      continue;
    }

    if (e.provenanceClass === "SIMULATED" || e.provenanceClass === "PREDICTED") {
      simulatedOnlyEntries.push(e);
      continue;
    }
    if (
      e.provenanceClass === "ASSUMED" ||
      e.qualityState === "ESTIMATED" ||
      e.measurementMethod === "ESTIMATED_PROXY"
    ) {
      estimatedOnlyEntries.push(e);
      continue;
    }
    const classified = classifyLedgerEntryProvenance(e, Boolean(params.allowDemoEvidence));
    if (!classified.eligible) {
      continue;
    }
    eligibleEntries.push(e);
  }

  return {
    eligibleEntries,
    estimatedOnlyEntries,
    simulatedOnlyEntries,
    outOfPeriodCount,
  };
}

export function checkReportingPeriodCompatibility(input: {
  reportingPeriodStart: string;
  reportingPeriodEnd: string;
  capturePeriodStart?: string | null;
  capturePeriodEnd?: string | null;
  demandPeriodStart?: string | null;
  demandPeriodEnd?: string | null;
}): { compatible: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const rStart = Date.parse(input.reportingPeriodStart);
  const rEnd = Date.parse(input.reportingPeriodEnd);

  if (Number.isNaN(rStart) || Number.isNaN(rEnd) || rEnd < rStart) {
    reasons.push("Invalid reporting period range.");
    return { compatible: false, reasons };
  }

  if (input.capturePeriodStart && input.capturePeriodEnd) {
    const cStart = Date.parse(input.capturePeriodStart);
    const cEnd = Date.parse(input.capturePeriodEnd);
    if (
      Number.isNaN(cStart) ||
      Number.isNaN(cEnd) ||
      Math.abs(cStart - rStart) > 86400000 ||
      Math.abs(cEnd - rEnd) > 86400000
    ) {
      reasons.push(
        `Capture evidence period (${input.capturePeriodStart.slice(0, 10)}..${input.capturePeriodEnd.slice(0, 10)}) does not align with reporting period (${input.reportingPeriodStart.slice(0, 10)}..${input.reportingPeriodEnd.slice(0, 10)}).`
      );
    }
  }

  if (input.demandPeriodStart && input.demandPeriodEnd) {
    const dStart = Date.parse(input.demandPeriodStart);
    const dEnd = Date.parse(input.demandPeriodEnd);
    if (
      Number.isNaN(dStart) ||
      Number.isNaN(dEnd) ||
      Math.abs(dStart - rStart) > 86400000 ||
      Math.abs(dEnd - rEnd) > 86400000
    ) {
      reasons.push(
        `Demand evidence period (${input.demandPeriodStart.slice(0, 10)}..${input.demandPeriodEnd.slice(0, 10)}) does not align with reporting period.`
      );
    }
  }

  return { compatible: reasons.length === 0, reasons };
}

function summarizeClassifiedGroup(
  entries: WaterLedgerEntryRecord[],
  allowDemo: boolean
): {
  provenance: EvidenceProvenanceTag;
  sourceProvenanceClass: string;
  verificationStatus: EvidenceVerificationStatus;
} {
  if (entries.length === 0) {
    return {
      provenance: "MISSING DATA",
      sourceProvenanceClass: "MISSING DATA",
      verificationStatus: "UNVERIFIED",
    };
  }
  const classified = entries.map((e) => classifyLedgerEntryProvenance(e, allowDemo));
  const allDemo = classified.every((c) => c.provenance === "DEMONSTRATION");
  if (allDemo) {
    return {
      provenance: "DEMONSTRATION",
      sourceProvenanceClass: "DEMONSTRATION",
      verificationStatus: "DEMONSTRATION",
    };
  }
  const allMeasured = classified.every((c) => c.provenance === "MEASURED");
  if (allMeasured) {
    return {
      provenance: "MEASURED",
      sourceProvenanceClass: "MEASURED",
      verificationStatus: "INDEPENDENTLY_VERIFIED",
    };
  }
  const anySelfReported = classified.some(
    (c) => c.verificationStatus === "SELF_REPORTED_UNVERIFIED"
  );
  return {
    provenance: "RECORDED",
    sourceProvenanceClass: Array.from(new Set(classified.map((c) => c.sourceProvenanceClass))).join("+"),
    verificationStatus: anySelfReported ? "SELF_REPORTED_UNVERIFIED" : "DOCUMENTED_RECORD",
  };
}

export function evaluateEvidenceCoverage(params: {
  input: EvaluatePerformanceRatingInput;
  buildings: BuildingRecord[];
  scopedAssets: MaintenanceWaterAssetRecord[];
  scopedInspections: AssetInspectionRecord[];
  scopedWorkOrders: MaintenanceWorkOrderRecord[];
  scopedSchedules: MaintenanceScheduleRecord[];
  eligibleLedgerEntries: WaterLedgerEntryRecord[];
  estimatedOnlyEntries: WaterLedgerEntryRecord[];
  simulatedOnlyEntries: WaterLedgerEntryRecord[];
  eligibleDimensionKeys: Set<string>;
  methodology: RatingMethodologyConfig;
}): EvidenceCoverageReport {
  const allowDemo = Boolean(params.input.allowDemoEvidence);
  const items: DimensionEvidenceItem[] = [];

  // 1. Period rainfall
  const rainAvailable =
    params.input.periodRainfallMm !== null && Number.isFinite(params.input.periodRainfallMm);
  const rainClassified = rainAvailable
    ? classifyScalarEvidenceProvenance(params.input.periodRainfallProvenance, allowDemo)
    : classifyScalarEvidenceProvenance("MISSING DATA", allowDemo);
  items.push({
    fieldKey: "period_rainfall",
    label: "Period Observed Rainfall (mm)",
    provenance: rainClassified.provenance,
    sourceProvenanceClass: rainClassified.sourceProvenanceClass,
    verificationStatus: rainClassified.verificationStatus,
    eligibleForOperationalRating: rainAvailable && rainClassified.eligible,
    originalSource: params.input.periodRainfallSource ?? null,
    recordedBy: params.input.periodRainfallRecordedBy ?? null,
    recordedAt: params.input.periodRainfallRecordedAt ?? (rainAvailable ? params.input.reportingPeriodEnd : null),
    measurementTimestamp:
      params.input.periodRainfallMeasuredAt ?? (rainAvailable ? params.input.reportingPeriodEnd : null),
    sourceDescription: params.input.periodRainfallSource || "Rainfall input",
  });

  // 2. Catchment geometry
  const hasRoof = params.buildings.some(
    (b) => b.roofAreaSqM > 0 && b.runoffCoefficient >= 0.1 && b.collectionEfficiency >= 0.5
  );
  const roofParamProv = params.buildings[0]?.parameterProvenance?.roofArea;
  const roofClassified = hasRoof
    ? classifyScalarEvidenceProvenance(roofParamProv ?? "RECORDED", allowDemo)
    : classifyScalarEvidenceProvenance("MISSING DATA", allowDemo);
  items.push({
    fieldKey: "catchment_geometry",
    label: "Catchment Area & Runoff Parameters",
    provenance: hasRoof ? (roofClassified.eligible ? roofClassified.provenance : "RECORDED") : "MISSING DATA",
    sourceProvenanceClass: roofParamProv ?? "ASSUMED",
    verificationStatus: hasRoof
      ? roofClassified.eligible
        ? roofClassified.verificationStatus
        : "SELF_REPORTED_UNVERIFIED"
      : "UNVERIFIED",
    eligibleForOperationalRating: hasRoof,
    originalSource: params.buildings[0]?.buildingKey ?? "Building profile",
    recordedBy: params.buildings[0]?.ownerActorId ?? null,
    recordedAt: params.buildings[0]?.updatedAt ?? null,
    measurementTimestamp: null,
    sourceDescription: `${params.buildings.length} building catchment profile(s)`,
  });

  // 3. Recorded rainwater capture
  const eligibleCapture = params.eligibleLedgerEntries.filter(
    (e) => e.category === "RAINWATER_CAPTURE" && e.transactionType === "INFLOW"
  );
  const simCapture = params.simulatedOnlyEntries.filter((e) => e.category === "RAINWATER_CAPTURE");
  const estCapture = params.estimatedOnlyEntries.filter((e) => e.category === "RAINWATER_CAPTURE");
  const capSummary =
    eligibleCapture.length > 0
      ? summarizeClassifiedGroup(eligibleCapture, allowDemo)
      : {
          provenance: (simCapture.length > 0
            ? "SIMULATED"
            : estCapture.length > 0
            ? "ESTIMATED"
            : "MISSING DATA") as EvidenceProvenanceTag,
          sourceProvenanceClass:
            simCapture.length > 0 ? "SIMULATED" : estCapture.length > 0 ? "ESTIMATED" : "MISSING DATA",
          verificationStatus: "UNVERIFIED" as EvidenceVerificationStatus,
        };

  items.push({
    fieldKey: "recorded_rainwater_capture",
    label: "Recorded Rainwater Capture Volume",
    provenance: capSummary.provenance,
    sourceProvenanceClass: capSummary.sourceProvenanceClass,
    verificationStatus: capSummary.verificationStatus,
    eligibleForOperationalRating: eligibleCapture.length > 0,
    originalSource: eligibleCapture[0]?.sourceLabel ?? null,
    recordedBy: eligibleCapture[0]?.createdBy ?? null,
    recordedAt: eligibleCapture[0]?.recordedAt ?? eligibleCapture[0]?.createdAt ?? null,
    measurementTimestamp: eligibleCapture[0]?.entryDate ?? null,
    sourceDescription: `${eligibleCapture.length} eligible ledger inflow(s)`,
  });

  // 4. Recorded reuse & total consumption
  const eligibleReuse = params.eligibleLedgerEntries.filter(
    (e) => e.category === "RAINWATER_REUSE" || e.transactionType === "REUSE"
  );
  const eligibleConsumption = params.eligibleLedgerEntries.filter(
    (e) => e.transactionType === "CONSUMPTION"
  );
  const hasBothReuseDemand = eligibleReuse.length > 0 && eligibleConsumption.length > 0;
  const estReuseOrDemand = params.estimatedOnlyEntries.filter(
    (e) =>
      e.category === "RAINWATER_REUSE" ||
      e.transactionType === "REUSE" ||
      e.transactionType === "CONSUMPTION"
  );
  const simReuseOrDemand = params.simulatedOnlyEntries.filter(
    (e) =>
      e.category === "RAINWATER_REUSE" ||
      e.transactionType === "REUSE" ||
      e.transactionType === "CONSUMPTION"
  );
  const reuseSummary = hasBothReuseDemand
    ? summarizeClassifiedGroup([...eligibleReuse, ...eligibleConsumption], allowDemo)
    : {
        provenance: (simReuseOrDemand.length > 0
          ? "SIMULATED"
          : estReuseOrDemand.length > 0
          ? "ESTIMATED"
          : "MISSING DATA") as EvidenceProvenanceTag,
        sourceProvenanceClass:
          simReuseOrDemand.length > 0
            ? "SIMULATED"
            : estReuseOrDemand.length > 0
            ? "ESTIMATED"
            : "MISSING DATA",
        verificationStatus: "UNVERIFIED" as EvidenceVerificationStatus,
      };

  items.push({
    fieldKey: "recorded_reuse_and_demand",
    label: "Recorded Reuse & Total Water Consumption",
    provenance: reuseSummary.provenance,
    sourceProvenanceClass: reuseSummary.sourceProvenanceClass,
    verificationStatus: reuseSummary.verificationStatus,
    eligibleForOperationalRating: hasBothReuseDemand,
    originalSource: eligibleReuse[0]?.sourceLabel ?? eligibleConsumption[0]?.sourceLabel ?? null,
    recordedBy: eligibleReuse[0]?.createdBy ?? eligibleConsumption[0]?.createdBy ?? null,
    recordedAt: eligibleReuse[0]?.recordedAt ?? eligibleConsumption[0]?.recordedAt ?? null,
    measurementTimestamp: eligibleReuse[0]?.entryDate ?? eligibleConsumption[0]?.entryDate ?? null,
    sourceDescription: `${eligibleReuse.length} reuse & ${eligibleConsumption.length} demand record(s)`,
  });

  // 5. Storage & balance telemetry
  const closingRawProv = params.input.observedClosingStorageProvenance ?? "RECORDED";
  const closingClassified =
    params.input.observedClosingStorageL != null
      ? classifyScalarEvidenceProvenance(closingRawProv, allowDemo)
      : classifyScalarEvidenceProvenance("MISSING DATA", allowDemo);
  const hasClosingObs =
    params.input.observedClosingStorageL != null && closingClassified.eligible;
  const hasTankTelemetry =
    params.buildings.some((b) => b.currentStorageLevelL != null) ||
    params.scopedAssets.some((a) => a.currentLevelL != null);
  const storageEligible =
    hasClosingObs || (hasTankTelemetry && params.eligibleLedgerEntries.length > 0);
  const fallbackLedgerSummary = summarizeClassifiedGroup(params.eligibleLedgerEntries, allowDemo);

  items.push({
    fieldKey: "storage_and_balance_telemetry",
    label: "Storage Level & Mass-Balance Evidence",
    provenance: hasClosingObs
      ? closingClassified.provenance
      : storageEligible
      ? fallbackLedgerSummary.provenance === "MEASURED"
        ? "RECORDED"
        : fallbackLedgerSummary.provenance
      : params.input.observedClosingStorageL != null
      ? closingClassified.provenance
      : "MISSING DATA",
    sourceProvenanceClass: hasClosingObs
      ? closingClassified.sourceProvenanceClass
      : storageEligible
      ? "TANK_LEVEL_TELEMETRY"
      : closingClassified.sourceProvenanceClass,
    verificationStatus: hasClosingObs
      ? closingClassified.verificationStatus
      : storageEligible
      ? "SELF_REPORTED_UNVERIFIED"
      : "UNVERIFIED",
    eligibleForOperationalRating: storageEligible,
    originalSource: params.input.observedClosingStorageSource ?? "Storage tank telemetry",
    recordedBy: params.input.observedClosingStorageRecordedBy ?? null,
    recordedAt: params.input.observedClosingStorageRecordedAt ?? params.input.observedClosingStorageTimestamp ?? null,
    measurementTimestamp: params.input.observedClosingStorageTimestamp ?? null,
    sourceDescription: storageEligible
      ? "Tank gauge & ledger mass-balance records"
      : "Missing closing storage observation or tank telemetry",
  });

  // 6. Asset inspections & maintenance logs
  const inspectedAssets = params.scopedAssets.filter(
    (a) => a.lastInspectionDate != null && a.conditionState !== "UNKNOWN"
  );
  const maintEligible =
    params.scopedAssets.length > 0 &&
    (inspectedAssets.length > 0 || params.scopedInspections.length > 0);
  const inspProv = params.scopedInspections[0]?.provenanceClass;
  const inspClassified = maintEligible
    ? classifyScalarEvidenceProvenance(
        allowDemo && params.input.isDemo ? "DEMONSTRATION" : inspProv ?? "USER_PROVIDED",
        allowDemo
      )
    : classifyScalarEvidenceProvenance("MISSING DATA", allowDemo);

  items.push({
    fieldKey: "asset_inspections_and_maintenance",
    label: "Inspected Infrastructure & Maintenance History",
    provenance: maintEligible ? inspClassified.provenance : "MISSING DATA",
    sourceProvenanceClass: inspProv ?? (maintEligible ? "USER_PROVIDED" : "MISSING DATA"),
    verificationStatus: maintEligible ? inspClassified.verificationStatus : "UNVERIFIED",
    eligibleForOperationalRating: maintEligible,
    originalSource: params.scopedInspections[0]?.evidenceRef ?? params.scopedAssets[0]?.name ?? null,
    recordedBy: params.scopedInspections[0]?.inspectorActorId ?? null,
    recordedAt: params.scopedInspections[0]?.createdAt ?? null,
    measurementTimestamp: params.scopedInspections[0]?.inspectionDate ?? null,
    sourceDescription: `${inspectedAssets.length}/${params.scopedAssets.length} assets inspected; ${params.scopedWorkOrders.length} work orders; ${params.scopedSchedules.length} schedules`,
  });

  const requiredDataFields = items.map((i) => i.fieldKey);
  const availableDataFields = items
    .filter((i) => i.provenance !== "MISSING DATA")
    .map((i) => i.fieldKey);
  const eligibleDataFields = items
    .filter((i) => i.eligibleForOperationalRating)
    .map((i) => i.fieldKey);
  const missingDataFields = items
    .filter((i) => i.provenance === "MISSING DATA")
    .map((i) => i.fieldKey);
  const estimatedOnlyFields = items
    .filter((i) => i.provenance === "ESTIMATED" || i.provenance === "ASSUMED")
    .map((i) => i.fieldKey);
  const simulatedOnlyFields = items
    .filter((i) => i.provenance === "SIMULATED" || i.provenance === "PREDICTED")
    .map((i) => i.fieldKey);

  const evidenceCoveragePct = Math.round((eligibleDataFields.length / requiredDataFields.length) * 1000) / 10;

  const periodCheck = checkReportingPeriodCompatibility(params.input);
  const reportingPeriodCoveragePct = periodCheck.compatible
    ? Math.min(100, Math.round((eligibleDataFields.length / requiredDataFields.length) * 1000) / 10)
    : 0;

  const eligibleDimensionCount = params.eligibleDimensionKeys.size;
  const hasCoreFlowDimension =
    params.eligibleDimensionKeys.has("CAPTURE_EFFECTIVENESS") ||
    params.eligibleDimensionKeys.has("REUSE_DEMAND_OFFSET");

  const ineligibilityReasons: string[] = [...periodCheck.reasons];
  if (eligibleDimensionCount < params.methodology.minimumEligibleDimensions) {
    ineligibilityReasons.push(
      `Only ${eligibleDimensionCount} of 5 dimensions have eligible operational evidence (minimum required: ${params.methodology.minimumEligibleDimensions}).`
    );
  }
  if (params.methodology.requireCoreWaterFlowDimension && !hasCoreFlowDimension) {
    ineligibilityReasons.push(
      "Neither Rainwater Capture Effectiveness nor Rainwater Reuse & Demand Offset has verified recorded operational evidence. Installed hardware alone cannot generate a rating."
    );
  }
  if (evidenceCoveragePct < params.methodology.minimumEvidenceCoveragePct) {
    ineligibilityReasons.push(
      `Eligible evidence coverage is ${evidenceCoveragePct}% (minimum required: ${params.methodology.minimumEvidenceCoveragePct}%).`
    );
  }

  return {
    requiredDataFields,
    availableDataFields,
    eligibleDataFields,
    missingDataFields,
    estimatedOnlyFields,
    simulatedOnlyFields,
    reportingPeriodStart: params.input.reportingPeriodStart,
    reportingPeriodEnd: params.input.reportingPeriodEnd,
    reportingPeriodCompatible: periodCheck.compatible,
    reportingPeriodCoveragePct,
    evidenceCoveragePct,
    eligibleDimensionCount,
    totalDimensions: 5,
    meetsMinimumEvidenceRequirements:
      ineligibilityReasons.length === 0 &&
      eligibleDimensionCount >= params.methodology.minimumEligibleDimensions &&
      (!params.methodology.requireCoreWaterFlowDimension || hasCoreFlowDimension) &&
      evidenceCoveragePct >= params.methodology.minimumEvidenceCoveragePct,
    ineligibilityReasons,
    evidenceItems: items,
  };
}

import {
  buildBuildingCatchments,
  buildOrganizationCatchments,
  evaluateRainwaterCapture,
} from "./captureOptimizer";
import {
  buildMaintenanceIntelligenceSummary,
  buildDemoGreenResidencyMaintenancePortfolio,
  deduplicateMaintenanceAssets,
} from "./maintenanceIntelligence";
import {
  DEFAULT_METHODOLOGY_VERSION,
  DEMO_RATING_BANNER,
  PROVISIONAL_RATING_BRANDING,
  PROVISIONAL_RATING_DISCLAIMER,
  getRatingMethodology,
  mapScoreToStarBand,
} from "./ratingMethodology";
import {
  checkReportingPeriodCompatibility,
  classifyLedgerEntryProvenance,
  classifyScalarEvidenceProvenance,
  evaluateEvidenceCoverage,
  filterLedgerByPeriodAndBoundary,
  isProvenanceEligibleForOperationalRating,
} from "./ratingEvidence";
import type {
  DimensionScoreResult,
  EvaluatePerformanceRatingInput,
  EvidenceProvenanceTag,
  EvidenceVerificationStatus,
  PerformanceRatingResult,
  RatingDimensionKey,
  RatingRecommendationItem,
  RatingStatus,
} from "./ratingTypes";
import { computeRatingInputHash } from "./ratingValidation";
import {
  buildDemoGreenResidencyDashboard,
  deduplicateBuildings,
} from "./societyAggregation";
import { buildStorageCapacitySummary } from "./storageOptimizer";
import { calculateWaterAccountingBalance } from "./waterAccountingBalance";
import { calculateRainwaterDemandOffset } from "./waterDemandOffset";
import { DEMO_GREEN_RESIDENCY_WATER_LEDGER, type WaterLedgerEntryRecord } from "./waterLedgerTypes";

const CONDITION_SCORE_MAP: Record<string, number> = {
  EXCELLENT: 100,
  GOOD: 85,
  FAIR: 65,
  POOR: 35,
  CRITICAL: 10,
};

const AVAILABILITY_MULTIPLIER: Record<string, number> = {
  OPERATIONAL: 1.0,
  NEEDS_INSPECTION: 0.9,
  DEGRADED: 0.75,
  UNDER_MAINTENANCE: 0.65,
  OUT_OF_SERVICE: 0.25,
  OFFLINE: 0.25,
};

function clamp100(v: number): number {
  return Math.max(0, Math.min(100, v));
}

function summarizeLedgerProvenance(
  entries: WaterLedgerEntryRecord[],
  allowDemo: boolean
): {
  provenance: EvidenceProvenanceTag | "MIXED";
  verificationStatus: EvidenceVerificationStatus;
  containsSelfReported: boolean;
} {
  if (entries.length === 0) {
    return {
      provenance: "MISSING DATA",
      verificationStatus: "UNVERIFIED",
      containsSelfReported: false,
    };
  }
  const classified = entries.map((e) => classifyLedgerEntryProvenance(e, allowDemo));
  const tags = Array.from(new Set(classified.map((c) => c.provenance)));
  const containsSelfReported = classified.some(
    (c) => c.verificationStatus === "SELF_REPORTED_UNVERIFIED"
  );
  const allDemo = tags.length === 1 && tags[0] === "DEMONSTRATION";
  if (allDemo) {
    return {
      provenance: "DEMONSTRATION",
      verificationStatus: "DEMONSTRATION",
      containsSelfReported: false,
    };
  }
  if (tags.length === 1 && tags[0] === "MEASURED") {
    return {
      provenance: "MEASURED",
      verificationStatus: "INDEPENDENTLY_VERIFIED",
      containsSelfReported: false,
    };
  }
  if (tags.length === 1 && tags[0] === "RECORDED") {
    return {
      provenance: "RECORDED",
      verificationStatus: containsSelfReported ? "SELF_REPORTED_UNVERIFIED" : "DOCUMENTED_RECORD",
      containsSelfReported,
    };
  }
  return {
    provenance: "MIXED",
    verificationStatus: containsSelfReported ? "SELF_REPORTED_UNVERIFIED" : "DOCUMENTED_RECORD",
    containsSelfReported,
  };
}

/**
 * Evaluates the deterministic 5-Dimension Provisional Water Performance Rating
 * for an individual Building or Housing Society / Organization.
 *
 * Key Guarantees:
 * - Never awards operational points for SIMULATED / PREDICTED / ASSUMED data or mere installed hardware.
 * - Keeps missing data distinct from zero (`NOT_RATED` when minimum evidence is unmet).
 * - Never silently redistributes weights of unassessed dimensions.
 * - Counts shared assets strictly once at organization scope and excludes them from buildings without attribution.
 */
export function evaluatePerformanceRating(
  input: EvaluatePerformanceRatingInput
): PerformanceRatingResult {
  const methodology = getRatingMethodology(
    input.methodologyVersion ?? DEFAULT_METHODOLOGY_VERSION
  );
  const allowDemo = Boolean(input.allowDemoEvidence && input.isDemo);
  const uniqueBuildings = deduplicateBuildings(input.buildings);
  const buildingIds = new Set(uniqueBuildings.map((b) => b.id));
  const orgId = input.organization?.id ?? uniqueBuildings[0]?.organizationId ?? null;

  // Scope water assets cleanly: BUILDING ignores ORGANIZATION_SHARED; ORGANIZATION deduplicates shared assets
  const scopedRawAssets =
    input.scope === "BUILDING"
      ? input.waterAssets.filter(
          (a) => a.ownershipScope === "BUILDING" && (!a.buildingId || buildingIds.has(a.buildingId))
        )
      : input.waterAssets;
  const scopedAssets = deduplicateMaintenanceAssets(scopedRawAssets);
  const scopedAssetIds = new Set(scopedAssets.map((a) => a.id));

  const scopedInspections = input.inspections.filter((i) => scopedAssetIds.has(i.waterAssetId));
  const scopedWorkOrders = input.workOrders.filter((w) => scopedAssetIds.has(w.waterAssetId));
  const scopedSchedules = input.schedules.filter((s) => scopedAssetIds.has(s.waterAssetId));

  // Period & provenance filtering on water ledger
  const ledgerSplit = filterLedgerByPeriodAndBoundary({
    entries: input.ledgerEntries,
    scope: input.scope,
    organizationId: orgId,
    buildingIds,
    periodStart: input.reportingPeriodStart,
    periodEnd: input.reportingPeriodEnd,
    allowDemoEvidence: allowDemo,
  });

  const periodCheck = checkReportingPeriodCompatibility(input);

  const weightByKey = new Map(methodology.weights.map((w) => [w.key, w]));
  const dimensions: DimensionScoreResult[] = [];
  const exclusionReasons: string[] = [];
  const limitations: string[] = [];
  const recommendations: RatingRecommendationItem[] = [];
  const provenanceSummary: Record<RatingDimensionKey, EvidenceProvenanceTag | "MIXED"> = {
    CAPTURE_EFFECTIVENESS: "MISSING DATA",
    REUSE_DEMAND_OFFSET: "MISSING DATA",
    STORAGE_WATER_BALANCE: "MISSING DATA",
    INFRASTRUCTURE_CONDITION: "MISSING DATA",
    MAINTENANCE_RELIABILITY: "MISSING DATA",
  };
  const eligibleDimKeys = new Set<string>();

  // =========================================================================
  // DIMENSION 1: RAINWATER CAPTURE EFFECTIVENESS (25%)
  // =========================================================================
  const wCap = weightByKey.get("CAPTURE_EFFECTIVENESS")!;
  const catchments =
    input.scope === "BUILDING" && uniqueBuildings[0]
      ? buildBuildingCatchments(uniqueBuildings[0])
      : buildOrganizationCatchments(uniqueBuildings);

  const captureEntries = ledgerSplit.eligibleEntries.filter(
    (e) => e.category === "RAINWATER_CAPTURE" && e.transactionType === "INFLOW"
  );
  const actualCaptureL = captureEntries.reduce((s, e) => s + e.volumeL, 0);

  const rainClassified =
    input.periodRainfallMm !== null && Number.isFinite(input.periodRainfallMm)
      ? classifyScalarEvidenceProvenance(input.periodRainfallProvenance, allowDemo)
      : classifyScalarEvidenceProvenance("MISSING DATA", allowDemo);
  const rainfallEligible =
    input.periodRainfallMm !== null &&
    Number.isFinite(input.periodRainfallMm) &&
    rainClassified.eligible;

  const simCaptureOnly = ledgerSplit.simulatedOnlyEntries.some(
    (e) => e.category === "RAINWATER_CAPTURE"
  );
  const estCaptureOnly = ledgerSplit.estimatedOnlyEntries.some(
    (e) => e.category === "RAINWATER_CAPTURE"
  );

  const captureSummary = evaluateRainwaterCapture({
    scope: input.scope,
    catchments,
    templateBuilding: uniqueBuildings[0] ?? null,
    rainfallMm: input.periodRainfallMm,
    actualMeasuredCaptureL: captureEntries.length > 0 ? actualCaptureL : null,
  });

  if (!periodCheck.compatible) {
    dimensions.push({
      key: wCap.key,
      label: wCap.label,
      weightPct: wCap.weightPct,
      status: "UNDER_REVIEW",
      rawScore: null,
      score: null,
      weightedContribution: null,
      provenanceSummary: "UNDER_REVIEW",
      positiveContributors: [],
      negativeContributors: periodCheck.reasons,
      exclusionReason: "Capture reporting period does not match overall reporting period.",
      assumptions: [],
    });
    exclusionReasons.push(`Capture Effectiveness: reporting period mismatch.`);
  } else if (
    captureEntries.length > 0 &&
    rainfallEligible &&
    captureSummary.harvestablePotentialL !== null &&
    captureSummary.harvestablePotentialL > 0
  ) {
    const rawPct = clamp100((actualCaptureL / captureSummary.harvestablePotentialL) * 100);
    eligibleDimKeys.add(wCap.key);
    const capLedProv = summarizeLedgerProvenance(captureEntries, allowDemo);
    const combinedCapProv: EvidenceProvenanceTag | "MIXED" =
      capLedProv.provenance === rainClassified.provenance
        ? capLedProv.provenance
        : "MIXED";
    const combinedCapVerif: EvidenceVerificationStatus =
      capLedProv.verificationStatus === "SELF_REPORTED_UNVERIFIED" ||
      rainClassified.verificationStatus === "SELF_REPORTED_UNVERIFIED"
        ? "SELF_REPORTED_UNVERIFIED"
        : capLedProv.verificationStatus === "DEMONSTRATION"
        ? "DEMONSTRATION"
        : capLedProv.provenance === "MEASURED" && rainClassified.provenance === "MEASURED"
        ? "INDEPENDENTLY_VERIFIED"
        : "DOCUMENTED_RECORD";
    provenanceSummary.CAPTURE_EFFECTIVENESS = combinedCapProv;
    const capAssumptions = [...captureSummary.assumptions];
    if (combinedCapVerif === "SELF_REPORTED_UNVERIFIED") {
      capAssumptions.push("Includes user-provided / self-reported records classified as RECORDED (not independently meter-verified).");
    }
    dimensions.push({
      key: wCap.key,
      label: wCap.label,
      weightPct: wCap.weightPct,
      status: "ELIGIBLE_SCORED",
      rawScore: rawPct,
      score: Math.round(rawPct),
      weightedContribution: (rawPct * wCap.weightPct) / 100,
      provenanceSummary: combinedCapProv,
      verificationStatus: combinedCapVerif,
      positiveContributors: [
        `Recorded ${actualCaptureL.toLocaleString("en-IN")} L captured out of ${captureSummary.harvestablePotentialL.toLocaleString("en-IN")} L harvestable potential (${rawPct.toFixed(1)}%).`,
      ],
      negativeContributors:
        rawPct < 60
          ? ["Recorded capture is below 60% of catchment runoff potential; inspect guttering, first-flush bypass losses, or metering completeness."]
          : [],
      exclusionReason: null,
      assumptions: capAssumptions,
    });
  } else {
    const reason = simCaptureOnly
      ? "Only SIMULATED capture data exists; modeled potential never counts as actual operational capture."
      : estCaptureOnly
      ? "Only ESTIMATED proxy capture data exists; excluded from verified operational rating."
      : !rainfallEligible
      ? `Observed rainfall evidence is missing or ineligible (${input.periodRainfallProvenance}).`
      : captureEntries.length === 0
      ? "No verified RAINWATER_CAPTURE ledger inflows recorded in this reporting period."
      : "Zero harvestable potential (zero rainfall or missing roof area) makes capture effectiveness undefined.";

    provenanceSummary.CAPTURE_EFFECTIVENESS = simCaptureOnly
      ? "SIMULATED"
      : estCaptureOnly
      ? "ESTIMATED"
      : "MISSING DATA";

    dimensions.push({
      key: wCap.key,
      label: wCap.label,
      weightPct: wCap.weightPct,
      status: simCaptureOnly ? "EXCLUDED_SIMULATED_ONLY" : "EXCLUDED_INSUFFICIENT_EVIDENCE",
      rawScore: null,
      score: null,
      weightedContribution: null,
      provenanceSummary: provenanceSummary.CAPTURE_EFFECTIVENESS,
      positiveContributors: [],
      negativeContributors: [reason],
      exclusionReason: reason,
      assumptions: [],
    });
    exclusionReasons.push(`Capture Effectiveness: ${reason}`);
    recommendations.push({
      id: "rec-dim1-capture",
      priority: "HIGH",
      linkedDimension: "CAPTURE_EFFECTIVENESS",
      title: "Record Verified Rainwater Capture & Period Rainfall",
      rationale: reason,
      triggerMetric: "RAINWATER_CAPTURE ledger inflow + MEASURED/RECORDED period rainfall",
    });
  }

  // =========================================================================
  // DIMENSION 2: RAINWATER REUSE & DEMAND OFFSET (25%)
  // =========================================================================
  const wReuse = weightByKey.get("REUSE_DEMAND_OFFSET")!;
  // Reuse Checkpoint 3 calculateRainwaterDemandOffset strictly on period-filtered ELIGIBLE records
  // (Normalize DEMONSTRATION tag for demo-only preview runs inside Checkpoint 3 helper if allowDemo)
  const reuseOffsetEntries = allowDemo
    ? ledgerSplit.eligibleEntries.map((e) =>
        e.provenanceClass === "DEMONSTRATION"
          ? { ...e, provenanceClass: "MEASURED" as const }
          : e
      )
    : ledgerSplit.eligibleEntries;

  const offsetRes = calculateRainwaterDemandOffset(reuseOffsetEntries);
  const simReuseOnly = ledgerSplit.simulatedOnlyEntries.some(
    (e) => e.category === "RAINWATER_REUSE" || e.transactionType === "REUSE"
  );
  const estReuseOnly = ledgerSplit.estimatedOnlyEntries.some(
    (e) => e.category === "RAINWATER_REUSE" || e.transactionType === "REUSE"
  );

  // Exclude unverified HVAC cooling reuse if treatment/filtration not active
  const hasAnyFiltration =
    input.hvacCoolingPermitted ?? uniqueBuildings.some((b) => Boolean(b.hasFiltration));
  const excludedHvacReuseL = !hasAnyFiltration
    ? ledgerSplit.eligibleEntries
        .filter(
          (e) =>
            (e.category === "RAINWATER_REUSE" || e.transactionType === "REUSE") &&
            e.usageCategory === "COOLING"
        )
        .reduce((s, e) => s + e.volumeL, 0)
    : 0;

  if (
    periodCheck.compatible &&
    offsetRes.status !== "INSUFFICIENT_EVIDENCE" &&
    offsetRes.totalConsumptionL > 0 &&
    (offsetRes.rainwaterReuseL - excludedHvacReuseL) >= 0 &&
    ledgerSplit.eligibleEntries.some(
      (e) => e.category === "RAINWATER_REUSE" || e.transactionType === "REUSE"
    )
  ) {
    const adjustedReuseL = Math.max(0, offsetRes.rainwaterReuseL - excludedHvacReuseL);
    const rawOffsetPct = clamp100((adjustedReuseL / offsetRes.totalConsumptionL) * 100);
    eligibleDimKeys.add(wReuse.key);
    const reuseEntriesUsed = ledgerSplit.eligibleEntries.filter(
      (e) =>
        e.category === "RAINWATER_REUSE" ||
        e.transactionType === "REUSE" ||
        e.transactionType === "CONSUMPTION"
    );
    const reuseProv = summarizeLedgerProvenance(reuseEntriesUsed, allowDemo);
    provenanceSummary.REUSE_DEMAND_OFFSET = reuseProv.provenance;

    const positives = [
      `Recorded non-potable reuse of ${adjustedReuseL.toLocaleString("en-IN")} L offset ${rawOffsetPct.toFixed(1)}% of ${offsetRes.totalConsumptionL.toLocaleString("en-IN")} L recorded consumption.`,
    ];
    const negatives: string[] = [];
    if (offsetRes.surplusReuseDetected) {
      negatives.push("Recorded reuse exceeded logged consumption (clamped to 100%); audit consumption meters.");
    }
    if (excludedHvacReuseL > 0) {
      negatives.push(
        `Excluded ${excludedHvacReuseL.toLocaleString("en-IN")} L HVAC cooling reuse because filtration/treatment verification is inactive.`
      );
    }

    dimensions.push({
      key: wReuse.key,
      label: wReuse.label,
      weightPct: wReuse.weightPct,
      status: offsetRes.surplusReuseDetected ? "UNDER_REVIEW" : "ELIGIBLE_SCORED",
      rawScore: rawOffsetPct,
      score: Math.round(rawOffsetPct),
      weightedContribution: (rawOffsetPct * wReuse.weightPct) / 100,
      provenanceSummary: reuseProv.provenance,
      verificationStatus: reuseProv.verificationStatus,
      positiveContributors: positives,
      negativeContributors: negatives,
      exclusionReason: null,
      assumptions: [
        "Evaluated strictly over eligible non-potable reuse and recorded consumption.",
        ...(reuseProv.containsSelfReported
          ? ["Contains user-provided / self-reported records classified as RECORDED (not promoted to MEASURED)."]
          : []),
      ],
    });
  } else {
    const reason = simReuseOnly
      ? "Only SIMULATED reuse exists; modeled scenarios cannot earn operational reuse points."
      : estReuseOnly
      ? "Only ESTIMATED proxy reuse/demand records exist; excluded from verified operational rating."
      : "Missing recorded non-potable rainwater reuse or recorded total consumption (zero denominator).";
    provenanceSummary.REUSE_DEMAND_OFFSET = simReuseOnly
      ? "SIMULATED"
      : estReuseOnly
      ? "ESTIMATED"
      : "MISSING DATA";

    dimensions.push({
      key: wReuse.key,
      label: wReuse.label,
      weightPct: wReuse.weightPct,
      status: simReuseOnly ? "EXCLUDED_SIMULATED_ONLY" : "EXCLUDED_INSUFFICIENT_EVIDENCE",
      rawScore: null,
      score: null,
      weightedContribution: null,
      provenanceSummary: provenanceSummary.REUSE_DEMAND_OFFSET,
      positiveContributors: [],
      negativeContributors: [reason],
      exclusionReason: reason,
      assumptions: [],
    });
    exclusionReasons.push(`Reuse & Demand Offset: ${reason}`);
    recommendations.push({
      id: "rec-dim2-reuse",
      priority: "HIGH",
      linkedDimension: "REUSE_DEMAND_OFFSET",
      title: "Log Verified Non-Potable Reuse & Metered Demand",
      rationale: reason,
      triggerMetric: "RAINWATER_REUSE + CONSUMPTION ledger entries",
    });
  }

  // =========================================================================
  // DIMENSION 3: STORAGE & WATER-BALANCE PERFORMANCE (20%)
  // =========================================================================
  const wStor = weightByKey.get("STORAGE_WATER_BALANCE")!;
  const storageCap = buildStorageCapacitySummary({
    scope: input.scope,
    buildings: uniqueBuildings,
    waterAssets: scopedAssets,
  });
  const closingObsEligible =
    input.observedClosingStorageL != null &&
    isProvenanceEligibleForOperationalRating(
      input.observedClosingStorageProvenance ?? "RECORDED",
      allowDemo
    );

  const accountingBalance = calculateWaterAccountingBalance(ledgerSplit.eligibleEntries, {
    openingStorageL: input.openingStorageL ?? storageCap.recordedCurrentStorageL ?? 0,
    observedClosingStorageL: closingObsEligible ? input.observedClosingStorageL : null,
  });

  const hasValidStorageTelemetry =
    storageCap.installedStorageCapacityL > 0 &&
    (closingObsEligible || storageCap.recordedCurrentStorageL !== null) &&
    ledgerSplit.eligibleEntries.length > 0;

  let severeBalanceMismatch = false;
  if (hasValidStorageTelemetry) {
    // Score combines (1) Storage Availability & Retention Control (40 pts), (2) Overflow Management (30 pts),
    // and (3) Mass-Balance Consistency with real observed closing gauge (30 pts).
    // Never treat tank=full as automatically 100 or zero closure without observed readings as points!
    const utilPct = storageCap.recordedStorageUtilizationPct ?? 50;
    // Healthy mid-band utilization (20%-85%) indicates active buffering without chronic starvation or chronic brimming
    const utilizationPoints =
      utilPct >= 20 && utilPct <= 85 ? 40 : utilPct > 85 ? 30 : 25;

    const overflowL = ledgerSplit.eligibleEntries
      .filter((e) => e.transactionType === "OVERFLOW")
      .reduce((s, e) => s + e.volumeL, 0);
    const inflowL = Math.max(1, accountingBalance.recordedInflowsL);
    const overflowRatio = overflowL / inflowL;
    const overflowPoints = overflowRatio <= 0.05 ? 30 : overflowRatio <= 0.2 ? 20 : 10;

    let consistencyPoints = 0;
    const positives = [
      `Deduplicated installed capacity ${(storageCap.installedStorageCapacityL / 1000).toFixed(1)} kL with active ledger mass-balance flows.`,
    ];
    const negatives: string[] = [];

    if (accountingBalance.hasObservedClosing && accountingBalance.unaccountedPctOfInflow !== null) {
      if (accountingBalance.unaccountedPctOfInflow <= 5) {
        consistencyPoints = 30;
        positives.push(
          `Observed closing tank level aligns within ${accountingBalance.unaccountedPctOfInflow.toFixed(1)}% of mass balance.`
        );
      } else if (accountingBalance.unaccountedPctOfInflow <= 15) {
        consistencyPoints = 20;
        negatives.push(
          `Unaccounted water-balance discrepancy of ${accountingBalance.unaccountedPctOfInflow.toFixed(1)}%.`
        );
      } else {
        consistencyPoints = 5;
        negatives.push(
          `High unaccounted storage discrepancy (${accountingBalance.unaccountedPctOfInflow.toFixed(1)}%); check unlogged withdrawals or leaks.`
        );
        if (accountingBalance.unaccountedPctOfInflow > 25) {
          severeBalanceMismatch = true;
        }
      }
    } else {
      consistencyPoints = 10;
      negatives.push(
        "Closing storage observation missing; partial mass-balance verification score awarded."
      );
    }

    const closingClassified =
      closingObsEligible && input.observedClosingStorageProvenance
        ? classifyScalarEvidenceProvenance(input.observedClosingStorageProvenance, allowDemo)
        : classifyScalarEvidenceProvenance("RECORDED", allowDemo);
    const ledgerStorSummary = summarizeLedgerProvenance(ledgerSplit.eligibleEntries, allowDemo);
    const rawStorScore = clamp100(utilizationPoints + overflowPoints + consistencyPoints);
    eligibleDimKeys.add(wStor.key);
    const storProv: EvidenceProvenanceTag | "MIXED" =
      closingObsEligible
        ? closingClassified.provenance === ledgerStorSummary.provenance
          ? closingClassified.provenance
          : "MIXED"
        : ledgerStorSummary.provenance === "MEASURED"
        ? "RECORDED"
        : ledgerStorSummary.provenance;
    const storVerif: EvidenceVerificationStatus =
      closingClassified.verificationStatus === "SELF_REPORTED_UNVERIFIED" ||
      ledgerStorSummary.verificationStatus === "SELF_REPORTED_UNVERIFIED" ||
      !closingObsEligible
        ? allowDemo && input.isDemo
          ? "DEMONSTRATION"
          : "SELF_REPORTED_UNVERIFIED"
        : closingClassified.verificationStatus;
    provenanceSummary.STORAGE_WATER_BALANCE = storProv;

    dimensions.push({
      key: wStor.key,
      label: wStor.label,
      weightPct: wStor.weightPct,
      status: severeBalanceMismatch ? "UNDER_REVIEW" : "ELIGIBLE_SCORED",
      rawScore: rawStorScore,
      score: Math.round(rawStorScore),
      weightedContribution: (rawStorScore * wStor.weightPct) / 100,
      provenanceSummary: provenanceSummary.STORAGE_WATER_BALANCE,
      verificationStatus: storVerif,
      positiveContributors: positives,
      negativeContributors: negatives,
      exclusionReason: null,
      assumptions: [
        "Installed storage capacity is NOT treated as sufficient proof on its own; observed storage readings and ledger flows are required.",
      ],
    });
  } else {
    const reason =
      "Missing observed storage telemetry or verified period inflows/outflows; mathematical closure on zero data never earns points.";
    dimensions.push({
      key: wStor.key,
      label: wStor.label,
      weightPct: wStor.weightPct,
      status: "EXCLUDED_INSUFFICIENT_EVIDENCE",
      rawScore: null,
      score: null,
      weightedContribution: null,
      provenanceSummary: "MISSING DATA",
      positiveContributors: [],
      negativeContributors: [reason],
      exclusionReason: reason,
      assumptions: [],
    });
    exclusionReasons.push(`Storage & Water-Balance: ${reason}`);
    recommendations.push({
      id: "rec-dim3-storage",
      priority: "MEDIUM",
      linkedDimension: "STORAGE_WATER_BALANCE",
      title: "Record Tank Level & Closing Storage Telemetry",
      rationale: reason,
      triggerMetric: "observedClosingStorageL + active tank level readings",
    });
  }

  // =========================================================================
  // DIMENSION 4: INFRASTRUCTURE CONDITION (20%)
  // =========================================================================
  const wCond = weightByKey.get("INFRASTRUCTURE_CONDITION")!;
  const nonDecommissioned = scopedAssets.filter((a) => a.status !== "DECOMMISSIONED");
  const inspectedAssets = nonDecommissioned.filter(
    (a) => a.lastInspectionDate != null && a.conditionState !== "UNKNOWN"
  );

  if (nonDecommissioned.length > 0 && inspectedAssets.length > 0 && inspectedAssets.length * 2 >= nonDecommissioned.length) {
    let scoreSum = 0;
    for (const a of inspectedAssets) {
      const condPts = CONDITION_SCORE_MAP[a.conditionState] ?? 0;
      const availMult = AVAILABILITY_MULTIPLIER[a.status] ?? 0.5;
      scoreSum += condPts * availMult;
    }
    const rawCondScore = clamp100(scoreSum / inspectedAssets.length);
    eligibleDimKeys.add(wCond.key);
    const firstInspProv = scopedInspections[0]?.provenanceClass;
    const condClassified = classifyScalarEvidenceProvenance(
      allowDemo ? "DEMONSTRATION" : firstInspProv ?? "USER_PROVIDED",
      allowDemo
    );
    provenanceSummary.INFRASTRUCTURE_CONDITION = condClassified.provenance;

    const degradedCount = inspectedAssets.filter(
      (a) => a.conditionState === "POOR" || a.conditionState === "CRITICAL"
    ).length;
    dimensions.push({
      key: wCond.key,
      label: wCond.label,
      weightPct: wCond.weightPct,
      status: "ELIGIBLE_SCORED",
      rawScore: rawCondScore,
      score: Math.round(rawCondScore),
      weightedContribution: (rawCondScore * wCond.weightPct) / 100,
      provenanceSummary: provenanceSummary.INFRASTRUCTURE_CONDITION,
      verificationStatus: condClassified.verificationStatus,
      positiveContributors: [
        `${inspectedAssets.length}/${nonDecommissioned.length} registered assets physically inspected cleanly (average ${rawCondScore.toFixed(1)}/100).`,
      ],
      negativeContributors:
        degradedCount > 0
          ? [`${degradedCount} inspected asset(s) recorded in POOR or CRITICAL physical condition.`]
          : [],
      exclusionReason: null,
      assumptions: [
        "UNKNOWN asset conditions are never assumed healthy; asset age alone never penalizes condition.",
      ],
    });
    if (degradedCount > 0) {
      recommendations.push({
        id: "rec-dim4-cond",
        priority: "HIGH",
        linkedDimension: "INFRASTRUCTURE_CONDITION",
        title: "Repair or Rehabilitate Poor/Critical Assets",
        rationale: `${degradedCount} inspected infrastructure asset(s) show POOR or CRITICAL condition.`,
        triggerMetric: `degradedAssetCount=${degradedCount}`,
      });
    }
  } else {
    const reason =
      nonDecommissioned.length === 0
        ? "No registered infrastructure assets found; unregistered infrastructure never receives an assumed condition."
        : `Only ${inspectedAssets.length}/${nonDecommissioned.length} assets have recorded inspections (need >= 50% inspected with non-UNKNOWN condition).`;
    dimensions.push({
      key: wCond.key,
      label: wCond.label,
      weightPct: wCond.weightPct,
      status: "EXCLUDED_INSUFFICIENT_EVIDENCE",
      rawScore: null,
      score: null,
      weightedContribution: null,
      provenanceSummary: "MISSING DATA",
      positiveContributors: [],
      negativeContributors: [reason],
      exclusionReason: reason,
      assumptions: [],
    });
    exclusionReasons.push(`Infrastructure Condition: ${reason}`);
    recommendations.push({
      id: "rec-dim4-insp",
      priority: "MEDIUM",
      linkedDimension: "INFRASTRUCTURE_CONDITION",
      title: "Inspect Registered Infrastructure Assets",
      rationale: reason,
      triggerMetric: `${inspectedAssets.length}/${nonDecommissioned.length} inspected`,
    });
  }

  // =========================================================================
  // DIMENSION 5: MAINTENANCE RELIABILITY (10%)
  // =========================================================================
  const wMaint = weightByKey.get("MAINTENANCE_RELIABILITY")!;
  const maintSummary = buildMaintenanceIntelligenceSummary({
    scope: input.scope,
    organization: input.organization,
    buildings: uniqueBuildings,
    assets: scopedAssets,
    inspections: scopedInspections,
    workOrders: scopedWorkOrders,
    schedules: scopedSchedules,
    asOfIso: input.reportingPeriodEnd,
  });

  const activeSchedCount = scopedSchedules.filter((s) => s.active).length;
  const hasMaintenanceEvidence =
    scopedAssets.length > 0 &&
    (activeSchedCount > 0 || scopedWorkOrders.length > 0 || scopedInspections.length > 0);

  if (hasMaintenanceEvidence) {
    // Adherence (50 pts) + Completion Rate (35 pts) + Absence of Recurring Faults (15 pts)
    const adherencePts =
      activeSchedCount > 0
        ? (Math.max(0, activeSchedCount - maintSummary.overview.overdueSchedulesCount) /
            activeSchedCount) *
          50
        : scopedInspections.length > 0
        ? 30
        : 0;

    const completionPts =
      maintSummary.overview.completionRatePct !== null
        ? (maintSummary.overview.completionRatePct / 100) * 35
        : scopedInspections.length > 0
        ? 25
        : 0;

    const repeatPenalty = Math.min(15, maintSummary.repeatedlyFailingAssets.length * 7.5);
    const repeatPts = 15 - repeatPenalty;
    const rawMaintScore = clamp100(adherencePts + completionPts + repeatPts);

    const maintProv = allowDemo
      ? "DEMONSTRATION"
      : "RECORDED";
    const maintVerif: EvidenceVerificationStatus = allowDemo
      ? "DEMONSTRATION"
      : scopedInspections.some((i) => i.provenanceClass === "MEASURED") &&
        scopedInspections.every((i) => i.provenanceClass === "MEASURED")
      ? "INDEPENDENTLY_VERIFIED"
      : "SELF_REPORTED_UNVERIFIED";

    eligibleDimKeys.add(wMaint.key);
    provenanceSummary.MAINTENANCE_RELIABILITY = maintProv;

    const negatives: string[] = [];
    if (maintSummary.overview.overdueSchedulesCount > 0) {
      negatives.push(`${maintSummary.overview.overdueSchedulesCount} overdue preventive maintenance task(s).`);
    }
    if (maintSummary.repeatedlyFailingAssets.length > 0) {
      negatives.push(`${maintSummary.repeatedlyFailingAssets.length} asset(s) flagged with repeated recorded defects/incidents.`);
    }

    dimensions.push({
      key: wMaint.key,
      label: wMaint.label,
      weightPct: wMaint.weightPct,
      status: "ELIGIBLE_SCORED",
      rawScore: rawMaintScore,
      score: Math.round(rawMaintScore),
      weightedContribution: (rawMaintScore * wMaint.weightPct) / 100,
      provenanceSummary: provenanceSummary.MAINTENANCE_RELIABILITY,
      verificationStatus: maintVerif,
      positiveContributors: [
        `Active schedule adherence and recorded completion rate evaluated across ${scopedWorkOrders.length} work order(s) and ${activeSchedCount} schedule(s).`,
      ],
      negativeContributors: negatives,
      exclusionReason: null,
      assumptions: [
        "Scheduled tasks are never counted as completed until execution or work-order completion is recorded.",
      ],
    });
    if (maintSummary.overview.overdueSchedulesCount > 0) {
      recommendations.push({
        id: "rec-dim5-overdue",
        priority: "MEDIUM",
        linkedDimension: "MAINTENANCE_RELIABILITY",
        title: "Complete Overdue Preventive Maintenance Tasks",
        rationale: `${maintSummary.overview.overdueSchedulesCount} preventive maintenance schedule(s) are overdue.`,
        triggerMetric: `overdueSchedules=${maintSummary.overview.overdueSchedulesCount}`,
      });
    }
  } else {
    const reason =
      "No recorded maintenance schedules, inspections, or work orders in scope; missing activity is never assumed compliant.";
    dimensions.push({
      key: wMaint.key,
      label: wMaint.label,
      weightPct: wMaint.weightPct,
      status: "EXCLUDED_INSUFFICIENT_EVIDENCE",
      rawScore: null,
      score: null,
      weightedContribution: null,
      provenanceSummary: "MISSING DATA",
      positiveContributors: [],
      negativeContributors: [reason],
      exclusionReason: reason,
      assumptions: [],
    });
    exclusionReasons.push(`Maintenance Reliability: ${reason}`);
  }

  // =========================================================================
  // EVIDENCE COVERAGE & FINAL RATING DETERMINATION
  // =========================================================================
  const evidenceCoverage = evaluateEvidenceCoverage({
    input,
    buildings: uniqueBuildings,
    scopedAssets,
    scopedInspections,
    scopedWorkOrders,
    scopedSchedules,
    eligibleLedgerEntries: ledgerSplit.eligibleEntries,
    estimatedOnlyEntries: ledgerSplit.estimatedOnlyEntries,
    simulatedOnlyEntries: ledgerSplit.simulatedOnlyEntries,
    eligibleDimensionKeys: eligibleDimKeys,
    methodology,
  });

  if (ledgerSplit.simulatedOnlyEntries.length > 0) {
    limitations.push(
      `${ledgerSplit.simulatedOnlyEntries.length} SIMULATED/PREDICTED record(s) excluded from operational rating.`
    );
  }
  if (ledgerSplit.estimatedOnlyEntries.length > 0) {
    limitations.push(
      `${ledgerSplit.estimatedOnlyEntries.length} ESTIMATED/ASSUMED record(s) excluded from operational rating.`
    );
  }
  if (ledgerSplit.outOfPeriodCount > 0) {
    limitations.push(
      `${ledgerSplit.outOfPeriodCount} ledger record(s) fell outside [${input.reportingPeriodStart.slice(0, 10)}..${input.reportingPeriodEnd.slice(0, 10)}] and were excluded.`
    );
  }

  const completenessVerified = input.dataCompletenessVerified !== false;
  if (!completenessVerified) {
    limitations.push(
      ...(input.dataCompletenessNotes && input.dataCompletenessNotes.length > 0
        ? input.dataCompletenessNotes
        : [
            "Complete dataset aggregation could not be verified across reporting boundaries; overall rating held as UNDER_REVIEW.",
          ])
    );
  }

  let ratingStatus: RatingStatus;
  let overallScore: number | null = null;
  let incompleteWeightedSubtotal: number | null = null;
  let starRating: 1 | 2 | 3 | 4 | 5 | null = null;
  let starBandLabel: string | null = null;

  const hasUnderReviewDim = dimensions.some((d) => d.status === "UNDER_REVIEW");
  const allFiveEligible = eligibleDimKeys.size === methodology.weights.length;
  const assessedWeightPct = dimensions
    .filter((d) => d.status === "ELIGIBLE_SCORED" || d.status === "UNDER_REVIEW")
    .reduce((s, d) => s + d.weightPct, 0);
  const missingDimensions = dimensions
    .filter((d) => d.status !== "ELIGIBLE_SCORED")
    .map((d) => d.key);

  if (!evidenceCoverage.meetsMinimumEvidenceRequirements) {
    ratingStatus = "NOT_RATED";
    overallScore = null;
    incompleteWeightedSubtotal = null;
    starRating = null;
    starBandLabel = null;
  } else if (!allFiveEligible || hasUnderReviewDim || !periodCheck.compatible || !completenessVerified) {
    // Conservative incomplete-evidence policy (F-05):
    // Do not assign an overall star band or authoritative overallScore until all 5 dimensions are complete & verified.
    ratingStatus = "UNDER_REVIEW";
    const weightedSum = dimensions.reduce(
      (sum, d) => sum + (d.weightedContribution ?? 0),
      0
    );
    incompleteWeightedSubtotal = Math.max(0, Math.min(100, Math.round(weightedSum * 10) / 10));
    overallScore = null;
    starRating = null;
    starBandLabel = null;

    if (!allFiveEligible) {
      limitations.push(
        `Partial evidence (${eligibleDimKeys.size}/5 dimensions, ${assessedWeightPct}% methodology weight assessed; incomplete subtotal ${incompleteWeightedSubtotal.toFixed(1)}/${assessedWeightPct}). Remaining ${100 - assessedWeightPct}% weight was NOT silently redistributed, and overall star rating is withheld under UNDER_REVIEW.`
      );
    }
  } else {
    ratingStatus = "RATED";
    // Accumulate exact unrounded weighted contributions across all 5 complete dimensions
    const weightedSum = dimensions.reduce(
      (sum, d) => sum + (d.weightedContribution ?? 0),
      0
    );
    overallScore = Math.max(0, Math.min(100, Math.round(weightedSum)));
    incompleteWeightedSubtotal = null;
    const band = mapScoreToStarBand(overallScore, methodology);
    starRating = band.stars;
    starBandLabel = band.label;
  }

  // Society vs Building Average explanation
  let societyVsBuildingAverageNote: string | null = null;
  if (input.scope === "ORGANIZATION" && uniqueBuildings.length > 1) {
    societyVsBuildingAverageNote =
      "Society rating aggregates compatible numerators and denominators (total recorded capture / total harvestable potential, total recorded reuse / total recorded demand) plus single-counted ORGANIZATION_SHARED infrastructure, rather than unweighted arithmetic averaging of building scores.";
  }

  const scopeName =
    input.scope === "ORGANIZATION"
      ? input.organization?.name ?? "Housing Society"
      : uniqueBuildings[0]?.name ?? "Building";

  const inputHash = computeRatingInputHash({
    methodologyVersion: methodology.methodologyVersion,
    calculationVersion: methodology.calculationVersion,
    scope: input.scope,
    orgId,
    buildingId: input.scope === "BUILDING" ? uniqueBuildings[0]?.id ?? null : null,
    periodStart: input.reportingPeriodStart,
    periodEnd: input.reportingPeriodEnd,
    periodRainfallMm: input.periodRainfallMm,
    eligibleLedgerIds: ledgerSplit.eligibleEntries.map((e) => e.id).sort(),
    assetIds: scopedAssets.map((a) => `${a.id}:${a.conditionState}:${a.status}`).sort(),
    inspectionIds: scopedInspections.map((i) => i.id).sort(),
    workOrderIds: scopedWorkOrders.map((w) => `${w.id}:${w.status}`).sort(),
    scheduleIds: scopedSchedules.map((s) => `${s.id}:${s.nextDueDate}`).sort(),
  });

  return {
    branding: PROVISIONAL_RATING_BRANDING,
    disclaimer: PROVISIONAL_RATING_DISCLAIMER,
    scope: input.scope,
    organizationId: orgId,
    buildingId: input.scope === "BUILDING" ? uniqueBuildings[0]?.id ?? null : null,
    scopeName,
    reportingPeriodStart: input.reportingPeriodStart,
    reportingPeriodEnd: input.reportingPeriodEnd,
    ratingStatus,
    overallScore,
    incompleteWeightedSubtotal,
    assessedWeightPct,
    missingDimensions,
    completenessVerified,
    starRating,
    starBandLabel,
    methodologyVersion: methodology.methodologyVersion,
    calculationVersion: methodology.calculationVersion,
    inputHash,
    calculatedAt: new Date().toISOString(),
    isDemo: Boolean(input.isDemo),
    demoBanner: input.isDemo ? DEMO_RATING_BANNER : null,
    dimensions,
    evidenceCoverage,
    recommendations,
    exclusionReasons,
    limitations,
    provenanceSummary,
    societyVsBuildingAverageNote,
  };
}

/**
 * Generates an explicit DEMO showcase rating for Green Residency (visibly tagged DEMO — NOT A CUSTOMER RATING).
 * Simulated/demo entries are strictly gated behind `isDemo: true` & `allowDemoEvidence: true` and never saved as real customer scores.
 */
export function buildDemoGreenResidencyPerformanceRating(): PerformanceRatingResult {
  const dash = buildDemoGreenResidencyDashboard();
  const maint = buildDemoGreenResidencyMaintenancePortfolio();
  const buildings = dash.buildingSummaries.map((s) => s.building);

  const demoLedger: WaterLedgerEntryRecord[] = DEMO_GREEN_RESIDENCY_WATER_LEDGER.map((e) =>
    e.id === "demo-wl-005"
      ? e // keep one ESTIMATED record visible to demonstrate exclusion of estimated reuse!
      : { ...e, provenanceClass: "MEASURED", qualityState: "VALID" }
  );

  // Mark demo assets with inspected conditions so Infrastructure Condition dimension demonstrates scoring cleanly
  const demoAssets = maint.assets.map((a) => ({
    ...a,
    lastInspectionDate: a.lastInspectionDate ?? "2026-10-15T09:00:00.000Z",
  }));

  return evaluatePerformanceRating({
    scope: "ORGANIZATION",
    organization: dash.organization,
    buildings,
    waterAssets: demoAssets,
    ledgerEntries: demoLedger,
    inspections: maint.inspections,
    workOrders: maint.workOrders,
    schedules: maint.schedules,
    reportingPeriodStart: "2026-10-01T00:00:00.000Z",
    reportingPeriodEnd: "2026-10-31T23:59:59.000Z",
    periodRainfallMm: 128, // October benchmark rainfall depth
    periodRainfallProvenance: "DEMONSTRATION",
    periodRainfallSource: "Green Residency October Rainfall Demo Gage",
    openingStorageL: 45000,
    observedClosingStorageL: 53000,
    observedClosingStorageTimestamp: "2026-10-31T23:59:59.000Z",
    observedClosingStorageProvenance: "DEMONSTRATION",
    hvacCoolingPermitted: true,
    isDemo: true,
    allowDemoEvidence: true,
  });
}

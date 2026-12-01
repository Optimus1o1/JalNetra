import type { BuildingRecord } from "./buildingTypes";
import { buildDemoGreenResidencyDashboard, deduplicateBuildings } from "./societyAggregation";
import type { OrganizationRecord, WaterAssetStatus } from "./societyTypes";
import { generateMaintenanceAlerts } from "./maintenanceAlerts";
import {
  ASSET_CONDITION_STATES,
  type AssetConditionState,
  type AssetInspectionRecord,
  type BuildingMaintenanceSummaryRow,
  type DemoMaintenanceBundle,
  type MaintenanceIntelligenceSummary,
  type MaintenanceScheduleRecord,
  type MaintenanceWaterAssetRecord,
  type MaintenanceWorkOrderRecord,
  type RepeatedlyFailingAssetItem,
} from "./maintenanceTypes";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Deduplicates extended WaterAsset records strictly by ID and normalized shared name
 * so ORGANIZATION_SHARED assets are counted strictly once across society totals.
 */
export function deduplicateMaintenanceAssets(
  assets: MaintenanceWaterAssetRecord[]
): MaintenanceWaterAssetRecord[] {
  const seenIds = new Map<string, MaintenanceWaterAssetRecord>();
  const seenSharedNames = new Set<string>();

  for (const asset of assets) {
    if (seenIds.has(asset.id)) continue;
    if (asset.ownershipScope === "ORGANIZATION_SHARED") {
      const key = `${asset.organizationId ?? ""}::${asset.name.trim().toLowerCase()}`;
      if (seenSharedNames.has(key)) continue;
      seenSharedNames.add(key);
      seenIds.set(asset.id, { ...asset, buildingId: null, isSharedAsset: true });
    } else {
      seenIds.set(asset.id, { ...asset, isSharedAsset: false });
    }
  }
  return Array.from(seenIds.values());
}

/**
 * Aggregates Building or Society Maintenance & Infrastructure Health Intelligence strictly
 * from recorded assets, inspections, schedules, and work orders.
 * Zero ML predictions, zero synthetic costs, zero shared-asset double counting.
 */
export function buildMaintenanceIntelligenceSummary(params: {
  scope: "BUILDING" | "ORGANIZATION";
  organization?: OrganizationRecord | null;
  buildings: BuildingRecord[];
  assets: MaintenanceWaterAssetRecord[];
  inspections: AssetInspectionRecord[];
  workOrders: MaintenanceWorkOrderRecord[];
  schedules: MaintenanceScheduleRecord[];
  asOfIso?: string;
  financialsRedacted?: boolean;
  isDemo?: boolean;
}): MaintenanceIntelligenceSummary {
  const asOfMs = params.asOfIso ? Date.parse(params.asOfIso) : Date.now();
  const asOfIso = new Date(asOfMs).toISOString();
  const uniqueBuildings = deduplicateBuildings(params.buildings);
  const buildingIds = new Set(uniqueBuildings.map((b) => b.id));

  // Under BUILDING scope, exclude ORGANIZATION_SHARED assets from building counts/costs
  const scopedRawAssets =
    params.scope === "BUILDING"
      ? params.assets.filter(
          (a) => a.ownershipScope === "BUILDING" && (!a.buildingId || buildingIds.has(a.buildingId))
        )
      : params.assets;
  const assets = deduplicateMaintenanceAssets(scopedRawAssets);
  const scopedAssetIds = new Set(assets.map((a) => a.id));

  // Deduplicate work orders & schedules by ID within scoped assets
  const uniqueWoMap = new Map<string, MaintenanceWorkOrderRecord>();
  for (const wo of params.workOrders) {
    if (scopedAssetIds.has(wo.waterAssetId) && !uniqueWoMap.has(wo.id)) {
      uniqueWoMap.set(wo.id, wo);
    }
  }
  const workOrders = Array.from(uniqueWoMap.values());

  const uniqueSchedMap = new Map<string, MaintenanceScheduleRecord>();
  for (const sc of params.schedules) {
    if (scopedAssetIds.has(sc.waterAssetId) && !uniqueSchedMap.has(sc.id)) {
      uniqueSchedMap.set(sc.id, sc);
    }
  }
  const schedules = Array.from(uniqueSchedMap.values());

  const conditionBreakdown: Record<AssetConditionState, number> = {
    EXCELLENT: 0,
    GOOD: 0,
    FAIR: 0,
    POOR: 0,
    CRITICAL: 0,
    UNKNOWN: 0,
  };

  const operationalBreakdown: Record<WaterAssetStatus, number> = {
    OPERATIONAL: 0,
    NEEDS_INSPECTION: 0,
    DEGRADED: 0,
    UNDER_MAINTENANCE: 0,
    OUT_OF_SERVICE: 0,
    OFFLINE: 0,
    DECOMMISSIONED: 0,
    UNKNOWN: 0,
  };

  let buildingOwnedAssets = 0;
  let organizationSharedAssets = 0;
  let criticalUnavailableAssets = 0;

  for (const a of assets) {
    if (a.ownershipScope === "ORGANIZATION_SHARED") organizationSharedAssets += 1;
    else buildingOwnedAssets += 1;

    if ((ASSET_CONDITION_STATES as readonly string[]).includes(a.conditionState)) {
      conditionBreakdown[a.conditionState] += 1;
    } else {
      conditionBreakdown.UNKNOWN += 1;
    }

    operationalBreakdown[a.status] = (operationalBreakdown[a.status] ?? 0) + 1;

    if (
      a.conditionState === "CRITICAL" &&
      (a.status === "OUT_OF_SERVICE" || a.status === "OFFLINE" || a.status === "UNDER_MAINTENANCE")
    ) {
      criticalUnavailableAssets += 1;
    }
  }

  let overdueSchedulesCount = 0;
  let dueSoonSchedulesCount = 0;
  for (const sc of schedules) {
    if (!sc.active) continue;
    const dueMs = Date.parse(sc.nextDueDate);
    if (Number.isNaN(dueMs)) continue;
    if (dueMs < asOfMs) overdueSchedulesCount += 1;
    else if (dueMs - asOfMs <= 14 * DAY_MS) dueSoonSchedulesCount += 1;
  }

  let openWorkOrdersCount = 0;
  let urgentOpenWorkOrdersCount = 0;
  let completedWorkOrdersCount = 0;
  let recordedSpendBig = BigInt(0);
  let estimatedBudgetBig = BigInt(0);
  let sharedAssetSpendBig = BigInt(0);

  const assetById = new Map(assets.map((a) => [a.id, a]));

  for (const wo of workOrders) {
    if (wo.status === "COMPLETED") {
      completedWorkOrdersCount += 1;
    } else if (wo.status !== "CANCELLED") {
      openWorkOrdersCount += 1;
      if (wo.priority === "URGENT") urgentOpenWorkOrdersCount += 1;
    }

    if (!params.financialsRedacted) {
      const actualBig = wo.actualCostPaisa != null ? BigInt(Math.trunc(wo.actualCostPaisa)) : BigInt(0);
      const estBig = wo.estimatedCostPaisa != null ? BigInt(Math.trunc(wo.estimatedCostPaisa)) : BigInt(0);
      recordedSpendBig += actualBig;
      estimatedBudgetBig += estBig;
      const asset = assetById.get(wo.waterAssetId);
      if (asset?.ownershipScope === "ORGANIZATION_SHARED") {
        sharedAssetSpendBig += actualBig;
      }
    }
  }

  const nonCancelledCount = completedWorkOrdersCount + openWorkOrdersCount;
  const completionRatePct =
    nonCancelledCount > 0
      ? Math.round((completedWorkOrdersCount / nonCancelledCount) * 1000) / 10
      : null;

  // Repeatedly failing assets based strictly on recorded historical evidence (>= 2 incidents/defects)
  const failStats = new Map<string, { incidents: number; urgentWos: number }>();
  for (const insp of params.inspections) {
    if (!scopedAssetIds.has(insp.waterAssetId)) continue;
    const isDefect =
      insp.inspectionCategory === "INCIDENT_BASED" ||
      insp.severity === "HIGH" ||
      insp.severity === "CRITICAL" ||
      insp.observedCondition === "POOR" ||
      insp.observedCondition === "CRITICAL" ||
      Boolean(insp.identifiedDefects && insp.identifiedDefects.trim().length > 0);
    if (isDefect) {
      const cur = failStats.get(insp.waterAssetId) ?? { incidents: 0, urgentWos: 0 };
      cur.incidents += 1;
      failStats.set(insp.waterAssetId, cur);
    }
  }
  for (const wo of workOrders) {
    if (wo.priority === "URGENT" || wo.priority === "HIGH") {
      const cur = failStats.get(wo.waterAssetId) ?? { incidents: 0, urgentWos: 0 };
      cur.urgentWos += 1;
      failStats.set(wo.waterAssetId, cur);
    }
  }

  const repeatedlyFailingAssets: RepeatedlyFailingAssetItem[] = [];
  for (const [assetId, stat] of failStats.entries()) {
    if (stat.incidents + stat.urgentWos >= 2) {
      const asset = assetById.get(assetId);
      if (!asset) continue;
      repeatedlyFailingAssets.push({
        assetId: asset.id,
        assetName: asset.name,
        ownershipScope: asset.ownershipScope,
        buildingId: asset.buildingId,
        incidentOrDefectCount: stat.incidents,
        urgentWorkOrderCount: stat.urgentWos,
        currentCondition: asset.conditionState,
        currentOperationalStatus: asset.status,
        basisNote: `${stat.incidents} defect/incident inspection(s) and ${stat.urgentWos} high/urgent work order(s) recorded.`,
      });
    }
  }

  // Building-wise breakdown (only building-owned assets/schedules/WOs; shared asset costs remain at organization level)
  const buildingSummaries: BuildingMaintenanceSummaryRow[] = uniqueBuildings.map((b) => {
    const bAssets = assets.filter((a) => a.ownershipScope === "BUILDING" && a.buildingId === b.id);
    const bAssetIds = new Set(bAssets.map((a) => a.id));
    const bWos = workOrders.filter((w) => bAssetIds.has(w.waterAssetId));
    const bScheds = schedules.filter((s) => bAssetIds.has(s.waterAssetId) && s.active);

    let bSpend = BigInt(0);
    if (!params.financialsRedacted) {
      for (const w of bWos) {
        if (w.actualCostPaisa != null) bSpend += BigInt(Math.trunc(w.actualCostPaisa));
      }
    }

    return {
      buildingId: b.id,
      buildingName: b.name,
      assetCount: bAssets.length,
      criticalOrPoorCount: bAssets.filter(
        (a) => a.conditionState === "POOR" || a.conditionState === "CRITICAL"
      ).length,
      outOfServiceCount: bAssets.filter(
        (a) => a.status === "OUT_OF_SERVICE" || a.status === "OFFLINE"
      ).length,
      overdueSchedulesCount: bScheds.filter((s) => Date.parse(s.nextDueDate) < asOfMs).length,
      openWorkOrdersCount: bWos.filter((w) => w.status !== "COMPLETED" && w.status !== "CANCELLED")
        .length,
      recordedExpenditurePaisa: bSpend.toString(),
    };
  });

  const alerts = generateMaintenanceAlerts({
    assets,
    schedules,
    workOrders,
    asOfIso,
  });

  const notes: string[] = [
    "Asset condition and operational availability are tracked independently.",
    "Estimated work-order budgets are separated from recorded actual expenditure.",
  ];
  if (organizationSharedAssets > 0) {
    notes.push(
      `${organizationSharedAssets} organization-shared infrastructure asset(s) counted strictly once at society scope.`
    );
  }

  const scopeName =
    params.scope === "ORGANIZATION"
      ? params.organization?.name ?? "Housing Society Portfolio"
      : uniqueBuildings[0]?.name ?? "Building";

  return {
    scope: params.scope,
    organizationId: params.organization?.id ?? uniqueBuildings[0]?.organizationId ?? null,
    buildingId: params.scope === "BUILDING" ? uniqueBuildings[0]?.id ?? null : null,
    scopeName,
    asOfDate: asOfIso,
    isDemo: Boolean(params.isDemo),
    demoLabel: params.isDemo ? "DEMO" : null,
    financialsRedacted: Boolean(params.financialsRedacted),
    overview: {
      totalRegisteredAssets: assets.length,
      buildingOwnedAssets,
      organizationSharedAssets,
      operationalAssets: operationalBreakdown.OPERATIONAL,
      degradedAssets: operationalBreakdown.DEGRADED,
      underMaintenanceAssets: operationalBreakdown.UNDER_MAINTENANCE,
      outOfServiceAssets: operationalBreakdown.OUT_OF_SERVICE + operationalBreakdown.OFFLINE,
      criticalConditionAssets: conditionBreakdown.CRITICAL,
      criticalUnavailableAssets,
      overdueSchedulesCount,
      dueSoonSchedulesCount,
      openWorkOrdersCount,
      urgentOpenWorkOrdersCount,
      completedWorkOrdersCount,
      completionRatePct,
      recordedExpenditurePaisa: recordedSpendBig.toString(),
      estimatedBudgetPaisa: estimatedBudgetBig.toString(),
      sharedAssetExpenditurePaisa: sharedAssetSpendBig.toString(),
    },
    conditionBreakdown,
    operationalBreakdown,
    buildingSummaries,
    repeatedlyFailingAssets,
    alerts,
    notes,
  };
}

/**
 * Calibrated synthetic demonstration maintenance portfolio for Green Residency,
 * strictly marked `isDemo: true` / `DEMO` and never auto-written to PostgreSQL.
 */
export function buildDemoGreenResidencyMaintenancePortfolio(): DemoMaintenanceBundle {
  const dash = buildDemoGreenResidencyDashboard();
  const org = dash.organization;
  const nowIso = "2026-11-30T00:00:00.000Z";

  const baseAssets: MaintenanceWaterAssetRecord[] = [
    ...dash.sharedAssets,
    ...dash.buildingSummaries.flatMap((s) => s.buildingOwnedAssets),
  ].map((a, idx) => ({
    ...a,
    capacityL: a.capacityL ?? null,
    currentLevelL: a.currentLevelL ?? null,
    notes: a.notes ?? null,
    conditionState: idx === 2 ? "POOR" : idx === 0 ? "GOOD" : "EXCELLENT",
    installDate: "2023-05-15T00:00:00.000Z",
    manufacturer: idx === 0 ? "AquaVault Systems" : "Jain HydroTech",
    model: `JV-${200 + idx}`,
    expectedServiceLifeYears: 20,
    warrantyExpiry: idx === 2 ? "2026-12-20T00:00:00.000Z" : "2028-05-15T00:00:00.000Z",
    documentationRef: `OM-MANUAL-GR-${idx + 1}`,
    lastInspectionDate: idx === 2 ? "2026-10-15T09:00:00.000Z" : "2026-11-01T10:00:00.000Z",
    lastMaintenanceDate: "2026-09-10T10:00:00.000Z",
    nextScheduledMaintenanceDate: idx === 2 ? "2026-11-10T10:00:00.000Z" : "2026-12-10T10:00:00.000Z",
    lastConditionUpdatedBy: "DEMO_ENGINEER",
    lastConditionUpdatedAt: nowIso,
  }));

  const targetAsset = baseAssets[2] ?? baseAssets[0];
  const inspections: AssetInspectionRecord[] = [
    {
      id: "demo-insp-001",
      waterAssetId: targetAsset.id,
      assetName: targetAsset.name,
      organizationId: org.id,
      buildingId: targetAsset.buildingId,
      inspectionDate: "2026-10-15T09:00:00.000Z",
      inspectorActorId: "DEMO_OPERATOR",
      inspectionCategory: "FILTER_INSPECTION",
      observedCondition: "POOR",
      operationalStatus: "NEEDS_INSPECTION",
      identifiedDefects: "First-flush silt buildup and ultrasonic flow-sensor drift",
      severity: "HIGH",
      recommendedAction: "Clean silt chamber and recalibrate flow meter",
      notes: "Identified during post-monsoon walkthrough",
      evidenceRef: "INSP-GR-2026-10",
      nextInspectionDate: "2026-12-01T09:00:00.000Z",
      provenanceClass: "DEMONSTRATION",
      createdAt: "2026-10-15T09:10:00.000Z",
    },
  ];

  const workOrders: MaintenanceWorkOrderRecord[] = [
    {
      id: "demo-wo-001",
      waterAssetId: targetAsset.id,
      assetName: targetAsset.name,
      ownershipScope: targetAsset.ownershipScope,
      organizationId: org.id,
      buildingId: targetAsset.buildingId,
      title: "Desilt & recalibrate Common Sump flow meter",
      description: "Flush upstream silt trap and calibrate ultrasonic sensor.",
      priority: "HIGH",
      status: "IN_PROGRESS",
      reportedIssue: "Flow variance observed post heavy monsoon event",
      assignedTo: "MAINT_TECH_02",
      targetCompletionDate: "2026-12-05T17:00:00.000Z",
      actualCompletionDate: null,
      resolutionNotes: null,
      estimatedCostPaisa: 450000, // ₹4,500.00
      actualCostPaisa: null,
      supportingEvidence: null,
      statusHistory: [
        {
          fromStatus: null,
          toStatus: "OPEN",
          changedBy: "DEMO_MANAGER",
          changedAt: "2026-10-16T08:00:00.000Z",
          reason: "Opened from inspection finding",
        },
        {
          fromStatus: "OPEN",
          toStatus: "IN_PROGRESS",
          changedBy: "MAINT_TECH_02",
          changedAt: "2026-10-18T11:00:00.000Z",
          reason: "Technician dispatched",
        },
      ],
      createdBy: "DEMO_MANAGER",
      updatedBy: "MAINT_TECH_02",
      createdAt: "2026-10-16T08:00:00.000Z",
      updatedAt: "2026-10-18T11:00:00.000Z",
    },
    {
      id: "demo-wo-002",
      waterAssetId: baseAssets[0].id,
      assetName: baseAssets[0].name,
      ownershipScope: baseAssets[0].ownershipScope,
      organizationId: org.id,
      buildingId: baseAssets[0].buildingId,
      title: "Pre-monsoon shared cistern chlorination & sediment wash",
      description: "Routine sanitization of 100 kL shared underground tank.",
      priority: "MEDIUM",
      status: "COMPLETED",
      reportedIssue: null,
      assignedTo: "VENDOR_HYDRO_TEAM",
      targetCompletionDate: "2026-09-12T17:00:00.000Z",
      actualCompletionDate: "2026-09-10T16:00:00.000Z",
      resolutionNotes: "Completed cistern wash & turbidity test clear.",
      estimatedCostPaisa: 800000,
      actualCostPaisa: 765000, // ₹7,650.00 incurred on ORGANIZATION_SHARED asset
      supportingEvidence: "INV-MAINT-9012",
      statusHistory: [],
      createdBy: "DEMO_MANAGER",
      updatedBy: "DEMO_MANAGER",
      createdAt: "2026-09-01T08:00:00.000Z",
      updatedAt: "2026-09-10T16:00:00.000Z",
    },
  ];

  const schedules: MaintenanceScheduleRecord[] = [
    {
      id: "demo-sched-001",
      waterAssetId: targetAsset.id,
      assetName: targetAsset.name,
      ownershipScope: targetAsset.ownershipScope,
      organizationId: org.id,
      buildingId: targetAsset.buildingId,
      title: "Quarterly First-Flush & Filter Media Flush",
      description: "Clear sand/gravel/charcoal cartridges and flush bypass valve.",
      recurrenceKind: "QUARTERLY",
      intervalDays: 90,
      nextDueDate: "2026-11-10T10:00:00.000Z", // Overdue as of 2026-11-30
      lastExecutedDate: "2026-08-12T10:00:00.000Z",
      active: true,
      createdBy: "DEMO_MANAGER",
      createdAt: "2026-08-01T00:00:00.000Z",
      updatedAt: "2026-08-12T10:00:00.000Z",
    },
    {
      id: "demo-sched-002",
      waterAssetId: baseAssets[0].id,
      assetName: baseAssets[0].name,
      ownershipScope: baseAssets[0].ownershipScope,
      organizationId: org.id,
      buildingId: baseAssets[0].buildingId,
      title: "Shared Underground Cistern Structural Check",
      description: "Inspect waterproofing membrane, hatch seals, and overflow flap valve.",
      recurrenceKind: "HALF_YEARLY",
      intervalDays: 182,
      nextDueDate: "2026-12-10T10:00:00.000Z", // Due soon
      lastExecutedDate: "2026-06-11T10:00:00.000Z",
      active: true,
      createdBy: "DEMO_MANAGER",
      createdAt: "2026-06-01T00:00:00.000Z",
      updatedAt: "2026-06-11T10:00:00.000Z",
    },
  ];

  return {
    organization: org,
    assets: baseAssets,
    inspections,
    workOrders,
    schedules,
  };
}

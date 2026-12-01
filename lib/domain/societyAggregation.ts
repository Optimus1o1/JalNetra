import { assessBuildingRainwater } from "./buildingAssessment";
import type {
  BuildingAssessmentResult,
  BuildingProfileInput,
  BuildingRecord,
  DataProvenanceClass,
  DataQualityState,
} from "./buildingTypes";
import {
  DEMO_GREEN_RESIDENCY_ORG,
  type BuildingComparisonEntry,
  type OrganizationRecord,
  type SocietyBuildingComparisonResult,
  type SocietyBuildingSummaryItem,
  type SocietyDashboardSummary,
  type SocietyStorageBreakdown,
  type WaterAssetRecord,
} from "./societyTypes";

export const SOCIETY_AGGREGATION_VERSION = "1.0.0-society";

/**
 * Counts how many core physical rainwater hardware components are present on a building.
 */
export function countBuildingRwhChecklist(building: BuildingProfileInput): {
  present: number;
  total: number;
} {
  const checks = [
    Boolean(building.hasGuttersDownpipes ?? true),
    Boolean(building.hasFirstFlush),
    Boolean(building.hasFiltration),
    Boolean(building.hasOverflowArrangement),
    Boolean(building.hasRechargeStructure),
  ];
  return {
    present: checks.filter(Boolean).length,
    total: checks.length,
  };
}

/**
 * Deduplicates buildings strictly by unique primary ID (falling back to buildingKey).
 */
export function deduplicateBuildings(buildings: BuildingRecord[]): BuildingRecord[] {
  const seen = new Map<string, BuildingRecord>();
  for (const b of buildings) {
    const key = b.id || b.buildingKey;
    if (!seen.has(key)) {
      seen.set(key, b);
    }
  }
  return Array.from(seen.values());
}

/**
 * Deduplicates WaterAssets strictly by unique asset ID and enforces clean ownership separation.
 * Throws or filters invalid duplicate references so a shared tank is counted strictly once.
 */
export function deduplicateWaterAssets(assets: WaterAssetRecord[]): WaterAssetRecord[] {
  const seenIds = new Map<string, WaterAssetRecord>();
  const seenSharedNames = new Set<string>();

  for (const asset of assets) {
    if (seenIds.has(asset.id)) {
      continue;
    }

    // Defensive safeguard: shared assets must not carry a buildingId binding
    if (asset.ownershipScope === "ORGANIZATION_SHARED") {
      const normalizedSharedKey = `${asset.organizationId || ""}::${asset.name.trim().toLowerCase()}`;
      if (seenSharedNames.has(normalizedSharedKey)) {
        continue;
      }
      seenSharedNames.add(normalizedSharedKey);
      seenIds.set(asset.id, {
        ...asset,
        buildingId: null,
        isSharedAsset: true,
      });
    } else {
      seenIds.set(asset.id, {
        ...asset,
        isSharedAsset: false,
      });
    }
  }

  return Array.from(seenIds.values());
}

/**
 * Computes deduplicated society storage capacity across unique buildings and unique assets.
 *
 * Accounting Rule:
 * Total Unique Storage =
 *   Sum(unique building declared existingStorageCapacityL)
 * + Sum(unique BUILDING-scoped STORAGE_TANK assets)
 * + Sum(unique ORGANIZATION_SHARED STORAGE_TANK assets)
 */
export function computeDeduplicatedSocietyStorage(
  buildings: BuildingRecord[],
  waterAssets: WaterAssetRecord[]
): SocietyStorageBreakdown {
  const uniqueBuildings = deduplicateBuildings(buildings);
  const uniqueAssets = deduplicateWaterAssets(waterAssets);

  const buildingDeclaredStorageCapacityL = uniqueBuildings.reduce(
    (sum, b) => sum + Math.max(0, b.existingStorageCapacityL),
    0
  );

  const buildingStorageAssets = uniqueAssets.filter(
    (a) =>
      a.ownershipScope === "BUILDING" &&
      a.buildingId !== null &&
      a.assetType === "STORAGE_TANK"
  );

  const sharedStorageAssets = uniqueAssets.filter(
    (a) =>
      a.ownershipScope === "ORGANIZATION_SHARED" &&
      a.assetType === "STORAGE_TANK"
  );

  const buildingOwnedAssetStorageCapacityL = buildingStorageAssets.reduce(
    (sum, a) => sum + Math.max(0, a.capacityL ?? 0),
    0
  );

  const organizationSharedStorageCapacityL = sharedStorageAssets.reduce(
    (sum, a) => sum + Math.max(0, a.capacityL ?? 0),
    0
  );

  const deduplicatedAssetIds = uniqueAssets.map((a) => a.id);

  return {
    buildingDeclaredStorageCapacityL,
    buildingOwnedAssetStorageCapacityL,
    organizationSharedStorageCapacityL,
    totalUniqueStorageCapacityL:
      buildingDeclaredStorageCapacityL +
      buildingOwnedAssetStorageCapacityL +
      organizationSharedStorageCapacityL,
    uniqueBuildingCount: uniqueBuildings.length,
    uniqueBuildingAssetCount: uniqueAssets.filter((a) => a.ownershipScope === "BUILDING").length,
    uniqueSharedAssetCount: uniqueAssets.filter((a) => a.ownershipScope === "ORGANIZATION_SHARED")
      .length,
    deduplicatedAssetIds,
  };
}

/**
 * Aggregates a society's multi-building portfolio and shared water infrastructure
 * without double-counting shared assets or blending measured vs. simulated figures.
 */
export function aggregateSocietyWaterPortfolio(params: {
  organization: OrganizationRecord;
  buildings: BuildingRecord[];
  latestAssessmentsByBuildingId: Record<string, BuildingAssessmentResult | undefined>;
  waterAssets: WaterAssetRecord[];
  provenanceOverride?: DataProvenanceClass;
}): SocietyDashboardSummary {
  const uniqueBuildings = deduplicateBuildings(params.buildings);
  const uniqueAssets = deduplicateWaterAssets(params.waterAssets);
  const storageBreakdown = computeDeduplicatedSocietyStorage(uniqueBuildings, uniqueAssets);

  const sharedAssets = uniqueAssets.filter((a) => a.ownershipScope === "ORGANIZATION_SHARED");

  const buildingSummaries: SocietyBuildingSummaryItem[] = uniqueBuildings.map((building) => {
    const assessment = params.latestAssessmentsByBuildingId[building.id] ?? null;
    const ownedAssets = uniqueAssets.filter(
      (a) => a.ownershipScope === "BUILDING" && a.buildingId === building.id
    );
    const assetStorageL = ownedAssets
      .filter((a) => a.assetType === "STORAGE_TANK")
      .reduce((sum, a) => sum + Math.max(0, a.capacityL ?? 0), 0);
    const checklist = countBuildingRwhChecklist(building);

    const hasActuals = Boolean(
      assessment &&
        assessment.metrics.actualMeasuredCaptureL !== null &&
        assessment.metrics.actualMeasuredCaptureL !== undefined
    );

    return {
      building,
      latestAssessment: assessment,
      buildingOwnedAssets: ownedAssets,
      buildingOwnedAssetStorageL: assetStorageL,
      effectiveStorageCapacityL: Math.max(0, building.existingStorageCapacityL) + assetStorageL,
      infrastructureChecklistCount: checklist.present,
      infrastructureChecklistTotal: checklist.total,
      operationalEvidenceStatus: hasActuals
        ? "ACTUALS_RECORDED"
        : "INSUFFICIENT_OPERATIONAL_EVIDENCE",
    };
  });

  const totalRooftopAreaSqM = uniqueBuildings.reduce(
    (sum, b) => sum + Math.max(0, b.roofAreaSqM),
    0
  );

  // Evaluate assessment period comparability across assessed buildings
  const assessedEntries = buildingSummaries.filter((s) => s.latestAssessment !== null);
  const comparabilityWarnings: string[] = [];
  let periodComparability: SocietyDashboardSummary["periodComparability"] = "NO_ASSESSMENTS";
  let periodLabel = "NO_ASSESSMENTS";

  if (assessedEntries.length > 0) {
    const modes = new Set(assessedEntries.map((e) => e.latestAssessment!.rainfallInputMode));
    const calcVersions = new Set(assessedEntries.map((e) => e.latestAssessment!.calculationVersion));
    const rainDepths = new Set(assessedEntries.map((e) => e.latestAssessment!.rainfallMm));

    if (modes.size > 1) {
      periodComparability = "MIXED_ASSESSMENT_PERIODS";
      comparabilityWarnings.push(
        "Incompatible assessment periods detected across buildings (SINGLE_EVENT mixed with MONTHLY_SERIES). Aggregate harvest/overflow is withheld rather than summing incompatible horizons."
      );
      periodLabel = "MIXED_INCOMPATIBLE_PERIODS";
    } else {
      periodComparability = "COMPATIBLE";
      const onlyMode = Array.from(modes)[0];
      if (rainDepths.size > 1) {
        comparabilityWarnings.push(
          "Buildings were assessed under different rainfall depths; verify matching storm/annual periods before making direct portfolio comparisons."
        );
      }
      if (calcVersions.size > 1) {
        comparabilityWarnings.push(
          "Buildings include assessments generated under multiple calculation versions."
        );
      }
      periodLabel =
        onlyMode === "MONTHLY_SERIES"
          ? "ANNUAL_12_MONTH_SERIES"
          : `SINGLE_EVENT_${Array.from(rainDepths).join("/")}_MM`;
    }
  }

  // Only aggregate harvest, overflow, and demand offset when periods are compatible
  const canAggregateAssessments =
    assessedEntries.length > 0 && periodComparability === "COMPATIBLE";

  const aggregateHarvestPotentialL = canAggregateAssessments
    ? assessedEntries.reduce(
        (sum, s) => sum + s.latestAssessment!.metrics.estimatedCaptureL,
        0
      )
    : null;

  const estimatedOverflowL = canAggregateAssessments
    ? assessedEntries.reduce(
        (sum, s) => sum + s.latestAssessment!.metrics.potentialOverflowL,
        0
      )
    : null;

  const totalEstReuseL = canAggregateAssessments
    ? assessedEntries.reduce(
        (sum, s) => sum + s.latestAssessment!.metrics.estimatedReuseL,
        0
      )
    : 0;
  const totalDailyDemandL = assessedEntries.reduce(
    (sum, s) => sum + Math.max(0, s.building.dailyNonPotableDemandL),
    0
  );
  const onlyMonthly =
    assessedEntries.length > 0 &&
    assessedEntries[0].latestAssessment?.rainfallInputMode === "MONTHLY_SERIES";
  const periodDemandDenominatorL = onlyMonthly ? totalDailyDemandL * 365 : totalDailyDemandL;

  const estimatedDemandOffsetPct =
    canAggregateAssessments && periodDemandDenominatorL > 0
      ? Math.min(100, Number(((totalEstReuseL / periodDemandDenominatorL) * 100).toFixed(1)))
      : null;

  // Current available storage: only report when at least one building or shared tank has recorded level
  const buildingsWithStorage = uniqueBuildings.filter(
    (b) => b.currentStorageLevelL !== null && b.currentStorageLevelL !== undefined
  );
  const assetsWithLevel = uniqueAssets.filter(
    (a) => a.currentLevelL !== null && a.currentLevelL !== undefined && a.assetType === "STORAGE_TANK"
  );
  const hasAnyStorageLevel = buildingsWithStorage.length > 0 || assetsWithLevel.length > 0;
  const currentAvailableStorageL = hasAnyStorageLevel
    ? buildingsWithStorage.reduce((sum, b) => sum + Math.max(0, b.currentStorageLevelL ?? 0), 0) +
      assetsWithLevel.reduce((sum, a) => sum + Math.max(0, a.currentLevelL ?? 0), 0)
    : null;

  // Measured rainwater collection: strict separation from simulated harvest potential
  const measuredEntries = assessedEntries.filter(
    (e) =>
      e.latestAssessment!.metrics.actualMeasuredCaptureL !== null &&
      e.latestAssessment!.metrics.actualMeasuredCaptureL !== undefined
  );
  const measuredRainwaterL =
    measuredEntries.length > 0
      ? measuredEntries.reduce(
          (sum, e) => sum + (e.latestAssessment!.metrics.actualMeasuredCaptureL ?? 0),
          0
        )
      : null;

  const baseInputProv: DataProvenanceClass = params.provenanceOverride || "USER_PROVIDED";
  const simProv: DataProvenanceClass =
    params.provenanceOverride === "DEMONSTRATION" ? "DEMONSTRATION" : "SIMULATED";

  const assessmentQuality: DataQualityState = !canAggregateAssessments
    ? assessedEntries.length === 0
      ? "MISSING"
      : "INSUFFICIENT_EVIDENCE"
    : assessedEntries.length < uniqueBuildings.length
    ? "ESTIMATED"
    : "VALID";

  const storageLevelQuality: DataQualityState = !hasAnyStorageLevel
    ? "MISSING"
    : buildingsWithStorage.length < uniqueBuildings.length
    ? "ESTIMATED"
    : "VALID";

  return {
    organization: params.organization,
    calculationVersion: SOCIETY_AGGREGATION_VERSION,
    aggregatedAt: new Date().toISOString(),
    periodComparability,
    comparabilityWarnings,
    dataCoverage: {
      buildingsTotal: uniqueBuildings.length,
      buildingsWithAssessment: assessedEntries.length,
      buildingsWithCurrentStorage: buildingsWithStorage.length,
      buildingsWithMeasuredCapture: measuredEntries.length,
    },
    kpis: {
      totalRegisteredBuildings: {
        value: uniqueBuildings.length,
        unit: "buildings",
        provenance: baseInputProv,
        quality: "VALID",
        period: "CURRENT_INVENTORY",
        dataSource: "Organization Building Registry",
      },
      totalRooftopAreaSqM: {
        value: Number(totalRooftopAreaSqM.toFixed(1)),
        unit: "m²",
        provenance: baseInputProv,
        quality: uniqueBuildings.length > 0 ? "VALID" : "MISSING",
        period: "CURRENT_INVENTORY",
        dataSource: "Building Catchment Profiles",
      },
      aggregateHarvestingPotentialL: {
        value: aggregateHarvestPotentialL,
        unit: "L",
        provenance: simProv,
        quality: assessmentQuality,
        period: periodLabel,
        dataSource: "rainwaterEngine.ts (Aggregated Latest Assessments)",
      },
      totalInstalledStorageCapacityL: {
        value: storageBreakdown.totalUniqueStorageCapacityL,
        unit: "L",
        provenance: baseInputProv,
        quality:
          storageBreakdown.totalUniqueStorageCapacityL > 0 || uniqueBuildings.length > 0
            ? "VALID"
            : "MISSING",
        period: "CURRENT_INVENTORY",
        dataSource: "Unique Building Tanks + Deduplicated Shared Storage Assets",
      },
      currentAvailableStorageL: {
        value: currentAvailableStorageL,
        unit: "L",
        provenance: hasAnyStorageLevel ? baseInputProv : "ASSUMED",
        quality: storageLevelQuality,
        period: "LATEST_REPORTED",
        dataSource: hasAnyStorageLevel
          ? "Reported Tank Storage Levels"
          : "No Tank Level Readings Recorded",
      },
      estimatedRainwaterOverflowL: {
        value: estimatedOverflowL,
        unit: "L",
        provenance: simProv,
        quality: assessmentQuality,
        period: periodLabel,
        dataSource: "storageBalance.ts (Aggregated Modeled Overflow)",
      },
      measuredRainwaterCollectionL: {
        value: measuredRainwaterL,
        unit: "L",
        provenance: measuredRainwaterL !== null ? "MEASURED" : "USER_PROVIDED",
        quality: measuredRainwaterL !== null ? "VALID" : "INSUFFICIENT_EVIDENCE",
        period: periodLabel,
        dataSource:
          measuredRainwaterL !== null
            ? "Metered Building Assessments"
            : "No Metered Collection Records",
      },
      estimatedFreshwaterDemandOffsetPct: {
        value: estimatedDemandOffsetPct,
        unit: "%",
        provenance: simProv,
        quality: assessmentQuality,
        period: periodLabel,
        dataSource: "demandMatcher.ts (Aggregated Non-Potable Offset)",
      },
      sharedInfrastructureCount: {
        value: storageBreakdown.uniqueSharedAssetCount,
        unit: "assets",
        provenance: baseInputProv,
        quality: "VALID",
        period: "CURRENT_INVENTORY",
        dataSource: "Organization-Shared Water Assets",
      },
    },
    storageBreakdown,
    sharedAssets,
    buildingSummaries,
  };
}

/**
 * Compares 2+ buildings within a society while validating period, rainfall depth,
 * and calculation-version compatibility.
 */
export function compareSocietyBuildings(
  items: SocietyBuildingSummaryItem[],
  provenance: DataProvenanceClass = "SIMULATED"
): SocietyBuildingComparisonResult {
  const warnings: string[] = [];

  if (items.length < 2) {
    warnings.push("Select at least two buildings to perform a side-by-side portfolio comparison.");
  }

  const assessed = items.filter((i) => i.latestAssessment !== null);
  if (assessed.length < items.length) {
    warnings.push("Some selected buildings do not have a saved assessment yet; missing metrics are marked unavailable.");
  }

  let comparable = items.length >= 2 && assessed.length >= 2;
  if (assessed.length >= 2) {
    const modes = new Set(assessed.map((i) => i.latestAssessment!.rainfallInputMode));
    const rains = new Set(assessed.map((i) => i.latestAssessment!.rainfallMm));
    const versions = new Set(assessed.map((i) => i.latestAssessment!.calculationVersion));

    if (modes.size > 1) {
      comparable = false;
      warnings.push(
        "Incompatible comparison: cannot directly compare a SINGLE_EVENT assessment against a MONTHLY_SERIES assessment."
      );
    }
    if (rains.size > 1) {
      warnings.push(
        `Different rainfall inputs compared (${Array.from(rains).join(" mm vs ")} mm); harvest differences reflect both roof geometry and rainfall depth.`
      );
    }
    if (versions.size > 1) {
      warnings.push("Buildings were evaluated under different calculation engine versions.");
    }
  }

  const entries: BuildingComparisonEntry[] = items.map((item) => ({
    buildingId: item.building.id,
    buildingName: item.building.name,
    category: item.building.category,
    roofAreaSqM: item.building.roofAreaSqM,
    storageCapacityL: item.effectiveStorageCapacityL,
    estimatedCaptureL: item.latestAssessment ? item.latestAssessment.metrics.estimatedCaptureL : null,
    estimatedReuseL: item.latestAssessment ? item.latestAssessment.metrics.estimatedReuseL : null,
    potentialOverflowL: item.latestAssessment
      ? item.latestAssessment.metrics.potentialOverflowL
      : null,
    demandOffsetPct: item.latestAssessment
      ? item.latestAssessment.metrics.freshwaterDemandOffsetPct
      : null,
    infrastructureChecklistCount: item.infrastructureChecklistCount,
    infrastructureChecklistTotal: item.infrastructureChecklistTotal,
    rainfallInputMode: item.latestAssessment ? item.latestAssessment.rainfallInputMode : null,
    rainfallMm: item.latestAssessment ? item.latestAssessment.rainfallMm : null,
    calculationVersion: item.latestAssessment ? item.latestAssessment.calculationVersion : null,
  }));

  return {
    comparable,
    comparabilityWarnings: warnings,
    entries,
    provenance,
  };
}

/**
 * Builds the explicit synthetic Green Residency Housing Society DEMO portfolio
 * using the real Checkpoint 1 hydrological engine (`assessBuildingRainwater`).
 */
export function buildDemoGreenResidencyDashboard(): SocietyDashboardSummary {
  const org = DEMO_GREEN_RESIDENCY_ORG;
  const nowIso = "2026-10-01T00:00:00.000Z";

  const makeDemoBuilding = (
    id: string,
    buildingKey: string,
    name: string,
    category: BuildingRecord["category"],
    roofAreaSqM: number,
    existingStorageCapacityL: number,
    currentStorageLevelL: number | null,
    dailyNonPotableDemandL: number,
    hasFiltration: boolean,
    hasRechargeStructure: boolean
  ): BuildingRecord => ({
    id,
    buildingKey,
    organizationId: org.id,
    ownerActorId: org.createdBy,
    name,
    category,
    locationAddress: org.address,
    wardNumber: 108,
    latitude: 22.5675,
    longitude: 88.4312,
    roofAreaSqM,
    openGroundAreaSqM: 250,
    roofMaterial: "RCC_CONCRETE",
    runoffCoefficient: 0.85,
    collectionEfficiency: 0.82,
    hasExistingRwh: true,
    hasFiltration,
    hasFirstFlush: true,
    hasGuttersDownpipes: true,
    hasOverflowArrangement: true,
    hasRechargeStructure,
    existingStorageCapacityL,
    currentStorageLevelL,
    dailyNonPotableDemandL,
    floors: category === "RESIDENTIAL_HIGH_RISE" ? 14 : 2,
    unitCount: category === "RESIDENTIAL_HIGH_RISE" ? 116 : 1,
    soilInfiltrationRateMmHr: 12.5,
    depthToWaterTableM: 4.6,
    parameterProvenance: {
      roofArea: "DEMONSTRATION",
      runoffCoefficient: "ASSUMED",
      collectionEfficiency: "ASSUMED",
      existingStorageCapacity: "DEMONSTRATION",
      currentStorageLevel: currentStorageLevelL !== null ? "DEMONSTRATION" : "MISSING",
      dailyNonPotableDemand: "ASSUMED",
      rainfall: "DEMONSTRATION",
      hydrogeology: "DEMONSTRATION",
    },
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  const buildings: BuildingRecord[] = [
    makeDemoBuilding(
      "00000000-0000-4000-8000-000000000201",
      "bldg-demo-tower-a",
      "Tower A (DEMO)",
      "RESIDENTIAL_HIGH_RISE",
      1850,
      100_000,
      24_000,
      18_500,
      true,
      false
    ),
    makeDemoBuilding(
      "00000000-0000-4000-8000-000000000202",
      "bldg-demo-tower-b",
      "Tower B (DEMO)",
      "RESIDENTIAL_HIGH_RISE",
      1850,
      80_000,
      19_000,
      17_200,
      true,
      false
    ),
    makeDemoBuilding(
      "00000000-0000-4000-8000-000000000203",
      "bldg-demo-tower-c",
      "Tower C (DEMO)",
      "RESIDENTIAL_HIGH_RISE",
      1600,
      60_000,
      12_500,
      15_000,
      false,
      false
    ),
    makeDemoBuilding(
      "00000000-0000-4000-8000-000000000204",
      "bldg-demo-clubhouse",
      "Clubhouse (DEMO)",
      "COMMERCIAL_BUILDING",
      680,
      20_000,
      null,
      4_500,
      true,
      true
    ),
    makeDemoBuilding(
      "00000000-0000-4000-8000-000000000205",
      "bldg-demo-community",
      "Community Centre (DEMO)",
      "GOVERNMENT_BUILDING",
      920,
      25_000,
      5_000,
      6_000,
      false,
      false
    ),
  ];

  const latestAssessmentsByBuildingId: Record<string, BuildingAssessmentResult> = {};
  for (const b of buildings) {
    latestAssessmentsByBuildingId[b.id] = assessBuildingRainwater(b, {
      rainfallEventMm: 65,
      rainfallProvenance: "DEMONSTRATION",
    });
  }

  const waterAssets: WaterAssetRecord[] = [
    {
      id: "00000000-0000-4000-8000-000000000301",
      organizationId: org.id,
      buildingId: null,
      ownershipScope: "ORGANIZATION_SHARED",
      isSharedAsset: true,
      name: "Central Common Underground Cistern (100 kL Shared)",
      assetType: "STORAGE_TANK",
      capacityL: 100_000,
      currentLevelL: 32_000,
      status: "OPERATIONAL",
      notes: "Shared across Towers A, B, C & Clubhouse; counted strictly once at society level.",
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: "00000000-0000-4000-8000-000000000302",
      organizationId: org.id,
      buildingId: null,
      ownershipScope: "ORGANIZATION_SHARED",
      isSharedAsset: true,
      name: "East Gate Settled-Silt Recharge Pit",
      assetType: "RECHARGE_PIT",
      capacityL: null,
      currentLevelL: null,
      status: "OPERATIONAL",
      notes: "Shared campus stormwater recharge shaft.",
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: "00000000-0000-4000-8000-000000000303",
      organizationId: org.id,
      buildingId: null,
      ownershipScope: "ORGANIZATION_SHARED",
      isSharedAsset: true,
      name: "Society Main RWH Flow Meter (Common Sump)",
      assetType: "WATER_METER",
      capacityL: null,
      currentLevelL: null,
      status: "NEEDS_INSPECTION",
      notes: "Telemetry feed not yet connected in demo.",
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  return aggregateSocietyWaterPortfolio({
    organization: org,
    buildings,
    latestAssessmentsByBuildingId,
    waterAssets,
    provenanceOverride: "DEMONSTRATION",
  });
}

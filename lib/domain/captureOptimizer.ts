import { calculateHarvestableVolume } from "./rainwaterEngine";
import { buildingToCatchmentSite } from "./buildingAssessment";
import type { BuildingRecord, DataQualityState } from "./buildingTypes";
import { deduplicateBuildings } from "./societyAggregation";
import type { CatchmentSite } from "./types";
import type {
  CatchmentCaptureBreakdown,
  CatchmentSurfaceInput,
  RainwaterCaptureSummary,
} from "./storageOptimizationTypes";

const CALENDAR_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function buildBuildingCatchments(
  building: BuildingRecord,
  additionalCatchments: CatchmentSurfaceInput[] = []
): CatchmentSurfaceInput[] {
  const list: CatchmentSurfaceInput[] = [];
  if (Number.isFinite(building.roofAreaSqM) && building.roofAreaSqM > 0) {
    list.push({
      id: `bldg-roof-${building.id}`,
      label: `${building.name} Primary Roof`,
      scope: "BUILDING",
      buildingId: building.id,
      roofAreaSqM: building.roofAreaSqM,
      runoffCoefficient: building.runoffCoefficient,
      collectionEfficiency: building.collectionEfficiency,
      provenance: building.parameterProvenance?.roofArea ?? "ASSUMED",
    });
  }
  for (const extra of additionalCatchments) {
    if (extra.buildingId === null || extra.buildingId === building.id) {
      list.push(extra);
    }
  }
  return list;
}

export function buildOrganizationCatchments(
  buildings: BuildingRecord[],
  additionalCatchments: CatchmentSurfaceInput[] = []
): CatchmentSurfaceInput[] {
  const uniqueBuildings = deduplicateBuildings(buildings);
  const list: CatchmentSurfaceInput[] = [];
  for (const b of uniqueBuildings) {
    if (Number.isFinite(b.roofAreaSqM) && b.roofAreaSqM > 0) {
      list.push({
        id: `bldg-roof-${b.id}`,
        label: `${b.name} Primary Roof`,
        scope: "BUILDING",
        buildingId: b.id,
        roofAreaSqM: b.roofAreaSqM,
        runoffCoefficient: b.runoffCoefficient,
        collectionEfficiency: b.collectionEfficiency,
        provenance: b.parameterProvenance?.roofArea ?? "ASSUMED",
      });
    }
  }
  const seenIds = new Set(list.map((c) => c.id));
  for (const extra of additionalCatchments) {
    if (!seenIds.has(extra.id)) {
      seenIds.add(extra.id);
      list.push(extra);
    }
  }
  return list;
}

/**
 * Reuses rainwaterEngine.ts (calculateHarvestableVolume) across single or multiple catchments
 * without inventing arbitrary missing rainfall or catchment area values.
 */
export function evaluateRainwaterCapture(params: {
  scope: "BUILDING" | "ORGANIZATION";
  catchments: CatchmentSurfaceInput[];
  templateBuilding: BuildingRecord | null;
  rainfallMm?: number | null;
  monthlyRainfallMm?: number[] | null;
  actualMeasuredCaptureL?: number | null;
}): RainwaterCaptureSummary {
  const missingFields: string[] = [];
  const assumptions: string[] = [
    "Canonical relationship: Harvestable Volume (L) = Rainfall (mm) × Effective Area (m²) × Runoff Coefficient (C) × Collection Efficiency (η) via rainwaterEngine.ts.",
    "Estimated harvestable potential and modeled capture are strictly separated from recorded physical meter capture.",
  ];

  const hasMonthlySeries =
    Array.isArray(params.monthlyRainfallMm) &&
    params.monthlyRainfallMm.length === 12 &&
    params.monthlyRainfallMm.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0);
  const hasSingleEvent =
    typeof params.rainfallMm === "number" &&
    Number.isFinite(params.rainfallMm) &&
    params.rainfallMm >= 0;

  const effectiveRainfallMm = hasMonthlySeries
    ? params.monthlyRainfallMm!.reduce((acc, v) => acc + v, 0)
    : hasSingleEvent
    ? params.rainfallMm!
    : null;

  const rainfallInputMode: RainwaterCaptureSummary["rainfallInputMode"] = hasMonthlySeries
    ? "MONTHLY_SERIES"
    : hasSingleEvent
    ? "SINGLE_EVENT"
    : "MISSING_RAINFALL";

  if (effectiveRainfallMm === null) {
    missingFields.push("rainfallMm or monthlyRainfallMm");
  }

  const validCatchments = params.catchments.filter(
    (c) =>
      Number.isFinite(c.roofAreaSqM) &&
      c.roofAreaSqM > 0 &&
      Number.isFinite(c.runoffCoefficient) &&
      Number.isFinite(c.collectionEfficiency)
  );

  if (validCatchments.length === 0) {
    missingFields.push("effectiveCatchmentAreaSqM");
  }

  const effectiveCatchmentAreaSqM = validCatchments.reduce((sum, c) => sum + c.roofAreaSqM, 0);

  if (missingFields.length > 0 || effectiveRainfallMm === null || validCatchments.length === 0) {
    return {
      scope: params.scope,
      rainfallInputMode,
      rainfallMm: effectiveRainfallMm,
      periodLabel: hasMonthlySeries
        ? "Annual (12-Month Series)"
        : hasSingleEvent
        ? "Design Rainfall Event"
        : "Missing Rainfall Period",
      catchmentCount: validCatchments.length,
      effectiveCatchmentAreaSqM,
      weightedRunoffCoefficient: null,
      weightedCollectionEfficiency: null,
      grossRainfallL: null,
      harvestablePotentialL: null,
      expectedCaptureL: null,
      actualMeasuredCaptureL:
        params.actualMeasuredCaptureL != null ? Math.max(0, params.actualMeasuredCaptureL) : null,
      captureUtilizationPct: null,
      actualCaptureEfficiencyPct: null,
      catchments: validCatchments.map((c) => ({
        catchmentId: c.id,
        label: c.label,
        scope: c.scope,
        buildingId: c.buildingId,
        roofAreaSqM: c.roofAreaSqM,
        runoffCoefficient: c.runoffCoefficient,
        collectionEfficiency: c.collectionEfficiency,
        grossRainfallL: null,
        harvestablePotentialL: null,
        expectedCaptureL: null,
        uncollectedRunoffL: null,
        provenance: "MISSING DATA",
      })),
      assumptions,
      dataQualityState: "INSUFFICIENT_EVIDENCE" as DataQualityState,
      missingFields,
    };
  }

  const baseSite: CatchmentSite = params.templateBuilding
    ? buildingToCatchmentSite(params.templateBuilding)
    : {
        id: "catchment-template",
        wardNumber: 0,
        wardName: "Catchment",
        borough: "Building Intelligence",
        siteName: "Catchment",
        siteType: "RESIDENTIAL_CLUSTER",
        coordinates: [22.5726, 88.3639],
        roofAreaSqM: 0,
        openGroundAreaSqM: 0,
        totalCatchmentAreaSqM: 0,
        runoffCoefficient: 0.85,
        collectionEfficiency: 0.85,
        existingTankCapacityL: 0,
        currentTankStorageL: 0,
        dailyNonPotableDemandL: 0,
        soilInfiltrationRateMmHr: 10,
        depthToWaterTableM: 4,
        rechargeSuitability: "MEDIUM",
        provenance: {
          roofArea: "ASSUMED",
          runoffCoefficient: "ASSUMED",
          demand: "ASSUMED",
          existingTankCapacity: "MEASURED",
          soilInfiltrationRate: "ASSUMED",
        },
      };

  let grossRainfallL = 0;
  let harvestablePotentialL = 0;
  let expectedCaptureL = 0;
  let weightedCoeffSum = 0;
  let weightedEffSum = 0;

  const catchmentBreakdowns: CatchmentCaptureBreakdown[] = validCatchments.map((c) => {
    const catchmentSite: CatchmentSite = {
      ...baseSite,
      id: c.id,
      siteName: c.label,
      roofAreaSqM: c.roofAreaSqM,
      totalCatchmentAreaSqM: c.roofAreaSqM,
      runoffCoefficient: c.runoffCoefficient,
      collectionEfficiency: c.collectionEfficiency,
    };

    const opp = calculateHarvestableVolume(catchmentSite, effectiveRainfallMm);
    const runoffCoeff = opp.runoffCoefficient ?? c.runoffCoefficient;
    const efficiency = opp.collectionEfficiency ?? c.collectionEfficiency;
    const catchmentGross = Math.round(effectiveRainfallMm * c.roofAreaSqM);
    const catchmentPotential = Math.round(effectiveRainfallMm * c.roofAreaSqM * runoffCoeff);
    const catchmentExpected = opp.harvestableVolumeL;
    const catchmentUncollected = Math.max(0, catchmentPotential - catchmentExpected);

    grossRainfallL += catchmentGross;
    harvestablePotentialL += catchmentPotential;
    expectedCaptureL += catchmentExpected;
    weightedCoeffSum += c.roofAreaSqM * runoffCoeff;
    weightedEffSum += c.roofAreaSqM * efficiency;

    assumptions.push(
      `${c.label}: ${c.roofAreaSqM.toLocaleString("en-IN")} m², C=${runoffCoeff.toFixed(2)}, η=${efficiency.toFixed(2)} (${c.provenance}).`
    );

    return {
      catchmentId: c.id,
      label: c.label,
      scope: c.scope,
      buildingId: c.buildingId,
      roofAreaSqM: c.roofAreaSqM,
      runoffCoefficient: runoffCoeff,
      collectionEfficiency: efficiency,
      grossRainfallL: catchmentGross,
      harvestablePotentialL: catchmentPotential,
      expectedCaptureL: catchmentExpected,
      uncollectedRunoffL: catchmentUncollected,
      provenance: "SIMULATED",
    };
  });

  const weightedRunoffCoefficient =
    effectiveCatchmentAreaSqM > 0
      ? Math.round((weightedCoeffSum / effectiveCatchmentAreaSqM) * 1000) / 1000
      : null;
  const weightedCollectionEfficiency =
    effectiveCatchmentAreaSqM > 0
      ? Math.round((weightedEffSum / effectiveCatchmentAreaSqM) * 1000) / 1000
      : null;

  const actualMeasuredCaptureL =
    params.actualMeasuredCaptureL != null && Number.isFinite(params.actualMeasuredCaptureL)
      ? Math.max(0, Math.round(params.actualMeasuredCaptureL))
      : null;

  const captureUtilizationPct =
    harvestablePotentialL > 0
      ? Math.min(100, Math.round((expectedCaptureL / harvestablePotentialL) * 1000) / 10)
      : null;

  const actualCaptureEfficiencyPct =
    actualMeasuredCaptureL != null && harvestablePotentialL > 0
      ? Math.min(100, Math.round((actualMeasuredCaptureL / harvestablePotentialL) * 1000) / 10)
      : null;

  return {
    scope: params.scope,
    rainfallInputMode,
    rainfallMm: Math.round(effectiveRainfallMm * 100) / 100,
    periodLabel: hasMonthlySeries
      ? `Annual 12-Month Series (${CALENDAR_DAYS.reduce((a, b) => a + b, 0)} days)`
      : "Design Rainfall Event",
    catchmentCount: validCatchments.length,
    effectiveCatchmentAreaSqM: Math.round(effectiveCatchmentAreaSqM * 100) / 100,
    weightedRunoffCoefficient,
    weightedCollectionEfficiency,
    grossRainfallL,
    harvestablePotentialL,
    expectedCaptureL,
    actualMeasuredCaptureL,
    captureUtilizationPct,
    actualCaptureEfficiencyPct,
    catchments: catchmentBreakdowns,
    assumptions,
    dataQualityState: hasMonthlySeries ? "VALID" : "ESTIMATED",
    missingFields,
  };
}

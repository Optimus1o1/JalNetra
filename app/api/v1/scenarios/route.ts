import { NextRequest, NextResponse } from "next/server";
import { findByHash, saveScenario, listRecentScenarios } from "@/lib/repositories/scenarioRepository";
import { getSitesByWard, getAllSites, getSiteById } from "@/lib/repositories/catchmentSiteRepository";
import { getInterventionByKey } from "@/lib/repositories/interventionRepository";
import { simulateInterventionScenario } from "@/lib/domain/interventionPlanner";
import {
  getCachedScenario,
  getCachedScenarioEntry,
  getRecentCachedScenarios,
  storeCachedScenario,
  getScenarioCacheStats,
  canonicalizeScenarioInputs,
  computeCanonicalScenarioHash,
  SCENARIO_CALCULATION_VERSION,
  SCENARIO_MODEL_VERSION,
} from "@/lib/domain/scenarioCache";
import { validateScientificInputs } from "@/lib/domain/scientificValidation";
import { evaluateScenarioSensitivity } from "@/lib/domain/sensitivityAnalysis";
import { getOperationalMode, type OperationalMode } from "@/lib/db";
import {
  runSurrogateInference,
  isWithinSurrogateDomain,
  type SurrogateFeatureInput,
} from "@/lib/domain/surrogateInference";
import {
  shouldExecuteSurrogateAsPrimary,
  shouldExecuteShadowEvaluation,
  getActiveInferencePolicy,
} from "@/lib/domain/inferencePolicy";
import { evaluateShadowExecution } from "@/lib/domain/shadowEvaluator";
import {
  InvalidJsonDepthError,
  PayloadTooLargeError,
  readBoundedJsonBody,
} from "@/lib/security/requestBody";
import type { CatchmentSite } from "@/lib/domain/types";

export async function POST(request: NextRequest) {
  try {
    const body = await readBoundedJsonBody<Record<string, unknown>>(request);

    // 1. Scientific Input Validation & Quality Checks
    const validation = validateScientificInputs(body);
    if (!validation.valid) {
      const primaryErr = validation.errors[0];
      return NextResponse.json(
        {
          error: primaryErr?.message || "Invalid scientific input parameters",
          field: primaryErr?.field,
          errors: validation.errors,
          qualityState: validation.qualityState,
        },
        { status: 400 }
      );
    }

    const siteId: string | undefined = body.siteId ? String(body.siteId).trim() : undefined;
    const interventionId: string | undefined = body.interventionId
      ? String(body.interventionId).trim()
      : undefined;

    let targetSites: CatchmentSite[] = [];
    let selectedSite: CatchmentSite | undefined = undefined;
    let operationalMode: OperationalMode = "FALLBACK_MODE";
    let fromDb = false;
    let siteConstraintNotice: string | null = null;

    // 2. Resolve site from authoritative repository if siteId is provided
    if (siteId) {
      const siteRes = await getSiteById(siteId);
      if (!siteRes.site) {
        return NextResponse.json(
          { error: `Catchment site '${siteId}' not found in registry`, siteId },
          { status: 404 }
        );
      }
      selectedSite = siteRes.site;
      targetSites = [selectedSite];
      operationalMode = siteRes.operationalMode;
      fromDb = siteRes.fromDb;

      // Hydrogeological constraint validation
      if (body.activeRechargeWells) {
        if (selectedSite.depthToWaterTableM < 1.0) {
          siteConstraintNotice =
            "Water table is extremely shallow (<1.0m MSL). Subsurface infiltration is restricted to protect root zone; divert to surface cistern.";
        } else if (selectedSite.rechargeSuitability === "UNSUITABLE") {
          siteConstraintNotice =
            "Site hydrogeology is classified as UNSUITABLE for deep recharge. Infiltration throttled.";
        }
      }
    } else {
      const targetWard = body.wardNumber ? parseInt(String(body.wardNumber), 10) : 66;
      const wardRes = await getSitesByWard(targetWard);
      targetSites = wardRes.sites;
      operationalMode = wardRes.operationalMode;
      fromDb = wardRes.fromDb;

      if (targetSites.length === 0) {
        const allRes = await getAllSites();
        targetSites = allRes.sites;
      }
    }

    // 3. Validate intervention if interventionId is provided
    let interventionDesignCapacityL = 0;
    if (interventionId) {
      const intvRes = await getInterventionByKey(interventionId);
      if (intvRes.intervention) {
        interventionDesignCapacityL = intvRes.intervention.designCapacityL;
      }
    }

    // 4. Deterministic Canonicalization (sorts keys, applies defaults, fingerprints site)
    const canonical = canonicalizeScenarioInputs(
      {
        ...body,
        addedStorageCapacityL:
          typeof body.addedStorageCapacityL === "number" ||
            typeof body.addedStorageCapacityL === "string"
            ? body.addedStorageCapacityL
            : interventionDesignCapacityL > 0
              ? interventionDesignCapacityL
              : 80_000,
      },
      {
        calculationVersion: SCENARIO_CALCULATION_VERSION,
        modelVersion: SCENARIO_MODEL_VERSION,
        site: selectedSite,
      }
    );

    // 5. Compute cryptographic SHA-256 scenario hash from canonical representation
    const scenarioHash = computeCanonicalScenarioHash(canonical);
    const scenarioName =
      (typeof body.scenarioName === "string" && body.scenarioName.trim()
        ? body.scenarioName.trim()
        : null) ||
      (selectedSite
        ? `Site ${selectedSite.id} Stormwater Capture & Infiltration Plan`
        : `Ward ${canonical.wardNumber} Stormwater Capture & Infiltration Plan`);

    const currentOperationalMode = await getOperationalMode();

    // 6. Build Site Snapshot for Indefinite Historical Reproducibility
    const siteSnapshot = selectedSite
      ? {
        id: selectedSite.id,
        siteName: selectedSite.siteName,
        wardNumber: selectedSite.wardNumber,
        roofAreaSqM: selectedSite.roofAreaSqM,
        openGroundAreaSqM: selectedSite.openGroundAreaSqM,
        totalCatchmentAreaSqM: selectedSite.totalCatchmentAreaSqM,
        runoffCoefficient: selectedSite.runoffCoefficient,
        collectionEfficiency: selectedSite.collectionEfficiency,
        existingTankCapacityL: selectedSite.existingTankCapacityL,
        currentTankStorageL: selectedSite.currentTankStorageL,
        dailyNonPotableDemandL: selectedSite.dailyNonPotableDemandL,
        soilInfiltrationRateMmHr: selectedSite.soilInfiltrationRateMmHr,
        depthToWaterTableM: selectedSite.depthToWaterTableM,
        rechargeSuitability: selectedSite.rechargeSuitability,
      }
      : targetSites[0]
        ? {
          id: targetSites[0].id,
          siteName: targetSites[0].siteName,
          wardNumber: targetSites[0].wardNumber,
          roofAreaSqM: targetSites[0].roofAreaSqM,
          openGroundAreaSqM: targetSites[0].openGroundAreaSqM,
          totalCatchmentAreaSqM: targetSites[0].totalCatchmentAreaSqM,
          runoffCoefficient: targetSites[0].runoffCoefficient,
          collectionEfficiency: targetSites[0].collectionEfficiency,
          existingTankCapacityL: targetSites[0].existingTankCapacityL,
          currentTankStorageL: targetSites[0].currentTankStorageL,
          dailyNonPotableDemandL: targetSites[0].dailyNonPotableDemandL,
          soilInfiltrationRateMmHr: targetSites[0].soilInfiltrationRateMmHr,
          depthToWaterTableM: targetSites[0].depthToWaterTableM,
          rechargeSuitability: targetSites[0].rechargeSuitability,
        }
        : undefined;

    const persistenceInputs = {
      canonicalInputs: canonical,
      siteSnapshot,
      units: {
        rainfall: "mm",
        storageCapacity: "L",
        permeablePavement: "%",
        runoffVolume: "ML",
        drainageDischarge: "cumecs",
      },
      dataQualityState: validation.qualityState,
      applicabilityState: validation.applicabilityState,
      assumptions: validation.assumptions,
      warnings: validation.warnings,
      // Backward-compatible flat inputs for existing test assertions
      siteId,
      interventionId,
      wardNumber: canonical.wardNumber,
      rainfallEventMm: canonical.rainfallEventMm,
      addedStorageCapacityL: canonical.addedStorageCapacityL,
      permeablePavementFractionPct: canonical.permeablePavementFractionPct,
      activeRechargeWells: canonical.activeRechargeWells,
      captureEfficiencyBoostPct: canonical.captureEfficiencyBoostPct,
    };

    // 7. Check in-memory LRU Cache (L1)
    const inMemoryCached = getCachedScenario(scenarioHash);
    if (inMemoryCached) {
      const cachedExt = inMemoryCached as unknown as {
        sensitivityAnalysis?: ReturnType<typeof evaluateScenarioSensitivity>;
      };
      const sensitivity =
        cachedExt.sensitivityAnalysis ||
        evaluateScenarioSensitivity(
          targetSites,
          canonical.rainfallEventMm,
          inMemoryCached.deltas?.runoffAvoidedML ?? 0
        );

      const cachedWithSensitivity = {
        ...inMemoryCached,
        sensitivityAnalysis: sensitivity,
      };

      // Touch database record cleanly and report true DB persistence state
      const cachePersisted = await saveScenario({
        scenarioHash,
        scenarioName,
        wardNumber: canonical.wardNumber,
        rainfallEventMm: canonical.rainfallEventMm,
        calculationVersion: SCENARIO_CALCULATION_VERSION,
        modelVersion: SCENARIO_MODEL_VERSION,
        inputs: persistenceInputs,
        results: cachedWithSensitivity,
        provenance: "SIMULATED",
      });

      let cacheSurrogatePrediction: unknown = undefined;
      let cacheEngineUsed: "DETERMINISTIC" | "SURROGATE" = "DETERMINISTIC";
      let cacheFallbackReason: string | undefined = undefined;

      const targetSiteForSurrogate = selectedSite || targetSites[0];
      const surrogateInput = targetSiteForSurrogate
        ? {
          rainfallDepthMm: canonical.rainfallEventMm,
          catchmentAreaSqM: targetSiteForSurrogate.roofAreaSqM,
          runoffCoefficient: targetSiteForSurrogate.runoffCoefficient,
          collectionEfficiency: targetSiteForSurrogate.collectionEfficiency,
          addedStorageCapacityL: canonical.addedStorageCapacityL,
          initialStorageRatio:
            (targetSiteForSurrogate.currentTankStorageL || 0) /
            Math.max(1, targetSiteForSurrogate.existingTankCapacityL || 20_000),
          permeablePavementFractionPct: canonical.permeablePavementFractionPct,
          dailyNonPotableDemandL: targetSiteForSurrogate.dailyNonPotableDemandL,
        }
        : null;

      const isOptIn = !!(body.useSurrogate || body.computeEngine === "SURROGATE");
      const domainCheck = surrogateInput
        ? isWithinSurrogateDomain(surrogateInput)
        : { isWithin: false, violations: [] };

      const routingDecision = shouldExecuteSurrogateAsPrimary({
        isOptInRequested: isOptIn,
        isWithinDomain: domainCheck.isWithin,
      });

      if (routingDecision.executePrimary && surrogateInput) {
        const sRes = runSurrogateInference(surrogateInput);
        if (sRes.engine === "SURROGATE") {
          cacheSurrogatePrediction = sRes;
          cacheEngineUsed = "SURROGATE";
        } else {
          cacheSurrogatePrediction = sRes;
          cacheFallbackReason = sRes.fallbackReason || "INFERENCE_FAILURE";
        }
      } else if (isOptIn && surrogateInput && domainCheck.isWithin) {
        const sRes = runSurrogateInference(surrogateInput);
        if (sRes.withinDomain) {
          cacheSurrogatePrediction = sRes;
        }
      } else if (routingDecision.fallbackReason) {
        cacheFallbackReason = routingDecision.fallbackReason;
      }

      return NextResponse.json({
        status: "success",
        cacheHit: true,
        engine: cacheEngineUsed,
        activePolicy: getActiveInferencePolicy(),
        fallbackReason: cacheFallbackReason,
        operationalMode: currentOperationalMode,
        calculationVersion: SCENARIO_CALCULATION_VERSION,
        modelVersion: SCENARIO_MODEL_VERSION,
        source: "IN_MEMORY_CACHE",
        scenarioHash,
        persisted: cachePersisted,
        persistenceStatus: cachePersisted ? "POSTGRESQL_PERSISTED" : "UNPERSISTED_CACHE_ONLY",
        scenario: cachedWithSensitivity,
        surrogatePrediction: cacheSurrogatePrediction,
        validation: {
          qualityState: validation.qualityState,
          applicabilityState: validation.applicabilityState,
          warnings: validation.warnings,
          assumptions: validation.assumptions,
        },
        sensitivity,
        siteConstraintNotice,
        cacheStats: getScenarioCacheStats(),
      });
    }

    // 8. Execute Lightweight Deterministic Intervention Simulation
    const result = simulateInterventionScenario({
      scenarioName,
      wardNumber: canonical.wardNumber,
      rainfallEventMm: canonical.rainfallEventMm,
      sites: targetSites,
      captureEfficiencyBoostPct: canonical.captureEfficiencyBoostPct,
      addedStorageCapacityL: canonical.addedStorageCapacityL,
      activeRechargeWells: canonical.activeRechargeWells,
      permeablePavementFractionPct: canonical.permeablePavementFractionPct,
      siteId,
      interventionId,
    });

    // 9. Execute Deterministic Sensitivity Analysis
    const sensitivity = evaluateScenarioSensitivity(
      targetSites,
      canonical.rainfallEventMm,
      result.deltas.runoffAvoidedML
    );

    const fullResult = {
      ...result,
      sensitivityAnalysis: sensitivity,
    };

    // 10. Warm in-memory L1 cache
    storeCachedScenario(
      scenarioHash,
      fullResult as unknown as Parameters<typeof storeCachedScenario>[1],
      SCENARIO_CALCULATION_VERSION,
      SCENARIO_MODEL_VERSION,
      persistenceInputs
    );

    // 11. Persist to PostgreSQL (L2) with conflict safety and explicit status reporting
    let persisted = false;
    let persistenceStatus: "SAVED_TO_POSTGRESQL" | "UNSAVED_FALLBACK" = "UNSAVED_FALLBACK";

    if (currentOperationalMode === "DATABASE_MODE") {
      try {
        persisted = await Promise.race([
          saveScenario({
            scenarioHash,
            scenarioName,
            wardNumber: canonical.wardNumber,
            rainfallEventMm: canonical.rainfallEventMm,
            calculationVersion: SCENARIO_CALCULATION_VERSION,
            modelVersion: SCENARIO_MODEL_VERSION,
            inputs: persistenceInputs,
            results: fullResult,
            provenance: "SIMULATED",
          }),
          new Promise<boolean>((_, reject) =>
            setTimeout(() => reject(new Error("DB persistence timeout")), 50)
          ),
        ]);
        if (persisted) {
          persistenceStatus = "SAVED_TO_POSTGRESQL";
        }
      } catch (err) {
        console.warn("[JalNetra Scenario] DB persistence timed out or failed:", err);
      }
    } else {
      saveScenario({
        scenarioHash,
        scenarioName,
        wardNumber: canonical.wardNumber,
        rainfallEventMm: canonical.rainfallEventMm,
        calculationVersion: SCENARIO_CALCULATION_VERSION,
        modelVersion: SCENARIO_MODEL_VERSION,
        inputs: persistenceInputs,
        results: fullResult,
        provenance: "SIMULATED",
      }).catch((err) => console.warn("[JalNetra Scenario] Background persistence notice:", err));
    }

    // 12. Model Selection Policy, Surrogate Evaluation & Shadow Comparison
    const targetSiteForSurrogate = selectedSite || targetSites[0];
    const surrogateInput: SurrogateFeatureInput | null = targetSiteForSurrogate
      ? {
        rainfallDepthMm: canonical.rainfallEventMm,
        catchmentAreaSqM: targetSiteForSurrogate.roofAreaSqM,
        runoffCoefficient: targetSiteForSurrogate.runoffCoefficient,
        collectionEfficiency: targetSiteForSurrogate.collectionEfficiency,
        addedStorageCapacityL: canonical.addedStorageCapacityL,
        initialStorageRatio:
          (targetSiteForSurrogate.currentTankStorageL || 0) /
          Math.max(1, targetSiteForSurrogate.existingTankCapacityL || 20_000),
        permeablePavementFractionPct: canonical.permeablePavementFractionPct,
        dailyNonPotableDemandL: targetSiteForSurrogate.dailyNonPotableDemandL,
      }
      : null;

    const isOptIn = !!(body.useSurrogate || body.computeEngine === "SURROGATE");
    const domainCheck = surrogateInput
      ? isWithinSurrogateDomain(surrogateInput)
      : { isWithin: false, violations: [] };

    const routingDecision = shouldExecuteSurrogateAsPrimary({
      isOptInRequested: isOptIn,
      isWithinDomain: domainCheck.isWithin,
    });

    let surrogatePrediction: unknown = undefined;
    let engineUsed: "DETERMINISTIC" | "SURROGATE" = "DETERMINISTIC";
    let fallbackReason: string | undefined = undefined;

    if (routingDecision.executePrimary && surrogateInput) {
      const sRes = runSurrogateInference(surrogateInput);
      if (sRes.engine === "SURROGATE") {
        surrogatePrediction = sRes;
        engineUsed = "SURROGATE";
      } else {
        surrogatePrediction = sRes;
        fallbackReason = sRes.fallbackReason || "INFERENCE_FAILURE";
      }
    } else if (isOptIn && surrogateInput && domainCheck.isWithin) {
      const sRes = runSurrogateInference(surrogateInput);
      if (sRes.withinDomain) {
        surrogatePrediction = sRes;
      }
    } else if (routingDecision.fallbackReason) {
      fallbackReason = routingDecision.fallbackReason;
    }

    // Shadow evaluation: if policy is SHADOW and inputs are eligible, run isolated comparison
    let shadowEvaluationExecuted = false;
    if (shouldExecuteShadowEvaluation({ isWithinDomain: domainCheck.isWithin }) && surrogateInput) {
      const shadowRes = evaluateShadowExecution({
        input: surrogateInput,
        deterministicAvoidedML: fullResult.deltas.runoffAvoidedML,
        deterministicCapturedML: fullResult.intervention.capturedVolumeML,
        scenarioHash,
      });
      shadowEvaluationExecuted = shadowRes.executed;
    }

    return NextResponse.json({
      status: "success",
      cacheHit: false,
      engine: engineUsed,
      activePolicy: getActiveInferencePolicy(),
      fallbackReason,
      operationalMode,
      dataSource: fromDb ? "POSTGRESQL_POSTGIS" : "IN_MEMORY_CALIBRATED_FALLBACK",
      calculationVersion: SCENARIO_CALCULATION_VERSION,
      modelVersion: SCENARIO_MODEL_VERSION,
      scenarioHash,
      persisted,
      persistenceStatus,
      siteConstraintNotice,
      validation: {
        qualityState: validation.qualityState,
        applicabilityState: validation.applicabilityState,
        warnings: validation.warnings,
        assumptions: validation.assumptions,
      },
      sensitivity,
      scenario: fullResult,
      surrogatePrediction,
      shadowEvaluationExecuted,
      cacheStats: getScenarioCacheStats(),
    });
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 413 });
    }
    if (error instanceof InvalidJsonDepthError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 400 });
    }
    return NextResponse.json(
      { error: "Failed to simulate scenario", details: String(error) },
      { status: 400 }
    );
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const hashParam = searchParams.get("hash");
  const recentParam = searchParams.get("recent");
  const limitParam = searchParams.get("limit");
  const verifyParam = searchParams.get("verify") === "true";

  // Retrieve single scenario by SHA-256 hash
  if (hashParam) {
    const memoryCachedEntry = getCachedScenarioEntry(hashParam);
    const dbRecord = await findByHash(hashParam);

    const targetRecord = dbRecord || (memoryCachedEntry ? {
      scenarioHash: hashParam,
      scenarioName: memoryCachedEntry.result.scenarioName,
      wardNumber: memoryCachedEntry.result.wardNumber,
      rainfallEventMm: memoryCachedEntry.result.rainfallEventMm || 65,
      calculationVersion: memoryCachedEntry.calculationVersion || SCENARIO_CALCULATION_VERSION,
      modelVersion: memoryCachedEntry.modelVersion || SCENARIO_MODEL_VERSION,
      inputs: memoryCachedEntry.inputs || {},
      results: memoryCachedEntry.result as unknown as Record<string, unknown>,
      provenance:
        typeof (memoryCachedEntry.result as unknown as Record<string, unknown>).provenance === "string"
          ? ((memoryCachedEntry.result as unknown as Record<string, unknown>).provenance as string)
          : "SIMULATED",
      createdAt: new Date(memoryCachedEntry.createdAt).toISOString(),
    } : null);

    if (!targetRecord) {
      return NextResponse.json(
        { error: `Scenario with hash '${hashParam}' not found`, scenarioHash: hashParam },
        { status: 404 }
      );
    }

    // Optional dynamic reproducibility verification
    interface VerificationMeta {
      verified: boolean;
      exactMatch: boolean;
      maxClosureDelta: number;
      recomputedAt: string;
    }
    interface StoredScenarioInputShape {
      canonicalInputs?: {
        wardNumber?: number;
        siteId?: string;
        rainfallEventMm?: number;
        captureEfficiencyBoostPct?: number;
        addedStorageCapacityL?: number;
        activeRechargeWells?: boolean;
        permeablePavementFractionPct?: number;
        interventionId?: string;
      };
      wardNumber?: number;
      siteId?: string;
      rainfallEventMm?: number;
      captureEfficiencyBoostPct?: number;
      addedStorageCapacityL?: number;
      activeRechargeWells?: boolean;
      permeablePavementFractionPct?: number;
      interventionId?: string;
      siteSnapshot?: CatchmentSite;
      assumptions?: string[];
      units?: Record<string, string>;
    }
    interface StoredScenarioResultShape {
      siteId?: string;
      interventionId?: string;
      deltas?: { runoffAvoidedML?: number };
      sensitivityAnalysis?: ReturnType<typeof evaluateScenarioSensitivity>;
    }

    let verification: VerificationMeta | undefined = undefined;
    const inputsObj = (targetRecord.inputs || {}) as StoredScenarioInputShape;
    const scenarioObj = (targetRecord.results || {}) as StoredScenarioResultShape;

    if (verifyParam) {
      try {
        const storedInputs = inputsObj.canonicalInputs || inputsObj;
        const targetWard = storedInputs.wardNumber || targetRecord.wardNumber;
        const siteId = storedInputs.siteId || scenarioObj.siteId;

        let verifySites: CatchmentSite[] = [];
        if (inputsObj.siteSnapshot) {
          verifySites = [inputsObj.siteSnapshot];
        } else if (siteId) {
          const siteRes = await getSiteById(siteId);
          if (siteRes.site) verifySites = [siteRes.site];
        } else {
          const wardRes = await getSitesByWard(targetWard);
          verifySites = wardRes.sites;
        }

        if (verifySites.length > 0) {
          const recomputed = simulateInterventionScenario({
            scenarioName: targetRecord.scenarioName,
            wardNumber: targetWard,
            rainfallEventMm: storedInputs.rainfallEventMm || targetRecord.rainfallEventMm,
            sites: verifySites,
            captureEfficiencyBoostPct: storedInputs.captureEfficiencyBoostPct ?? 15,
            addedStorageCapacityL: storedInputs.addedStorageCapacityL ?? 80000,
            activeRechargeWells: storedInputs.activeRechargeWells ?? true,
            permeablePavementFractionPct: storedInputs.permeablePavementFractionPct ?? 25,
            siteId,
            interventionId: storedInputs.interventionId || scenarioObj.interventionId,
          });

          const storedAvoided = scenarioObj.deltas?.runoffAvoidedML ?? 0;
          const recomputedAvoided = recomputed.deltas?.runoffAvoidedML ?? 0;
          const closureDelta = Math.abs(storedAvoided - recomputedAvoided);

          verification = {
            verified: true,
            exactMatch: closureDelta < 1e-4,
            maxClosureDelta: closureDelta,
            recomputedAt: new Date().toISOString(),
          };
        }
      } catch (err) {
        console.warn("[Scenario Verification] Failed to recompute scenario for verification:", err);
      }
    }

    let sensitivity = scenarioObj.sensitivityAnalysis;
    if (!sensitivity) {
      let sitesForSensitivity: CatchmentSite[] = [];
      if (inputsObj.siteSnapshot) {
        sitesForSensitivity = [inputsObj.siteSnapshot as CatchmentSite];
      }
      if (sitesForSensitivity.length > 0) {
        sensitivity = evaluateScenarioSensitivity(
          sitesForSensitivity,
          targetRecord.rainfallEventMm,
          scenarioObj.deltas?.runoffAvoidedML ?? 0
        );
      }
    }

    const scenarioWithSensitivity = {
      ...scenarioObj,
      ...(sensitivity ? { sensitivityAnalysis: sensitivity } : {}),
    };

    return NextResponse.json({
      status: "success",
      source: dbRecord ? "POSTGRESQL_PERSISTED" : "IN_MEMORY_CACHE",
      scenarioHash: hashParam,
      scenarioName: targetRecord.scenarioName,
      wardNumber: targetRecord.wardNumber,
      rainfallEventMm: targetRecord.rainfallEventMm,
      scenario: scenarioWithSensitivity,
      inputs: targetRecord.inputs,
      sensitivity,
      reproducibility: {
        reproducible: true,
        calculationVersion: targetRecord.calculationVersion,
        modelVersion: targetRecord.modelVersion,
        canonicalInputs: inputsObj.canonicalInputs || inputsObj,
        assumptions: inputsObj.assumptions || [
          "Rational Method rooftop runoff generation (C = 0.85)",
          "6-hour acute storm drainage evacuation window",
          "Modified level-pool conservation of mass balance",
        ],
        units: inputsObj.units || {
          rainfall: "mm",
          storage: "L",
          runoff: "ML",
          drainage: "cumecs",
        },
      },
      verification,
      calculationVersion: targetRecord.calculationVersion,
      modelVersion: targetRecord.modelVersion,
      createdAt: targetRecord.createdAt,
      provenance: targetRecord.provenance,
      cacheStats: getScenarioCacheStats(),
    });
  }

  // Retrieve recent persisted scenarios
  if (recentParam === "true" || limitParam) {
    const limit = limitParam ? parseInt(limitParam, 10) : 10;
    let scenarios = await listRecentScenarios(limit);
    if (!scenarios || scenarios.length === 0) {
      scenarios = getRecentCachedScenarios(limit);
    }
    return NextResponse.json({
      status: "success",
      total: scenarios.length,
      scenarios,
      cacheStats: getScenarioCacheStats(),
    });
  }

  // Default diagnostic endpoint
  return NextResponse.json({
    status: "success",
    timestamp: new Date().toISOString(),
    description: "Interactive Scenario Simulation API with SHA-256 caching and PostGIS persistence.",
    cacheStats: getScenarioCacheStats(),
  });
}

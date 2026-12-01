import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  runSurrogateInference,
  getSurrogateModelArtifact,
  isWithinSurrogateDomain,
  verifyArtifactIntegrity,
  SURROGATE_OPERATIONAL_DOMAIN,
  SurrogateFeatureInputSchema,
} from "@/lib/domain/surrogateInference";
import {
  getActiveInferencePolicy,
  isSurrogateEmergencyDisabled,
} from "@/lib/domain/inferencePolicy";
import { surrogateTelemetry } from "@/lib/domain/surrogateTelemetry";
import {
  InvalidJsonDepthError,
  PayloadTooLargeError,
  readBoundedJsonBody,
} from "@/lib/security/requestBody";

export async function GET(request: NextRequest) {
  const artifact = getSurrogateModelArtifact();
  const activePolicy = getActiveInferencePolicy();
  const emergencyDisabled = isSurrogateEmergencyDisabled();

  if (!artifact) {
    return NextResponse.json(
      {
        error: "Surrogate model artifact not loaded or not certified",
        status: "UNAVAILABLE",
        activePolicy,
        emergencyDisabled,
      },
      { status: 503 }
    );
  }

  const integrity = verifyArtifactIntegrity(artifact);
  const searchParams = request.nextUrl.searchParams;
  const includeTelemetry = searchParams.get("telemetry") === "true";

  const responsePayload: Record<string, unknown> = {
    status: "success",
    activePolicy,
    emergencyDisabled,
    artifactIntegrity: integrity,
    modelMetadata: artifact.modelMetadata,
    operatingDomain: SURROGATE_OPERATIONAL_DOMAIN,
    metrics: artifact.metrics,
    certification: {
      isCertified: artifact.modelMetadata.status === "CERTIFIED" && integrity.isValid,
      acceptanceGates: {
        r2Threshold: 0.98,
        maeThresholdML: 0.05,
        physicalViolationsAllowed: 0,
        latencyThresholdMs: 2.0,
      },
      achievedMetrics: {
        avoidedRunoffR2: artifact.metrics.avoidedRunoff?.r2Score,
        avoidedRunoffMAEML: artifact.metrics.avoidedRunoff?.mae,
        capturedVolumeR2: artifact.metrics.capturedVolume?.r2Score,
        capturedVolumeMAEML: artifact.metrics.capturedVolume?.mae,
        physicalViolations:
          (artifact.metrics.avoidedRunoff?.negViolations || 0) +
          (artifact.metrics.capturedVolume?.negViolations || 0),
        inferenceLatencyMs: artifact.metrics.inferenceLatencyMs,
      },
    },
  };

  if (includeTelemetry) {
    responsePayload.telemetry = surrogateTelemetry.getSnapshot(activePolicy, emergencyDisabled);
    responsePayload.recentComparisons = surrogateTelemetry.getRecentComparisons(10);
  }

  return NextResponse.json(responsePayload);
}

export async function POST(request: NextRequest) {
  try {
    const body = await readBoundedJsonBody<Record<string, unknown>>(request);
    const activePolicy = getActiveInferencePolicy();
    const emergencyDisabled = isSurrogateEmergencyDisabled();

    // Check emergency kill switch or policy lock
    if (emergencyDisabled || activePolicy === "DETERMINISTIC_ONLY") {
      const fallbackResult = runSurrogateInference(
        {
          rainfallDepthMm: Number(body.rainfallDepthMm) || 65,
          catchmentAreaSqM: Number(body.catchmentAreaSqM) || 5000,
          runoffCoefficient: Number(body.runoffCoefficient) || 0.85,
          collectionEfficiency: Number(body.collectionEfficiency) || 0.85,
          addedStorageCapacityL: Number(body.addedStorageCapacityL) || 50000,
          initialStorageRatio: Number(body.initialStorageRatio) || 0.2,
          permeablePavementFractionPct: Number(body.permeablePavementFractionPct) || 0,
          dailyNonPotableDemandL: Number(body.dailyNonPotableDemandL) || 25000,
        },
        { forceDeterministicFallback: true, fallbackReasonOverride: "POLICY_DISABLED" }
      );

      return NextResponse.json({
        status: "success",
        engine: "DETERMINISTIC",
        provenance: "SIMULATED",
        activePolicy,
        emergencyDisabled,
        notice: "Surrogate evaluation disabled by policy or emergency kill switch. Evaluated via deterministic fallback.",
        fallbackReason: "POLICY_DISABLED",
        result: fallbackResult,
      });
    }

    // Check domain applicability
    const domainCheck = isWithinSurrogateDomain(body);
    if (!domainCheck.isWithin) {
      // Out of domain: graceful fallback
      const fallbackResult = runSurrogateInference(
        {
          rainfallDepthMm: Number(body.rainfallDepthMm) || 65,
          catchmentAreaSqM: Number(body.catchmentAreaSqM) || 5000,
          runoffCoefficient: Number(body.runoffCoefficient) || 0.85,
          collectionEfficiency: Number(body.collectionEfficiency) || 0.85,
          addedStorageCapacityL: Number(body.addedStorageCapacityL) || 50000,
          initialStorageRatio: Number(body.initialStorageRatio) || 0.2,
          permeablePavementFractionPct: Number(body.permeablePavementFractionPct) || 0,
          dailyNonPotableDemandL: Number(body.dailyNonPotableDemandL) || 25000,
        },
        { forceDeterministicFallback: true, fallbackReasonOverride: "DOMAIN_RESTRICTION" }
      );

      return NextResponse.json({
        status: "success",
        engine: "DETERMINISTIC",
        provenance: "SIMULATED",
        activePolicy,
        notice: "Input outside certified operating domain. Evaluated via deterministic fallback.",
        domainViolations: domainCheck.violations,
        fallbackReason: "DOMAIN_RESTRICTION",
        result: fallbackResult,
      });
    }

    // Parse features using schema
    const parseRes = SurrogateFeatureInputSchema.safeParse(body);
    if (!parseRes.success) {
      return NextResponse.json(
        {
          error: "Invalid surrogate feature parameters",
          details: z.treeifyError(parseRes.error),
        },
        { status: 400 }
      );
    }

    const inferenceResult = runSurrogateInference(parseRes.data);

    return NextResponse.json({
      status: "success",
      engine: inferenceResult.engine,
      provenance: inferenceResult.provenance,
      activePolicy,
      result: inferenceResult,
    });
  } catch (err: unknown) {
    if (err instanceof PayloadTooLargeError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 413 });
    }
    if (err instanceof InvalidJsonDepthError || err instanceof SyntaxError) {
      return NextResponse.json(
        { error: err.message, code: err instanceof InvalidJsonDepthError ? err.code : "BAD_JSON" },
        { status: 400 }
      );
    }
    const errMessage = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: "Surrogate inference failed", message: errMessage },
      { status: 500 }
    );
  }
}

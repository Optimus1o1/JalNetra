import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { z } from "zod";
import {
  authenticateMunicipalOperator,
  recordUnauthorizedAccess,
} from "@/lib/security/orgAuth";
import { logAuditEvent } from "@/lib/security/auditLog";
import {
  InvalidJsonDepthError,
  MODEL_UPLOAD_MAX_JSON_BODY_BYTES,
  PayloadTooLargeError,
  readBoundedJsonBody,
} from "@/lib/security/requestBody";

const INFER_MAX_JSON_BODY_BYTES = 32_768;

const CustomModelInferInputSchema = z
  .object({
    rainfall_rate_mmh: z.number().finite().min(0).max(500).default(50),
    elevation_m: z.number().finite().min(-10).max(200).default(4),
    tidal_stage_m: z.number().finite().min(-5).max(15).default(3.5),
    canal_silt_pct: z.number().finite().min(0).max(100).default(50),
    active_turbines: z.number().int().min(0).max(100).default(6),
  })
  .strict();

const CustomModelUploadSchema = z.object({
  format: z.literal("jalnetra_custom_model_v1"),
  exportedAt: z.string().trim().min(1).max(64).optional(),
  modelMetadata: z.object({
    id: z.string().trim().min(1).max(80),
    name: z.string().trim().min(1).max(160),
    version: z.string().trim().min(1).max(40),
    type: z.string().trim().min(1).max(80).default("custom-surrogate"),
    status: z.string().trim().min(1).max(40).default("CHAMPION"),
    description: z.string().trim().max(500).default(""),
    author: z.string().trim().max(120).default("Municipal Engineering"),
    trainingPlatform: z.string().trim().max(120).default("JalNetra Colab"),
  }),
  metrics: z.object({
    crpsScore: z.number().finite().min(0).max(1000).default(0),
    brierScore: z.number().finite().min(0).max(10).default(0),
    spatialIoU: z.number().finite().min(0).max(1).default(0),
    rmse: z.number().finite().min(0).max(1000).default(0),
    mae: z.number().finite().min(0).max(1000).default(0),
    r2Score: z.number().finite().min(-10).max(1).default(0),
    falseAlertRate: z.number().finite().min(0).max(1).default(0),
    latencyMs: z.number().finite().min(0).max(60_000).default(0),
  }),
  features: z.array(z.string().trim().min(1).max(64)).max(64).default([]),
  scaler: z
    .object({
      mean: z.array(z.number().finite()).max(64),
      scale: z.array(z.number().finite()).max(64),
    })
    .optional(),
  treeShapAttributions: z
    .record(z.string().trim().max(64), z.number().finite())
    .refine((obj) => Object.keys(obj).length <= 64, "Too many SHAP attribution entries")
    .optional(),
  inferenceWeights: z
    .object({
      baseInundationOffset: z.number().finite().min(-500).max(500),
      rainfallMultiplier: z.number().finite().min(-100).max(100),
      tidalSurgeMultiplier: z.number().finite().min(-100).max(100),
      elevationReliefMultiplier: z.number().finite().min(-100).max(100),
      siltFrictionMultiplier: z.number().finite().min(-100).max(100),
      turbineReliefMultiplier: z.number().finite().min(-100).max(100),
    })
    .optional(),
});

type CustomModelSchema = z.infer<typeof CustomModelUploadSchema>;

// Process-local state for custom champion model (non-durable across multi-instance deployments)
let activeCustomModel: CustomModelSchema | null = null;

function getDefaultCustomModel(): CustomModelSchema | null {
  try {
    const filePath = path.join(process.cwd(), "jalnetra_custom_model.json");
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, "utf-8");
      const parsed = CustomModelUploadSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    }
  } catch (err) {
    console.error("Error reading default jalnetra_custom_model.json:", err);
  }
  return null;
}

function projectSafePublicModelView(model: CustomModelSchema) {
  return {
    format: model.format,
    exportedAt: model.exportedAt ?? null,
    modelMetadata: {
      id: model.modelMetadata.id,
      name: model.modelMetadata.name,
      version: model.modelMetadata.version,
      type: model.modelMetadata.type,
      status: model.modelMetadata.status,
      description: model.modelMetadata.description,
      author: model.modelMetadata.author,
      trainingPlatform: model.modelMetadata.trainingPlatform,
    },
    metrics: { ...model.metrics },
    features: [...model.features],
    treeShapAttributions: model.treeShapAttributions
      ? { ...model.treeShapAttributions }
      : undefined,
  };
}

export function computeInference(
  model: CustomModelSchema,
  inputs: {
    rainfall_rate_mmh: number;
    elevation_m: number;
    tidal_stage_m: number;
    canal_silt_pct: number;
    active_turbines: number;
  }
) {
  const weights = model.inferenceWeights || {
    baseInundationOffset: 8.5,
    rainfallMultiplier: 0.42,
    tidalSurgeMultiplier: 12.4,
    elevationReliefMultiplier: -7.8,
    siltFrictionMultiplier: 0.28,
    turbineReliefMultiplier: -4.2,
  };

  const rawDepth =
    weights.baseInundationOffset +
    inputs.rainfall_rate_mmh * weights.rainfallMultiplier +
    inputs.tidal_stage_m * weights.tidalSurgeMultiplier +
    inputs.elevation_m * weights.elevationReliefMultiplier +
    inputs.canal_silt_pct * weights.siltFrictionMultiplier +
    inputs.active_turbines * weights.turbineReliefMultiplier;

  const predictedDepthCm = Math.max(0, Math.round(rawDepth * 10) / 10);
  const inundationProbability = Math.min(
    0.99,
    Math.max(0.01, Math.round((predictedDepthCm / 80) * 100) / 100)
  );

  let riskCategory: "CRITICAL" | "HIGH" | "MODERATE" | "LOW" = "LOW";
  if (predictedDepthCm >= 45) riskCategory = "CRITICAL";
  else if (predictedDepthCm >= 25) riskCategory = "HIGH";
  else if (predictedDepthCm >= 10) riskCategory = "MODERATE";

  return {
    predictedDepthCm,
    inundationProbability,
    riskCategory,
    crpsConfidenceBand: {
      p10DepthCm: Math.max(0, Math.round((predictedDepthCm * 0.82) * 10) / 10),
      p50DepthCm: predictedDepthCm,
      p90DepthCm: Math.round((predictedDepthCm * 1.18) * 10) / 10,
    },
    physicsConservationMet: inputs.elevation_m > 8 && predictedDepthCm < 15,
  };
}

export async function GET() {
  const currentModel = activeCustomModel || getDefaultCustomModel();

  if (!currentModel) {
    return NextResponse.json({
      status: "no_custom_model",
      message: "No custom Colab model uploaded yet. Train in Colab and export jalnetra_custom_model.json.",
      model: null,
    });
  }

  const benchmarkInference = computeInference(currentModel, {
    rainfall_rate_mmh: 65,
    elevation_m: 3.5,
    tidal_stage_m: 4.2,
    canal_silt_pct: 60,
    active_turbines: 4,
  });

  return NextResponse.json({
    status: "success",
    isCustomModelActive: true,
    model: projectSafePublicModelView(currentModel),
    benchmarkInference,
    timestamp: new Date().toISOString(),
  });
}

export async function POST(req: NextRequest) {
  const opAuth = await authenticateMunicipalOperator(req, "lvl2");
  if (!opAuth.authenticated || !opAuth.session) {
    if (opAuth.status !== 503) {
      recordUnauthorizedAccess(
        "ANONYMOUS",
        opAuth.ip,
        "POST /api/v1/models/custom",
        opAuth.error || "Unauthorized access to custom model operations."
      );
    }
    return NextResponse.json(
      {
        error:
          opAuth.error ||
          "Forbidden: Municipal operator clearance required for custom model endpoints.",
        code: opAuth.code || "FORBIDDEN",
      },
      { status: opAuth.status || 401 }
    );
  }

  try {
    const body = await readBoundedJsonBody<Record<string, unknown>>(req, {
      maxBytes: MODEL_UPLOAD_MAX_JSON_BODY_BYTES,
    });

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json(
        { error: "Request body must be a JSON object.", code: "VALIDATION_ERROR" },
        { status: 400 }
      );
    }

    // 1. Authorized inference request (requires lvl2+)
    if (body.action === "infer") {
      if (Buffer.byteLength(JSON.stringify(body), "utf8") > INFER_MAX_JSON_BODY_BYTES) {
        return NextResponse.json(
          {
            error: `Inference request exceeds maximum allowed size of ${INFER_MAX_JSON_BODY_BYTES} bytes.`,
            code: "PAYLOAD_TOO_LARGE",
          },
          { status: 413 }
        );
      }

      const targetModel = activeCustomModel || getDefaultCustomModel();
      if (!targetModel) {
        return NextResponse.json(
          { error: "No custom model is currently loaded" },
          { status: 400 }
        );
      }

      const parsedInputs = CustomModelInferInputSchema.safeParse(body.inputs ?? {});
      if (!parsedInputs.success) {
        return NextResponse.json(
          {
            error: "Invalid inference input parameters.",
            code: "VALIDATION_ERROR",
            details: z.treeifyError(parsedInputs.error),
          },
          { status: 400 }
        );
      }

      const result = computeInference(targetModel, parsedInputs.data);
      return NextResponse.json({
        status: "success",
        inputs: parsedInputs.data,
        result,
        modelId: targetModel.modelMetadata.id,
      });
    }

    // 2. Champion model replacement (strictly requires lvl3 clearance)
    if (opAuth.session.clearance !== "lvl3") {
      recordUnauthorizedAccess(
        opAuth.session.callSign,
        opAuth.ip,
        "POST /api/v1/models/custom (upload)",
        `Insufficient clearance '${opAuth.session.clearance}': lvl3 required for champion model replacement.`
      );
      return NextResponse.json(
        {
          error:
            "Forbidden: Level 3 (Incident Commander) municipal clearance required to replace the champion model.",
          code: "FORBIDDEN",
        },
        { status: 403 }
      );
    }

    const rawCandidate = body.modelJson ?? body;
    const parsedModel = CustomModelUploadSchema.safeParse(rawCandidate);
    if (!parsedModel.success) {
      return NextResponse.json(
        {
          error:
            "Invalid model format. Expected validated schema 'jalnetra_custom_model_v1' exported from Colab notebook.",
          code: "VALIDATION_ERROR",
          details: z.treeifyError(parsedModel.error),
        },
        { status: 422 }
      );
    }

    const modelData = parsedModel.data;
    activeCustomModel = modelData;

    logAuditEvent(
      "CUSTOM_MODEL_DEPLOYED",
      opAuth.session.callSign,
      opAuth.ip,
      `Champion custom model '${modelData.modelMetadata.id}' (${modelData.modelMetadata.version}) deployed to runtime.`,
      "INFO"
    );

    const verifyInference = computeInference(modelData, {
      rainfall_rate_mmh: 75,
      elevation_m: 3.2,
      tidal_stage_m: 4.5,
      canal_silt_pct: 65,
      active_turbines: 3,
    });

    return NextResponse.json({
      status: "success",
      message: `Custom model '${modelData.modelMetadata.name}' (${modelData.modelMetadata.version}) deployed successfully as champion.`,
      model: projectSafePublicModelView(modelData),
      verifyInference,
      timestamp: new Date().toISOString(),
    });
  } catch (error: unknown) {
    if (error instanceof PayloadTooLargeError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 413 }
      );
    }
    if (error instanceof InvalidJsonDepthError || error instanceof SyntaxError) {
      return NextResponse.json(
        {
          error: error.message,
          code: error instanceof InvalidJsonDepthError ? error.code : "BAD_JSON",
        },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: "Failed to process custom model." },
      { status: 500 }
    );
  }
}

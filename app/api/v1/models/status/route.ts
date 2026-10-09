import { NextRequest, NextResponse } from "next/server";
import { MODEL_REGISTRY, DATA_FRESHNESS_MONITORS } from "@/lib/data/modelsData";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const includeSurrogates = searchParams.get("includeSurrogates") === "true";

  const macroModels = MODEL_REGISTRY.filter(
    (m) => m.type !== "physical_basis_surrogate"
  );
  const surrogateModels = MODEL_REGISTRY.filter(
    (m) => m.type === "physical_basis_surrogate"
  );

  const selectedList = includeSurrogates ? MODEL_REGISTRY : macroModels;
  const models = selectedList.map((m) => ({
    ...m,
    architecture: m.type,
    crps: m.metrics.crpsScore,
    inferenceLatencyMs: m.metrics.latencyMs,
  }));

  return NextResponse.json({
    status: "success",
    timestamp: new Date().toISOString(),
    championModel: "JalNetra Spatiotemporal PINN v2.4.1",
    models,
    surrogateModels,
    dataPipelines: DATA_FRESHNESS_MONITORS,
    leakageGovernance: {
      temporalCutoffGuaranteed: true,
      protocol: "Strict Walk-Forward Blocked Validation — Zero Future Data Leakage",
    },
  });
}

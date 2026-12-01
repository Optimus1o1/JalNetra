import { NextRequest, NextResponse } from "next/server";
import { authenticateTenantSession, recordUnauthorizedAccess } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { getOrganizationStorageAnalysisAuthorized } from "@/lib/repositories/storageOptimizationRepository";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const auth = await authenticateTenantSession(request);
  if (!auth.authenticated || !auth.session) {
    if (auth.status !== 503) {
      recordUnauthorizedAccess(
      "ANONYMOUS",
      auth.ip,
      `GET /api/v1/organizations/${id}/storage-analysis`,
      "Unauthenticated request"
    );
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  try {
    const sp = request.nextUrl.searchParams;
    const rawRain = sp.get("rainfallMm");
    const rainfallMm = rawRain !== null && rawRain !== "" ? Number(rawRain) : null;
    if (rainfallMm !== null && (!Number.isFinite(rainfallMm) || rainfallMm < 0)) {
      return NextResponse.json(
        { error: "Invalid rainfallMm query parameter.", code: "VALIDATION_ERROR" },
        { status: 400 }
      );
    }

    const result = await getOrganizationStorageAnalysisAuthorized(auth.session.callSign, id, {
      rainfallMm,
      periodDays: sp.get("periodDays") ? Number(sp.get("periodDays")) : undefined,
      useDefaultMonsoon: sp.get("useDefaultMonsoon") === "true",
    });

    return NextResponse.json({
      status: "success",
      persistenceStatus: "POSTGRESQL_VERIFIED",
      ...result,
    });
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `GET /api/v1/organizations/${id}/storage-analysis`
    );
  }
}

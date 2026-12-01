import { NextRequest, NextResponse } from "next/server";
import { authenticateTenantSession, recordUnauthorizedAccess } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { getOrganizationWaterSummaryAuthorized } from "@/lib/repositories/waterLedgerRepository";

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
      `GET /api/v1/organizations/${id}/water-summary`,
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
    const summary = await getOrganizationWaterSummaryAuthorized(auth.session.callSign, id, {
      from: sp.get("from"),
      to: sp.get("to"),
      openingStorageL: sp.get("openingStorageL") ? Number(sp.get("openingStorageL")) : undefined,
      observedClosingStorageL: sp.get("observedClosingStorageL")
        ? Number(sp.get("observedClosingStorageL"))
        : undefined,
      benchmarkTankerRatePaisaPerKl: sp.get("benchmarkRatePaisaPerKl")
        ? Number(sp.get("benchmarkRatePaisaPerKl"))
        : undefined,
      benchmarkRateProvenance: sp.get("benchmarkRateProvenance"),
    });

    return NextResponse.json({
      status: "success",
      persistenceStatus: "POSTGRESQL_VERIFIED",
      summary,
    });
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `GET /api/v1/organizations/${id}/water-summary`
    );
  }
}

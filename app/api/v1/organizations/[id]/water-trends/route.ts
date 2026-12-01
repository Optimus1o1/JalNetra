import { NextRequest, NextResponse } from "next/server";
import { authenticateTenantSession, recordUnauthorizedAccess } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import type { WaterTrendPeriod } from "@/lib/domain/waterLedgerTypes";
import { getOrganizationWaterTrendsAuthorized } from "@/lib/repositories/waterLedgerRepository";

const ALLOWED_PERIODS = new Set<WaterTrendPeriod>([
  "DAILY",
  "WEEKLY",
  "MONTHLY",
  "QUARTERLY",
  "ANNUAL",
]);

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
      `GET /api/v1/organizations/${id}/water-trends`,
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
    const rawPeriod = (sp.get("period") ?? "MONTHLY").toUpperCase() as WaterTrendPeriod;
    const period: WaterTrendPeriod = ALLOWED_PERIODS.has(rawPeriod) ? rawPeriod : "MONTHLY";

    const trends = await getOrganizationWaterTrendsAuthorized(auth.session.callSign, id, {
      period,
      buildingId: sp.get("buildingId"),
      from: sp.get("from"),
      to: sp.get("to"),
    });

    return NextResponse.json({
      status: "success",
      persistenceStatus: "POSTGRESQL_VERIFIED",
      ...trends,
    });
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `GET /api/v1/organizations/${id}/water-trends`
    );
  }
}

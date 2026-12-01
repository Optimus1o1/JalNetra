import { NextRequest, NextResponse } from "next/server";
import { authenticateTenantSession, recordUnauthorizedAccess } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { getOrganizationMaintenanceOverviewAuthorized } from "@/lib/repositories/maintenanceRepository";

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
      `GET /api/v1/organizations/${id}/maintenance/summary`,
      "Unauthenticated request"
    );
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  try {
    const data = await getOrganizationMaintenanceOverviewAuthorized(auth.session.callSign, id, {
      page: 1,
      pageSize: 100,
    });

    return NextResponse.json({
      status: "success",
      persistenceStatus: "POSTGRESQL_VERIFIED",
      organization: data.organization,
      summary: data.summary,
    });
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `GET /api/v1/organizations/${id}/maintenance/summary`
    );
  }
}

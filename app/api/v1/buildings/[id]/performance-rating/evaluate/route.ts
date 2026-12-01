import { NextRequest, NextResponse } from "next/server";
import { authenticateTenantSession, recordUnauthorizedAccess } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { readBoundedJsonBody } from "@/lib/security/requestBody";
import { logAuditEvent } from "@/lib/security/auditLog";
import { evaluateBuildingPerformanceRatingAuthorized } from "@/lib/repositories/performanceRatingRepository";

export async function POST(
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
      `POST /api/v1/buildings/${id}/performance-rating/evaluate`,
      "Unauthenticated request"
    );
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  try {
    const body = await readBoundedJsonBody(request);
    const result = await evaluateBuildingPerformanceRatingAuthorized(auth.session.callSign, id, body);

    if (result.snapshot) {
      logAuditEvent(
        "PERFORMANCE_RATING_EVALUATED",
        auth.session.callSign,
        auth.ip,
        `Evaluated & saved building rating snapshot '${result.snapshot.id}' (${result.rating.ratingStatus}, score=${result.rating.overallScore ?? "NOT_RATED"})`,
        "INFO"
      );
    }

    return NextResponse.json(
      {
        status: "success",
        persisted: Boolean(result.snapshot),
        persistenceStatus: result.snapshot ? "SAVED_TO_POSTGRESQL" : "POSTGRESQL_READ_EVALUATED",
        ...result,
      },
      { status: result.snapshot ? 201 : 200 }
    );
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `POST /api/v1/buildings/${id}/performance-rating/evaluate`
    );
  }
}

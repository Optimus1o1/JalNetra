import { NextRequest, NextResponse } from "next/server";
import { authenticateTenantSession, recordUnauthorizedAccess } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { readBoundedJsonBody } from "@/lib/security/requestBody";
import { logAuditEvent } from "@/lib/security/auditLog";
import {
  createBuildingAssessmentAuthorized,
  listBuildingAssessmentsAuthorized,
} from "@/lib/repositories/buildingRepository";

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
      `GET /api/v1/buildings/${id}/assessments`,
      "Unauthenticated request"
    );
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  const { searchParams } = new URL(request.url);
  const limitParam = searchParams.get("limit");
  const limit = limitParam ? parseInt(limitParam, 10) || 20 : 20;

  try {
    const data = await listBuildingAssessmentsAuthorized(auth.session.callSign, id, limit);
    return NextResponse.json({
      status: "success",
      building: data.building,
      count: data.assessments.length,
      assessments: data.assessments,
      persistenceStatus: "POSTGRESQL_VERIFIED",
    });
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `GET /api/v1/buildings/${id}/assessments`
    );
  }
}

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
      `POST /api/v1/buildings/${id}/assessments`,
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
    const { building, assessment } = await createBuildingAssessmentAuthorized(
      auth.session.callSign,
      id,
      body
    );

    logAuditEvent(
      "BUILDING_ASSESSMENT_CREATED",
      auth.session.callSign,
      auth.ip,
      `Created assessment '${assessment.scenarioHash}' for building '${building.name}' (${building.buildingKey})`,
      "INFO"
    );

    return NextResponse.json(
      {
        status: "success",
        persisted: true,
        persistenceStatus: "SAVED_TO_POSTGRESQL",
        building,
        assessment,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `POST /api/v1/buildings/${id}/assessments`
    );
  }
}

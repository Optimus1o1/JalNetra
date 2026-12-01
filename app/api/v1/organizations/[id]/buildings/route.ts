import { NextRequest, NextResponse } from "next/server";
import { authenticateTenantSession, recordUnauthorizedAccess } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { readBoundedJsonBody } from "@/lib/security/requestBody";
import { logAuditEvent } from "@/lib/security/auditLog";
import { createBuildingRecord } from "@/lib/repositories/buildingRepository";
import {
  getOrganizationByIdAuthorized,
  listOrganizationBuildingsPaginated,
} from "@/lib/repositories/organizationRepository";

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
      `GET /api/v1/organizations/${id}/buildings`,
      "Unauthenticated request"
    );
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  const { searchParams } = new URL(request.url);
  const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10) || 1);
  const limit = Math.max(1, Math.min(50, parseInt(searchParams.get("limit") || "20", 10) || 20));
  const q = searchParams.get("q");
  const category = searchParams.get("category");
  const sortParam = searchParams.get("sort");
  const sort =
    sortParam === "harvest_desc" || sortParam === "storage_desc" ? sortParam : "name_asc";

  try {
    const result = await listOrganizationBuildingsPaginated(auth.session.callSign, id, {
      page,
      limit,
      q,
      category,
      sort,
    });

    return NextResponse.json({
      status: "success",
      organization: result.organization,
      total: result.total,
      page: result.page,
      limit: result.limit,
      totalPages: Math.max(1, Math.ceil(result.total / result.limit)),
      buildings: result.buildings,
      persistenceStatus: "POSTGRESQL_VERIFIED",
    });
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `GET /api/v1/organizations/${id}/buildings`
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
      `POST /api/v1/organizations/${id}/buildings`,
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
    const org = await getOrganizationByIdAuthorized(auth.session.callSign, id, "FACILITY_MANAGER");
    const payload =
      body && typeof body === "object"
        ? { ...(body as Record<string, unknown>), organizationId: org.id }
        : body;

    const building = await createBuildingRecord(auth.session.callSign, payload);

    logAuditEvent(
      "BUILDING_CREATED",
      auth.session.callSign,
      auth.ip,
      `Registered building '${building.name}' (${building.buildingKey}) under organization '${org.name}'`,
      "INFO"
    );

    return NextResponse.json(
      {
        status: "success",
        persisted: true,
        persistenceStatus: "SAVED_TO_POSTGRESQL",
        organizationId: org.id,
        building,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `POST /api/v1/organizations/${id}/buildings`
    );
  }
}

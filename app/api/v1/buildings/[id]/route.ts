import { NextRequest, NextResponse } from "next/server";
import { authenticateTenantSession, recordUnauthorizedAccess } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { readBoundedJsonBody } from "@/lib/security/requestBody";
import { logAuditEvent } from "@/lib/security/auditLog";
import {
  getBuildingByIdAuthorized,
  updateBuildingAuthorized,
} from "@/lib/repositories/buildingRepository";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const auth = await authenticateTenantSession(request);
  if (!auth.authenticated || !auth.session) {
    if (auth.status !== 503) {
      recordUnauthorizedAccess("ANONYMOUS", auth.ip, `GET /api/v1/buildings/${id}`, "Unauthenticated request");
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  try {
    const building = await getBuildingByIdAuthorized(auth.session.callSign, id, "VIEWER");
    return NextResponse.json({
      status: "success",
      building,
      persistenceStatus: "POSTGRESQL_VERIFIED",
    });
  } catch (err) {
    return handleBuildingApiError(err, auth.session.callSign, auth.ip, `GET /api/v1/buildings/${id}`);
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const auth = await authenticateTenantSession(request);
  if (!auth.authenticated || !auth.session) {
    if (auth.status !== 503) {
      recordUnauthorizedAccess("ANONYMOUS", auth.ip, `PATCH /api/v1/buildings/${id}`, "Unauthenticated request");
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  try {
    const body = await readBoundedJsonBody(request);
    const building = await updateBuildingAuthorized(auth.session.callSign, id, body);

    logAuditEvent(
      "BUILDING_UPDATED",
      auth.session.callSign,
      auth.ip,
      `Updated building '${building.name}' (${building.buildingKey})`,
      "INFO"
    );

    return NextResponse.json({
      status: "success",
      persisted: true,
      persistenceStatus: "SAVED_TO_POSTGRESQL",
      building,
    });
  } catch (err) {
    return handleBuildingApiError(err, auth.session.callSign, auth.ip, `PATCH /api/v1/buildings/${id}`);
  }
}

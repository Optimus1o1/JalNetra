import { NextRequest, NextResponse } from "next/server";
import { authenticateTenantSession, recordUnauthorizedAccess } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { readBoundedJsonBody } from "@/lib/security/requestBody";
import { logAuditEvent } from "@/lib/security/auditLog";
import {
  createBuildingRecord,
  listAccessibleBuildings,
} from "@/lib/repositories/buildingRepository";

export async function GET(request: NextRequest) {
  const auth = await authenticateTenantSession(request);
  if (!auth.authenticated || !auth.session) {
    if (auth.status !== 503) {
      recordUnauthorizedAccess("ANONYMOUS", auth.ip, "GET /api/v1/buildings", "Missing or invalid session token");
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required to access building records.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  const { searchParams } = new URL(request.url);
  const organizationId = searchParams.get("organizationId");

  try {
    const buildings = await listAccessibleBuildings(auth.session.callSign, organizationId);
    return NextResponse.json({
      status: "success",
      count: buildings.length,
      buildings,
      persistenceStatus: "POSTGRESQL_VERIFIED",
    });
  } catch (err) {
    return handleBuildingApiError(err, auth.session.callSign, auth.ip, "GET /api/v1/buildings");
  }
}

export async function POST(request: NextRequest) {
  const auth = await authenticateTenantSession(request);
  if (!auth.authenticated || !auth.session) {
    if (auth.status !== 503) {
      recordUnauthorizedAccess("ANONYMOUS", auth.ip, "POST /api/v1/buildings", "Missing or invalid session token");
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required to register a building.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  try {
    const body = await readBoundedJsonBody(request);
    const building = await createBuildingRecord(auth.session.callSign, body);

    logAuditEvent(
      "BUILDING_CREATED",
      auth.session.callSign,
      auth.ip,
      `Registered building '${building.name}' (${building.buildingKey}) with roofArea=${building.roofAreaSqM}m2`,
      "INFO"
    );

    return NextResponse.json(
      {
        status: "success",
        persisted: true,
        persistenceStatus: "SAVED_TO_POSTGRESQL",
        building,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleBuildingApiError(err, auth.session.callSign, auth.ip, "POST /api/v1/buildings");
  }
}

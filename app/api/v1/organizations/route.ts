import { NextRequest, NextResponse } from "next/server";
import { authenticateTenantSession, recordUnauthorizedAccess } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { readBoundedJsonBody } from "@/lib/security/requestBody";
import { logAuditEvent } from "@/lib/security/auditLog";
import {
  createOrganizationWithOwner,
  listAccessibleOrganizations,
} from "@/lib/repositories/organizationRepository";

export async function GET(request: NextRequest) {
  const auth = await authenticateTenantSession(request);
  if (!auth.authenticated || !auth.session) {
    if (auth.status !== 503) {
      recordUnauthorizedAccess("ANONYMOUS", auth.ip, "GET /api/v1/organizations", "Missing or invalid session token");
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required to list organizations.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  try {
    const organizations = await listAccessibleOrganizations(auth.session.callSign);
    return NextResponse.json({
      status: "success",
      count: organizations.length,
      organizations,
      persistenceStatus: "POSTGRESQL_VERIFIED",
    });
  } catch (err) {
    return handleBuildingApiError(err, auth.session.callSign, auth.ip, "GET /api/v1/organizations");
  }
}

export async function POST(request: NextRequest) {
  const auth = await authenticateTenantSession(request);
  if (!auth.authenticated || !auth.session) {
    if (auth.status !== 503) {
      recordUnauthorizedAccess("ANONYMOUS", auth.ip, "POST /api/v1/organizations", "Missing or invalid session token");
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required to create an organization.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  try {
    const body = await readBoundedJsonBody(request);
    const organization = await createOrganizationWithOwner(auth.session.callSign, body);

    logAuditEvent(
      "ORGANIZATION_CREATED",
      auth.session.callSign,
      auth.ip,
      `Atomically created organization '${organization.name}' (${organization.orgKey}) with OWNER_ADMIN membership`,
      "INFO"
    );

    return NextResponse.json(
      {
        status: "success",
        persisted: true,
        persistenceStatus: "SAVED_TO_POSTGRESQL",
        organizationId: organization.id,
        organization,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleBuildingApiError(err, auth.session.callSign, auth.ip, "POST /api/v1/organizations");
  }
}

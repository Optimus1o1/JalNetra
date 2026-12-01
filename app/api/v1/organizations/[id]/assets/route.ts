import { NextRequest, NextResponse } from "next/server";
import { authenticateTenantSession, recordUnauthorizedAccess } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { readBoundedJsonBody } from "@/lib/security/requestBody";
import { logAuditEvent } from "@/lib/security/auditLog";
import {
  createWaterAssetAuthorized,
  listOrganizationWaterAssetsAuthorized,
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
      `GET /api/v1/organizations/${id}/assets`,
      "Unauthenticated request"
    );
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  try {
    const data = await listOrganizationWaterAssetsAuthorized(auth.session.callSign, id);
    return NextResponse.json({
      status: "success",
      organization: data.organization,
      count: data.assets.length,
      assets: data.assets,
      persistenceStatus: "POSTGRESQL_VERIFIED",
    });
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `GET /api/v1/organizations/${id}/assets`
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
      `POST /api/v1/organizations/${id}/assets`,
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
    const { organization, asset } = await createWaterAssetAuthorized(
      auth.session.callSign,
      id,
      body
    );

    logAuditEvent(
      "WATER_ASSET_CREATED",
      auth.session.callSign,
      auth.ip,
      `Created ${asset.ownershipScope} asset '${asset.name}' (${asset.assetType}) under organization '${organization.orgKey}'`,
      "INFO"
    );

    return NextResponse.json(
      {
        status: "success",
        persisted: true,
        persistenceStatus: "SAVED_TO_POSTGRESQL",
        asset,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `POST /api/v1/organizations/${id}/assets`
    );
  }
}

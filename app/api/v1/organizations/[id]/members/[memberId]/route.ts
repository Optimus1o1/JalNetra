import { NextRequest, NextResponse } from "next/server";
import {
  authenticateTenantSession,
  recordUnauthorizedAccess,
  type OrganizationMembershipStatus,
  type OrganizationRole,
} from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { readBoundedJsonBody } from "@/lib/security/requestBody";
import { updateOrganizationMemberAuthorized } from "@/lib/repositories/organizationRepository";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string; memberId: string }> }
) {
  const { id, memberId } = await context.params;
  const auth = await authenticateTenantSession(request);
  if (!auth.authenticated || !auth.session) {
    if (auth.status !== 503) {
      recordUnauthorizedAccess(
        "ANONYMOUS",
        auth.ip,
        `PATCH /api/v1/organizations/${id}/members/${memberId}`,
        auth.error || "Unauthorized"
      );
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  try {
    const body = await readBoundedJsonBody<{
      role?: OrganizationRole;
      status?: OrganizationMembershipStatus;
    }>(request);
    const member = await updateOrganizationMemberAuthorized({
      actorId: auth.session.callSign,
      orgIdOrKey: id,
      memberId,
      role: body?.role,
      status: body?.status,
      ip: auth.ip,
    });

    return NextResponse.json({
      status: "success",
      persisted: true,
      persistenceStatus: "SAVED_TO_POSTGRESQL",
      member,
    });
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `PATCH /api/v1/organizations/${id}/members/${memberId}`
    );
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string; memberId: string }> }
) {
  const { id, memberId } = await context.params;
  const auth = await authenticateTenantSession(request);
  if (!auth.authenticated || !auth.session) {
    if (auth.status !== 503) {
      recordUnauthorizedAccess(
        "ANONYMOUS",
        auth.ip,
        `DELETE /api/v1/organizations/${id}/members/${memberId}`,
        auth.error || "Unauthorized"
      );
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  try {
    const member = await updateOrganizationMemberAuthorized({
      actorId: auth.session.callSign,
      orgIdOrKey: id,
      memberId,
      status: "REVOKED",
      ip: auth.ip,
    });

    return NextResponse.json({
      status: "success",
      persisted: true,
      persistenceStatus: "SAVED_TO_POSTGRESQL",
      member,
    });
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `DELETE /api/v1/organizations/${id}/members/${memberId}`
    );
  }
}

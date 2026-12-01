import { NextRequest, NextResponse } from "next/server";
import {
  authenticateTenantSession,
  recordUnauthorizedAccess,
} from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { readBoundedJsonBody } from "@/lib/security/requestBody";
import {
  createOrganizationInvitationAuthorized,
  listOrganizationInvitationsAuthorized,
} from "@/lib/repositories/identityRepository";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const auth = await authenticateTenantSession(request);
  if (!auth.authenticated || !auth.session) {
    if (auth.status !== 503) {
      recordUnauthorizedAccess("ANONYMOUS", auth.ip, `GET /api/v1/organizations/${id}/invitations`, auth.error || "Unauthorized");
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  try {
    const invitations = await listOrganizationInvitationsAuthorized(auth.session.callSign, id);
    return NextResponse.json({
      status: "success",
      count: invitations.length,
      invitations,
      persistenceStatus: "POSTGRESQL_VERIFIED",
    });
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `GET /api/v1/organizations/${id}/invitations`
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
      recordUnauthorizedAccess("ANONYMOUS", auth.ip, `POST /api/v1/organizations/${id}/invitations`, auth.error || "Unauthorized");
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  try {
    const body = await readBoundedJsonBody(request);
    const invitation = await createOrganizationInvitationAuthorized({
      actorId: auth.session.callSign,
      orgIdOrKey: id,
      rawInput: body,
      ip: auth.ip,
      requestOrigin: request.nextUrl.origin,
    });

    return NextResponse.json(
      {
        status: "success",
        persisted: true,
        persistenceStatus: "SAVED_TO_POSTGRESQL",
        invitation,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `POST /api/v1/organizations/${id}/invitations`
    );
  }
}

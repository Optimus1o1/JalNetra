import { NextRequest, NextResponse } from "next/server";
import {
  authenticateTenantSession,
  recordUnauthorizedAccess,
} from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { readBoundedJsonBody } from "@/lib/security/requestBody";
import { acceptOrganizationInvitationAuthorized } from "@/lib/repositories/identityRepository";

export async function POST(request: NextRequest) {
  const auth = await authenticateTenantSession(request);
  if (!auth.authenticated || !auth.session) {
    if (auth.status !== 503) {
      recordUnauthorizedAccess(
        "ANONYMOUS",
        auth.ip,
        "POST /api/v1/organizations/invitations/accept",
        auth.error || "Authentication required."
      );
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  if (auth.session.accountType !== "CUSTOMER" || !auth.session.userId) {
    return NextResponse.json(
      {
        error: "An authenticated active customer account is required to accept an organization invitation.",
        code: "FORBIDDEN",
      },
      { status: 403 }
    );
  }

  try {
    const body = await readBoundedJsonBody<{ token?: string }>(request);
    const result = await acceptOrganizationInvitationAuthorized({
      userId: auth.session.userId,
      actorId: auth.session.callSign,
      rawToken: body?.token ?? "",
      ip: auth.ip,
    });

    return NextResponse.json({
      status: "success",
      persisted: true,
      persistenceStatus: "SAVED_TO_POSTGRESQL",
      membership: result,
    });
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      "POST /api/v1/organizations/invitations/accept"
    );
  }
}

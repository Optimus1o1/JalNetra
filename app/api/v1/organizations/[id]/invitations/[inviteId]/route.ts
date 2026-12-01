import { NextRequest, NextResponse } from "next/server";
import {
  authenticateTenantSession,
  recordUnauthorizedAccess,
} from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { revokeOrganizationInvitationAuthorized } from "@/lib/repositories/identityRepository";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string; inviteId: string }> }
) {
  const { id, inviteId } = await context.params;
  const auth = await authenticateTenantSession(request);
  if (!auth.authenticated || !auth.session) {
    if (auth.status !== 503) {
      recordUnauthorizedAccess("ANONYMOUS", auth.ip, `DELETE /api/v1/organizations/${id}/invitations/${inviteId}`, auth.error || "Unauthorized");
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  try {
    const res = await revokeOrganizationInvitationAuthorized({
      actorId: auth.session.callSign,
      orgIdOrKey: id,
      invitationId: inviteId,
      ip: auth.ip,
    });
    return NextResponse.json({
      status: "success",
      persisted: true,
      revoked: res.revoked,
    });
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `DELETE /api/v1/organizations/${id}/invitations/${inviteId}`
    );
  }
}

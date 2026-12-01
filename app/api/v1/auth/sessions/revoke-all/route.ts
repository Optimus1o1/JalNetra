import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/security/auth";
import { authenticateTenantSession, recordUnauthorizedAccess } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { revokeAllSessionsForSession } from "@/lib/repositories/identityRepository";

export async function POST(request: NextRequest) {
  const auth = await authenticateTenantSession(request);
  if (!auth.authenticated || !auth.session) {
    if (auth.status !== 503) {
      recordUnauthorizedAccess("ANONYMOUS", auth.ip, "POST /api/v1/auth/sessions/revoke-all", auth.error || "Unauthorized");
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  try {
    const { revokedCount } = await revokeAllSessionsForSession({
      session: auth.session,
      reason: "USER_REVOKE_ALL",
      ip: auth.ip,
    });

    const res = NextResponse.json({
      status: "success",
      revokedCount,
      message: "All active sessions for this account have been revoked.",
    });

    res.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: "",
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });
    return res;
  } catch (err) {
    return handleBuildingApiError(err, auth.session.callSign, auth.ip, "POST /api/v1/auth/sessions/revoke-all");
  }
}

import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/security/auth";
import { authenticateTenantSession, recordUnauthorizedAccess } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { readBoundedJsonBody } from "@/lib/security/requestBody";
import { selfDeactivateCustomerAccount } from "@/lib/repositories/identityRepository";

export async function POST(request: NextRequest) {
  const auth = await authenticateTenantSession(request);
  if (!auth.authenticated || !auth.session) {
    if (auth.status !== 503) {
      recordUnauthorizedAccess("ANONYMOUS", auth.ip, "POST /api/v1/auth/account/status", auth.error || "Unauthorized");
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  if (auth.session.accountType !== "CUSTOMER" || !auth.session.userId) {
    return NextResponse.json(
      { error: "Self-service account deactivation applies only to customer accounts.", code: "FORBIDDEN" },
      { status: 403 }
    );
  }

  try {
    const body = await readBoundedJsonBody<{ action?: string; currentPassword?: string }>(request);
    if (body?.action !== "DEACTIVATE") {
      return NextResponse.json(
        { error: "Unsupported customer account action. Only action='DEACTIVATE' is permitted.", code: "VALIDATION_ERROR" },
        { status: 400 }
      );
    }

    const updated = await selfDeactivateCustomerAccount({
      userId: auth.session.userId,
      actorId: auth.session.callSign,
      currentPassword: typeof body.currentPassword === "string" ? body.currentPassword : "",
      ip: auth.ip,
    });

    const res = NextResponse.json({
      status: "success",
      accountStatus: updated.status,
      message: "Customer account deactivated and all sessions revoked.",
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
    return handleBuildingApiError(err, auth.session.callSign, auth.ip, "POST /api/v1/auth/account/status");
  }
}

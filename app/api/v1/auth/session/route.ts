import { NextRequest, NextResponse } from "next/server";
import { getClearanceMetadata } from "@/lib/security/auth";
import { authenticateTenantSession } from "@/lib/security/orgAuth";

export async function GET(request: NextRequest) {
  const auth = await authenticateTenantSession(request);

  if (!auth.authenticated || !auth.session) {
    if (auth.status === 503) {
      return NextResponse.json(
        {
          authenticated: false,
          session: null,
          code: auth.code || "PERSISTENCE_UNAVAILABLE",
          message: auth.error || "Session verification database unavailable.",
        },
        { status: 503 }
      );
    }

    return NextResponse.json({
      authenticated: false,
      session: null,
      code: auth.code || "UNAUTHORIZED",
      message: auth.error || "Session token invalid, expired, or revoked.",
    });
  }

  const session = auth.session;
  const clearanceMeta = getClearanceMetadata(session.clearance);

  return NextResponse.json({
    authenticated: true,
    session: {
      callSign: session.callSign,
      displayName: session.displayName ?? session.callSign,
      accountType: session.accountType ?? "OPERATOR",
      userId: session.userId ?? null,
      clearance: session.clearance,
      clearanceName: clearanceMeta.name,
      badge: clearanceMeta.badge,
      rank: session.rank,
      department: session.department,
      expiresAt: new Date(session.expiresAt).toISOString(),
    },
  });
}

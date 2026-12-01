import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/security/auth";
import {
  extractSessionTokenFromRequest,
  extractTrustedClientIp,
} from "@/lib/security/orgAuth";
import { logAuditEvent } from "@/lib/security/auditLog";
import { revokeSessionById } from "@/lib/repositories/identityRepository";

export async function POST(request: NextRequest) {
  const token = extractSessionTokenFromRequest(request);
  const session = token ? verifySessionToken(token) : null;
  const ip = extractTrustedClientIp(request);

  if (session) {
    await revokeSessionById({
      sessionId: session.sessionId,
      actorId: session.callSign,
      userId: session.userId,
      reason: "USER_LOGOUT",
      ip,
    });

    logAuditEvent(
      "AUTH_SUCCESS",
      session.callSign,
      ip,
      `Session terminated via logout (${session.accountType ?? "OPERATOR"}).`
    );
  }

  const response = NextResponse.json({
    status: "success",
    message: "Session successfully terminated.",
  });

  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: "",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });

  return response;
}

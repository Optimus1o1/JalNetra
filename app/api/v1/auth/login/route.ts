import { NextRequest, NextResponse } from "next/server";
import {
  authenticateOperator,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  type MunicipalClearanceLevel,
} from "@/lib/security/auth";
import { extractTrustedClientIp } from "@/lib/security/orgAuth";
import { logAuditEvent } from "@/lib/security/auditLog";
import { sanitizeString } from "@/lib/security/sanitize";
import {
  authenticateCustomerAccount,
  recordOperatorSessionCreated,
} from "@/lib/repositories/identityRepository";
import { PersistenceUnavailableError } from "@/lib/repositories/shared";
import {
  InvalidJsonDepthError,
  PayloadTooLargeError,
  readBoundedJsonBody,
} from "@/lib/security/requestBody";

export async function POST(request: NextRequest) {
  try {
    const ip = extractTrustedClientIp(request);
    const userAgent = request.headers.get("user-agent");
    const body = await readBoundedJsonBody<Record<string, unknown>>(request);

    // Unauthenticated emergency bypass is strictly disabled
    if (body && typeof body === "object" && Boolean(body.emergencyBypass)) {
      logAuditEvent(
        "UNAUTHORIZED_ACCESS",
        "ANONYMOUS",
        ip,
        "Rejected deprecated emergencyBypass authentication attempt on POST /api/v1/auth/login.",
        "CRITICAL"
      );
      return NextResponse.json(
        {
          error:
            "Unauthenticated emergency bypass is disabled. Authenticate with valid provisioned credentials.",
          code: "EMERGENCY_BYPASS_DISABLED",
        },
        { status: 403 }
      );
    }

    const mode = typeof body.mode === "string" ? body.mode.trim().toLowerCase() : "";
    const hasCustomerEmail = typeof body.email === "string" && body.email.trim().length > 0;

    // 1. Customer Email + Password Flow (DB-backed customer_users)
    if (mode === "customer" || hasCustomerEmail) {
      const custRes = await authenticateCustomerAccount({
        rawInput: {
          email: body.email,
          password: body.password ?? body.passcode,
        },
        ip,
        userAgent,
      });

      if (!custRes.success || !custRes.payload || !custRes.token) {
        return NextResponse.json(
          {
            error: custRes.error || "Authentication failed.",
            code: custRes.code || "UNAUTHORIZED",
            lockoutActive: custRes.statusCode === 423,
            remainingLockoutSec: custRes.remainingLockoutSec,
          },
          { status: custRes.statusCode }
        );
      }

      const response = NextResponse.json({
        status: "success",
        message: "Customer session authenticated.",
        session: {
          callSign: custRes.payload.callSign,
          displayName: custRes.payload.displayName,
          accountType: "CUSTOMER",
          userId: custRes.payload.userId,
          clearance: custRes.payload.clearance,
          rank: custRes.payload.rank,
          department: custRes.payload.department,
          expiresAt: new Date(custRes.payload.expiresAt).toISOString(),
        },
      });

      response.cookies.set({
        name: SESSION_COOKIE_NAME,
        value: custRes.token,
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: SESSION_MAX_AGE_SECONDS,
      });

      return response;
    }

    // 2. Municipal Operator Flow (JALNETRA_OPERATOR_CREDENTIALS_JSON)
    const callSign = sanitizeString(body?.callSign, 64);
    const rawPasscode = body?.passcode;
    const passcode = typeof rawPasscode === "string" ? rawPasscode : "";
    const clearance = (body?.clearance as MunicipalClearanceLevel) || "lvl2";

    if (!callSign || !passcode) {
      return NextResponse.json(
        { error: "Operator Call Sign and Cryptographic Passcode are required." },
        { status: 400 }
      );
    }

    const authResult = authenticateOperator(callSign, passcode, clearance, ip);

    if (!authResult.success || !authResult.payload || !authResult.token) {
      const status =
        authResult.code === "AUTH_NOT_CONFIGURED"
          ? 503
          : authResult.lockoutActive
          ? 423
          : authResult.code === "FORBIDDEN"
          ? 403
          : 401;

      return NextResponse.json(
        {
          error: authResult.error || "Authentication failed.",
          code: authResult.code || "UNAUTHORIZED",
          lockoutActive: authResult.lockoutActive,
          remainingLockoutSec: authResult.remainingLockoutSec,
        },
        { status }
      );
    }

    await recordOperatorSessionCreated({
      session: authResult.payload,
      ip,
      userAgent,
    });

    const response = NextResponse.json({
      status: "success",
      message: `Authentication successful. Clearance ${authResult.payload.clearance.toUpperCase()} granted.`,
      session: {
        callSign: authResult.payload.callSign,
        displayName: authResult.payload.displayName ?? authResult.payload.callSign,
        accountType: "OPERATOR",
        clearance: authResult.payload.clearance,
        rank: authResult.payload.rank,
        department: authResult.payload.department,
        expiresAt: new Date(authResult.payload.expiresAt).toISOString(),
      },
    });

    response.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: authResult.token,
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE_SECONDS,
    });

    return response;
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 413 }
      );
    }
    if (error instanceof InvalidJsonDepthError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 400 }
      );
    }
    if (error instanceof PersistenceUnavailableError) {
      return NextResponse.json(
        { error: error.message, code: error.code, persisted: false },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { error: "Malformed authentication request", details: String(error) },
      { status: 400 }
    );
  }
}

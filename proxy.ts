import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { checkDistributedRateLimit, type RateLimitTier } from "@/lib/security/rateLimit";
import { isAuditHashKeyConfigured } from "@/lib/security/auditLog";
import { applySecurityHeaders } from "@/lib/security/headers";
import { extractTrustedClientIp } from "@/lib/security/orgAuth";

function resolveRateLimitTier(pathname: string, method: string): RateLimitTier {
  if (pathname.startsWith("/api/v1/auth/login")) return "auth_login";
  if (pathname.startsWith("/api/v1/auth/register")) return "auth_register";
  if (pathname.startsWith("/api/v1/auth/recovery")) return "auth_recovery";
  if (pathname.startsWith("/api/v1/organizations/invitations/accept")) return "invite_accept";
  if (pathname.startsWith("/api/v1/auth/")) return "auth_sensitive";
  if (pathname.startsWith("/api/v1/admin/") && method !== "GET") return "admin_ops";
  if (pathname.startsWith("/api/v1/sensors/observations") && method === "POST") {
    return "telemetry_ingest";
  }
  if (pathname.startsWith("/api/v1/alerts") && method === "POST") return "alerts_write";
  if (pathname.startsWith("/api/v1/water-ledger") && method === "POST") {
    return "water_ledger_write";
  }
  if (
    pathname.startsWith("/api/v1/simulation") ||
    pathname.startsWith("/api/v1/scenarios") ||
    pathname.includes("/storage-scenarios") ||
    (pathname.startsWith("/api/v1/models/") && method === "POST")
  ) {
    return "compute_simulation";
  }
  return "general_api";
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const ip = extractTrustedClientIp(request);

  // Never honor client-supplied bypass headers; allow rate-limit bypass strictly via server-side test runner env
  const isTestBypass = process.env.JALNETRA_TEST_RATE_LIMIT_BYPASS === "true";

  if (pathname.startsWith("/api/") && !isTestBypass) {
    const isHealthEndpoint = pathname === "/api/v1/health";

    if (
      !isHealthEndpoint &&
      process.env.NODE_ENV === "production" &&
      !isAuditHashKeyConfigured()
    ) {
      const res = NextResponse.json(
        {
          error:
            "Audit identifier hashing key (JALNETRA_AUDIT_HASH_KEY) is not configured for production.",
          code: "AUDIT_HASH_KEY_UNCONFIGURED",
          status: 503,
        },
        { status: 503 }
      );
      applySecurityHeaders(res.headers);
      return res;
    }

    const tier = resolveRateLimitTier(pathname, request.method);
    const rateResult = await checkDistributedRateLimit({
      tier,
      keySubject: `ip:${ip}`,
    });

    if (rateResult.keyUnconfigured) {
      if (isHealthEndpoint) {
        const response = NextResponse.next();
        response.headers.set("X-RateLimit-Backend", "rate-limit-key-unconfigured");
        applySecurityHeaders(response.headers);
        return response;
      }
      const res = NextResponse.json(
        {
          error:
            "Distributed rate limiting key (JALNETRA_RATE_LIMIT_KEY) is not configured for production.",
          code: "RATE_LIMIT_KEY_UNCONFIGURED",
          status: 503,
        },
        { status: 503 }
      );
      res.headers.set("X-RateLimit-Backend", rateResult.backend || "rate-limit-key-unconfigured");
      applySecurityHeaders(res.headers);
      return res;
    }

    if (rateResult.dbUnavailable) {
      const res = NextResponse.json(
        {
          error: "Distributed rate limiting backend (PostgreSQL) is currently unavailable.",
          code: "RATE_LIMIT_BACKEND_UNAVAILABLE",
          status: 503,
        },
        { status: 503 }
      );
      res.headers.set("X-RateLimit-Backend", rateResult.backend || "postgres-unavailable");
      applySecurityHeaders(res.headers);
      return res;
    }

    if (!rateResult.allowed) {
      const retryAfterSec = Math.max(1, Math.ceil(rateResult.resetMs / 1000));
      const res = NextResponse.json(
        {
          error: "Rate limit exceeded. Request throttled.",
          code: "RATE_LIMIT_EXCEEDED",
          tier,
          retryAfterSeconds: retryAfterSec,
          status: 429,
        },
        { status: 429 }
      );

      res.headers.set("Retry-After", String(retryAfterSec));
      res.headers.set("X-RateLimit-Limit", String(rateResult.limit));
      res.headers.set("X-RateLimit-Remaining", "0");
      res.headers.set("X-RateLimit-Reset", String(retryAfterSec));
      res.headers.set("X-RateLimit-Backend", rateResult.backend || "postgres");
      applySecurityHeaders(res.headers);
      return res;
    }

    const response = NextResponse.next();
    response.headers.set("X-RateLimit-Limit", String(rateResult.limit));
    response.headers.set("X-RateLimit-Remaining", String(rateResult.remaining));
    response.headers.set("X-RateLimit-Backend", rateResult.backend || "postgres");
    applySecurityHeaders(response.headers);
    return response;
  }

  const response = NextResponse.next();
  applySecurityHeaders(response.headers);
  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico, public assets
     */
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};

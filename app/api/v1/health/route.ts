import { NextRequest, NextResponse } from "next/server";
import { checkDatabaseHealth, getPgPool } from "@/lib/db";
import { isSessionSigningConfigured } from "@/lib/security/auth";
import { getTrustedProxyCidrs } from "@/lib/security/orgAuth";
import { isRateLimitKeyConfigured } from "@/lib/security/rateLimit";
import { isAuditHashKeyConfigured } from "@/lib/security/auditLog";

function isLocalDatabaseConfigured(): boolean {
  const connectionString = process.env.DATABASE_URL?.trim() ?? "";
  if (!connectionString) return false;
  return (
    connectionString.includes("localhost") ||
    connectionString.includes("127.0.0.1") ||
    connectionString.includes("sslmode=disable")
  );
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const strict = searchParams.get("strict") === "true";
  const dbHealth = await checkDatabaseHealth(strict);

  let rateLimitTableReady = false;
  if (dbHealth.connected) {
    const pool = getPgPool();
    if (pool) {
      try {
        const res = await pool.query<{ exists: string | null }>(
          `SELECT to_regclass('public.rate_limit_buckets')::text AS exists`
        );
        rateLimitTableReady = Boolean(res.rows[0]?.exists);
      } catch {
        rateLimitTableReady = false;
      }
    }
  }

  const emailProviderConfigured = Boolean(
    process.env.JALNETRA_EMAIL_WEBHOOK_URL?.trim() ||
      (process.env.RESEND_API_KEY?.trim() && process.env.JALNETRA_EMAIL_FROM?.trim())
  );
  const publicRegistrationEnabled =
    process.env.JALNETRA_PUBLIC_REGISTRATION_ENABLED?.trim().toLowerCase() === "true";
  const sessionSecretConfigured = isSessionSigningConfigured();
  const rateLimitKeyConfigured = isRateLimitKeyConfigured();
  const auditHashKeyConfigured = isAuditHashKeyConfigured();
  const trustedProxyConfigured = getTrustedProxyCidrs().length > 0;
  const dbSslStrictVerification =
    process.env.JALNETRA_DB_SSL_REJECT_UNAUTHORIZED?.trim().toLowerCase() === "true";
  const isProd = process.env.NODE_ENV === "production";
  const remoteDbSslSatisfied = isLocalDatabaseConfigured() || dbSslStrictVerification;

  const securityKeysConfigured =
    sessionSecretConfigured &&
    rateLimitKeyConfigured &&
    auditHashKeyConfigured &&
    (!isProd || remoteDbSslSatisfied);

  const ready = dbHealth.connected && rateLimitTableReady && securityKeysConfigured;
  const httpStatus = strict && !ready ? 503 : 200;

  return NextResponse.json(
    {
      status: ready ? "ok" : "degraded",
      service: "jalnetra",
      ready,
      operationalMode: dbHealth.operationalMode,
      database: {
        connected: dbHealth.connected,
        status: dbHealth.status,
        latencyMs: dbHealth.latencyMs,
        postgisVersion: dbHealth.postgisVersion ?? null,
      },
      rateLimit: {
        tableReady: rateLimitTableReady,
      },
      readiness: {
        sessionSecretConfigured,
        rateLimitKeyConfigured,
        auditHashKeyConfigured,
        dbSslStrictVerification,
        emailProviderConfigured,
        publicRegistrationEnabled,
        trustedProxyConfigured,
      },
      timestamp: new Date().toISOString(),
    },
    { status: httpStatus }
  );
}

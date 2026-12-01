import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getPrismaClient, isDatabaseConnected, checkDatabaseHealth } from "@/lib/db";
import { seedMunicipalBaseline } from "@/lib/repositories/municipalSeed";
import {
  authenticateMunicipalOperator,
  extractTrustedClientIp,
} from "@/lib/security/orgAuth";
import { logAuditEvent } from "@/lib/security/auditLog";

export async function POST(request: NextRequest) {
  const ip = extractTrustedClientIp(request);

  // Authorization check: strictly require Level 3 municipal operator session or provisioned ADMIN_API_KEY (constant-time)
  const apiKey = request.headers.get("x-api-key")?.trim() ?? "";
  const adminSecret = process.env.ADMIN_API_KEY?.trim() ?? "";
  let hasValidApiKey = false;
  if (apiKey && adminSecret) {
    const a = Buffer.from(apiKey, "utf-8");
    const b = Buffer.from(adminSecret, "utf-8");
    hasValidApiKey = a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  const opAuth = hasValidApiKey ? null : await authenticateMunicipalOperator(request, "lvl3");
  const isCommander = Boolean(opAuth?.authenticated && opAuth.session);

  if (!hasValidApiKey && !isCommander) {
    logAuditEvent(
      "UNAUTHORIZED_ACCESS",
      opAuth?.session?.callSign || "ANONYMOUS",
      ip,
      "Unauthorized attempt to execute administrative database seed.",
      "CRITICAL"
    );
    return NextResponse.json(
      {
        error:
          "Unauthorized: Level 3 (Incident Commander) operator clearance or valid x-api-key header required to execute database seed.",
      },
      { status: opAuth?.status === 503 ? 503 : 403 }
    );
  }

  logAuditEvent(
    "ADMIN_SEED_EXECUTE",
    opAuth?.session?.callSign || "API_KEY_ADMIN",
    ip,
    "Administrative database seed synchronization initiated.",
    "INFO"
  );

  const dbActive = isDatabaseConnected();
  const prisma = getPrismaClient();

  if (!dbActive || !prisma) {
    return NextResponse.json(
      {
        status: "error",
        code: "PERSISTENCE_UNAVAILABLE",
        persisted: false,
        operationalMode: "FALLBACK_MODE",
        error:
          "PostgreSQL database is unavailable; administrative seed persistence cannot proceed without a live database connection.",
      },
      { status: 503 }
    );
  }

  const health = await checkDatabaseHealth();
  if (!health.connected) {
    return NextResponse.json(
      {
        status: "error",
        code: "PERSISTENCE_UNAVAILABLE",
        persisted: false,
        operationalMode: health.operationalMode,
        error:
          "PostgreSQL database failed health check; administrative seed aborted without silent memory fallback.",
      },
      { status: 503 }
    );
  }

  try {
    const recordsCreated = await seedMunicipalBaseline(prisma);

    return NextResponse.json({
      status: "success",
      persisted: true,
      operationalMode: "DATABASE_MODE",
      message: "JalNetra PostgreSQL database successfully synchronized and seeded.",
      recordsCreated,
    });
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    const isConnFailure = /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|P1001|P1002|Can't reach database/i.test(
      errMsg
    );
    return NextResponse.json(
      {
        status: "error",
        code: isConnFailure ? "PERSISTENCE_UNAVAILABLE" : "SEED_FAILED",
        persisted: false,
        error: "Database seed failed",
        details: errMsg,
      },
      { status: isConnFailure ? 503 : 500 }
    );
  }
}

export async function GET() {
  const health = await checkDatabaseHealth();
  return NextResponse.json({
    status: health.connected ? "healthy" : "fallback",
    ready: true,
    databaseConnected: isDatabaseConnected(),
    operationalMode: health.operationalMode,
    health,
    dbHealth: health,
    endpoint:
      "POST /api/v1/admin/seed to populate or sync PostgreSQL schema with Kolkata delta baseline.",
  });
}

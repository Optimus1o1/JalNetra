import { NextRequest, NextResponse } from "next/server";
import { getRecentAuditLogs, queryPersistedAuditLogs } from "@/lib/security/auditLog";
import { authenticateMunicipalOperator } from "@/lib/security/orgAuth";
import { checkDatabaseHealth } from "@/lib/db";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const limitParam = searchParams.get("limit");
  const limit = limitParam ? Math.min(50, Math.max(1, parseInt(limitParam, 10) || 20)) : 20;

  const dbHealth = await checkDatabaseHealth();
  const opAuth = await authenticateMunicipalOperator(request, "lvl2");

  if (opAuth.authenticated && opAuth.session) {
    const logs = await queryPersistedAuditLogs({ limit });
    return NextResponse.json({
      status: "success",
      scope: "FULL_OPERATOR_AUDIT",
      operationalMode: dbHealth.operationalMode,
      dbHealth,
      count: logs.length,
      timestamp: new Date().toISOString(),
      logs,
    });
  }

  // Unauthenticated / Customer callers receive strictly non-PII system health & init events
  const sanitizedSystemEvents = getRecentAuditLogs(limit)
    .filter((entry) => entry.actor === "SYSTEM_INIT")
    .map((entry) => ({
      ...entry,
      ip: "redacted",
    }));

  return NextResponse.json({
    status: "success",
    scope: "PUBLIC_SUBSYSTEM_HEALTH",
    operationalMode: dbHealth.operationalMode,
    dbHealth,
    count: sanitizedSystemEvents.length,
    timestamp: new Date().toISOString(),
    logs: sanitizedSystemEvents,
  });
}

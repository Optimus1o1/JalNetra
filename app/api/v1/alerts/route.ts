import { NextRequest, NextResponse } from "next/server";
import { getActiveIncidents, acknowledgeIncident, evaluateAlertTriage } from "@/lib/services/alertTriageService";
import { sanitizeString } from "@/lib/security/sanitize";
import { logAuditEvent } from "@/lib/security/auditLog";
import {
  authenticateMunicipalOperator,
  recordUnauthorizedAccess,
} from "@/lib/security/orgAuth";
import {
  InvalidJsonDepthError,
  PayloadTooLargeError,
  readBoundedJsonBody,
} from "@/lib/security/requestBody";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const severity = searchParams.get("severity");

  const alerts = await getActiveIncidents(severity && severity !== "all" ? severity : undefined);
  const formattedAlerts = alerts.map((a) => ({
    ...a,
    severity: (a.severity || "info").toUpperCase(),
  }));

  return NextResponse.json({
    status: "success",
    timestamp: new Date().toISOString(),
    totalAlerts: formattedAlerts.length,
    activeCount: formattedAlerts.filter((a) => a.status === "active").length,
    acknowledgedCount: formattedAlerts.filter((a) => a.status === "acknowledged").length,
    alerts: formattedAlerts,
  });
}

export async function POST(request: NextRequest) {
  const opAuth = await authenticateMunicipalOperator(request, "lvl2");
  if (!opAuth.authenticated || !opAuth.session) {
    if (opAuth.status !== 503) {
      recordUnauthorizedAccess(
        "ANONYMOUS",
        opAuth.ip,
        "POST /api/v1/alerts",
        opAuth.error || "Unauthorized attempt to acknowledge municipal incident alert."
      );
    }
    return NextResponse.json(
      {
        error:
          opAuth.error ||
          "Forbidden: Municipal operator clearance (lvl2+) required to acknowledge alerts.",
        code: opAuth.code || "FORBIDDEN",
      },
      { status: opAuth.status || 401 }
    );
  }

  try {
    const body = await readBoundedJsonBody<Record<string, unknown>>(request, {
      maxBytes: 32_768,
    });
    const alertId = sanitizeString(body.alertId, 64);
    const operatorName = sanitizeString(
      body.operatorName || body.operatorNotes,
      120,
      opAuth.session.callSign
    );
    const actionTaken = sanitizeString(
      body.actionTaken || body.action,
      500,
      "Dispatched emergency civil protocol"
    );

    if (!alertId) {
      return NextResponse.json({ error: "Missing alertId parameter" }, { status: 400 });
    }

    const { success, persisted, dbUnavailable, updatedAlert, message } = await acknowledgeIncident(
      alertId,
      operatorName,
      actionTaken
    );

    if (dbUnavailable) {
      return NextResponse.json(
        { error: message, code: "PERSISTENCE_UNAVAILABLE", persisted: false },
        { status: 503 }
      );
    }

    if (!success || !updatedAlert) {
      return NextResponse.json(
        { error: message || "Alert not found or failed to update", persisted: false },
        { status: 404 }
      );
    }

    logAuditEvent(
      "ALERT_ACKNOWLEDGED",
      opAuth.session.callSign,
      opAuth.ip,
      `Incident alert [${alertId}] acknowledged by ${operatorName}: ${actionTaken}`,
      "INFO"
    );

    const triage = evaluateAlertTriage(updatedAlert);

    return NextResponse.json({
      status: "acknowledged",
      persisted,
      alertId,
      acknowledgedByCallSign: opAuth.session.callSign,
      message,
      updatedAlert,
      triage,
    });
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 413 });
    }
    if (err instanceof InvalidJsonDepthError || err instanceof SyntaxError) {
      return NextResponse.json(
        { error: err.message, code: err instanceof InvalidJsonDepthError ? err.code : "BAD_JSON" },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: "Invalid request payload", details: String(err) },
      { status: 400 }
    );
  }
}

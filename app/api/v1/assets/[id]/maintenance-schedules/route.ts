import { NextRequest, NextResponse } from "next/server";
import { authenticateTenantSession, recordUnauthorizedAccess } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { readBoundedJsonBody } from "@/lib/security/requestBody";
import { logAuditEvent } from "@/lib/security/auditLog";
import { createMaintenanceScheduleAuthorized } from "@/lib/repositories/maintenanceRepository";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const auth = await authenticateTenantSession(request);
  if (!auth.authenticated || !auth.session) {
    if (auth.status !== 503) {
      recordUnauthorizedAccess(
      "ANONYMOUS",
      auth.ip,
      `POST /api/v1/assets/${id}/maintenance-schedules`,
      "Unauthenticated request"
    );
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  try {
    const body = await readBoundedJsonBody(request);
    const schedule = await createMaintenanceScheduleAuthorized(auth.session.callSign, id, body);

    logAuditEvent(
      "MAINTENANCE_SCHEDULE_CREATED",
      auth.session.callSign,
      auth.ip,
      `Created preventive schedule '${schedule.title}' (${schedule.recurrenceKind}) for asset '${id}'`,
      "INFO"
    );

    return NextResponse.json(
      {
        status: "success",
        persisted: true,
        persistenceStatus: "SAVED_TO_POSTGRESQL",
        schedule,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `POST /api/v1/assets/${id}/maintenance-schedules`
    );
  }
}

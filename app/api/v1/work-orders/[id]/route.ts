import { NextRequest, NextResponse } from "next/server";
import { authenticateTenantSession, recordUnauthorizedAccess } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { readBoundedJsonBody } from "@/lib/security/requestBody";
import { logAuditEvent } from "@/lib/security/auditLog";
import { updateWorkOrderAuthorized } from "@/lib/repositories/maintenanceRepository";

export async function PATCH(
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
      `PATCH /api/v1/work-orders/${id}`,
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
    const workOrder = await updateWorkOrderAuthorized(auth.session.callSign, id, body);

    logAuditEvent(
      "WORK_ORDER_UPDATED",
      auth.session.callSign,
      auth.ip,
      `Updated work order '${workOrder.id}' -> status=${workOrder.status}`,
      "INFO"
    );

    return NextResponse.json({
      status: "success",
      persisted: true,
      persistenceStatus: "SAVED_TO_POSTGRESQL",
      workOrder,
    });
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `PATCH /api/v1/work-orders/${id}`
    );
  }
}

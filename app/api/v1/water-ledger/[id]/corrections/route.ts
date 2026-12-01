import { NextRequest, NextResponse } from "next/server";
import { authenticateTenantSession, recordUnauthorizedAccess } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { readBoundedJsonBody } from "@/lib/security/requestBody";
import { logAuditEvent } from "@/lib/security/auditLog";
import { enforceIdentityRateLimit } from "@/lib/security/rateLimit";
import { createWaterLedgerCorrectionAuthorized } from "@/lib/repositories/waterLedgerRepository";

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
      `POST /api/v1/water-ledger/${id}/corrections`,
      "Unauthenticated request"
    );
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  const rateDenied = await enforceIdentityRateLimit({
    tier: "water_ledger_write",
    actorId: auth.session.callSign,
    scopeKey: id,
  });
  if (rateDenied) return rateDenied;

  try {
    const body = await readBoundedJsonBody(request);
    const result = await createWaterLedgerCorrectionAuthorized(auth.session.callSign, id, body);

    logAuditEvent(
      "WATER_LEDGER_CORRECTION",
      auth.session.callSign,
      auth.ip,
      `Posted correction ${result.entry.id} against entry ${id} (${result.entry.volumeL} L)`,
      "INFO"
    );

    return NextResponse.json(
      {
        status: "success",
        persisted: true,
        persistenceStatus: "SAVED_TO_POSTGRESQL",
        idempotentReplay: result.idempotentReplay,
        entry: result.entry,
      },
      { status: result.idempotentReplay ? 200 : 201 }
    );
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `POST /api/v1/water-ledger/${id}/corrections`
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import { authenticateTenantSession, recordUnauthorizedAccess } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { readBoundedJsonBody } from "@/lib/security/requestBody";
import { logAuditEvent } from "@/lib/security/auditLog";
import { enforceIdentityRateLimit } from "@/lib/security/rateLimit";
import { runOrganizationStorageScenariosAuthorized } from "@/lib/repositories/storageOptimizationRepository";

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
      `POST /api/v1/organizations/${id}/storage-scenarios`,
      "Unauthenticated request"
    );
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  const rateDenied = await enforceIdentityRateLimit({
    tier: "compute_simulation",
    actorId: auth.session.callSign,
    scopeKey: id,
  });
  if (rateDenied) return rateDenied;

  try {
    const body = await readBoundedJsonBody(request);
    const result = await runOrganizationStorageScenariosAuthorized(auth.session.callSign, id, body);

    if (result.savedScenarioId) {
      logAuditEvent(
        "STORAGE_SCENARIO_SAVED",
        auth.session.callSign,
        auth.ip,
        `Saved organization storage scenario '${result.savedScenarioId}' (${result.analysis.scenarioHash})`,
        "INFO"
      );
    }

    return NextResponse.json(
      {
        status: "success",
        persisted: Boolean(result.savedScenarioId),
        persistenceStatus: result.savedScenarioId ? "SAVED_TO_POSTGRESQL" : "POSTGRESQL_READ_EVALUATED",
        ...result,
      },
      { status: result.savedScenarioId ? 201 : 200 }
    );
  } catch (err) {
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `POST /api/v1/organizations/${id}/storage-scenarios`
    );
  }
}

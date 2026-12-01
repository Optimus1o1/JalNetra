import { NextRequest, NextResponse } from "next/server";
import { authenticateTenantSession, recordUnauthorizedAccess } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { readBoundedJsonBody } from "@/lib/security/requestBody";
import { logAuditEvent } from "@/lib/security/auditLog";
import { enforceIdentityRateLimit } from "@/lib/security/rateLimit";
import {
  createWaterLedgerEntryAuthorized,
  listWaterLedgerEntriesAuthorized,
} from "@/lib/repositories/waterLedgerRepository";

export async function GET(request: NextRequest) {
  const auth = await authenticateTenantSession(request);
  if (!auth.authenticated || !auth.session) {
    if (auth.status !== 503) {
      recordUnauthorizedAccess("ANONYMOUS", auth.ip, "GET /api/v1/water-ledger", "Unauthenticated request");
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  try {
    const sp = request.nextUrl.searchParams;
    const result = await listWaterLedgerEntriesAuthorized(auth.session.callSign, {
      organizationId: sp.get("organizationId"),
      buildingId: sp.get("buildingId"),
      category: sp.get("category"),
      transactionType: sp.get("transactionType"),
      from: sp.get("from"),
      to: sp.get("to"),
      page: sp.get("page") ? Number(sp.get("page")) : undefined,
      pageSize: sp.get("pageSize") ? Number(sp.get("pageSize")) : undefined,
    });

    return NextResponse.json({
      status: "success",
      persistenceStatus: "POSTGRESQL_VERIFIED",
      ...result,
    });
  } catch (err) {
    return handleBuildingApiError(err, auth.session.callSign, auth.ip, "GET /api/v1/water-ledger");
  }
}

export async function POST(request: NextRequest) {
  const auth = await authenticateTenantSession(request);
  if (!auth.authenticated || !auth.session) {
    if (auth.status !== 503) {
      recordUnauthorizedAccess("ANONYMOUS", auth.ip, "POST /api/v1/water-ledger", "Unauthenticated request");
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  try {
    const body = await readBoundedJsonBody<Record<string, unknown>>(request);
    const orgScope =
      typeof body?.organizationId === "string" ? body.organizationId : undefined;
    const rateDenied = await enforceIdentityRateLimit({
      tier: "water_ledger_write",
      actorId: auth.session.callSign,
      scopeKey: orgScope,
    });
    if (rateDenied) return rateDenied;

    const result = await createWaterLedgerEntryAuthorized(auth.session.callSign, body);

    logAuditEvent(
      "WATER_LEDGER_CREATED",
      auth.session.callSign,
      auth.ip,
      `Logged ${result.entry.category} (${result.entry.volumeL} L) [replay=${result.idempotentReplay}]`,
      "INFO"
    );

    return NextResponse.json(
      {
        status: "success",
        persisted: true,
        persistenceStatus: "SAVED_TO_POSTGRESQL",
        idempotentReplay: result.idempotentReplay,
        warnings: result.warnings,
        entry: result.entry,
      },
      { status: result.idempotentReplay ? 200 : 201 }
    );
  } catch (err) {
    return handleBuildingApiError(err, auth.session.callSign, auth.ip, "POST /api/v1/water-ledger");
  }
}

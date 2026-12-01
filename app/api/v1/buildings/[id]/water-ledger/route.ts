import { NextRequest, NextResponse } from "next/server";
import { authenticateTenantSession, recordUnauthorizedAccess } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { listWaterLedgerEntriesAuthorized } from "@/lib/repositories/waterLedgerRepository";

export async function GET(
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
      `GET /api/v1/buildings/${id}/water-ledger`,
      "Unauthenticated request"
    );
    }
    return NextResponse.json(
      { error: auth.error || "Authentication required.", code: auth.code || "UNAUTHORIZED" },
      { status: auth.status || 401 }
    );
  }

  try {
    const sp = request.nextUrl.searchParams;
    const result = await listWaterLedgerEntriesAuthorized(auth.session.callSign, {
      buildingId: id,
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
    return handleBuildingApiError(
      err,
      auth.session.callSign,
      auth.ip,
      `GET /api/v1/buildings/${id}/water-ledger`
    );
  }
}

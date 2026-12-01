import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  authenticateMunicipalOperator,
  extractTrustedClientIp,
  recordUnauthorizedAccess,
} from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { readBoundedJsonBody } from "@/lib/security/requestBody";
import { updateCustomerAccountStatus } from "@/lib/repositories/identityRepository";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const ip = extractTrustedClientIp(request);

  const apiKey = request.headers.get("x-api-key")?.trim() ?? "";
  const adminSecret = process.env.ADMIN_API_KEY?.trim() ?? "";
  let hasValidApiKey = false;
  if (apiKey && adminSecret) {
    const a = Buffer.from(apiKey, "utf-8");
    const b = Buffer.from(adminSecret, "utf-8");
    hasValidApiKey = a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  const opAuth = hasValidApiKey ? null : await authenticateMunicipalOperator(request, "lvl3");
  if (!hasValidApiKey && (!opAuth?.authenticated || !opAuth.session)) {
    if (opAuth?.status !== 503) {
      recordUnauthorizedAccess(
        opAuth?.session?.callSign || "ANONYMOUS",
        ip,
        `PATCH /api/v1/admin/users/${id}/status`,
        opAuth?.error || "Municipal Level 3 operator clearance or ADMIN_API_KEY required."
      );
    }
    return NextResponse.json(
      {
        error:
          opAuth?.error ||
          "Forbidden: Level 3 municipal operator clearance or ADMIN_API_KEY required.",
        code: opAuth?.code || "FORBIDDEN",
      },
      { status: opAuth?.status || 403 }
    );
  }

  try {
    const body = await readBoundedJsonBody<{
      status?: "ACTIVE" | "SUSPENDED" | "DEACTIVATED";
      reason?: string;
    }>(request);
    const nextStatus = body?.status;
    if (nextStatus !== "ACTIVE" && nextStatus !== "SUSPENDED" && nextStatus !== "DEACTIVATED") {
      return NextResponse.json(
        {
          error: "Invalid account status. Allowed values: ACTIVE, SUSPENDED, DEACTIVATED.",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const updated = await updateCustomerAccountStatus({
      targetUserId: id,
      nextStatus,
      actorId: opAuth?.session?.callSign || "API_KEY_ADMIN",
      ip,
      reason: typeof body.reason === "string" ? body.reason.slice(0, 200) : undefined,
    });

    return NextResponse.json({
      status: "success",
      persisted: true,
      user: {
        id: updated.id,
        actorId: updated.actorId,
        status: updated.status,
        tokenVersion: updated.tokenVersion,
        updatedAt: updated.updatedAt,
      },
    });
  } catch (err) {
    return handleBuildingApiError(
      err,
      opAuth?.session?.callSign || "API_KEY_ADMIN",
      ip,
      `PATCH /api/v1/admin/users/${id}/status`
    );
  }
}

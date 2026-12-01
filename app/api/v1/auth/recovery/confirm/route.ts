import { NextRequest, NextResponse } from "next/server";
import { extractTrustedClientIp } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { confirmCustomerPasswordReset } from "@/lib/repositories/identityRepository";
import { readBoundedJsonBody } from "@/lib/security/requestBody";

export async function POST(request: NextRequest) {
  const ip = extractTrustedClientIp(request);
  try {
    const body = await readBoundedJsonBody(request);
    const res = await confirmCustomerPasswordReset({
      rawInput: body,
      ip,
    });
    return NextResponse.json({
      status: "success",
      reset: res.reset,
      message: "Password updated. All previous sessions have been revoked.",
    });
  } catch (err) {
    return handleBuildingApiError(err, "ANONYMOUS", ip, "POST /api/v1/auth/recovery/confirm");
  }
}

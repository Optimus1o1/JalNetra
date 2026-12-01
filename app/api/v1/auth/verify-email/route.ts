import { NextRequest, NextResponse } from "next/server";
import { extractTrustedClientIp } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { readBoundedJsonBody } from "@/lib/security/requestBody";
import { verifyCustomerEmailToken } from "@/lib/repositories/identityRepository";

export async function POST(request: NextRequest) {
  const ip = extractTrustedClientIp(request);
  try {
    const body = await readBoundedJsonBody<{ token?: string }>(request);
    const result = await verifyCustomerEmailToken({
      rawToken: body?.token ?? "",
      ip,
    });
    return NextResponse.json({
      status: "success",
      verified: result.verified,
      actorId: result.actorId,
      message: "Email address verified. You may now sign in.",
    });
  } catch (err) {
    return handleBuildingApiError(err, "ANONYMOUS", ip, "POST /api/v1/auth/verify-email");
  }
}

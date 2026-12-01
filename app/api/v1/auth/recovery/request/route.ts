import { NextRequest, NextResponse } from "next/server";
import { extractTrustedClientIp } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { requestCustomerPasswordReset } from "@/lib/repositories/identityRepository";
import { readBoundedJsonBody } from "@/lib/security/requestBody";

export async function POST(request: NextRequest) {
  const ip = extractTrustedClientIp(request);
  try {
    const body = await readBoundedJsonBody(request);
    const res = await requestCustomerPasswordReset({
      rawInput: body,
      ip,
      requestOrigin: request.nextUrl.origin,
    });
    return NextResponse.json(
      {
        status: "accepted",
        accepted: res.accepted,
        message: res.message,
      },
      { status: 202 }
    );
  } catch (err) {
    return handleBuildingApiError(err, "ANONYMOUS", ip, "POST /api/v1/auth/recovery/request");
  }
}

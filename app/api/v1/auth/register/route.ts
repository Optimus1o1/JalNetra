import { NextRequest, NextResponse } from "next/server";
import { extractTrustedClientIp } from "@/lib/security/orgAuth";
import { handleBuildingApiError } from "@/lib/security/buildingApiError";
import { logAuditEvent } from "@/lib/security/auditLog";
import { registerCustomerAccount } from "@/lib/repositories/identityRepository";
import { readBoundedJsonBody } from "@/lib/security/requestBody";

function isPublicRegistrationEnabled(): boolean {
  return process.env.JALNETRA_PUBLIC_REGISTRATION_ENABLED?.trim().toLowerCase() === "true";
}

export async function POST(request: NextRequest) {
  const ip = extractTrustedClientIp(request);

  if (!isPublicRegistrationEnabled()) {
    logAuditEvent(
      "UNAUTHORIZED_ACCESS",
      "ANONYMOUS",
      ip,
      "Rejected self-registration request while JALNETRA_PUBLIC_REGISTRATION_ENABLED is disabled.",
      "WARN"
    );
    return NextResponse.json(
      {
        error:
          "Public customer registration is disabled until production onboarding is authorized. Use an organization invitation or contact your administrator.",
        code: "REGISTRATION_DISABLED",
      },
      { status: 403 }
    );
  }

  try {
    const body = await readBoundedJsonBody(request);
    const res = await registerCustomerAccount({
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
    return handleBuildingApiError(err, "ANONYMOUS", ip, "POST /api/v1/auth/register");
  }
}

import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { ingestTelemetry, TelemetryPayload } from "@/lib/services/telemetryService";
import {
  InvalidJsonDepthError,
  PayloadTooLargeError,
  readBoundedJsonBody,
} from "@/lib/security/requestBody";

/**
 * Constant-time string comparison to defend against timing side-channel attacks.
 */
function isAuthorizedToken(providedToken: string | null): boolean {
  if (!providedToken) return false;

  // Fail closed when TELEMETRY_INGESTION_KEY is not provisioned
  const expectedKey = process.env.TELEMETRY_INGESTION_KEY?.trim() ?? "";
  if (!expectedKey) {
    return false;
  }
  
  const providedBuf = Buffer.from(providedToken, "utf-8");
  const expectedBuf = Buffer.from(expectedKey, "utf-8");

  if (providedBuf.length !== expectedBuf.length) {
    // Perform dummy timing-safe equality to protect timing characteristics
    crypto.timingSafeEqual(expectedBuf, expectedBuf);
    return false;
  }

  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

export async function POST(request: NextRequest) {
  // 1. Enforce Edge Sensor Ingestion Authentication
  const authHeader = request.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return NextResponse.json(
      {
        error: "Unauthorized: Missing Bearer token in Authorization header.",
        status: 401,
      },
      { status: 401 }
    );
  }

  const token = authHeader.substring(7).trim();
  if (!isAuthorizedToken(token)) {
    return NextResponse.json(
      {
        error: "Unauthorized: Invalid telemetry ingestion token.",
        status: 401,
      },
      { status: 401 }
    );
  }

  // 2. Parse & Ingest Telemetry Payload
  try {
    const payload = await readBoundedJsonBody<TelemetryPayload>(request);
    const result = await ingestTelemetry(payload);

    if (result.dbUnavailable) {
      return NextResponse.json(
        {
          error: result.message,
          code: "PERSISTENCE_UNAVAILABLE",
          persisted: false,
          status: result.status,
          check: result.qualityCheck,
        },
        { status: 503 }
      );
    }

    if (!result.success) {
      return NextResponse.json(
        { error: result.message, status: result.status, check: result.qualityCheck, persisted: false },
        { status: result.qualityCheck.includes("OUT_OF_BOUNDS") ? 422 : 400 }
      );
    }

    return NextResponse.json({
      status: "ingested",
      persisted: result.persisted,
      persistenceStatus: result.persistenceStatus,
      receiptId: result.receiptId,
      sensorId: result.sensorId,
      provenance: "MEASURED",
      processedTimestamp: result.processedAt,
      qualityCheck: result.qualityCheck,
      message: result.message,
    });
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 413 });
    }
    if (error instanceof InvalidJsonDepthError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 400 });
    }
    return NextResponse.json(
      { error: "Malformed observation telemetry payload", details: String(error) },
      { status: 400 }
    );
  }
}

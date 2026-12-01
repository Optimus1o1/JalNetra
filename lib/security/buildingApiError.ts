import { NextResponse } from "next/server";
import { recordUnauthorizedAccess } from "./orgAuth";
import { EmailDeliveryUnavailableError } from "./emailDelivery";
import { InvalidJsonDepthError, PayloadTooLargeError } from "./requestBody";
import {
  ConflictDomainError,
  DuplicateResourceError,
  EntityNotFoundError,
  ForbiddenTenantAccessError,
  GoneResourceError,
  InvalidBuildingPayloadError,
  PersistenceUnavailableError,
  UnauthorizedAuthError,
} from "@/lib/repositories/shared";

/**
 * Maps domain, validation, authorization, conflict, and persistence failures to structured HTTP responses.
 */
export function handleBuildingApiError(
  err: unknown,
  actorId: string,
  ip: string,
  resource: string,
  fallbackMessage = "Unexpected error processing request"
): NextResponse {
  if (err instanceof PayloadTooLargeError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.status }
    );
  }
  if (err instanceof InvalidJsonDepthError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.status }
    );
  }
  if (err instanceof SyntaxError) {
    return NextResponse.json(
      { error: "Invalid JSON request body", code: "BAD_JSON" },
      { status: 400 }
    );
  }
  if (err instanceof UnauthorizedAuthError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.status }
    );
  }
  if (err instanceof InvalidBuildingPayloadError) {
    return NextResponse.json(
      { error: err.message, code: err.code, details: err.details },
      { status: err.status }
    );
  }
  if (err instanceof DuplicateResourceError || err instanceof ConflictDomainError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.status }
    );
  }
  if (err instanceof GoneResourceError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.status }
    );
  }
  if (err instanceof ForbiddenTenantAccessError) {
    recordUnauthorizedAccess(actorId, ip, resource, err.message);
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.status }
    );
  }
  if (err instanceof EntityNotFoundError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.status }
    );
  }
  if (err instanceof EmailDeliveryUnavailableError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.status }
    );
  }
  if (err instanceof PersistenceUnavailableError) {
    return NextResponse.json(
      {
        error: err.message,
        code: err.code,
        persisted: false,
        persistenceStatus: "DATABASE_UNAVAILABLE",
      },
      { status: err.status }
    );
  }
  return NextResponse.json(
    { error: fallbackMessage, details: String(err) },
    { status: 500 }
  );
}

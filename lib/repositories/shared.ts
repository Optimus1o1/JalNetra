import type pg from "pg";
import { getPgPool } from "../db";
import type { OrganizationMembershipRecord, OrganizationRole } from "../security/orgAuth";

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class PersistenceUnavailableError extends Error {
  readonly code = "PERSISTENCE_UNAVAILABLE";
  readonly status = 503;

  constructor(
    message = "PostgreSQL database is unavailable. Customer and building records were not saved or queried."
  ) {
    super(message);
    this.name = "PersistenceUnavailableError";
  }
}

export class ForbiddenTenantAccessError extends Error {
  readonly code = "FORBIDDEN";
  readonly status = 403;

  constructor(message = "Access denied for this organization or building.") {
    super(message);
    this.name = "ForbiddenTenantAccessError";
  }
}

export class EntityNotFoundError extends Error {
  readonly code = "NOT_FOUND";
  readonly status = 404;

  constructor(message = "Requested building or resource was not found.") {
    super(message);
    this.name = "EntityNotFoundError";
  }
}

export class InvalidBuildingPayloadError extends Error {
  readonly code = "VALIDATION_ERROR";
  readonly status = 400;
  readonly details: Array<{ field: string; message: string }>;

  constructor(message: string, details: Array<{ field: string; message: string }> = []) {
    super(message);
    this.name = "InvalidBuildingPayloadError";
    this.details = details;
  }
}

export class DuplicateResourceError extends Error {
  readonly code = "CONFLICT";
  readonly status = 409;

  constructor(message: string) {
    super(message);
    this.name = "DuplicateResourceError";
  }
}

export class ConflictDomainError extends Error {
  readonly code: string;
  readonly status = 409;

  constructor(message: string, code = "CONFLICT") {
    super(message);
    this.name = "ConflictDomainError";
    this.code = code;
  }
}

export class GoneResourceError extends Error {
  readonly code: string;
  readonly status = 410;

  constructor(message: string, code = "EXPIRED") {
    super(message);
    this.name = "GoneResourceError";
    this.code = code;
  }
}

export class UnauthorizedAuthError extends Error {
  readonly code: string;
  readonly status = 401;

  constructor(message: string, code = "UNAUTHORIZED") {
    super(message);
    this.name = "UnauthorizedAuthError";
    this.code = code;
  }
}

export function requirePgPool(
  offlineMessage = "Persistent storage (PostgreSQL) is currently offline. Data cannot be read or persisted."
): pg.Pool {
  const pool = getPgPool();
  if (!pool) {
    throw new PersistenceUnavailableError(offlineMessage);
  }
  return pool;
}

export function wrapDbError(err: unknown, contextLabel = "PostgreSQL operation failed"): never {
  if (
    err instanceof PersistenceUnavailableError ||
    err instanceof ForbiddenTenantAccessError ||
    err instanceof EntityNotFoundError ||
    err instanceof InvalidBuildingPayloadError ||
    err instanceof DuplicateResourceError ||
    err instanceof ConflictDomainError ||
    err instanceof GoneResourceError ||
    err instanceof UnauthorizedAuthError
  ) {
    throw err;
  }
  const pgErr = err as { code?: string; message?: string };
  if (pgErr?.code === "23505") {
    throw new DuplicateResourceError("A record with this unique identifier already exists.");
  }
  const msg = err instanceof Error ? err.message : String(err);
  throw new PersistenceUnavailableError(`${contextLabel}: ${msg}`);
}

export async function fetchMembershipsForActor(
  actorId: string,
  organizationId: string,
  poolOverride?: pg.Pool
): Promise<OrganizationMembershipRecord[]> {
  const pool = poolOverride ?? requirePgPool();
  const res = await pool.query<{
    id: string;
    organization_id: string;
    actor_id: string;
    user_id: string | null;
    role: string;
    status: string;
  }>(
    `SELECT id, organization_id, actor_id, user_id, role, status
     FROM organization_memberships
     WHERE actor_id = $1 AND organization_id = $2 AND status = 'ACTIVE'`,
    [actorId, organizationId]
  );
  return res.rows.map((r) => ({
    id: r.id,
    organizationId: r.organization_id,
    actorId: r.actor_id,
    userId: r.user_id ?? null,
    role: r.role as OrganizationRole,
    status: r.status as "ACTIVE" | "SUSPENDED" | "REVOKED",
  }));
}

export interface KeysetBatchResult<TRow> {
  rows: TRow[];
  batchCount: number;
  completenessVerified: boolean;
  truncationReason: string | null;
}

/**
 * Processes an entire eligible SQL dataset in bounded keyset cursor batches without silent truncation.
 * Deduplicates across batch boundaries by row ID and explicitly marks completenessVerified = false
 * if a defensive safety ceiling is ever reached before natural exhaustion.
 */
export async function fetchAllKeysetBatches<TRow, TCursor>(params: {
  fetchBatch: (cursor: TCursor | null, limit: number) => Promise<TRow[]>;
  getCursor: (row: TRow) => TCursor;
  getRowId: (row: TRow) => string;
  batchSize?: number;
  maxSafetyRows?: number;
}): Promise<KeysetBatchResult<TRow>> {
  const batchSize = Math.max(1, Math.min(2000, params.batchSize ?? 500));
  const maxSafetyRows = Math.max(batchSize, params.maxSafetyRows ?? 100_000);

  const seenIds = new Set<string>();
  const rows: TRow[] = [];
  let cursor: TCursor | null = null;
  let batchCount = 0;

  while (true) {
    const batch = await params.fetchBatch(cursor, batchSize);
    batchCount += 1;

    if (batch.length === 0) {
      return {
        rows,
        batchCount,
        completenessVerified: true,
        truncationReason: null,
      };
    }

    let addedInBatch = 0;
    for (const row of batch) {
      const id = params.getRowId(row);
      if (!seenIds.has(id)) {
        seenIds.add(id);
        rows.push(row);
        addedInBatch += 1;
      }
      if (rows.length >= maxSafetyRows) {
        const moreMayExist = batch.length === batchSize;
        return {
          rows,
          batchCount,
          completenessVerified: !moreMayExist,
          truncationReason: moreMayExist
            ? `Dataset reached safety bound (${maxSafetyRows} rows) before cursor exhaustion.`
            : null,
        };
      }
    }

    if (batch.length < batchSize) {
      return {
        rows,
        batchCount,
        completenessVerified: true,
        truncationReason: null,
      };
    }

    if (addedInBatch === 0) {
      return {
        rows,
        batchCount,
        completenessVerified: false,
        truncationReason: "Keyset pagination halted: batch returned only duplicate row IDs.",
      };
    }

    cursor = params.getCursor(batch[batch.length - 1]);
  }
}

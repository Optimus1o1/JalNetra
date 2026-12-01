import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getPgPool } from "../db";
import { logAuditEvent } from "./auditLog";
import { applySecurityHeaders } from "./headers";

// Bounded In-Memory Sliding Window Store (used strictly for unit tests & non-auth DB outage degradation)
interface RateLimitRecord {
  timestamps: number[];
}

const rateLimitStore = new Map<string, RateLimitRecord>();
const MAX_FALLBACK_KEYS = 5_000;
const CLEANUP_INTERVAL_MS = 5 * 60 * 1000;
let lastMemoryCleanup = Date.now();
let lastPgCleanup = 0;

function cleanupStaleMemoryEntries(windowMs: number): void {
  const now = Date.now();
  if (now - lastMemoryCleanup < CLEANUP_INTERVAL_MS && rateLimitStore.size < MAX_FALLBACK_KEYS) {
    return;
  }
  lastMemoryCleanup = now;

  for (const [key, record] of rateLimitStore.entries()) {
    const validTimestamps = record.timestamps.filter((ts) => now - ts < windowMs);
    if (validTimestamps.length === 0) {
      rateLimitStore.delete(key);
    } else {
      record.timestamps = validTimestamps;
    }
  }

  // Hard cap fallback memory map so a flood during outage cannot exhaust Node heap
  if (rateLimitStore.size > MAX_FALLBACK_KEYS) {
    const excess = rateLimitStore.size - MAX_FALLBACK_KEYS;
    let removed = 0;
    for (const key of rateLimitStore.keys()) {
      rateLimitStore.delete(key);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetMs: number;
  dbUnavailable?: boolean;
  keyUnconfigured?: boolean;
  backend?:
    | "postgres"
    | "fallback-memory"
    | "postgres-unavailable"
    | "rate-limit-key-unconfigured";
}

export function checkRateLimit(
  key: string,
  limit: number = 120,
  windowMs: number = 60 * 1000
): RateLimitResult {
  cleanupStaleMemoryEntries(windowMs);

  const now = Date.now();
  const windowStart = now - windowMs;

  let record = rateLimitStore.get(key);
  if (!record) {
    record = { timestamps: [] };
    rateLimitStore.set(key, record);
  }

  record.timestamps = record.timestamps.filter((ts) => ts > windowStart);

  if (record.timestamps.length >= limit) {
    const oldestTimestamp = record.timestamps[0];
    const resetMs = Math.max(0, oldestTimestamp + windowMs - now);
    return {
      allowed: false,
      limit,
      remaining: 0,
      resetMs,
      backend: "fallback-memory",
    };
  }

  record.timestamps.push(now);
  const remaining = Math.max(0, limit - record.timestamps.length);

  return {
    allowed: true,
    limit,
    remaining,
    resetMs: windowMs,
    backend: "fallback-memory",
  };
}

export function resetRateLimit(key: string): void {
  rateLimitStore.delete(key);
}

export type RateLimitTier =
  | "auth_login"
  | "auth_register"
  | "auth_recovery"
  | "invite_accept"
  | "auth_sensitive"
  | "water_ledger_write"
  | "compute_simulation"
  | "admin_ops"
  | "telemetry_ingest"
  | "alerts_write"
  | "general_api";

export interface RateLimitPolicy {
  tier: RateLimitTier;
  limit: number;
  windowMs: number;
  failClosedOnDbOutage: boolean;
}

export const RATE_LIMIT_POLICIES: Record<RateLimitTier, RateLimitPolicy> = {
  auth_login: {
    tier: "auth_login",
    limit: 10,
    windowMs: 15 * 60 * 1000,
    failClosedOnDbOutage: true,
  },
  auth_register: {
    tier: "auth_register",
    limit: 5,
    windowMs: 60 * 60 * 1000,
    failClosedOnDbOutage: true,
  },
  auth_recovery: {
    tier: "auth_recovery",
    limit: 3,
    windowMs: 60 * 60 * 1000,
    failClosedOnDbOutage: true,
  },
  invite_accept: {
    tier: "invite_accept",
    limit: 10,
    windowMs: 15 * 60 * 1000,
    failClosedOnDbOutage: true,
  },
  auth_sensitive: {
    tier: "auth_sensitive",
    limit: 30,
    windowMs: 60 * 1000,
    failClosedOnDbOutage: true,
  },
  water_ledger_write: {
    tier: "water_ledger_write",
    limit: 60,
    windowMs: 60 * 1000,
    failClosedOnDbOutage: true,
  },
  compute_simulation: {
    tier: "compute_simulation",
    limit: 40,
    windowMs: 60 * 1000,
    failClosedOnDbOutage: false,
  },
  admin_ops: {
    tier: "admin_ops",
    limit: 20,
    windowMs: 60 * 1000,
    failClosedOnDbOutage: true,
  },
  telemetry_ingest: {
    tier: "telemetry_ingest",
    limit: 120,
    windowMs: 60 * 1000,
    failClosedOnDbOutage: true,
  },
  alerts_write: {
    tier: "alerts_write",
    limit: 30,
    windowMs: 60 * 1000,
    failClosedOnDbOutage: true,
  },
  general_api: {
    tier: "general_api",
    limit: 120,
    windowMs: 60 * 1000,
    failClosedOnDbOutage: false,
  },
};

const MIN_RATE_LIMIT_KEY_LENGTH = 32;
const FORBIDDEN_PLACEHOLDER_RATE_LIMIT_KEYS = new Set<string>([
  "jalnetra-local-ephemeral-rate-limit-hmac",
  "jalnetra-production-delta-resilience-crypto-secret-key-32b",
]);

declare global {
  var jalnetraDevRateLimitKey: string | undefined;
}

export function isRateLimitKeyConfigured(): boolean {
  const configured = process.env.JALNETRA_RATE_LIMIT_KEY?.trim() ?? "";
  return (
    configured.length >= MIN_RATE_LIMIT_KEY_LENGTH &&
    !FORBIDDEN_PLACEHOLDER_RATE_LIMIT_KEYS.has(configured)
  );
}

/**
 * Returns the dedicated distributed rate-limit HMAC key.
 * - Production: strictly requires JALNETRA_RATE_LIMIT_KEY (>= 32 chars). Never falls back to JALNETRA_SESSION_SECRET or static literals.
 * - Non-production (dev/test): falls back to a per-process CSPRNG ephemeral secret when unconfigured.
 */
function getRateLimitHmacSecret(): string | null {
  if (isRateLimitKeyConfigured()) {
    return process.env.JALNETRA_RATE_LIMIT_KEY!.trim();
  }
  if (process.env.NODE_ENV === "production") {
    return null;
  }
  if (!globalThis.jalnetraDevRateLimitKey) {
    globalThis.jalnetraDevRateLimitKey = crypto.randomBytes(32).toString("hex");
  }
  return globalThis.jalnetraDevRateLimitKey;
}

/**
 * Derives an irreversible, domain-separated HMAC-SHA256 bucket key so raw IPs and raw emails are never persisted.
 */
export function deriveRateLimitBucketKey(subject: string): string {
  const secret = getRateLimitHmacSecret();
  if (!secret) {
    throw new Error(
      "Dedicated JALNETRA_RATE_LIMIT_KEY (>= 32 characters) is required in production."
    );
  }
  return crypto
    .createHmac("sha256", secret)
    .update(`jalnetra-rate-limit-v1:${subject.trim().toLowerCase()}`)
    .digest("hex")
    .slice(0, 40);
}

async function runBoundedExpiredCleanup(): Promise<void> {
  const now = Date.now();
  if (now - lastPgCleanup < CLEANUP_INTERVAL_MS) return;
  lastPgCleanup = now;
  const pool = getPgPool();
  if (!pool) return;
  try {
    await pool.query(`
      DELETE FROM rate_limit_buckets
      WHERE (bucket_key, tier) IN (
        SELECT bucket_key, tier
        FROM rate_limit_buckets
        WHERE expires_at < clock_timestamp() - INTERVAL '5 minutes'
        LIMIT 500
      )
    `);
  } catch {
    // Non-fatal maintenance sweep
  }
}

/**
 * Distributed atomic PostgreSQL fixed-window rate limiter using a crash-safe WAL-logged table.
 * Serializes concurrent multi-process increments atomically on (bucket_key, tier).
 */
export async function checkDistributedRateLimit(params: {
  tier: RateLimitTier;
  keySubject: string;
  limitOverride?: number;
  windowMsOverride?: number;
  failClosedOverride?: boolean;
}): Promise<RateLimitResult> {
  const policy = RATE_LIMIT_POLICIES[params.tier];
  const limit = params.limitOverride ?? policy.limit;
  const windowMs = params.windowMsOverride ?? policy.windowMs;
  const failClosed = params.failClosedOverride ?? policy.failClosedOnDbOutage;
  if (!getRateLimitHmacSecret()) {
    return {
      allowed: false,
      limit,
      remaining: 0,
      resetMs: 5_000,
      dbUnavailable: false,
      keyUnconfigured: true,
      backend: "rate-limit-key-unconfigured",
    };
  }
  const bucketKey = deriveRateLimitBucketKey(`${params.tier}:${params.keySubject}`);

  const pool = getPgPool();
  if (!pool) {
    if (failClosed) {
      return {
        allowed: false,
        limit,
        remaining: 0,
        resetMs: 5_000,
        dbUnavailable: true,
        backend: "postgres-unavailable",
      };
    }
    return checkRateLimit(`${params.tier}:${bucketKey}`, limit, windowMs);
  }

  try {
    const res = await pool.query<{ hit_count: number; reset_ms: string | number }>(
      `INSERT INTO rate_limit_buckets (
         bucket_key, tier, window_ms, window_start, hit_count, expires_at, updated_at
       )
       VALUES (
         $1, $2, $3::bigint, clock_timestamp(), 1,
         clock_timestamp() + ($3::bigint * INTERVAL '1 millisecond'),
         clock_timestamp()
       )
       ON CONFLICT (bucket_key, tier) DO UPDATE SET
         hit_count = CASE
           WHEN rate_limit_buckets.expires_at <= clock_timestamp() THEN 1
           ELSE rate_limit_buckets.hit_count + 1
         END,
         window_ms = EXCLUDED.window_ms,
         window_start = CASE
           WHEN rate_limit_buckets.expires_at <= clock_timestamp() THEN clock_timestamp()
           ELSE rate_limit_buckets.window_start
         END,
         expires_at = CASE
           WHEN rate_limit_buckets.expires_at <= clock_timestamp()
             THEN clock_timestamp() + ($3::bigint * INTERVAL '1 millisecond')
           ELSE rate_limit_buckets.expires_at
         END,
         updated_at = clock_timestamp()
       RETURNING
         hit_count,
         GREATEST(0, CEIL(EXTRACT(EPOCH FROM (expires_at - clock_timestamp())) * 1000))::bigint AS reset_ms`,
      [bucketKey, params.tier, windowMs]
    );

    const row = res.rows[0];
    const hitCount = Number(row?.hit_count ?? 1);
    const resetMs = Number(row?.reset_ms ?? windowMs);
    const allowed = hitCount <= limit;
    const remaining = Math.max(0, limit - hitCount);

    if (!allowed) {
      logAuditEvent(
        "RATE_LIMIT_EXCEEDED",
        `rl:${bucketKey.slice(0, 12)}`,
        "redacted",
        `Rate limit exceeded on tier=${params.tier} (hits=${hitCount}/${limit})`,
        "WARN"
      );
    }

    void runBoundedExpiredCleanup();

    return {
      allowed,
      limit,
      remaining,
      resetMs,
      backend: "postgres",
    };
  } catch {
    if (failClosed) {
      return {
        allowed: false,
        limit,
        remaining: 0,
        resetMs: 5_000,
        dbUnavailable: true,
        backend: "postgres-unavailable",
      };
    }
    return checkRateLimit(`${params.tier}:${bucketKey}`, limit, windowMs);
  }
}

/**
 * Enforces identity/organization-aware distributed rate limiting inside authenticated route handlers.
 * Returns null if allowed, or an explicit 429/503 NextResponse if throttled or DB unavailable.
 */
export async function enforceIdentityRateLimit(params: {
  tier: RateLimitTier;
  actorId: string;
  scopeKey?: string;
}): Promise<NextResponse | null> {
  if (process.env.JALNETRA_TEST_RATE_LIMIT_BYPASS === "true") {
    return null;
  }

  const keySubject = params.scopeKey
    ? `actor:${params.actorId}:scope:${params.scopeKey}`
    : `actor:${params.actorId}`;

  const result = await checkDistributedRateLimit({
    tier: params.tier,
    keySubject,
  });

  if (result.keyUnconfigured) {
    const res = NextResponse.json(
      {
        error: "Rate limiting key (JALNETRA_RATE_LIMIT_KEY) is not configured for production.",
        code: "RATE_LIMIT_KEY_UNCONFIGURED",
      },
      { status: 503 }
    );
    applySecurityHeaders(res.headers);
    return res;
  }

  if (result.dbUnavailable) {
    const res = NextResponse.json(
      {
        error: "Rate limiting verification backend is currently unavailable.",
        code: "RATE_LIMIT_BACKEND_UNAVAILABLE",
      },
      { status: 503 }
    );
    applySecurityHeaders(res.headers);
    return res;
  }

  if (!result.allowed) {
    const retryAfterSec = Math.max(1, Math.ceil(result.resetMs / 1000));
    const res = NextResponse.json(
      {
        error: "Identity rate limit exceeded. Request throttled.",
        code: "RATE_LIMIT_EXCEEDED",
        tier: params.tier,
        retryAfterSeconds: retryAfterSec,
      },
      { status: 429 }
    );
    res.headers.set("Retry-After", String(retryAfterSec));
    res.headers.set("X-RateLimit-Limit", String(result.limit));
    res.headers.set("X-RateLimit-Remaining", "0");
    res.headers.set("X-RateLimit-Reset", String(retryAfterSec));
    applySecurityHeaders(res.headers);
    return res;
  }

  return null;
}

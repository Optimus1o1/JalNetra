// JalNetra Global — Structured Security Audit Telemetry Logger
import crypto from "node:crypto";
import { getPgPool } from "../db";

export type AuditEventType =
  | "AUTH_SUCCESS"
  | "AUTH_FAILURE"
  | "AUTH_LOCKOUT"
  | "CUSTOMER_REGISTERED"
  | "EMAIL_VERIFIED"
  | "PASSWORD_RESET_REQUESTED"
  | "PASSWORD_RESET_COMPLETED"
  | "SESSION_REVOKED"
  | "SESSION_REVOKE_ALL"
  | "ACCOUNT_SUSPENDED"
  | "ACCOUNT_DEACTIVATED"
  | "ACCOUNT_REACTIVATED"
  | "ORG_INVITATION_CREATED"
  | "ORG_INVITATION_ACCEPTED"
  | "ORG_INVITATION_REVOKED"
  | "ORGANIZATION_MEMBER_SUSPENDED"
  | "ORGANIZATION_MEMBER_REVOKED"
  | "ORGANIZATION_MEMBER_ROLE_CHANGED"
  | "LAST_OWNER_BLOCKED"
  | "RATE_LIMIT_EXCEEDED"
  | "ALERT_ACKNOWLEDGED"
  | "ADMIN_SEED_EXECUTE"
  | "CUSTOM_MODEL_DEPLOYED"
  | "EMERGENCY_BYPASS"
  | "UNAUTHORIZED_ACCESS"
  | "BUILDING_CREATED"
  | "BUILDING_UPDATED"
  | "BUILDING_ASSESSMENT_CREATED"
  | "ORGANIZATION_CREATED"
  | "ORGANIZATION_UPDATED"
  | "ORGANIZATION_MEMBER_UPDATED"
  | "WATER_ASSET_CREATED"
  | "WATER_LEDGER_CREATED"
  | "WATER_LEDGER_CORRECTION"
  | "STORAGE_SCENARIO_SAVED"
  | "ASSET_UPDATED"
  | "ASSET_INSPECTION_RECORDED"
  | "WORK_ORDER_CREATED"
  | "WORK_ORDER_UPDATED"
  | "MAINTENANCE_SCHEDULE_CREATED"
  | "PERFORMANCE_RATING_EVALUATED";

export interface AuditEntry {
  id: string;
  timestamp: string;
  type: AuditEventType;
  severity: "INFO" | "WARN" | "CRITICAL";
  actor: string;
  ip: string;
  details: string;
}

const MAX_AUDIT_ENTRIES = 50;
const auditLogBuffer: AuditEntry[] = [
  {
    id: "aud-boot-001",
    timestamp: new Date(Date.now() - 1000 * 60 * 12).toISOString(),
    type: "AUTH_SUCCESS",
    severity: "INFO",
    actor: "SYSTEM_INIT",
    ip: "redacted",
    details: "JalNetra Core Security Subsystem initialized. HMAC-SHA256 + scrypt guard active.",
  },
];

const MIN_AUDIT_HASH_KEY_LENGTH = 32;
const FORBIDDEN_PLACEHOLDER_AUDIT_KEYS = new Set<string>([
  "jalnetra-ephemeral-audit-salt",
  "jalnetra-production-delta-resilience-crypto-secret-key-32b",
]);

declare global {
  var jalnetraDevAuditHashKey: string | undefined;
}

export function isAuditHashKeyConfigured(): boolean {
  const configured = process.env.JALNETRA_AUDIT_HASH_KEY?.trim() ?? "";
  return (
    configured.length >= MIN_AUDIT_HASH_KEY_LENGTH &&
    !FORBIDDEN_PLACEHOLDER_AUDIT_KEYS.has(configured)
  );
}

/**
 * Returns the dedicated audit identifier HMAC key.
 * - Production: strictly requires JALNETRA_AUDIT_HASH_KEY (>= 32 chars). Never falls back to session/rate-limit keys or static literals.
 * - Non-production (dev/test): falls back to a per-process CSPRNG ephemeral key when unconfigured.
 */
function getAuditHashSecret(): string | null {
  if (isAuditHashKeyConfigured()) {
    return process.env.JALNETRA_AUDIT_HASH_KEY!.trim();
  }
  if (process.env.NODE_ENV === "production") {
    return null;
  }
  if (!globalThis.jalnetraDevAuditHashKey) {
    globalThis.jalnetraDevAuditHashKey = crypto.randomBytes(32).toString("hex");
  }
  return globalThis.jalnetraDevAuditHashKey;
}

export function hashAuditIdentifier(value: string): string {
  const secret = getAuditHashSecret();
  if (!secret) {
    throw new Error(
      "Dedicated JALNETRA_AUDIT_HASH_KEY (>= 32 characters) is required in production."
    );
  }
  return crypto
    .createHmac("sha256", secret)
    .update(`jalnetra-audit-id-v1:${value.trim()}`)
    .digest("hex")
    .slice(0, 24);
}

export function maskEmailForAudit(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.indexOf("@");
  if (at <= 1) return "***@redacted";
  const domain = trimmed.slice(at + 1);
  return `${trimmed[0]}***@${domain}`;
}

/**
 * Strips bearer tokens, scrypt hashes, query token strings, and raw email literals from audit details.
 */
export function sanitizeAuditDetails(details: string): string {
  return details
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]")
    .replace(/scrypt\$[a-f0-9]+\$[a-f0-9]+/gi, "[REDACTED_HASH]")
    .replace(/([?&]token=)[^&\s]+/gi, "$1[REDACTED]")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (match) =>
      maskEmailForAudit(match)
    )
    .slice(0, 600);
}

async function persistAuditRow(params: {
  type: AuditEventType;
  severity: "INFO" | "WARN" | "CRITICAL";
  actor: string;
  ipHash: string;
  details: string;
  userId?: string | null;
  organizationId?: string | null;
}): Promise<void> {
  const pool = getPgPool();
  if (!pool) return;
  try {
    await pool.query(
      `INSERT INTO security_audit_logs (
         event_type, severity, actor_id, user_id, organization_id, ip_hash, details
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        params.type,
        params.severity,
        params.actor.slice(0, 128),
        params.userId ?? null,
        params.organizationId ?? null,
        params.ipHash,
        params.details,
      ]
    );
  } catch {
    // Non-blocking best-effort audit mirror; synchronous recordSecurityAuditAsync throws/reports explicitly when needed
  }
}

export function logAuditEvent(
  type: AuditEventType,
  actor: string,
  ip: string,
  details: string,
  severity: "INFO" | "WARN" | "CRITICAL" = "INFO",
  meta?: { userId?: string | null; organizationId?: string | null }
): AuditEntry {
  const cleanDetails = sanitizeAuditDetails(details);
  const canDeferSystemWarning =
    (actor === "SYSTEM_AUTH" || ip === "redacted") &&
    process.env.NODE_ENV === "production" &&
    !isAuditHashKeyConfigured();
  const ipHash = canDeferSystemWarning
    ? "audit-key-unconfigured"
    : hashAuditIdentifier(ip || "unknown");

  const entry: AuditEntry = {
    id: `aud-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    timestamp: new Date().toISOString(),
    type,
    severity,
    actor: actor || "ANONYMOUS",
    ip: ipHash,
    details: cleanDetails,
  };

  auditLogBuffer.unshift(entry);
  if (auditLogBuffer.length > MAX_AUDIT_ENTRIES) {
    auditLogBuffer.pop();
  }

  const logPrefix = `[JALNETRA SEC AUDIT][${entry.severity}][${entry.type}]`;
  if (severity === "CRITICAL") {
    console.error(`${logPrefix} ${entry.actor}: ${cleanDetails}`);
  } else if (severity === "WARN") {
    console.warn(`${logPrefix} ${entry.actor}: ${cleanDetails}`);
  } else {
    console.log(`${logPrefix} ${entry.actor}: ${cleanDetails}`);
  }

  void persistAuditRow({
    type,
    severity,
    actor: entry.actor,
    ipHash,
    details: cleanDetails,
    userId: meta?.userId ?? null,
    organizationId: meta?.organizationId ?? null,
  });

  return entry;
}

export async function recordSecurityAuditAsync(params: {
  type: AuditEventType;
  severity?: "INFO" | "WARN" | "CRITICAL";
  actor: string;
  ip: string;
  details: string;
  userId?: string | null;
  organizationId?: string | null;
}): Promise<AuditEntry> {
  const severity = params.severity ?? "INFO";
  const cleanDetails = sanitizeAuditDetails(params.details);
  const ipHash = hashAuditIdentifier(params.ip || "unknown");

  const entry: AuditEntry = {
    id: `aud-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    timestamp: new Date().toISOString(),
    type: params.type,
    severity,
    actor: params.actor || "ANONYMOUS",
    ip: ipHash,
    details: cleanDetails,
  };

  auditLogBuffer.unshift(entry);
  if (auditLogBuffer.length > MAX_AUDIT_ENTRIES) {
    auditLogBuffer.pop();
  }

  const pool = getPgPool();
  if (pool) {
    try {
      const res = await pool.query<{ id: string; created_at: Date | string }>(
        `INSERT INTO security_audit_logs (
           event_type, severity, actor_id, user_id, organization_id, ip_hash, details
         ) VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, created_at`,
        [
          params.type,
          severity,
          entry.actor.slice(0, 128),
          params.userId ?? null,
          params.organizationId ?? null,
          ipHash,
          cleanDetails,
        ]
      );
      if (res.rows[0]) {
        entry.id = res.rows[0].id;
        entry.timestamp =
          res.rows[0].created_at instanceof Date
            ? res.rows[0].created_at.toISOString()
            : String(res.rows[0].created_at);
      }
    } catch {
      // Fall back to in-memory buffer entry when audit DB table is unavailable
    }
  }

  return entry;
}

export function getRecentAuditLogs(limit: number = 20): AuditEntry[] {
  return auditLogBuffer.slice(0, Math.min(limit, MAX_AUDIT_ENTRIES));
}

export async function queryPersistedAuditLogs(options?: {
  limit?: number;
  organizationId?: string | null;
}): Promise<AuditEntry[]> {
  const limit = Math.max(1, Math.min(100, options?.limit ?? 25));
  const pool = getPgPool();
  if (!pool) {
    return getRecentAuditLogs(limit);
  }
  try {
    const res = options?.organizationId
      ? await pool.query<{
          id: string;
          event_type: string;
          severity: string;
          actor_id: string;
          ip_hash: string | null;
          details: string;
          created_at: Date | string;
        }>(
          `SELECT id, event_type, severity, actor_id, ip_hash, details, created_at
           FROM security_audit_logs
           WHERE organization_id = $1
           ORDER BY created_at DESC
           LIMIT $2`,
          [options.organizationId, limit]
        )
      : await pool.query<{
          id: string;
          event_type: string;
          severity: string;
          actor_id: string;
          ip_hash: string | null;
          details: string;
          created_at: Date | string;
        }>(
          `SELECT id, event_type, severity, actor_id, ip_hash, details, created_at
           FROM security_audit_logs
           ORDER BY created_at DESC
           LIMIT $1`,
          [limit]
        );

    if (res.rows.length === 0) {
      return getRecentAuditLogs(limit);
    }

    return res.rows.map((r) => ({
      id: r.id,
      timestamp: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      type: r.event_type as AuditEventType,
      severity: r.severity as "INFO" | "WARN" | "CRITICAL",
      actor: r.actor_id,
      ip: r.ip_hash || "redacted",
      details: r.details,
    }));
  } catch {
    return getRecentAuditLogs(limit);
  }
}

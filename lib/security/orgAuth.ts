import net from "node:net";
import type { NextRequest } from "next/server";
import { getPgPool } from "../db";
import {
  SESSION_COOKIE_NAME,
  hasRequiredClearance,
  verifySessionToken,
  type MunicipalClearanceLevel,
  type SessionPayload,
} from "./auth";
import { logAuditEvent } from "./auditLog";

export type OrganizationRole =
  | "OWNER_ADMIN"
  | "FACILITY_MANAGER"
  | "MAINTENANCE_OPERATOR"
  | "VIEWER";

export type OrganizationMembershipStatus = "ACTIVE" | "SUSPENDED" | "REVOKED";

export const ORGANIZATION_ROLE_RANK: Record<OrganizationRole, number> = {
  VIEWER: 1,
  MAINTENANCE_OPERATOR: 2,
  FACILITY_MANAGER: 3,
  OWNER_ADMIN: 4,
};

export interface OrganizationMembershipRecord {
  id?: string;
  organizationId: string;
  actorId: string;
  userId?: string | null;
  role: OrganizationRole;
  status?: OrganizationMembershipStatus;
}

export interface BuildingOwnershipRef {
  id: string;
  organizationId: string | null;
  ownerActorId: string;
}

export interface RequestAuthContext {
  authenticated: boolean;
  session: SessionPayload | null;
  ip: string;
  status?: 401 | 403 | 503;
  code?: "UNAUTHORIZED" | "SESSION_REVOKED" | "ACCOUNT_INACTIVE" | "FORBIDDEN" | "PERSISTENCE_UNAVAILABLE";
  error?: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeIp(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.toLowerCase().startsWith("::ffff:")) {
    const v4 = trimmed.slice(7);
    if (net.isIPv4(v4)) return v4;
  }
  return trimmed;
}

function ipv4ToUint32(ip: string): number {
  const parts = ip.split(".").map((n) => Number.parseInt(n, 10));
  return (((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0);
}

function ipv6ToBigInt(ip: string): bigint {
  const halves = ip.split("::");
  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right = halves.length > 1 && halves[1] ? halves[1].split(":").filter(Boolean) : [];
  const missing = Math.max(0, 8 - left.length - right.length);
  const full = [...left, ...Array<string>(missing).fill("0"), ...right];
  let value = BigInt(0);
  for (const part of full) {
    value = (value << BigInt(16)) | BigInt(Number.parseInt(part || "0", 16));
  }
  return value;
}

/**
 * Checks whether `candidateIp` belongs to any IP or CIDR in `allowlist`.
 */
export function isIpInCidrList(candidateIp: string, allowlist: string[]): boolean {
  const ip = normalizeIp(candidateIp);
  if (!ip || net.isIP(ip) === 0) return false;

  for (const entry of allowlist) {
    const trimmed = entry.trim();
    if (!trimmed) continue;

    const [networkRaw, maskRaw] = trimmed.split("/");
    const network = normalizeIp(networkRaw);
    const netFamily = net.isIP(network);
    const candFamily = net.isIP(ip);
    if (netFamily === 0 || netFamily !== candFamily) continue;

    if (!maskRaw) {
      if (ip.toLowerCase() === network.toLowerCase()) return true;
      continue;
    }

    const maskBits = Number.parseInt(maskRaw, 10);
    if (!Number.isFinite(maskBits)) continue;

    if (candFamily === 4) {
      if (maskBits < 0 || maskBits > 32) continue;
      const mask = maskBits === 0 ? 0 : ((0xffffffff << (32 - maskBits)) >>> 0);
      if ((ipv4ToUint32(ip) & mask) === (ipv4ToUint32(network) & mask)) {
        return true;
      }
    } else if (candFamily === 6) {
      if (maskBits < 0 || maskBits > 128) continue;
      const shift = BigInt(128 - maskBits);
      if ((ipv6ToBigInt(ip) >> shift) === (ipv6ToBigInt(network) >> shift)) {
        return true;
      }
    }
  }
  return false;
}

export function getTrustedProxyCidrs(): string[] {
  const raw = process.env.JALNETRA_TRUSTED_PROXY_CIDRS?.trim() ?? "";
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Extracts client IP safely without trusting spoofable X-Forwarded-For / X-Real-IP headers
 * unless the immediate upstream peer IP matches JALNETRA_TRUSTED_PROXY_CIDRS.
 */
export function extractTrustedClientIp(
  request: NextRequest,
  immediatePeerIpOverride?: string
): string {
  const reqWithIp = request as NextRequest & { ip?: string };
  const rawImmediatePeer = normalizeIp(immediatePeerIpOverride ?? reqWithIp.ip ?? "");
  const immediatePeer = net.isIP(rawImmediatePeer) !== 0 ? rawImmediatePeer : "";
  const trustedCidrs = getTrustedProxyCidrs();

  if (trustedCidrs.length > 0 && immediatePeer && isIpInCidrList(immediatePeer, trustedCidrs)) {
    const xff = request.headers.get("x-forwarded-for");
    if (xff) {
      const chain = xff
        .split(",")
        .map((part) => normalizeIp(part))
        .filter((part) => net.isIP(part) !== 0);

      for (let i = chain.length - 1; i >= 0; i -= 1) {
        if (!isIpInCidrList(chain[i], trustedCidrs)) {
          return chain[i];
        }
      }
      if (chain.length > 0) {
        return chain[0];
      }
    }

    const xRealIp = normalizeIp(request.headers.get("x-real-ip") ?? "");
    if (net.isIP(xRealIp) !== 0) {
      return xRealIp;
    }
  }

  return immediatePeer || "direct-untrusted-peer";
}

export function extractClientIp(request: NextRequest): string {
  return extractTrustedClientIp(request);
}

export function extractSessionTokenFromRequest(request: NextRequest): string | null {
  let token = request.cookies.get(SESSION_COOKIE_NAME)?.value ?? null;
  if (!token) {
    const authHeader = request.headers.get("authorization");
    if (authHeader && authHeader.startsWith("Bearer ")) {
      token = authHeader.substring(7).trim();
    }
  }
  return token || null;
}

/**
 * Synchronous cryptographic session parsing helper (preserves unit test contract).
 */
export function authenticateRequest(request: NextRequest): RequestAuthContext {
  const ip = extractTrustedClientIp(request);
  const token = extractSessionTokenFromRequest(request);
  if (!token) {
    return { authenticated: false, session: null, ip, status: 401, code: "UNAUTHORIZED" };
  }

  const session = verifySessionToken(token);
  if (!session) {
    return { authenticated: false, session: null, ip, status: 401, code: "UNAUTHORIZED" };
  }

  return { authenticated: true, session, ip };
}

/**
 * Database-verified session authenticator for customer & tenant routes.
 * - CUSTOMER accounts MUST verify live PostgreSQL user_sessions + customer_users.status + token_version.
 *   Fails closed (503) if PostgreSQL is offline, 401 if revoked/stale, 403 if suspended/deactivated.
 * - OPERATOR accounts verify server-side revocation in user_sessions when PostgreSQL is online,
 *   preserving downstream 503 persistence behavior when DB is offline.
 */
export async function authenticateTenantSession(
  request: NextRequest
): Promise<RequestAuthContext> {
  const base = authenticateRequest(request);
  if (!base.authenticated || !base.session) {
    return base;
  }

  const session = base.session;
  const accountType =
    session.accountType ?? (session.clearance === "customer" ? "CUSTOMER" : "OPERATOR");
  const pool = getPgPool();

  if (accountType === "CUSTOMER") {
    if (!pool) {
      return {
        authenticated: false,
        session: null,
        ip: base.ip,
        status: 503,
        code: "PERSISTENCE_UNAVAILABLE",
        error: "Session verification database is unavailable.",
      };
    }

    if (!UUID_REGEX.test(session.sessionId) || !session.userId || !UUID_REGEX.test(session.userId)) {
      return {
        authenticated: false,
        session: null,
        ip: base.ip,
        status: 401,
        code: "SESSION_REVOKED",
        error: "Session identifier format is invalid.",
      };
    }

    try {
      const res = await pool.query<{
        revoked_at: Date | string | null;
        expires_at: Date | string;
        user_status: string;
        token_version: number;
        actor_id: string;
        full_name: string;
      }>(
        `SELECT s.revoked_at, s.expires_at, u.status AS user_status, u.token_version,
                u.actor_id, u.full_name
         FROM user_sessions s
         INNER JOIN customer_users u ON u.id = s.user_id
         WHERE s.id = $1::uuid AND s.user_id = $2::uuid AND s.account_type = 'CUSTOMER'
         LIMIT 1`,
        [session.sessionId, session.userId]
      );

      if (res.rows.length === 0) {
        return {
          authenticated: false,
          session: null,
          ip: base.ip,
          status: 401,
          code: "SESSION_REVOKED",
          error: "Customer session was not found or has been terminated.",
        };
      }

      const row = res.rows[0];
      if (row.revoked_at !== null || new Date(row.expires_at).getTime() <= Date.now()) {
        return {
          authenticated: false,
          session: null,
          ip: base.ip,
          status: 401,
          code: "SESSION_REVOKED",
          error: "Customer session has been revoked or expired.",
        };
      }

      if (Number(row.token_version) !== Number(session.tokenVersion ?? 0)) {
        return {
          authenticated: false,
          session: null,
          ip: base.ip,
          status: 401,
          code: "SESSION_REVOKED",
          error: "Customer session invalidated following security state change.",
        };
      }

      if (row.user_status !== "ACTIVE") {
        return {
          authenticated: false,
          session: null,
          ip: base.ip,
          status: 403,
          code: "ACCOUNT_INACTIVE",
          error: `Account status is '${row.user_status}'; access denied.`,
        };
      }

      return {
        authenticated: true,
        ip: base.ip,
        session: {
          ...session,
          accountType: "CUSTOMER",
          clearance: "customer",
          rank: 0,
          callSign: row.actor_id,
          displayName: row.full_name,
        },
      };
    } catch {
      return {
        authenticated: false,
        session: null,
        ip: base.ip,
        status: 503,
        code: "PERSISTENCE_UNAVAILABLE",
        error: "Unable to verify customer session against PostgreSQL.",
      };
    }
  }

  // OPERATOR session: check DB revocation if sessionId is UUID and DB is reachable
  if (pool && UUID_REGEX.test(session.sessionId)) {
    try {
      const res = await pool.query<{ revoked_at: Date | string | null }>(
        `SELECT revoked_at FROM user_sessions WHERE id = $1::uuid AND account_type = 'OPERATOR' LIMIT 1`,
        [session.sessionId]
      );
      if (res.rows.length > 0 && res.rows[0].revoked_at !== null) {
        return {
          authenticated: false,
          session: null,
          ip: base.ip,
          status: 401,
          code: "SESSION_REVOKED",
          error: "Operator session has been terminated.",
        };
      }
    } catch {
      // Preserve downstream repository 503 contract if DB fails transiently during operator check
    }
  }

  return {
    authenticated: true,
    ip: base.ip,
    session: {
      ...session,
      accountType: "OPERATOR",
    },
  };
}

/**
 * Strict municipal operator authentication gate.
 * Explicitly rejects all CUSTOMER accounts with HTTP 403 even if authenticated.
 */
export async function authenticateMunicipalOperator(
  request: NextRequest,
  minimumClearance: MunicipalClearanceLevel
): Promise<RequestAuthContext> {
  const auth = await authenticateTenantSession(request);
  if (!auth.authenticated || !auth.session) {
    return auth;
  }

  if (
    auth.session.accountType === "CUSTOMER" ||
    auth.session.clearance === "customer" ||
    !hasRequiredClearance(auth.session, minimumClearance)
  ) {
    return {
      authenticated: false,
      session: null,
      ip: auth.ip,
      status: 403,
      code: "FORBIDDEN",
      error: `Access denied: requires municipal operator clearance '${minimumClearance}'. Customer accounts cannot access municipal administration endpoints.`,
    };
  }

  return auth;
}

/**
 * Verifies whether a membership role satisfies the required minimum organization role.
 */
export function hasOrganizationRole(
  actualRole: OrganizationRole | null | undefined,
  minimumRole: OrganizationRole
): boolean {
  if (!actualRole) return false;
  return ORGANIZATION_ROLE_RANK[actualRole] >= ORGANIZATION_ROLE_RANK[minimumRole];
}

/**
 * Pure deterministic authorization check for organization-scoped actions.
 * Enforces active membership status (ACTIVE only) and prevents cross-organization leakage.
 */
export function authorizeOrgAction(params: {
  actorId: string;
  organizationId: string;
  memberships: OrganizationMembershipRecord[];
  minimumRole: OrganizationRole;
}): { allowed: boolean; role: OrganizationRole | null; reason?: string } {
  const membership = params.memberships.find(
    (m) =>
      m.organizationId === params.organizationId &&
      m.actorId === params.actorId &&
      (m.status === undefined || m.status === "ACTIVE")
  );

  if (!membership) {
    return {
      allowed: false,
      role: null,
      reason: `Actor '${params.actorId}' has no active membership in organization '${params.organizationId}'.`,
    };
  }

  if (!hasOrganizationRole(membership.role, params.minimumRole)) {
    return {
      allowed: false,
      role: membership.role,
      reason: `Role '${membership.role}' lacks required permission '${params.minimumRole}'.`,
    };
  }

  return { allowed: true, role: membership.role };
}

/**
 * Pure deterministic authorization check for building read/write access.
 */
export function authorizeBuildingAccess(params: {
  actorId: string;
  building: BuildingOwnershipRef;
  memberships: OrganizationMembershipRecord[];
  minimumOrgRole: OrganizationRole;
}): { allowed: boolean; reason?: string } {
  if (params.building.organizationId) {
    const orgCheck = authorizeOrgAction({
      actorId: params.actorId,
      organizationId: params.building.organizationId,
      memberships: params.memberships,
      minimumRole: params.minimumOrgRole,
    });
    return { allowed: orgCheck.allowed, reason: orgCheck.reason };
  }

  if (params.building.ownerActorId !== params.actorId) {
    return {
      allowed: false,
      reason: `Actor '${params.actorId}' does not own standalone building '${params.building.id}'.`,
    };
  }

  return { allowed: true };
}

/**
 * Emits a structured security audit event when unauthorized tenant/building access is attempted.
 */
export function recordUnauthorizedAccess(
  actorId: string,
  ip: string,
  resource: string,
  reason: string
): void {
  logAuditEvent(
    "UNAUTHORIZED_ACCESS",
    actorId || "ANONYMOUS",
    ip,
    `${resource}: ${reason}`,
    "WARN"
  );
}

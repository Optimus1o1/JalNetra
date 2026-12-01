// JalNetra Global — Cryptographic Authentication & Role-Based Access Control (RBAC)

import crypto from "node:crypto";
import { logAuditEvent } from "./auditLog";

export type MunicipalClearanceLevel = "lvl1" | "lvl2" | "lvl3";
export type ClearanceLevel = MunicipalClearanceLevel | "customer";
export type AccountType = "OPERATOR" | "CUSTOMER";

export interface ClearanceMetadata {
  name: string;
  scope: string;
  badge: string;
  rank: number; // 0: Customer Tenant, 1: Observer, 2: Hydrologist, 3: Commander
}

export const CLEARANCE_HIERARCHY: Record<MunicipalClearanceLevel, ClearanceMetadata> = {
  lvl1: {
    name: "LEVEL 1: FIELD OBSERVER",
    scope: "KMC Ward Sump & Sensor Monitoring (Read-Only Telemetry)",
    badge: "OBSERVER CLEARANCE",
    rank: 1,
  },
  lvl2: {
    name: "LEVEL 2: MUNICIPAL HYDROLOGIST",
    scope: "Canal Sluice Modeling, Runoff Diagnostics & Scenario Engine",
    badge: "HYDROLOGIST CLEARANCE",
    rank: 2,
  },
  lvl3: {
    name: "LEVEL 3: INCIDENT COMMANDER",
    scope: "Emergency Pump Dispatch, Embankment Interlocks & Admin Control",
    badge: "COMMAND CLEARANCE",
    rank: 3,
  },
};

export const CUSTOMER_CLEARANCE_METADATA: ClearanceMetadata = {
  name: "CUSTOMER TENANT ACCOUNT",
  scope: "Organization & Building Water Intelligence Workspace",
  badge: "CUSTOMER ACCOUNT",
  rank: 0,
};

export function getClearanceMetadata(clearance: ClearanceLevel): ClearanceMetadata {
  if (clearance === "customer") return CUSTOMER_CLEARANCE_METADATA;
  return CLEARANCE_HIERARCHY[clearance] ?? CUSTOMER_CLEARANCE_METADATA;
}

export interface OperatorProfile {
  callSign: string;
  passcodeHash: string; // Salted scrypt$<saltHex>$<hashHex> (preferred) or 64-hex SHA-256 hash
  clearance: MunicipalClearanceLevel;
  department: string;
}

export const MIN_SESSION_SECRET_LENGTH = 32;

// Known compromised / previously exposed literal key must always be rejected
const COMPROMISED_SESSION_SECRETS = new Set<string>([
  "jalnetra-production-delta-resilience-crypto-secret-key-32b",
]);

export class SessionConfigurationError extends Error {
  readonly code = "AUTH_NOT_CONFIGURED";
  readonly status = 503;

  constructor(message: string) {
    super(message);
    this.name = "SessionConfigurationError";
  }
}

let loggedMissingSecretWarning = false;

function isValidSecretValue(secret: string): boolean {
  return (
    secret.length >= MIN_SESSION_SECRET_LENGTH &&
    !COMPROMISED_SESSION_SECRETS.has(secret)
  );
}

/**
 * Validates and returns the environment-provisioned primary HMAC signing secret.
 * Never falls back to any hardcoded key. Fails closed if missing, short, or compromised.
 */
export function getValidatedSessionSecret(): string | null {
  const secret = process.env.JALNETRA_SESSION_SECRET?.trim() ?? "";
  if (!isValidSecretValue(secret)) {
    if (!loggedMissingSecretWarning) {
      loggedMissingSecretWarning = true;
      logAuditEvent(
        "AUTH_FAILURE",
        "SYSTEM_AUTH",
        "redacted",
        "JALNETRA_SESSION_SECRET is missing, shorter than 32 characters, or uses a revoked key. Failing closed.",
        "CRITICAL"
      );
    }
    return null;
  }
  return secret;
}

/**
 * Returns optional previous session signing secret strictly for zero-downtime key rotation verification.
 */
export function getValidatedPreviousSessionSecret(): string | null {
  const prev = process.env.JALNETRA_PREVIOUS_SESSION_SECRET?.trim() ?? "";
  if (!prev || !isValidSecretValue(prev)) return null;
  return prev;
}

export function isSessionSigningConfigured(): boolean {
  return getValidatedSessionSecret() !== null;
}

function sha256(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex");
}

/**
 * Generates a salted scrypt password hash string suitable for customer_users or JALNETRA_OPERATOR_CREDENTIALS_JSON.
 */
export function hashPasscodeScrypt(
  passcode: string,
  saltHex: string = crypto.randomBytes(16).toString("hex")
): string {
  const derived = crypto.scryptSync(passcode, saltHex, 64).toString("hex");
  return `scrypt$${saltHex}$${derived}`;
}

/**
 * Generates a high-entropy 256-bit URL-safe random token and returns both raw & SHA-256 hash.
 */
export function generateOpaqueToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  return { rawToken, tokenHash: hashOpaqueToken(rawToken) };
}

export function hashOpaqueToken(rawToken: string): string {
  return sha256(rawToken.trim());
}

/**
 * Enforces baseline customer password strength without exposing password contents in errors.
 */
export function validateCustomerPassword(password: string): { valid: boolean; reason?: string } {
  if (typeof password !== "string" || password.length < 12 || password.length > 128) {
    return {
      valid: false,
      reason: "Password must be between 12 and 128 characters.",
    };
  }
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return {
      valid: false,
      reason: "Password must include uppercase, lowercase, and numeric characters.",
    };
  }
  return { valid: true };
}

/**
 * Loads operator accounts strictly from environment configuration (JALNETRA_OPERATOR_CREDENTIALS_JSON).
 * Never embeds default or pilot credentials in source code.
 */
export function getProvisionedOperators(): Record<string, OperatorProfile> {
  const rawJson = process.env.JALNETRA_OPERATOR_CREDENTIALS_JSON?.trim();
  if (!rawJson) {
    return {};
  }

  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!Array.isArray(parsed)) {
      return {};
    }
    const directory: Record<string, OperatorProfile> = {};
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const callSign = typeof rec.callSign === "string" ? rec.callSign.trim() : "";
      const passcodeHash = typeof rec.passcodeHash === "string" ? rec.passcodeHash.trim() : "";
      const clearance = rec.clearance as MunicipalClearanceLevel;
      const department =
        typeof rec.department === "string" && rec.department.trim()
          ? rec.department.trim()
          : "Authorized Operations";
      if (!callSign || !passcodeHash || !(clearance in CLEARANCE_HIERARCHY)) {
        continue;
      }
      directory[callSign] = {
        callSign,
        passcodeHash,
        clearance,
        department,
      };
    }
    return directory;
  } catch {
    return {};
  }
}

// In-memory brute-force tracking for static env-provisioned municipal operators
interface LockoutTracker {
  failedAttempts: number;
  lockedUntil: number;
}
const lockoutMap = new Map<string, LockoutTracker>();

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 5 * 60 * 1000; // 5 minutes

export const SESSION_COOKIE_NAME = "jalnetra_session";
export const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60; // 8 hours

export interface SessionPayload {
  callSign: string;
  clearance: ClearanceLevel;
  rank: number;
  department: string;
  sessionId: string;
  issuedAt: number;
  expiresAt: number;
  accountType?: AccountType;
  userId?: string;
  tokenVersion?: number;
  displayName?: string;
}

// 1. Timing-safe verification supporting salted scrypt (scrypt$salt$hash) or hex SHA-256 digests
export function verifyPasscode(inputPasscode: string, expectedHash: string): boolean {
  if (!inputPasscode || !expectedHash) return false;

  if (expectedHash.startsWith("scrypt$")) {
    const parts = expectedHash.split("$");
    if (parts.length !== 3 || !parts[1] || !parts[2]) {
      return false;
    }
    try {
      const derived = crypto.scryptSync(inputPasscode, parts[1], 64);
      const expectedBuf = Buffer.from(parts[2], "hex");
      if (derived.length !== expectedBuf.length || expectedBuf.length === 0) {
        return false;
      }
      return crypto.timingSafeEqual(derived, expectedBuf);
    } catch {
      return false;
    }
  }

  if (!/^[0-9a-f]{64}$/i.test(expectedHash)) {
    return false;
  }

  const inputHash = sha256(inputPasscode);
  const bufA = Buffer.from(inputHash, "hex");
  const bufB = Buffer.from(expectedHash, "hex");

  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// 2. Token creation: Base64URL(payload).Base64URL(HMAC-SHA256) signed exclusively with primary secret
export function createSessionToken(payload: SessionPayload): string {
  const secret = getValidatedSessionSecret();
  if (!secret) {
    throw new SessionConfigurationError(
      "Authentication signing secret (JALNETRA_SESSION_SECRET) is missing or invalid."
    );
  }

  const normalizedPayload: SessionPayload = {
    ...payload,
    accountType:
      payload.accountType ?? (payload.clearance === "customer" ? "CUSTOMER" : "OPERATOR"),
  };

  const json = JSON.stringify(normalizedPayload);
  const payloadBase64 = Buffer.from(json).toString("base64url");
  const signature = crypto
    .createHmac("sha256", secret)
    .update(payloadBase64)
    .digest("base64url");

  return `${payloadBase64}.${signature}`;
}

function verifyHmacSignature(payloadBase64: string, signature: string, secret: string): boolean {
  const expectedSignature = crypto
    .createHmac("sha256", secret)
    .update(payloadBase64)
    .digest("base64url");

  const sigBufA = Buffer.from(signature, "utf-8");
  const sigBufB = Buffer.from(expectedSignature, "utf-8");

  if (sigBufA.length !== sigBufB.length) return false;
  return crypto.timingSafeEqual(sigBufA, sigBufB);
}

// 3. Token verification — verifies against active secret and optional rotation grace secret
export function verifySessionToken(token: string): SessionPayload | null {
  const primarySecret = getValidatedSessionSecret();
  if (!primarySecret) {
    return null;
  }

  if (!token || typeof token !== "string" || !token.includes(".")) {
    return null;
  }

  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadBase64, signature] = parts;
  if (!payloadBase64 || !signature) return null;

  let signatureValid = verifyHmacSignature(payloadBase64, signature, primarySecret);
  if (!signatureValid) {
    const previousSecret = getValidatedPreviousSessionSecret();
    if (previousSecret) {
      signatureValid = verifyHmacSignature(payloadBase64, signature, previousSecret);
    }
  }
  if (!signatureValid) {
    return null;
  }

  try {
    const json = Buffer.from(payloadBase64, "base64url").toString("utf-8");
    const payload = JSON.parse(json) as Partial<SessionPayload>;

    const isValidClearance =
      payload.clearance === "customer" ||
      (typeof payload.clearance === "string" && payload.clearance in CLEARANCE_HIERARCHY);

    if (
      typeof payload.callSign !== "string" ||
      !payload.callSign.trim() ||
      typeof payload.sessionId !== "string" ||
      !payload.sessionId.trim() ||
      !isValidClearance ||
      typeof payload.issuedAt !== "number" ||
      !Number.isFinite(payload.issuedAt) ||
      typeof payload.expiresAt !== "number" ||
      !Number.isFinite(payload.expiresAt)
    ) {
      return null;
    }

    if (Date.now() > payload.expiresAt) {
      return null;
    }

    const inferredType: AccountType =
      payload.accountType === "CUSTOMER" || payload.clearance === "customer"
        ? "CUSTOMER"
        : "OPERATOR";

    if (inferredType === "CUSTOMER") {
      if (
        payload.clearance !== "customer" ||
        Number(payload.rank) !== 0 ||
        typeof payload.userId !== "string" ||
        !payload.userId.trim() ||
        typeof payload.tokenVersion !== "number" ||
        payload.tokenVersion < 1
      ) {
        return null;
      }
    }

    return {
      ...(payload as SessionPayload),
      accountType: inferredType,
    };
  } catch {
    return null;
  }
}

// 4. Authenticate municipal operator credentials with lockout protection
export interface AuthResult {
  success: boolean;
  payload?: SessionPayload;
  token?: string;
  error?: string;
  code?:
    | "INVALID_CREDENTIALS"
    | "LOCKED"
    | "FORBIDDEN"
    | "AUTH_NOT_CONFIGURED"
    | "ACCOUNT_INACTIVE";
  lockoutActive?: boolean;
  remainingLockoutSec?: number;
}

export function authenticateOperator(
  callSign: string,
  passcode: string,
  requestedClearance: MunicipalClearanceLevel,
  ip: string = "127.0.0.1"
): AuthResult {
  if (!getValidatedSessionSecret()) {
    return {
      success: false,
      code: "AUTH_NOT_CONFIGURED",
      error: "Authentication service is not configured (missing valid JALNETRA_SESSION_SECRET).",
    };
  }

  const operators = getProvisionedOperators();
  if (Object.keys(operators).length === 0) {
    logAuditEvent(
      "AUTH_FAILURE",
      callSign || "ANONYMOUS",
      ip,
      "Authentication rejected: no operator credentials provisioned in server environment.",
      "WARN"
    );
    return {
      success: false,
      code: "AUTH_NOT_CONFIGURED",
      error:
        "No operator accounts are provisioned on this server. Configure JALNETRA_OPERATOR_CREDENTIALS_JSON.",
    };
  }

  const now = Date.now();
  const lockoutKey = `${callSign}:${ip}`;
  const tracker = lockoutMap.get(lockoutKey);

  if (tracker && tracker.lockedUntil > now) {
    const remainingLockoutSec = Math.ceil((tracker.lockedUntil - now) / 1000);
    logAuditEvent(
      "AUTH_LOCKOUT",
      callSign,
      ip,
      `Operator account locked. Attempt rejected. Remaining lockout: ${remainingLockoutSec}s`,
      "WARN"
    );
    return {
      success: false,
      code: "LOCKED",
      error: `Security Lockout Active. Too many failed attempts. Try again in ${remainingLockoutSec} seconds.`,
      lockoutActive: true,
      remainingLockoutSec,
    };
  }

  if (!(requestedClearance in CLEARANCE_HIERARCHY)) {
    return {
      success: false,
      code: "INVALID_CREDENTIALS",
      error: "Invalid clearance level requested.",
    };
  }

  const operator = operators[callSign];
  if (!operator) {
    recordFailedAttempt(lockoutKey, callSign, ip);
    logAuditEvent("AUTH_FAILURE", callSign, ip, "Invalid Operator Call Sign supplied.", "WARN");
    return {
      success: false,
      code: "INVALID_CREDENTIALS",
      error: "Invalid Operator Call Sign or Passcode.",
    };
  }

  const isValidPasscode = verifyPasscode(passcode, operator.passcodeHash);
  if (!isValidPasscode) {
    recordFailedAttempt(lockoutKey, callSign, ip);
    logAuditEvent("AUTH_FAILURE", callSign, ip, "Cryptographic passcode verification failed.", "WARN");
    return {
      success: false,
      code: "INVALID_CREDENTIALS",
      error: "Invalid Operator Call Sign or Passcode.",
    };
  }

  const userRank = CLEARANCE_HIERARCHY[operator.clearance].rank;
  const requestedRank = CLEARANCE_HIERARCHY[requestedClearance].rank;

  if (requestedRank > userRank) {
    logAuditEvent(
      "UNAUTHORIZED_ACCESS",
      callSign,
      ip,
      `Requested clearance (${requestedClearance}) exceeds operator entitlement (${operator.clearance}).`,
      "WARN"
    );
    return {
      success: false,
      code: "FORBIDDEN",
      error: `Access Denied: Your account is authorized up to ${CLEARANCE_HIERARCHY[operator.clearance].name}.`,
    };
  }

  lockoutMap.delete(lockoutKey);

  const grantedClearance = requestedClearance;
  const payload: SessionPayload = {
    callSign: operator.callSign,
    clearance: grantedClearance,
    rank: CLEARANCE_HIERARCHY[grantedClearance].rank,
    department: operator.department,
    sessionId: crypto.randomUUID(),
    issuedAt: now,
    expiresAt: now + SESSION_MAX_AGE_SECONDS * 1000,
    accountType: "OPERATOR",
    displayName: operator.callSign,
  };

  const token = createSessionToken(payload);
  logAuditEvent(
    "AUTH_SUCCESS",
    callSign,
    ip,
    `Operator authenticated successfully with ${CLEARANCE_HIERARCHY[grantedClearance].name}. Session initialized.`
  );

  return {
    success: true,
    payload,
    token,
  };
}

function recordFailedAttempt(lockoutKey: string, callSign: string, ip: string) {
  const now = Date.now();
  const tracker = lockoutMap.get(lockoutKey) || { failedAttempts: 0, lockedUntil: 0 };
  tracker.failedAttempts += 1;

  if (tracker.failedAttempts >= MAX_FAILED_ATTEMPTS) {
    tracker.lockedUntil = now + LOCKOUT_DURATION_MS;
    tracker.failedAttempts = 0;
    logAuditEvent(
      "AUTH_LOCKOUT",
      callSign,
      ip,
      `Account locked for 5 minutes after ${MAX_FAILED_ATTEMPTS} consecutive authentication failures.`,
      "CRITICAL"
    );
  }

  lockoutMap.set(lockoutKey, tracker);
}

// 5. Clearance verification helper for municipal API routes — strictly blocks customer accounts
export function hasRequiredClearance(
  session: SessionPayload | null,
  minimumLevel: MunicipalClearanceLevel
): boolean {
  if (!session) return false;
  if (session.accountType === "CUSTOMER" || session.clearance === "customer") {
    return false;
  }
  const minimumRank = CLEARANCE_HIERARCHY[minimumLevel].rank;
  return session.rank >= minimumRank;
}

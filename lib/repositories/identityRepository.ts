import crypto from "node:crypto";
import { z } from "zod";
import type pg from "pg";
import {
  generateOpaqueToken,
  hashOpaqueToken,
  hashPasscodeScrypt,
  validateCustomerPassword,
  verifyPasscode,
  createSessionToken,
  SESSION_MAX_AGE_SECONDS,
  type SessionPayload,
} from "../security/auth";
import {
  maskEmailForAudit,
  recordSecurityAuditAsync,
} from "../security/auditLog";
import {
  sendSecurityEmail,
  resolveAppBaseUrl,
  EmailDeliveryUnavailableError,
} from "../security/emailDelivery";
import {
  authorizeOrgAction,
  hasOrganizationRole,
  type OrganizationMembershipRecord,
  type OrganizationRole,
} from "../security/orgAuth";
import {
  ConflictDomainError,
  EntityNotFoundError,
  ForbiddenTenantAccessError,
  GoneResourceError,
  InvalidBuildingPayloadError,
  UnauthorizedAuthError,
  UUID_REGEX,
  requirePgPool,
  wrapDbError,
} from "./shared";
import type { OrganizationInvitationRecord } from "../domain/societyTypes";

export type CustomerAccountStatus =
  | "PENDING_VERIFICATION"
  | "ACTIVE"
  | "SUSPENDED"
  | "DEACTIVATED";

export interface CustomerUserRecord {
  id: string;
  email: string;
  actorId: string;
  fullName: string;
  status: CustomerAccountStatus;
  tokenVersion: number;
  emailVerifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const MAX_CUSTOMER_FAILED_LOGINS = 5;
const CUSTOMER_LOCKOUT_MS = 5 * 60 * 1000;
const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
const ORG_INVITE_TTL_MS = 72 * 60 * 60 * 1000;
const DUMMY_SCRYPT_HASH =
  "scrypt$00112233445566778899aabbccddeeff$" + "00".repeat(64);

const RegisterSchema = z.object({
  email: z.string().trim().email("Valid email address is required.").max(254),
  fullName: z.string().trim().min(2, "Full name is required (min 2 chars).").max(120),
  password: z.string().min(12, "Password must be at least 12 characters.").max(128),
});

const CustomerLoginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});

const RecoveryRequestSchema = z.object({
  email: z.string().trim().email("Valid email address is required.").max(254),
});

const RecoveryConfirmSchema = z.object({
  token: z.string().trim().min(16, "Valid recovery token is required.").max(256),
  newPassword: z.string().min(12, "Password must be at least 12 characters.").max(128),
});

const InvitationCreateSchema = z.object({
  invitedEmail: z.string().trim().email("Valid invitee email is required.").max(254),
  role: z.enum(["OWNER_ADMIN", "FACILITY_MANAGER", "MAINTENANCE_OPERATOR", "VIEWER"]),
});

function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

function sanitizeFullName(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f<>]/g, "").trim();
}

function userAgentTrim(ua?: string | null): string | null {
  if (!ua) return null;
  return ua.replace(/[\u0000-\u001f]/g, "").slice(0, 240);
}

/**
 * Registers a new customer account in PENDING_VERIFICATION state and sends an email verification token.
 * Uses uniform anti-enumeration output so duplicate/existing emails cannot be probed.
 */
export async function registerCustomerAccount(params: {
  rawInput: unknown;
  ip: string;
  requestOrigin?: string;
}): Promise<{
  accepted: boolean;
  message: string;
  emailProvider?: string;
}> {
  const parsed = RegisterSchema.safeParse(params.rawInput);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => ({
      field: i.path.join(".") || "body",
      message: i.message,
    }));
    throw new InvalidBuildingPayloadError(
      details[0]?.message || "Invalid registration payload.",
      details
    );
  }

  const pwCheck = validateCustomerPassword(parsed.data.password);
  if (!pwCheck.valid) {
    throw new InvalidBuildingPayloadError(pwCheck.reason || "Weak password.", [
      { field: "password", message: pwCheck.reason || "Weak password." },
    ]);
  }

  const email = normalizeEmail(parsed.data.email);
  const fullName = sanitizeFullName(parsed.data.fullName);
  const passwordHash = hashPasscodeScrypt(parsed.data.password);
  const pool = requirePgPool("PostgreSQL persistence is offline; registration unavailable.");
  const baseUrl = resolveAppBaseUrl(params.requestOrigin);

  const client = await pool.connect().catch((err) => wrapDbError(err));
  try {
    await client.query("BEGIN");

    const existingRes = await client.query<{
      id: string;
      actor_id: string;
      status: CustomerAccountStatus;
    }>(
      `SELECT id, actor_id, status
       FROM customer_users
       WHERE LOWER(email) = LOWER($1)
       FOR UPDATE`,
      [email]
    );

    let targetUserId: string;
    let targetActorId: string;
    let shouldSendVerify = false;

    if (existingRes.rows.length > 0) {
      const existing = existingRes.rows[0];
      targetUserId = existing.id;
      targetActorId = existing.actor_id;

      if (existing.status === "PENDING_VERIFICATION") {
        // Refresh password hash and issue fresh verification token for unverified account
        await client.query(
          `UPDATE customer_users
           SET full_name = $2, password_hash = $3, updated_at = clock_timestamp()
           WHERE id = $1::uuid`,
          [targetUserId, fullName, passwordHash]
        );
        shouldSendVerify = true;
      }
    } else {
      const userId = crypto.randomUUID();
      targetActorId = `usr:${userId}`;
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO customer_users (
           id, email, actor_id, full_name, password_hash, status, token_version
         ) VALUES ($1::uuid, $2, $3, $4, $5, 'PENDING_VERIFICATION', 1)
         RETURNING id`,
        [userId, email, targetActorId, fullName, passwordHash]
      );
      targetUserId = inserted.rows[0].id;
      shouldSendVerify = true;
    }

    let deliveryProvider: string | undefined;
    if (shouldSendVerify) {
      const { rawToken, tokenHash } = generateOpaqueToken();
      const expiresAt = new Date(Date.now() + EMAIL_VERIFY_TTL_MS);

      await client.query(
        `UPDATE account_recovery_tokens
         SET consumed_at = clock_timestamp()
         WHERE user_id = $1::uuid AND purpose = 'EMAIL_VERIFY' AND consumed_at IS NULL`,
        [targetUserId]
      );

      await client.query(
        `INSERT INTO account_recovery_tokens (user_id, purpose, token_hash, expires_at)
         VALUES ($1::uuid, 'EMAIL_VERIFY', $2, $3)`,
        [targetUserId, tokenHash, expiresAt.toISOString()]
      );

      const delivery = await sendSecurityEmail({
        to: email,
        purpose: "EMAIL_VERIFY",
        subject: "Verify your JALNETRA account",
        actionUrl: `${baseUrl}/login?mode=verify&token=${encodeURIComponent(rawToken)}`,
        expiresAtIso: expiresAt.toISOString(),
      });
      deliveryProvider = delivery.provider;

      await recordSecurityAuditAsync({
        type: "CUSTOMER_REGISTERED",
        severity: "INFO",
        actor: targetActorId,
        userId: targetUserId,
        ip: params.ip,
        details: `Customer account registered in PENDING_VERIFICATION state for ${maskEmailForAudit(email)}.`,
      });
    } else {
      await recordSecurityAuditAsync({
        type: "CUSTOMER_REGISTERED",
        severity: "INFO",
        actor: "ANTI_ENUM_NOOP",
        ip: params.ip,
        details: `Duplicate registration attempt suppressed cleanly for ${maskEmailForAudit(email)}.`,
      });
    }

    await client.query("COMMIT");
    return {
      accepted: true,
      emailProvider: deliveryProvider,
      message:
        "If this email address is eligible for registration, verification instructions have been sent.",
    };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore rollback failure
    }
    if (err instanceof EmailDeliveryUnavailableError) throw err;
    wrapDbError(err);
  } finally {
    client.release();
  }
}

/**
 * Consumes a single-use EMAIL_VERIFY token and activates the customer account.
 */
export async function verifyCustomerEmailToken(params: {
  rawToken: string;
  ip: string;
}): Promise<{ verified: boolean; actorId: string }> {
  const tokenTrimmed = typeof params.rawToken === "string" ? params.rawToken.trim() : "";
  if (tokenTrimmed.length < 16) {
    throw new InvalidBuildingPayloadError("Invalid verification token.");
  }

  const tokenHash = hashOpaqueToken(tokenTrimmed);
  const pool = requirePgPool();
  const client = await pool.connect().catch((err) => wrapDbError(err));

  try {
    await client.query("BEGIN");

    const tokRes = await client.query<{
      id: string;
      user_id: string;
      expires_at: Date | string;
      consumed_at: Date | string | null;
      actor_id: string;
      user_status: CustomerAccountStatus;
    }>(
      `SELECT t.id, t.user_id, t.expires_at, t.consumed_at, u.actor_id, u.status AS user_status
       FROM account_recovery_tokens t
       INNER JOIN customer_users u ON u.id = t.user_id
       WHERE t.token_hash = $1 AND t.purpose = 'EMAIL_VERIFY'
       FOR UPDATE OF t, u`,
      [tokenHash]
    );

    if (tokRes.rows.length === 0) {
      throw new InvalidBuildingPayloadError("Verification token is invalid.");
    }

    const row = tokRes.rows[0];
    if (row.consumed_at !== null) {
      throw new ConflictDomainError("Verification token has already been used.", "TOKEN_ALREADY_CONSUMED");
    }
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      throw new GoneResourceError("Verification token has expired.", "TOKEN_EXPIRED");
    }
    if (row.user_status === "SUSPENDED" || row.user_status === "DEACTIVATED") {
      throw new ForbiddenTenantAccessError("Account cannot be verified in its current status.");
    }

    await client.query(
      `UPDATE account_recovery_tokens
       SET consumed_at = clock_timestamp()
       WHERE id = $1::uuid`,
      [row.id]
    );

    await client.query(
      `UPDATE customer_users
       SET status = 'ACTIVE',
           email_verified_at = COALESCE(email_verified_at, clock_timestamp()),
           updated_at = clock_timestamp()
       WHERE id = $1::uuid`,
      [row.user_id]
    );

    await client.query("COMMIT");

    await recordSecurityAuditAsync({
      type: "EMAIL_VERIFIED",
      severity: "INFO",
      actor: row.actor_id,
      userId: row.user_id,
      ip: params.ip,
      details: "Customer email verification completed; account activated.",
    });

    return { verified: true, actorId: row.actor_id };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore
    }
    wrapDbError(err);
  } finally {
    client.release();
  }
}

/**
 * Authenticates a DB-backed customer account, enforces lockout & ACTIVE status,
 * creates a persistent user_sessions row, and returns a signed session token.
 */
export async function authenticateCustomerAccount(params: {
  rawInput: unknown;
  ip: string;
  userAgent?: string | null;
}): Promise<{
  success: boolean;
  statusCode: number;
  code?: string;
  error?: string;
  remainingLockoutSec?: number;
  payload?: SessionPayload;
  token?: string;
}> {
  const parsed = CustomerLoginSchema.safeParse(params.rawInput);
  if (!parsed.success) {
    return {
      success: false,
      statusCode: 400,
      code: "VALIDATION_ERROR",
      error: "Valid email and password are required.",
    };
  }

  const email = normalizeEmail(parsed.data.email);
  const password = parsed.data.password;
  const pool = requirePgPool("Customer login requires live PostgreSQL persistence.");
  const client = await pool.connect().catch((err) => wrapDbError(err));

  try {
    await client.query("BEGIN");

    const userRes = await client.query<{
      id: string;
      actor_id: string;
      full_name: string;
      password_hash: string | null;
      status: CustomerAccountStatus;
      token_version: number;
      failed_login_attempts: number;
      locked_until: Date | string | null;
    }>(
      `SELECT id, actor_id, full_name, password_hash, status, token_version,
              failed_login_attempts, locked_until
       FROM customer_users
       WHERE LOWER(email) = LOWER($1)
       FOR UPDATE`,
      [email]
    );

    if (userRes.rows.length === 0) {
      // Constant-time dummy work to equalize timing against unknown emails
      verifyPasscode(password, DUMMY_SCRYPT_HASH);
      await client.query("COMMIT");
      await recordSecurityAuditAsync({
        type: "AUTH_FAILURE",
        severity: "WARN",
        actor: "UNKNOWN_CUSTOMER",
        ip: params.ip,
        details: `Customer authentication failed for ${maskEmailForAudit(email)}.`,
      });
      return {
        success: false,
        statusCode: 401,
        code: "INVALID_CREDENTIALS",
        error: "Invalid email or password.",
      };
    }

    const user = userRes.rows[0];
    const nowMs = Date.now();
    if (user.locked_until && new Date(user.locked_until).getTime() > nowMs) {
      const remainingLockoutSec = Math.ceil(
        (new Date(user.locked_until).getTime() - nowMs) / 1000
      );
      await client.query("COMMIT");
      await recordSecurityAuditAsync({
        type: "AUTH_LOCKOUT",
        severity: "WARN",
        actor: user.actor_id,
        userId: user.id,
        ip: params.ip,
        details: `Locked customer account rejected (${remainingLockoutSec}s remaining).`,
      });
      return {
        success: false,
        statusCode: 423,
        code: "LOCKED",
        error: `Account temporarily locked due to repeated failed logins. Retry in ${remainingLockoutSec}s.`,
        remainingLockoutSec,
      };
    }

    const validPassword = user.password_hash
      ? verifyPasscode(password, user.password_hash)
      : false;

    if (!validPassword) {
      const nextFails = user.failed_login_attempts + 1;
      const shouldLock = nextFails >= MAX_CUSTOMER_FAILED_LOGINS;
      await client.query(
        `UPDATE customer_users
         SET failed_login_attempts = $2,
             locked_until = $3,
             updated_at = clock_timestamp()
         WHERE id = $1::uuid`,
        [
          user.id,
          shouldLock ? 0 : nextFails,
          shouldLock ? new Date(nowMs + CUSTOMER_LOCKOUT_MS).toISOString() : null,
        ]
      );
      await client.query("COMMIT");
      await recordSecurityAuditAsync({
        type: shouldLock ? "AUTH_LOCKOUT" : "AUTH_FAILURE",
        severity: shouldLock ? "CRITICAL" : "WARN",
        actor: user.actor_id,
        userId: user.id,
        ip: params.ip,
        details: shouldLock
          ? `Customer account locked for 5m after ${MAX_CUSTOMER_FAILED_LOGINS} failed logins.`
          : "Customer password verification failed.",
      });
      return {
        success: false,
        statusCode: 401,
        code: "INVALID_CREDENTIALS",
        error: "Invalid email or password.",
      };
    }

    if (user.status !== "ACTIVE") {
      await client.query("COMMIT");
      await recordSecurityAuditAsync({
        type: "AUTH_FAILURE",
        severity: "WARN",
        actor: user.actor_id,
        userId: user.id,
        ip: params.ip,
        details: `Login rejected: account status is '${user.status}'.`,
      });
      return {
        success: false,
        statusCode: 403,
        code: "ACCOUNT_INACTIVE",
        error:
          user.status === "PENDING_VERIFICATION"
            ? "Email verification is required before signing in."
            : "Account is suspended or deactivated. Contact an administrator.",
      };
    }

    await client.query(
      `UPDATE customer_users
       SET failed_login_attempts = 0, locked_until = NULL, updated_at = clock_timestamp()
       WHERE id = $1::uuid`,
      [user.id]
    );

    const sessionId = crypto.randomUUID();
    const expiresAtMs = nowMs + SESSION_MAX_AGE_SECONDS * 1000;
    const ipHash = crypto.createHash("sha256").update(params.ip || "unknown").digest("hex").slice(0, 24);

    await client.query(
      `INSERT INTO user_sessions (
         id, user_id, actor_id, account_type, token_version, ip_hash, user_agent, expires_at
       ) VALUES ($1::uuid, $2::uuid, $3, 'CUSTOMER', $4, $5, $6, $7)`,
      [
        sessionId,
        user.id,
        user.actor_id,
        user.token_version,
        ipHash,
        userAgentTrim(params.userAgent),
        new Date(expiresAtMs).toISOString(),
      ]
    );

    const payload: SessionPayload = {
      callSign: user.actor_id,
      clearance: "customer",
      rank: 0,
      department: "Customer Organization Workspace",
      sessionId,
      issuedAt: nowMs,
      expiresAt: expiresAtMs,
      accountType: "CUSTOMER",
      userId: user.id,
      tokenVersion: user.token_version,
      displayName: user.full_name,
    };

    const token = createSessionToken(payload);
    await client.query("COMMIT");

    await recordSecurityAuditAsync({
      type: "AUTH_SUCCESS",
      severity: "INFO",
      actor: user.actor_id,
      userId: user.id,
      ip: params.ip,
      details: "Customer session authenticated and registered in user_sessions.",
    });

    return {
      success: true,
      statusCode: 200,
      payload,
      token,
    };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore
    }
    wrapDbError(err);
  } finally {
    client.release();
  }
}

export async function recordOperatorSessionCreated(params: {
  session: SessionPayload;
  ip: string;
  userAgent?: string | null;
}): Promise<void> {
  if (!UUID_REGEX.test(params.session.sessionId)) return;
  let pool: pg.Pool;
  try {
    pool = requirePgPool();
  } catch {
    return; // Operator sessions remain usable for offline-DB contract testing
  }
  try {
    const ipHash = crypto.createHash("sha256").update(params.ip || "unknown").digest("hex").slice(0, 24);
    await pool.query(
      `INSERT INTO user_sessions (
         id, user_id, actor_id, account_type, token_version, ip_hash, user_agent, expires_at
       ) VALUES ($1::uuid, NULL, $2, 'OPERATOR', 1, $3, $4, $5)
       ON CONFLICT (id) DO NOTHING`,
      [
        params.session.sessionId,
        params.session.callSign,
        ipHash,
        userAgentTrim(params.userAgent),
        new Date(params.session.expiresAt).toISOString(),
      ]
    );
  } catch {
    // Best-effort tracking when DB is offline
  }
}

export async function revokeSessionById(params: {
  sessionId: string;
  actorId: string;
  userId?: string;
  reason: string;
  ip: string;
}): Promise<void> {
  if (!UUID_REGEX.test(params.sessionId)) return;
  let pool: pg.Pool;
  try {
    pool = requirePgPool();
  } catch {
    return;
  }

  await pool.query(
    `UPDATE user_sessions
     SET revoked_at = COALESCE(revoked_at, clock_timestamp()),
         revoked_reason = COALESCE(revoked_reason, $2)
     WHERE id = $1::uuid`,
    [params.sessionId, params.reason]
  );

  await recordSecurityAuditAsync({
    type: "SESSION_REVOKED",
    severity: "INFO",
    actor: params.actorId,
    userId: params.userId ?? null,
    ip: params.ip,
    details: `Session revoked (${params.reason}).`,
  });
}

export async function revokeAllSessionsForSession(params: {
  session: SessionPayload;
  reason: string;
  ip: string;
}): Promise<{ revokedCount: number }> {
  const pool = requirePgPool();
  const client = await pool.connect().catch((err) => wrapDbError(err));
  try {
    await client.query("BEGIN");

    if (params.session.accountType === "CUSTOMER" && params.session.userId) {
      await client.query(
        `UPDATE customer_users
         SET token_version = token_version + 1, updated_at = clock_timestamp()
         WHERE id = $1::uuid`,
        [params.session.userId]
      );
    }

    const res = await client.query<{ id: string }>(
      `UPDATE user_sessions
       SET revoked_at = COALESCE(revoked_at, clock_timestamp()),
           revoked_reason = COALESCE(revoked_reason, $2)
       WHERE actor_id = $1 AND revoked_at IS NULL
       RETURNING id`,
      [params.session.callSign, params.reason]
    );

    await client.query("COMMIT");

    await recordSecurityAuditAsync({
      type: "SESSION_REVOKE_ALL",
      severity: "INFO",
      actor: params.session.callSign,
      userId: params.session.userId ?? null,
      ip: params.ip,
      details: `Revoked ${res.rowCount ?? 0} active sessions (${params.reason}).`,
    });

    return { revokedCount: res.rowCount ?? 0 };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore
    }
    wrapDbError(err);
  } finally {
    client.release();
  }
}

/**
 * Enumeration-safe password reset request: always succeeds with uniform message whether account exists or not.
 */
export async function requestCustomerPasswordReset(params: {
  rawInput: unknown;
  ip: string;
  requestOrigin?: string;
}): Promise<{ accepted: boolean; message: string }> {
  const parsed = RecoveryRequestSchema.safeParse(params.rawInput);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => ({
      field: i.path.join(".") || "email",
      message: i.message,
    }));
    throw new InvalidBuildingPayloadError(details[0]?.message || "Valid email required.", details);
  }

  const email = normalizeEmail(parsed.data.email);
  const pool = requirePgPool("PostgreSQL persistence offline; password recovery unavailable.");
  const baseUrl = resolveAppBaseUrl(params.requestOrigin);
  const client = await pool.connect().catch((err) => wrapDbError(err));

  try {
    await client.query("BEGIN");
    const userRes = await client.query<{
      id: string;
      actor_id: string;
      status: CustomerAccountStatus;
    }>(
      `SELECT id, actor_id, status
       FROM customer_users
       WHERE LOWER(email) = LOWER($1)
       FOR UPDATE`,
      [email]
    );

    if (userRes.rows.length > 0 && userRes.rows[0].status === "ACTIVE") {
      const user = userRes.rows[0];
      const { rawToken, tokenHash } = generateOpaqueToken();
      const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);

      await client.query(
        `UPDATE account_recovery_tokens
         SET consumed_at = clock_timestamp()
         WHERE user_id = $1::uuid AND purpose = 'PASSWORD_RESET' AND consumed_at IS NULL`,
        [user.id]
      );

      await client.query(
        `INSERT INTO account_recovery_tokens (user_id, purpose, token_hash, expires_at)
         VALUES ($1::uuid, 'PASSWORD_RESET', $2, $3)`,
        [user.id, tokenHash, expiresAt.toISOString()]
      );

      await sendSecurityEmail({
        to: email,
        purpose: "PASSWORD_RESET",
        subject: "JALNETRA Password Reset Request",
        actionUrl: `${baseUrl}/login?mode=recovery-confirm&token=${encodeURIComponent(rawToken)}`,
        expiresAtIso: expiresAt.toISOString(),
      });

      await recordSecurityAuditAsync({
        type: "PASSWORD_RESET_REQUESTED",
        severity: "INFO",
        actor: user.actor_id,
        userId: user.id,
        ip: params.ip,
        details: `Password recovery token issued for ${maskEmailForAudit(email)}.`,
      });
    } else {
      await recordSecurityAuditAsync({
        type: "PASSWORD_RESET_REQUESTED",
        severity: "INFO",
        actor: "ANTI_ENUM_NOOP",
        ip: params.ip,
        details: `Password recovery request handled uniformly for ${maskEmailForAudit(email)}.`,
      });
    }

    await client.query("COMMIT");
    return {
      accepted: true,
      message:
        "If an active account matches that email address, password recovery instructions have been dispatched.",
    };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore
    }
    if (err instanceof EmailDeliveryUnavailableError) throw err;
    wrapDbError(err);
  } finally {
    client.release();
  }
}

/**
 * Consumes a single-use PASSWORD_RESET token, updates password_hash, increments token_version,
 * and revokes all existing sessions atomically inside a transaction.
 */
export async function confirmCustomerPasswordReset(params: {
  rawInput: unknown;
  ip: string;
}): Promise<{ reset: boolean }> {
  const parsed = RecoveryConfirmSchema.safeParse(params.rawInput);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => ({
      field: i.path.join(".") || "body",
      message: i.message,
    }));
    throw new InvalidBuildingPayloadError(details[0]?.message || "Invalid password reset request.", details);
  }

  const pwCheck = validateCustomerPassword(parsed.data.newPassword);
  if (!pwCheck.valid) {
    throw new InvalidBuildingPayloadError(pwCheck.reason || "Weak password.", [
      { field: "newPassword", message: pwCheck.reason || "Weak password." },
    ]);
  }

  const tokenHash = hashOpaqueToken(parsed.data.token);
  const newHash = hashPasscodeScrypt(parsed.data.newPassword);
  const pool = requirePgPool();
  const client = await pool.connect().catch((err) => wrapDbError(err));

  try {
    await client.query("BEGIN");

    const tokRes = await client.query<{
      id: string;
      user_id: string;
      expires_at: Date | string;
      consumed_at: Date | string | null;
      actor_id: string;
      user_status: CustomerAccountStatus;
    }>(
      `SELECT t.id, t.user_id, t.expires_at, t.consumed_at, u.actor_id, u.status AS user_status
       FROM account_recovery_tokens t
       INNER JOIN customer_users u ON u.id = t.user_id
       WHERE t.token_hash = $1 AND t.purpose = 'PASSWORD_RESET'
       FOR UPDATE OF t, u`,
      [tokenHash]
    );

    if (tokRes.rows.length === 0) {
      throw new InvalidBuildingPayloadError("Password recovery token is invalid.");
    }
    const row = tokRes.rows[0];
    if (row.consumed_at !== null) {
      throw new ConflictDomainError("Recovery token has already been used.", "TOKEN_ALREADY_CONSUMED");
    }
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      throw new GoneResourceError("Recovery token has expired.", "TOKEN_EXPIRED");
    }
    if (row.user_status !== "ACTIVE") {
      throw new ForbiddenTenantAccessError("Account is not active.");
    }

    await client.query(
      `UPDATE account_recovery_tokens SET consumed_at = clock_timestamp() WHERE id = $1::uuid`,
      [row.id]
    );

    await client.query(
      `UPDATE customer_users
       SET password_hash = $2,
           token_version = token_version + 1,
           failed_login_attempts = 0,
           locked_until = NULL,
           updated_at = clock_timestamp()
       WHERE id = $1::uuid`,
      [row.user_id, newHash]
    );

    await client.query(
      `UPDATE user_sessions
       SET revoked_at = COALESCE(revoked_at, clock_timestamp()),
           revoked_reason = COALESCE(revoked_reason, 'PASSWORD_RESET')
       WHERE user_id = $1::uuid AND revoked_at IS NULL`,
      [row.user_id]
    );

    await client.query("COMMIT");

    await recordSecurityAuditAsync({
      type: "PASSWORD_RESET_COMPLETED",
      severity: "INFO",
      actor: row.actor_id,
      userId: row.user_id,
      ip: params.ip,
      details: "Password updated via single-use token; token_version incremented and prior sessions revoked.",
    });

    return { reset: true };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore
    }
    wrapDbError(err);
  } finally {
    client.release();
  }
}

/**
 * Transitions a customer account status (SUSPENDED, DEACTIVATED, ACTIVE) and revokes sessions when deactivated/suspended.
 */
export async function updateCustomerAccountStatus(params: {
  targetUserId: string;
  nextStatus: "ACTIVE" | "SUSPENDED" | "DEACTIVATED";
  actorId: string;
  ip: string;
  reason?: string;
}): Promise<CustomerUserRecord> {
  if (!UUID_REGEX.test(params.targetUserId)) {
    throw new InvalidBuildingPayloadError("Invalid user ID.");
  }

  const pool = requirePgPool();
  const client = await pool.connect().catch((err) => wrapDbError(err));

  try {
    await client.query("BEGIN");

    const cur = await client.query<{
      id: string;
      email: string;
      actor_id: string;
      full_name: string;
      status: CustomerAccountStatus;
      token_version: number;
      email_verified_at: Date | string | null;
      created_at: Date | string;
      updated_at: Date | string;
    }>(
      `SELECT id, email, actor_id, full_name, status, token_version, email_verified_at, created_at, updated_at
       FROM customer_users
       WHERE id = $1::uuid
       FOR UPDATE`,
      [params.targetUserId]
    );

    if (cur.rows.length === 0) {
      throw new EntityNotFoundError("Customer user not found.");
    }

    const revoking = params.nextStatus === "SUSPENDED" || params.nextStatus === "DEACTIVATED";
    const upd = await client.query<{
      id: string;
      email: string;
      actor_id: string;
      full_name: string;
      status: CustomerAccountStatus;
      token_version: number;
      email_verified_at: Date | string | null;
      created_at: Date | string;
      updated_at: Date | string;
    }>(
      `UPDATE customer_users
       SET status = $2,
           token_version = CASE WHEN $3 THEN token_version + 1 ELSE token_version END,
           deactivated_at = CASE WHEN $2 = 'DEACTIVATED' THEN COALESCE(deactivated_at, clock_timestamp()) ELSE deactivated_at END,
           updated_at = clock_timestamp()
       WHERE id = $1::uuid
       RETURNING id, email, actor_id, full_name, status, token_version, email_verified_at, created_at, updated_at`,
      [params.targetUserId, params.nextStatus, revoking]
    );

    if (revoking) {
      await client.query(
        `UPDATE user_sessions
         SET revoked_at = COALESCE(revoked_at, clock_timestamp()),
             revoked_reason = COALESCE(revoked_reason, $2)
         WHERE user_id = $1::uuid AND revoked_at IS NULL`,
        [params.targetUserId, `ACCOUNT_${params.nextStatus}`]
      );
    }

    await client.query("COMMIT");

    const row = upd.rows[0];
    await recordSecurityAuditAsync({
      type:
        params.nextStatus === "SUSPENDED"
          ? "ACCOUNT_SUSPENDED"
          : params.nextStatus === "DEACTIVATED"
          ? "ACCOUNT_DEACTIVATED"
          : "ACCOUNT_REACTIVATED",
      severity: revoking ? "WARN" : "INFO",
      actor: params.actorId,
      userId: row.id,
      ip: params.ip,
      details: `Customer account '${row.actor_id}' status changed to '${params.nextStatus}'${
        params.reason ? `: ${params.reason}` : ""
      }`,
    });

    return {
      id: row.id,
      email: row.email,
      actorId: row.actor_id,
      fullName: row.full_name,
      status: row.status,
      tokenVersion: Number(row.token_version),
      emailVerifiedAt: row.email_verified_at
        ? new Date(row.email_verified_at).toISOString()
        : null,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore
    }
    wrapDbError(err);
  } finally {
    client.release();
  }
}

export async function selfDeactivateCustomerAccount(params: {
  userId: string;
  actorId: string;
  currentPassword: string;
  ip: string;
}): Promise<CustomerUserRecord> {
  if (!params.currentPassword) {
    throw new UnauthorizedAuthError("Current password is required to deactivate account.");
  }
  const pool = requirePgPool();
  const res = await pool.query<{ password_hash: string | null }>(
    `SELECT password_hash FROM customer_users WHERE id = $1::uuid`,
    [params.userId]
  );
  if (res.rows.length === 0) {
    throw new EntityNotFoundError("Account not found.");
  }
  if (!res.rows[0].password_hash || !verifyPasscode(params.currentPassword, res.rows[0].password_hash)) {
    throw new UnauthorizedAuthError("Password verification failed.");
  }

  return updateCustomerAccountStatus({
    targetUserId: params.userId,
    nextStatus: "DEACTIVATED",
    actorId: params.actorId,
    ip: params.ip,
    reason: "Self-requested account deactivation",
  });
}

async function resolveOrgAndMemberships(
  actorId: string,
  orgIdOrKey: string
): Promise<{ orgId: string; orgName: string; actorRole: OrganizationRole }> {
  const pool = requirePgPool();
  const orgRes = UUID_REGEX.test(orgIdOrKey)
    ? await pool.query<{ id: string; name: string }>(
        `SELECT id, name FROM organizations WHERE id = $1::uuid OR org_key = $2 LIMIT 1`,
        [orgIdOrKey, orgIdOrKey]
      )
    : await pool.query<{ id: string; name: string }>(
        `SELECT id, name FROM organizations WHERE org_key = $1 LIMIT 1`,
        [orgIdOrKey]
      );

  if (orgRes.rows.length === 0) {
    throw new EntityNotFoundError(`Organization '${orgIdOrKey}' was not found.`);
  }
  const org = orgRes.rows[0];

  const mRes = await pool.query<{
    id: string;
    organization_id: string;
    actor_id: string;
    role: string;
    status: string;
  }>(
    `SELECT id, organization_id, actor_id, role, status
     FROM organization_memberships
     WHERE organization_id = $1::uuid AND actor_id = $2 AND status = 'ACTIVE'`,
    [org.id, actorId]
  );

  const memberships: OrganizationMembershipRecord[] = mRes.rows.map((r) => ({
    id: r.id,
    organizationId: r.organization_id,
    actorId: r.actor_id,
    role: r.role as OrganizationRole,
    status: r.status as "ACTIVE" | "SUSPENDED" | "REVOKED",
  }));

  const check = authorizeOrgAction({
    actorId,
    organizationId: org.id,
    memberships,
    minimumRole: "FACILITY_MANAGER",
  });
  if (!check.allowed || !check.role) {
    throw new ForbiddenTenantAccessError(check.reason || "Insufficient organization permission.");
  }

  return { orgId: org.id, orgName: org.name, actorRole: check.role };
}

/**
 * Creates an organization invitation (72h TTL) enforcing role anti-escalation:
 * OWNER_ADMIN may invite any role; FACILITY_MANAGER is capped at MAINTENANCE_OPERATOR | VIEWER.
 */
export async function createOrganizationInvitationAuthorized(params: {
  actorId: string;
  orgIdOrKey: string;
  rawInput: unknown;
  ip: string;
  requestOrigin?: string;
}): Promise<OrganizationInvitationRecord> {
  const parsed = InvitationCreateSchema.safeParse(params.rawInput);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => ({
      field: i.path.join(".") || "body",
      message: i.message,
    }));
    throw new InvalidBuildingPayloadError(details[0]?.message || "Invalid invitation payload.", details);
  }

  const { orgId, orgName, actorRole } = await resolveOrgAndMemberships(
    params.actorId,
    params.orgIdOrKey
  );

  const invitedRole = parsed.data.role as OrganizationRole;
  // Prevent privilege escalation: FACILITY_MANAGER cannot invite FACILITY_MANAGER or OWNER_ADMIN
  if (
    actorRole !== "OWNER_ADMIN" &&
    hasOrganizationRole(invitedRole, "FACILITY_MANAGER")
  ) {
    throw new ForbiddenTenantAccessError(
      `Role '${actorRole}' can only invite MAINTENANCE_OPERATOR or VIEWER roles.`
    );
  }

  const invitedEmail = normalizeEmail(parsed.data.invitedEmail);
  const pool = requirePgPool();
  const baseUrl = resolveAppBaseUrl(params.requestOrigin);
  const client = await pool.connect().catch((err) => wrapDbError(err));

  try {
    await client.query("BEGIN");

    // Check if invited email already has active membership in this organization
    const activeMemberCheck = await client.query<{ id: string }>(
      `SELECT m.id
       FROM organization_memberships m
       INNER JOIN customer_users u ON u.id = m.user_id
       WHERE m.organization_id = $1::uuid AND LOWER(u.email) = LOWER($2) AND m.status = 'ACTIVE'`,
      [orgId, invitedEmail]
    );
    if (activeMemberCheck.rows.length > 0) {
      throw new ConflictDomainError(
        "This user already holds an active membership in the organization.",
        "ALREADY_ORGANIZATION_MEMBER"
      );
    }

    const { rawToken, tokenHash } = generateOpaqueToken();
    const expiresAt = new Date(Date.now() + ORG_INVITE_TTL_MS);

    const ins = await client.query<{
      id: string;
      organization_id: string;
      invited_email: string;
      role: string;
      invited_by_actor_id: string;
      status: string;
      expires_at: Date | string;
      created_at: Date | string;
    }>(
      `INSERT INTO organization_invitations (
         organization_id, invited_email, role, token_hash, invited_by_actor_id, status, expires_at
       ) VALUES ($1::uuid, $2, $3, $4, $5, 'PENDING', $6)
       RETURNING id, organization_id, invited_email, role, invited_by_actor_id, status, expires_at, created_at`,
      [orgId, invitedEmail, invitedRole, tokenHash, params.actorId, expiresAt.toISOString()]
    );

    await sendSecurityEmail({
      to: invitedEmail,
      purpose: "ORG_INVITE",
      subject: `Invitation to join ${orgName} on JALNETRA`,
      actionUrl: `${baseUrl}/login?mode=accept-invite&token=${encodeURIComponent(rawToken)}`,
      expiresAtIso: expiresAt.toISOString(),
      organizationName: orgName,
      role: invitedRole,
    });

    await client.query("COMMIT");

    const r = ins.rows[0];
    await recordSecurityAuditAsync({
      type: "ORG_INVITATION_CREATED",
      severity: "INFO",
      actor: params.actorId,
      organizationId: orgId,
      ip: params.ip,
      details: `Issued organization invitation for ${maskEmailForAudit(invitedEmail)} with role '${invitedRole}'.`,
    });

    return {
      id: r.id,
      organizationId: r.organization_id,
      invitedEmailMasked: maskEmailForAudit(r.invited_email),
      role: r.role as OrganizationRole,
      invitedByActorId: r.invited_by_actor_id,
      status: r.status as OrganizationInvitationRecord["status"],
      expiresAt: new Date(r.expires_at).toISOString(),
      createdAt: new Date(r.created_at).toISOString(),
    };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore
    }
    if (err instanceof EmailDeliveryUnavailableError) throw err;
    wrapDbError(err);
  } finally {
    client.release();
  }
}

export async function listOrganizationInvitationsAuthorized(
  actorId: string,
  orgIdOrKey: string
): Promise<OrganizationInvitationRecord[]> {
  const { orgId } = await resolveOrgAndMemberships(actorId, orgIdOrKey);
  const pool = requirePgPool();
  const res = await pool.query<{
    id: string;
    organization_id: string;
    invited_email: string;
    role: string;
    invited_by_actor_id: string;
    status: string;
    expires_at: Date | string;
    created_at: Date | string;
    accepted_at: Date | string | null;
    revoked_at: Date | string | null;
  }>(
    `SELECT id, organization_id, invited_email, role, invited_by_actor_id, status,
            expires_at, created_at, accepted_at, revoked_at
     FROM organization_invitations
     WHERE organization_id = $1::uuid
     ORDER BY created_at DESC`,
    [orgId]
  );

  return res.rows.map((r) => ({
    id: r.id,
    organizationId: r.organization_id,
    invitedEmailMasked: maskEmailForAudit(r.invited_email),
    role: r.role as OrganizationRole,
    invitedByActorId: r.invited_by_actor_id,
    status:
      r.status === "PENDING" && new Date(r.expires_at).getTime() <= Date.now()
        ? "EXPIRED"
        : (r.status as OrganizationInvitationRecord["status"]),
    expiresAt: new Date(r.expires_at).toISOString(),
    createdAt: new Date(r.created_at).toISOString(),
    acceptedAt: r.accepted_at ? new Date(r.accepted_at).toISOString() : null,
    revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null,
  }));
}

export async function revokeOrganizationInvitationAuthorized(params: {
  actorId: string;
  orgIdOrKey: string;
  invitationId: string;
  ip: string;
}): Promise<{ revoked: boolean }> {
  if (!UUID_REGEX.test(params.invitationId)) {
    throw new InvalidBuildingPayloadError("Invalid invitation ID.");
  }
  const { orgId } = await resolveOrgAndMemberships(params.actorId, params.orgIdOrKey);
  const pool = requirePgPool();
  const res = await pool.query<{ id: string }>(
    `UPDATE organization_invitations
     SET status = 'REVOKED', revoked_at = clock_timestamp()
     WHERE id = $1::uuid AND organization_id = $2::uuid AND status = 'PENDING'
     RETURNING id`,
    [params.invitationId, orgId]
  );
  if (res.rowCount === 0) {
    throw new EntityNotFoundError("Pending invitation not found.");
  }
  await recordSecurityAuditAsync({
    type: "ORG_INVITATION_REVOKED",
    severity: "INFO",
    actor: params.actorId,
    organizationId: orgId,
    ip: params.ip,
    details: `Revoked pending invitation '${params.invitationId}'.`,
  });
  return { revoked: true };
}

/**
 * Accepts an organization invitation atomically inside a locked transaction.
 * Concurrent attempts with the same token result in strictly 1 success and 1 Conflict (409).
 */
export async function acceptOrganizationInvitationAuthorized(params: {
  userId: string;
  actorId: string;
  rawToken: string;
  ip: string;
}): Promise<{ organizationId: string; role: OrganizationRole }> {
  const tokenTrimmed = typeof params.rawToken === "string" ? params.rawToken.trim() : "";
  if (tokenTrimmed.length < 16) {
    throw new InvalidBuildingPayloadError("Invalid invitation token.");
  }
  if (!UUID_REGEX.test(params.userId)) {
    throw new ForbiddenTenantAccessError("Only verified customer accounts can accept invitations.");
  }

  const tokenHash = hashOpaqueToken(tokenTrimmed);
  const pool = requirePgPool();
  const client = await pool.connect().catch((err) => wrapDbError(err));

  try {
    await client.query("BEGIN");

    const userRes = await client.query<{
      id: string;
      email: string;
      actor_id: string;
      status: CustomerAccountStatus;
    }>(
      `SELECT id, email, actor_id, status
       FROM customer_users
       WHERE id = $1::uuid
       FOR UPDATE`,
      [params.userId]
    );

    if (userRes.rows.length === 0 || userRes.rows[0].status !== "ACTIVE") {
      throw new ForbiddenTenantAccessError("Active verified customer account required.");
    }
    const customer = userRes.rows[0];

    const invRes = await client.query<{
      id: string;
      organization_id: string;
      invited_email: string;
      role: string;
      status: string;
      expires_at: Date | string;
    }>(
      `SELECT id, organization_id, invited_email, role, status, expires_at
       FROM organization_invitations
       WHERE token_hash = $1
       FOR UPDATE`,
      [tokenHash]
    );

    if (invRes.rows.length === 0) {
      throw new EntityNotFoundError("Invitation token was not found.");
    }

    const inv = invRes.rows[0];
    if (inv.status !== "PENDING") {
      throw new ConflictDomainError(
        `Invitation has already been ${inv.status.toLowerCase()}.`,
        "INVITATION_ALREADY_CONSUMED"
      );
    }

    if (new Date(inv.expires_at).getTime() <= Date.now()) {
      await client.query(
        `UPDATE organization_invitations SET status = 'EXPIRED' WHERE id = $1::uuid`,
        [inv.id]
      );
      await client.query("COMMIT");
      throw new GoneResourceError("Invitation has expired.", "INVITATION_EXPIRED");
    }

    if (normalizeEmail(inv.invited_email) !== normalizeEmail(customer.email)) {
      throw new ForbiddenTenantAccessError(
        "Authenticated account email does not match invitation recipient."
      );
    }

    await client.query(
      `UPDATE organization_invitations
       SET status = 'ACCEPTED',
           accepted_by_user_id = $2::uuid,
           accepted_at = clock_timestamp()
       WHERE id = $1::uuid`,
      [inv.id, customer.id]
    );

    await client.query(
      `INSERT INTO organization_memberships (
         organization_id, actor_id, user_id, role, status, updated_at, updated_by_actor_id
       ) VALUES ($1::uuid, $2, $3::uuid, $4, 'ACTIVE', clock_timestamp(), $2)
       ON CONFLICT (organization_id, actor_id)
       DO UPDATE SET
         user_id = EXCLUDED.user_id,
         role = EXCLUDED.role,
         status = 'ACTIVE',
         updated_at = clock_timestamp(),
         updated_by_actor_id = EXCLUDED.updated_by_actor_id`,
      [inv.organization_id, customer.actor_id, customer.id, inv.role]
    );

    await client.query("COMMIT");

    await recordSecurityAuditAsync({
      type: "ORG_INVITATION_ACCEPTED",
      severity: "INFO",
      actor: customer.actor_id,
      userId: customer.id,
      organizationId: inv.organization_id,
      ip: params.ip,
      details: `Accepted organization invitation for role '${inv.role}'.`,
    });

    return {
      organizationId: inv.organization_id,
      role: inv.role as OrganizationRole,
    };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore
    }
    wrapDbError(err);
  } finally {
    client.release();
  }
}

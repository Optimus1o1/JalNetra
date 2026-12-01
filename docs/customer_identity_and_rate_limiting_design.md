# JALNETRA — Customer Identity & Distributed Rate-Limiting Architecture Design

**Status:** Implemented & Staging-Verified in Milestone D (Production Email/Cloud DB Env Config Required at Deploy Time)  
**Scope:** Multi-tenant PostgreSQL-backed customer accounts (`customer_users`), hybrid revocable `user_sessions`, organization invitations/membership governance, strict separation from provisioned municipal operators (`JALNETRA_OPERATOR_CREDENTIALS_JSON`), CIDR-trusted client IP extraction, and crash-safe WAL-logged PostgreSQL distributed rate limiting (`rate_limit_buckets`).  
**Verification Reference:** See [Milestone D Implementation Report](./milestone_d_identity_implementation_report.md) for staging verification evidence (310/310 tests + 2/2 Playwright E2E).

---

## 1. Current State & Gaps (Verified Baseline)

| Capability | Current Implementation | Production Gap |
|---|---|---|
| **Identity Store** | Server-env JSON (`JALNETRA_OPERATOR_CREDENTIALS_JSON` parsed in `lib/security/auth.ts`) with salted `scrypt` / SHA-256 verification and timing-safe checks | No database-backed user table (`users` / `user_identities`), no signup/invitation flow, no self-service password rotation |
| **Session Management** | Stateless HMAC-SHA256 signed cookies (`jalnetra_session`, validated against `JALNETRA_SESSION_SECRET` ≥ 32 chars) | Stateless tokens cannot be individually revoked prior to expiration without a server-side session/revocation store |
| **Organization Membership & RBAC** | `organizations` & `organization_memberships` tables in PostgreSQL (`OWNER_ADMIN`, `FACILITY_MANAGER`, `MAINTENANCE_OPERATOR`, `VIEWER`) keyed by `actor_id` (`callSign`) | Membership references string `actor_id` rather than a foreign-key `user_id` with email/IdP verification |
| **Rate Limiting** | In-memory sliding-window `Map` (`lib/security/rateLimit.ts`) enforced in `proxy.ts` (`120/min` general, `12/min` login, `40/min` compute) | State lives inside a single Node.js worker memory space; multiple replicas or serverless instances do not share counters |

---

## 2. Proposed Stack-Aligned Customer Identity Architecture

All design choices preserve JALNETRA's existing stack (**Next.js App Router + TypeScript + Node.js Route Handlers + Prisma + PostgreSQL/PostGIS**).

### 2.1 Relational Schema Additions (PostgreSQL / Prisma)

1. **`customer_users`**
   - `id` (`UUID` PK)
   - `email` (`TEXT` unique, lowercased & normalized)
   - `call_sign` (`TEXT` unique optional display/audit handle for backward compatibility)
   - `full_name` (`TEXT`)
   - `password_hash` (`TEXT` nullable when IdP-only; salted `scrypt` / `argon2id` parameter-encoded string)
   - `email_verified_at` (`TIMESTAMPTZ` nullable)
   - `status` (`ENUM`: `PENDING_VERIFICATION`, `ACTIVE`, `SUSPENDED`, `DEACTIVATED`)
   - `mfa_enforced` (`BOOLEAN`, default `false`)
   - `token_version` (`INT`, default `1` — incremented on password reset or global sign-out)
   - `created_at`, `updated_at`, `last_login_at`

2. **`external_identities`** (for OIDC / Enterprise SSO without replacing local schema)
   - `id` (`UUID` PK)
   - `user_id` (`UUID` FK -> `customer_users.id` ON DELETE CASCADE)
   - `provider` (`TEXT` — e.g. `"oidc_google"`, `"oidc_microsoft"`, `"municipal_sso"`)
   - `provider_subject` (`TEXT` — immutable OIDC `sub` claim)
   - Unique index on `(provider, provider_subject)`

3. **`organization_invitations`**
   - `id` (`UUID` PK)
   - `organization_id` (`UUID` FK -> `organizations.id` ON DELETE CASCADE)
   - `invited_email` (`TEXT`)
   - `role` (`OrganizationRole`: `OWNER_ADMIN | FACILITY_MANAGER | MAINTENANCE_OPERATOR | VIEWER`)
   - `token_hash` (`TEXT` unique — SHA-256 of one-time invitation token; raw token is never stored)
   - `invited_by_user_id` (`UUID` FK -> `customer_users.id`)
   - `expires_at` (`TIMESTAMPTZ` — e.g., 72h TTL)
   - `accepted_at` (`TIMESTAMPTZ` nullable)
   - `revoked_at` (`TIMESTAMPTZ` nullable)

4. **`user_sessions`** (Hybrid Revocable Session Registry)
   - `id` (`UUID` PK — embedded as `jti` in HMAC cookie / token)
   - `user_id` (`UUID` FK -> `customer_users.id` ON DELETE CASCADE)
   - `token_version` (`INT`)
   - `ip_hash` (`TEXT`), `user_agent` (`TEXT`)
   - `expires_at` (`TIMESTAMPTZ`), `revoked_at` (`TIMESTAMPTZ` nullable), `last_seen_at` (`TIMESTAMPTZ`)

5. **`account_recovery_tokens`**
   - `id` (`UUID` PK)
   - `user_id` (`UUID` FK -> `customer_users.id` ON DELETE CASCADE)
   - `purpose` (`ENUM`: `EMAIL_VERIFY`, `PASSWORD_RESET`)
   - `token_hash` (`TEXT` unique — SHA-256 of high-entropy 256-bit random token)
   - `expires_at` (`TIMESTAMPTZ` — short TTL, e.g., 30 minutes for password reset)
   - `consumed_at` (`TIMESTAMPTZ` nullable)

6. **`organization_memberships` Evolution**
   - Add nullable `user_id` (`UUID` FK -> `customer_users.id`) alongside legacy `actor_id` during migration so existing municipal/pilot operator sessions and seeded memberships remain compatible while transitioning cleanly to `user_id`-backed uniqueness `(organization_id, user_id)`.

---

## 3. Identity Lifecycle Workflows

### 3.1 Account Provisioning & Organization Onboarding
- **Controlled Signup / Admin Provisioning:** New customer accounts enter `PENDING_VERIFICATION` until email ownership is proven via `EMAIL_VERIFY` token (preventing account enumeration by returning uniform `202 Accepted` messages).
- **Initial Society Creation:** Creating an `Organization` remains an atomic database transaction creating the organization row and inserting the creator's `OWNER_ADMIN` row in `organization_memberships`.
- **Municipal Privilege Boundary:** Customer accounts belong strictly to tenant organizations (`VIEWER`..`OWNER_ADMIN`) and never inherit municipal infrastructure privileges (`lvl2`/`lvl3` telemetry seeding, global alert triage) unless explicitly mapped to an authorized operator profile.

### 3.2 Organization Invitations & Membership Lifecycle
- Only `OWNER_ADMIN` (for all roles) or delegated `FACILITY_MANAGER` (strictly capped at `MAINTENANCE_OPERATOR` / `VIEWER`, never escalating to `OWNER_ADMIN`) can create `organization_invitations`.
- Invitation links embed a high-entropy one-time token; acceptance validates `invited_email === verifiedUser.email` (or requires authenticated acceptance under that verified account), marks `accepted_at` atomically inside `prisma.$transaction`, and upserts `organization_memberships`.
- **Last-Owner Protection:** Removing or demoting the final remaining `OWNER_ADMIN` in an organization is rejected with HTTP `409 Conflict` to prevent orphaned societies.

### 3.3 Password & External IdP (OIDC) Integration
- Local passwords require minimum length ≥ 12, breached-password rejection checks, and salted `argon2id` / `scrypt` hashing.
- OIDC Authorization Code Flow with PKCE validates signed ID tokens (`iss`, `aud`, `nonce`, `exp`, `email_verified === true`) via standard Next.js route handlers (`/api/v1/auth/oidc/[provider]/callback`) without requiring third-party proprietary lock-in.

### 3.4 Session Revocation & Account Recovery
- **Immediate Revocation:** Cookie remains `HttpOnly; SameSite=Lax; Secure`, signed by `JALNETRA_SESSION_SECRET`, and includes `jti` + `tokenVersion`. Critical mutations and `/api/v1/auth/logout` revoke the `user_sessions` row; password reset increments `customer_users.token_version`, invalidating all active sessions cluster-wide.
- **Recovery Safety:** Password reset tokens are single-use (`consumed_at IS NULL AND expires_at > NOW()`), throttled per IP and per normalized email, and never leak account existence.

### 3.5 Security Audit Logging
- Preserve and extend `security_audit_logs` (PostgreSQL append-only table plus structured JSON logs) capturing: `LOGIN_SUCCESS`, `LOGIN_FAILED`, `ACCOUNT_LOCKED`, `INVITATION_CREATED`, `INVITATION_ACCEPTED`, `ROLE_CHANGED`, `MEMBER_REMOVED`, `SESSION_REVOKED`, `PASSWORD_RESET_COMPLETED`, `CROSS_TENANT_ACCESS_DENIED`, with `actorUserId`, `organizationId`, `ipHash`, and `requestId`.

---

## 4. Distributed Multi-Instance Rate-Limiting Architecture

### 4.1 Why In-Memory Fails Across Replicas
In `lib/security/rateLimit.ts`, `rateLimitStore` is a process-local `Map`. Behind a load balancer with $N$ Next.js replicas, an attacker gains $N\times$ effective quota, and autoscaling or pod restarts erase active login lockouts.

### 4.2 Tiered Enforcement Strategy (Stack-Aligned)

1. **Primary Shared Store Option A — Managed Redis / Upstash Lua Sliding-Window Counter (Recommended for Multi-Region / High QPS):**
   - Atomic Lua script using `ZREMRANGEBYSCORE` + `ZCARD` + `ZADD` + `PEXPIRE` (or fixed-window `INCR` + `PEXPIRE` token bucket) keyed by `rl:{tier}:{principal}` in <2 ms.
   - Because Next.js `proxy.ts` runs per request on the Node/Edge boundary, Redis HTTP/TCP pooling avoids hitting PostgreSQL connection limits under DDoS spikes.

2. **Zero-New-Infra Implemented Design — Standard WAL-Logged PostgreSQL `rate_limit_buckets` Table (Milestone D):**
   - Per project infrastructure discipline ("no Redis without measuring a real bottleneck"), distributed throttling uses a standard **WAL-logged** (crash-safe and replicated; **never `UNLOGGED`**) PostgreSQL table `rate_limit_buckets(bucket_key TEXT, tier TEXT, window_ms BIGINT, window_start TIMESTAMPTZ, hit_count INTEGER, expires_at TIMESTAMPTZ, updated_at TIMESTAMPTZ)` with composite primary key `(bucket_key, tier)`.
   - Single-statement atomic upsert (`INSERT ... ON CONFLICT DO UPDATE ... RETURNING`) provides cross-replica consistency across Next.js instances (`proxy.ts` + route-level identity guards) with HMAC-SHA256 hashed bucket keys and bounded expired-row pruning (`LIMIT 500`).

### 4.3 Route Tiers & Keying Dimensions
Rate limits should combine **IP** (network-level protection) AND **Account / Organization Key** (authenticated fairness):
- `auth_login`: IP + normalized `callSign/email` (e.g., `10 attempts / 15 min` per account + `20 / min` per IP) with exponential backoff + audit alert.
- `auth_recovery`: Email + IP (`3 / hour` per email).
- `write_mutations` (`POST/PATCH` on `/water-ledger`, `/work-orders`, `/buildings`, `/organizations`): Authenticated `userId` / `orgId` (`60 / min` per user, `300 / min` per org).
- `compute_scenarios` (`/scenarios`, `/storage-analysis`, `/simulation`): `40 / min` per user/org.
- `telemetry_ingest` (`/sensors/observations`): Keyed by `sensorId` / station API key (`120 / min` per device).

### 4.4 Failure Mode & Circuit Breaker Policy
- **Fail-Closed (`503` / `429`)** on authentication, password reset, and invitation acceptance endpoints if the distributed limiter backend is unreachable (preventing credential stuffing during store degradation).
- **Bounded In-Memory Degraded Fallback** on non-auth read/telemetry endpoints with immediate structured error telemetry (`RATE_LIMIT_BACKEND_DEGRADED`) so temporary cache blips do not black out operational dashboards while keeping brute-force gates fail-closed.
- Never honor client-supplied bypass headers (`x-test-*`); preserve server-only `JALNETRA_TEST_RATE_LIMIT_BYPASS` gating strictly outside production (`NODE_ENV !== "production"`).

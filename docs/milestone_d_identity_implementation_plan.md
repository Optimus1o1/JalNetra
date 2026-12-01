# JALNETRA — Milestone D Revised Architecture & Implementation Plan
# Customer Identity, Organization Membership & Distributed Rate Limiting

**Date:** 2026-12-01 (Revision 2 — Incorporating Review Amendments)  
**Baseline Verdict:** `READY FOR EXTENDED STAGING VALIDATION` (Milestone C)  
**Mode:** Planning & Architecture Revision Only (No source code or migrations modified until approved)

---

## 1. Summary of Architectural Review & Amendments

| Component | Review Decision | Milestone D Implementation Binding |
|---|---|---|
| PostgreSQL-backed customer identity (`customer_users`) | **APPROVED** | Extend existing PostgreSQL/Prisma architecture; zero external SaaS IdP |
| Separate municipal operators & customer identities | **APPROVED** | Strictly isolate `OPERATOR` (`JALNETRA_OPERATOR_CREDENTIALS_JSON`, `lvl1`–`lvl3`) from `CUSTOMER` (`usr:<uuid>`, `rank = 0`) |
| DB-backed sessions & revocation (`user_sessions`) | **APPROVED** | Server-side session tracking + `token_version` + secret-rotation grace window |
| Organization invitation & membership lifecycle | **APPROVED** | Additive migration preserving existing memberships; transactional last-`OWNER_ADMIN` guard |
| PostgreSQL distributed rate limiting | **APPROVED WITH AMENDMENT** | **Logged** WAL-safe table (`rate_limit_buckets`), atomic UPSERT, HMAC-hashed keys, no Redis |
| `UNLOGGED` rate-limit table | **REJECTED** | Replaced with standard **crash-safe WAL-logged PostgreSQL table** |
| Route-by-route auth conversion | **REQUIRES ROUTE-BY-ROUTE REVIEW** | Complete 58-route inventory with distinct customer, operator, internal, auth, and public boundaries |

---

## 2. Architecture Decisions & Rationale

### 2.1 Customer Identity vs. External Identity Provider (IdP)
- **Decision:** Extend JALNETRA's existing PostgreSQL/Prisma authentication architecture rather than integrating Clerk, Auth0, Cognito, or Supabase Auth.
- **Rationale:**
  - Keeps deployment topology self-contained (Next.js 16 Node.js runtime + PostgreSQL 15/PostGIS 3.4.3) and reproducible in isolated Docker staging and Playwright E2E without third-party SaaS credentials or webhooks.
  - Allows `customer_users`, `user_sessions`, `organization_invitations`, `organization_memberships`, and `security_audit_logs` to commit inside single-database ACID transactions (`prisma.$transaction`).
  - Avoids split-brain authorization between external JWT org claims and authoritative PostgreSQL tenant tables.
  - Preserves an explicit clean boundary (`password_hash` nullable + future optional `external_identities`) if enterprise OIDC/municipal SSO is introduced post-launch.

### 2.2 Municipal Operator vs. Customer Account Separation
- **Decision:** Keep municipal command/hydrologist operators (`JALNETRA_OPERATOR_CREDENTIALS_JSON`, clearances `lvl1`–`lvl3`) strictly separated from `customer_users`.
- **Rationale:**
  - Customer accounts are created with canonical immutable `actor_id = 'usr:' || id::text`, `accountType = "CUSTOMER"`, `clearance = "customer"`, and `rank = 0`.
  - Municipal operator accounts issue `accountType = "OPERATOR"`, `clearance = "lvl1" | "lvl2" | "lvl3"`, and `rank = 1..3`.
  - A `CUSTOMER` session can **never** satisfy `hasRequiredClearance(session, "lvl1" | "lvl2" | "lvl3")` and **never** collide with municipal `callSign`s (`KMC-HYD-40892`, `CMD-KMC-001`) or legacy `actor_id` strings.
  - `authenticateTenantSession(request)` and `authenticateMunicipalOperator(request, minClearance)` are distinct entry points in `lib/security/orgAuth.ts`.

### 2.3 Logged PostgreSQL Distributed Rate-Limiting Architecture (Replacing `UNLOGGED`)
- **Decision:** Use a standard **WAL-logged PostgreSQL table (`rate_limit_buckets`)** instead of an `UNLOGGED` table or Redis.
- **Rationale for Rejecting `UNLOGGED`:** PostgreSQL `UNLOGGED` tables are automatically truncated on crash recovery/unclean shutdown and omitted from physical streaming standby replication. Dropping security throttling counters on a crash or standby failover creates a brute-force & abuse bypass vector.
- **Rationale Against Introducing Redis Now:** Per `AGENTS.md` and Milestone D Section 5, adding Redis/Upstash infrastructure without measured staging/production throughput bottlenecks adds operational complexity, failover surface, and cost. A standard logged PostgreSQL table behind a narrow `RateLimitStore` interface keeps rate limiting atomic across arbitrary Next.js instances and allows future Redis swap only if benchmarks prove PostgreSQL contention.
- **Schema & Composite Keys:**
  ```sql
  CREATE TABLE "rate_limit_buckets" (
    "bucket_key"   TEXT NOT NULL,
    "tier"         TEXT NOT NULL,
    "window_ms"    BIGINT NOT NULL,
    "window_start" TIMESTAMPTZ(6) NOT NULL,
    "hit_count"    INTEGER NOT NULL DEFAULT 1,
    "expires_at"   TIMESTAMPTZ(6) NOT NULL,
    "updated_at"   TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT "rate_limit_buckets_pkey" PRIMARY KEY ("bucket_key", "tier")
  );
  CREATE INDEX "rate_limit_buckets_expires_idx" ON "rate_limit_buckets" ("expires_at");
  ```
- **Privacy (HMAC-Hashed Keys):** Raw client IP addresses and raw email addresses are **never** stored in `rate_limit_buckets`. Keys are derived via `HMAC-SHA256(JALNETRA_RATE_LIMIT_KEY || JALNETRA_SESSION_SECRET, canonicalSubject)` -> e.g. `ip:<hmac16>` or `acct:<hmac16>` or `org:<uuid>`.
- **Fixed-Window Semantics & Atomic UPSERT:**
  Each tier defines `(tier, limit, windowMs)`. Under concurrent requests across multiple Node.js processes, PostgreSQL row-level conflict locking on `(bucket_key, tier)` guarantees linearizable increments:
  ```sql
  INSERT INTO "rate_limit_buckets" (
    "bucket_key", "tier", "window_ms", "window_start", "hit_count", "expires_at", "updated_at"
  )
  VALUES (
    $1, $2, $3::bigint, clock_timestamp(), 1,
    clock_timestamp() + ($3::bigint * INTERVAL '1 millisecond'),
    clock_timestamp()
  )
  ON CONFLICT ("bucket_key", "tier") DO UPDATE SET
    "hit_count" = CASE
      WHEN "rate_limit_buckets"."expires_at" <= clock_timestamp() THEN 1
      ELSE "rate_limit_buckets"."hit_count" + 1
    END,
    "window_ms" = EXCLUDED."window_ms",
    "window_start" = CASE
      WHEN "rate_limit_buckets"."expires_at" <= clock_timestamp() THEN clock_timestamp()
      ELSE "rate_limit_buckets"."window_start"
    END,
    "expires_at" = CASE
      WHEN "rate_limit_buckets"."expires_at" <= clock_timestamp()
        THEN clock_timestamp() + ($3::bigint * INTERVAL '1 millisecond')
      ELSE "rate_limit_buckets"."expires_at"
    END,
    "updated_at" = clock_timestamp()
  RETURNING
    "hit_count",
    "expires_at",
    GREATEST(0, CEIL(EXTRACT(EPOCH FROM ("expires_at" - clock_timestamp())) * 1000))::bigint AS "reset_ms";
  ```
  - **Allowed Condition:** `hit_count <= limit`. When `hit_count > limit`, return HTTP `429` with `Retry-After`, `X-RateLimit-Limit`, `X-RateLimit-Remaining: 0`, and `X-RateLimit-Reset`.
  - **Bounded Cleanup:** Periodic probabilistic cleanup (e.g., 1% of calls or max once per 5 min per worker) executes a bounded batch delete so expired rows never grow unbounded and lock durations stay <2 ms:
    ```sql
    DELETE FROM "rate_limit_buckets"
    WHERE ("bucket_key", "tier") IN (
      SELECT "bucket_key", "tier" FROM "rate_limit_buckets"
      WHERE "expires_at" < clock_timestamp() - INTERVAL '5 minutes'
      LIMIT 500
    );
    ```
- **Rate-Limit Tiers & Policy Matrix:**

| Tier | Scope / Keying | Limit | Window | DB-Outage Policy |
|---|---|---|---|---|
| `auth_login` | Trusted IP HMAC + Principal HMAC | `10` | `15 min` | **Fail Closed (`503`)** |
| `auth_register` | Trusted IP HMAC | `5` | `1 hour` | **Fail Closed (`503`)** |
| `auth_recovery` | Trusted IP HMAC + Email HMAC | `3` | `1 hour` | **Fail Closed (`503`)** |
| `invite_accept` | Trusted IP HMAC + Actor ID | `10` | `15 min` | **Fail Closed (`503`)** |
| `auth_sensitive` | Actor / IP HMAC (`verify-email`, `logout`, `revoke-all`, `account/status`) | `30` | `1 min` | **Fail Closed (`503`)** |
| `water_ledger_write` | Actor ID + Organization ID | `60` | `1 min` | **Fail Closed (`503`)** *(route also requires DB)* |
| `compute_simulation` | Trusted IP HMAC / Actor ID | `40` | `1 min` | Bounded memory fallback (`X-RateLimit-Backend: fallback-memory`) |
| `admin_ops` | Operator Actor ID + Trusted IP HMAC | `20` | `1 min` | **Fail Closed (`503`)** |
| `telemetry_ingest` | Sensor ID + Trusted IP HMAC | `120` | `1 min` | **Fail Closed (`503`)** |
| `alerts_write` | Trusted IP HMAC | `30` | `1 min` | **Fail Closed (`503`)** |
| `general_api` | Trusted IP HMAC | `120` | `1 min` | Bounded memory fallback (`X-RateLimit-Backend: fallback-memory`) |

---

## 3. Route-by-Route Authentication Classification Inventory (All 58 Existing Routes + 10 New Routes)

Every existing `route.ts` file under `app/api/v1/` (`58` total) was inspected prior to planning and classified into one of five distinct security boundaries. **No mechanical global replacement will be performed.**

### Category A — Authentication & Account Lifecycle Routes (`9` routes)
*Do not grant municipal privileges to customer sessions; enforce strict rate limiting and anti-enumeration.*

| Route | Status | Auth Gate | Behavior & Migration Action |
|---|---|---|---|
| `POST /api/v1/auth/login` | Existing (Update) | Public (credential verification) | Support explicit customer (`email` + `password`) and municipal operator (`callSign` + `passcode` + `clearance`) flows; enforce DB-persisted lockout (`5` failures / `5 min`), create `user_sessions` row, issue `jalnetra_session` cookie |
| `POST /api/v1/auth/logout` | Existing (Update) | Optional session | Verify token; if valid, mark `user_sessions.revoked_at = NOW()` in DB (`CUSTOMER` & `OPERATOR`), clear cookie, log audit event |
| `GET /api/v1/auth/session` | Existing (Update) | Session cookie / Bearer | Verify HMAC + DB `user_sessions` non-revocation & `customer_users.status === 'ACTIVE'` + `token_version` (`CUSTOMER`) and DB revocation check when DB online (`OPERATOR`); return `accountType`, `displayName`, `email` (masked/self), `clearance` |
| `POST /api/v1/auth/register` | **New** | Public (`auth_register`) | Create `PENDING_VERIFICATION` `customer_users`, issue single-use 24h `EMAIL_VERIFY` token, dispatch via `EmailDeliveryService`, uniform `202` anti-enumeration |
| `POST /api/v1/auth/verify-email` | **New** | Public (`auth_sensitive`) | Consume hashed single-use `EMAIL_VERIFY` token atomically; activate account (`ACTIVE`) |
| `POST /api/v1/auth/recovery/request` | **New** | Public (`auth_recovery`) | Always return HTTP `202` (`"If an eligible active account exists..."`); send 30-min `PASSWORD_RESET` token if account is `ACTIVE` |
| `POST /api/v1/auth/recovery/confirm` | **New** | Public (`auth_recovery`) | Consume hashed `PASSWORD_RESET` token, update `password_hash`, increment `token_version`, revoke **all** `user_sessions` atomically |
| `POST /api/v1/auth/sessions/revoke-all` | **New** | `authenticateTenantSession` | Revoke all active `user_sessions` for caller and increment `token_version` (`CUSTOMER`); clear cookie |
| `POST /api/v1/auth/account/status` | **New** | `authenticateTenantSession` (`CUSTOMER`) | Require current password re-verification; set `status = 'DEACTIVATED'`, `deactivated_at = NOW()`, increment `token_version`, revoke all sessions |

### Category B — Customer & Organization-Scoped Tenant Routes (`33` Existing + `4` New = `37` routes)
*Use `await authenticateTenantSession(request)` + PostgreSQL `organization_memberships` (`status = 'ACTIVE'`) / `buildings.owner_actor_id`. Customer sessions MUST fail closed (`503`) if PostgreSQL is offline, `401` if session revoked/expired/`token_version` mismatched, and `403` if user or membership is `SUSPENDED` / `REVOKED` / `DEACTIVATED`. Municipal `OPERATOR` sessions remain permitted on tenant routes ONLY where they hold explicit org membership or standalone building ownership (preserving existing staging/API suites), and never bypass tenant RBAC.*

| Group | Routes | Methods | Org / Role Enforcement |
|---|---|---|---|
| **Buildings (CP1)** | `/api/v1/buildings`, `/api/v1/buildings/[id]`, `/api/v1/buildings/[id]/assessments` | `GET`, `POST`, `PATCH` | `VIEWER` read, `FACILITY_MANAGER` / owner write |
| **Organizations (CP2)** | `/api/v1/organizations`, `/api/v1/organizations/[id]`, `.../dashboard`, `.../buildings`, `.../assets` | `GET`, `POST`, `PATCH` | Atomic `OWNER_ADMIN` on create; `VIEWER` read; `FACILITY_MANAGER`+ asset/building writes; `OWNER_ADMIN` org patch |
| **Org Members (CP2 + MD)** | `/api/v1/organizations/[id]/members` (Existing), `/api/v1/organizations/[id]/members/[memberId]` (**New**) | `GET`, `POST`, `PATCH`, `DELETE` | Strictly `OWNER_ADMIN`; `PATCH`/`DELETE` enforce role hierarchy, `SUSPENDED`/`REVOKED`, and transactional last-`OWNER_ADMIN` lock (`409`) |
| **Org Invitations (MD)** | `/api/v1/organizations/[id]/invitations` (**New**), `.../[inviteId]` (**New**), `/api/v1/organizations/invitations/accept` (**New**) | `GET`, `POST`, `DELETE` | `OWNER_ADMIN` (any role) or `FACILITY_MANAGER` (strictly capped at `MAINTENANCE_OPERATOR`/`VIEWER`); `accept` requires authenticated `ACTIVE` customer matching `invited_email` |
| **Water & Tanker Ledger (CP3)** | `/api/v1/water-ledger`, `/api/v1/water-ledger/[id]`, `.../corrections`, `/api/v1/buildings/[id]/water-ledger`, `.../water-summary`, `/api/v1/organizations/[id]/water-summary`, `.../water-trends` | `GET`, `POST` | `VIEWER`/`MAINTENANCE_OPERATOR` financial redaction; `POST` water-ledger applies `water_ledger_write` identity+org distributed rate limit; `CORRECTION` requires `FACILITY_MANAGER`+ |
| **Storage Optimization (CP4)** | `/api/v1/buildings/[id]/storage-analysis`, `.../storage-scenarios`, `/api/v1/organizations/[id]/storage-analysis`, `.../storage-scenarios` | `GET`, `POST` | `VIEWER` read, `FACILITY_MANAGER`+ scenario persist |
| **Maintenance (CP5)** | `/api/v1/organizations/[id]/maintenance`, `.../maintenance/summary`, `/api/v1/buildings/[id]/maintenance`, `/api/v1/assets/[id]/maintenance`, `.../inspections`, `.../work-orders`, `.../maintenance-schedules`, `/api/v1/work-orders/[id]` | `GET`, `POST`, `PATCH` | `MAINTENANCE_OPERATOR`+ inspect/work-order ops (financials masked for `< FACILITY_MANAGER`), `FACILITY_MANAGER`+ budgets & schedules |
| **Performance Ratings (CP6)** | `/api/v1/buildings/[id]/performance-rating`, `.../evaluate`, `/api/v1/organizations/[id]/performance-rating`, `.../evaluate`, `/api/v1/performance-ratings/[id]` | `GET`, `POST` | `VIEWER` read, `FACILITY_MANAGER`+ persisted snapshot evaluation |

### Category C — Municipal-Operator-Authenticated & Admin Routes (`2` Existing + `1` New = `3` routes)
*Strictly enforce `authenticateMunicipalOperator(request, minClearance)` -> **MUST reject all `CUSTOMER` accounts with HTTP `403`**. Never accept customer cookies on municipal admin paths.*

| Route | Methods | Gate | Action |
|---|---|---|---|
| `/api/v1/admin/seed` | `POST`, `GET` | `POST`: `OPERATOR` (`lvl3`) OR timing-safe `x-api-key === ADMIN_API_KEY`; `GET`: read-only count/status | Explicitly reject `CUSTOMER` sessions (`403`); preserve DB-verified `lvl3` / `ADMIN_API_KEY` + apply `admin_ops` distributed rate limit |
| `/api/v1/admin/audit` | `GET` | Dual response tier | Unauthenticated / `CUSTOMER` requests receive ONLY sanitized `dbHealth` / `operationalMode` + redacted non-PII system events; full `security_audit_logs` feed requires `OPERATOR` (`lvl2+`) |
| `/api/v1/admin/users/[id]/status` | `PATCH` (**New**) | `OPERATOR` (`lvl3`) OR `ADMIN_API_KEY` | Suspend / reactivate / deactivate `customer_users`, incrementing `token_version` and revoking all active `user_sessions` inside `$transaction` |

### Category D — Internal / Device Ingestion Routes (`1` existing route)
*Authenticated via provisioned shared machine secret, never via user/customer cookies.*

| Route | Methods | Gate | Action |
|---|---|---|---|
| `/api/v1/sensors/observations` | `POST` | `Authorization: Bearer <TELEMETRY_INGESTION_KEY>` (`timingSafeEqual`) | Preserve strict device key check (`503` if key unprovisioned); apply `telemetry_ingest` distributed rate limit (`sensorId` + trusted IP) |

### Category E — Public / Municipal Cockpit Hydrology & Simulation Routes (`19` existing routes)
*Consulted explicitly to avoid breaking `app/page.tsx` public digital twin dashboards and legacy regression suites (`tests/e2e_twin_tests.mjs`, `tests/judge_demo_e2e_phase15_tests.mjs`).*

| Routes | Methods | Classification & Hardening Action |
|---|---|---|
| `/api/v1/global/rainfall`, `/api/v1/weather/forecast`, `/api/v1/climate/indices`, `/api/v1/twin/cells/[id]`, `/api/v1/risk/map`, `/api/v1/water/forecast`, `/api/v1/sensors`, `/api/v1/demand`, `/api/v1/interventions`, `/api/v1/opportunities`, `/api/v1/recharge`, `/api/v1/storm`, `/api/v1/water-balance`, `/api/v1/models/status` | `GET` | Public operational telemetry/basin reads; protected by `general_api` distributed rate limit in `proxy.ts` |
| `/api/v1/scenarios`, `/api/v1/simulation`, `/api/v1/water-balance` (`POST`), `/api/v1/models/surrogate` (`GET`/`POST`), `/api/v1/models/custom` (`GET`/`POST`) | `GET`, `POST` | Public/cockpit simulation endpoints; protect `POST` mutations with `compute_simulation` distributed rate limit (`40/min`) |
| `/api/v1/alerts` (`GET`, `POST`) | `GET`, `POST` | Retain compatibility with existing Cockpit UI and `tests/e2e_twin_tests.mjs` (which tests `POST /api/v1/alerts` without operator login), enforce `alerts_write` distributed rate limit (`30/min`), and **document** gating `POST /api/v1/alerts` behind `OPERATOR` `lvl2+` as a future municipal-cockpit hardening step if unauthenticated alert triage is retired |

---

## 4. Trusted Proxy Configuration Policy

- **Default Posture (Fail-Safe Against Header Spoofing):** Client-supplied `X-Forwarded-For`, `X-Real-IP`, and `Forwarded` headers are **ignored by default** unless the immediate upstream peer IP matches an explicit allowlist.
- **Configuration Variable:**
  - `JALNETRA_TRUSTED_PROXY_CIDRS`: comma-separated list of trusted proxy IPs or CIDR blocks (IPv4 or IPv6, e.g. `127.0.0.1/32,10.0.0.0/8,172.16.0.0/12`).
- **Resolution Algorithm (`extractTrustedClientIp(request)` in `lib/security/orgAuth.ts`):**
  1. Read immediate upstream peer IP from platform socket / runtime `request.ip` (if exposed by Node/Next server) or fallback internal peer indicator (`"127.0.0.1"` when bound on loopback behind local reverse proxy? **Wait — critical nuance:** When running direct Next.js on localhost in Node without an upstream socket remoteAddress exposed on `NextRequest`, `request` headers alone cannot prove who sent the packet unless Node's socket/platform populates `request.ip` or `x-vercel-forwarded-for` / trusted upstream!). Therefore:
     - **If `JALNETRA_TRUSTED_PROXY_CIDRS` is empty/unset:** Do **NOT** read `x-forwarded-for` or `x-real-ip` at all; use `request.ip ?? "untrusted-direct-peer"` (preserving `127.0.0.1` fallback only when `process.env.NODE_ENV !== "production"` or direct peer is unavailable, and never reading spoofable `x-forwarded-for`!).
     - **If `JALNETRA_TRUSTED_PROXY_CIDRS` is set:** Inspect the immediate upstream peer address (e.g., `request.ip`, or rightmost/immediate peer hop). **Only** if that immediate peer matches an IP/CIDR in `JALNETRA_TRUSTED_PROXY_CIDRS`, walk `x-forwarded-for` right-to-left stripping any CIDR-matched trusted proxies and return the first untrusted client IP! (If the immediate upstream is NOT in `JALNETRA_TRUSTED_PROXY_CIDRS`, ignore `x-forwarded-for` completely!)
- **Platform Deployment Documentation (in `docs/` & `.env.example`):**
  - **Nginx / Caddy / Docker Ingress:** Configure `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` and set `JALNETRA_TRUSTED_PROXY_CIDRS` strictly to the ingress/Docker bridge CIDR (never `0.0.0.0/0`).
  - **Vercel / Managed Edge:** Configure platform-provided verified IP header handling or Vercel edge CIDR range.
  - **AWS ALB / Cloudflare:** Restrict Node/app security group strictly to ALB/Cloudflare CIDRs and list those CIDRs in `JALNETRA_TRUSTED_PROXY_CIDRS`.

---

## 5. Email Delivery Abstraction (`lib/security/emailDelivery.ts`)

- **Purpose:** Decouple verification, recovery, and invitation token delivery cleanly from route logic with zero raw token leakage in logs or HTTP responses.
- **Interface (`EmailTransport`):**
  ```ts
  export interface OutboundSecurityEmail {
    to: string;
    purpose: "EMAIL_VERIFY" | "PASSWORD_RESET" | "ORG_INVITE";
    subject: string;
    actionUrl: string; // constructed using validated APP_BASE_URL + one-time token
    expiresAtIso: string;
    organizationName?: string;
  }
  export interface EmailDeliveryResult {
    delivered: boolean;
    provider: "RESEND" | "SMTP_WEBHOOK" | "TEST_CAPTURE" | "UNCONFIGURED";
    messageId?: string;
    error?: string;
  }
  ```
- **Providers Supported:**
  1. **Resend HTTPS Transport (`RESEND_API_KEY` + `JALNETRA_EMAIL_FROM`):** Standard production zero-extra-SDK `fetch("https://api.resend.com/emails", ...)` aligned with our default stack.
  2. **Authenticated Webhook / SMTP Relay (`JALNETRA_EMAIL_WEBHOOK_URL` + `JALNETRA_EMAIL_WEBHOOK_SECRET`):** Optional generic relay.
  3. **Injectable Test Email Transport (`registerTestEmailTransport`):** Strictly allowed ONLY when `process.env.NODE_ENV !== "production"` (or explicit test runner process) — captures outbound messages in test memory/staging sink so integration and Playwright E2E tests consume the real verification/reset/invitation token cleanly end-to-end **without** ever returning tokens in HTTP responses or server console logs!
  4. **Unconfigured Fail-Closed (`UNCONFIGURED`):** In `NODE_ENV === "production"`, missing email configuration fails explicitly (`EmailDeliveryUnavailableError -> HTTP 503 EMAIL_DELIVERY_UNAVAILABLE`) rather than faking delivery or returning tokens in API JSON. Never declare production customer self-signup live until verified against a configured Resend/SMTP provider.
- **Security Guarantees:**
  - All tokens (`EMAIL_VERIFY` 24h, `PASSWORD_RESET` 30m, `ORG_INVITE` 72h) are 32 random bytes (`crypto.randomBytes(32).toString("base64url")`), stored strictly as `SHA-256` hex hashes in PostgreSQL (`account_recovery_tokens` / `organization_invitations`), single-use (`consumed_at IS NULL` checked atomically in `UPDATE ... WHERE consumed_at IS NULL RETURNING`), and zero raw tokens appear in `console.log`, `security_audit_logs`, or public HTTP responses.
  - `POST /api/v1/auth/register` and `POST /api/v1/auth/recovery/request` return uniform `202` responses without disclosing whether an email already exists or was `PENDING_VERIFICATION` / `SUSPENDED`.

---

## 6. Additive Schema & Backward-Compatible Membership Migration Safety

### 6.1 Migration Rules (`20261202000000_milestone_d_identity_and_rate_limiting`)
1. **Zero Data Loss & Zero Blind Legacy Mapping:**
   - All existing rows in `organizations`, `organization_memberships`, `buildings`, `water_assets`, `water_ledger_entries`, `maintenance_work_orders`, and `performance_ratings` are preserved untouched.
   - Legacy `actor_id` strings (`TEST-HYDRO-OPS`, `KMC-HYD-40892`, etc.) remain `user_id = NULL` with `status = 'ACTIVE'`. Migration **never** guesses or auto-links legacy `actor_id` values to `customer_users`.
   - New `customer_users` receive `actor_id = 'usr:' || id::text`, and their memberships populate BOTH `user_id = customer.id` AND `actor_id = customer.actor_id` (`status = 'ACTIVE'`).
2. **Membership Lifecycle Enforcement:**
   - Every repository membership lookup (`lib/repositories/shared.ts` `fetchMembershipsForActor`, `organizationRepository.ts`, `buildingRepository.ts`, `waterLedgerRepository.ts`, `maintenanceRepository.ts`, `performanceRatingRepository.ts`, `storageOptimizationRepository.ts`) MUST include `AND status = 'ACTIVE'` (and when listing organizations: `INNER JOIN organization_memberships m ON m.organization_id = o.id AND m.status = 'ACTIVE'`).
   - Suspending (`SUSPENDED`) or revoking (`REVOKED`) a membership immediately blocks authorization on the next request (`authorizeOrgAction` returns `allowed: false -> 403`) AND emits `ORGANIZATION_MEMBER_SUSPENDED` / `ORGANIZATION_MEMBER_REVOKED` audit logs.
3. **Transactional Concurrency Guards:**
   - **Last `OWNER_ADMIN` Protection:** Both `PATCH .../members/[memberId]` (demoting `OWNER_ADMIN -> non-owner` or setting `SUSPENDED`/`REVOKED`) and `DELETE .../members/[memberId]` MUST execute inside `BEGIN ... COMMIT` (via `pool.connect()` transaction client):
     1. Lock the parent organization row: `SELECT id FROM organizations WHERE id = $1 FOR UPDATE;` (prevents two concurrent requests targeting *different* owner rows from both thinking another owner remains!).
     2. Count remaining active `OWNER_ADMIN`s excluding target: `SELECT count(*)::int FROM organization_memberships WHERE organization_id = $1 AND role = 'OWNER_ADMIN' AND status = 'ACTIVE' AND id <> $2;`
     3. If count `< 1`, `ROLLBACK` and throw `Conflict` (`409 LAST_OWNER_REQUIRED`).
   - **Concurrent Invitation Acceptance:** Execute inside `BEGIN ... COMMIT` using `SELECT ... FROM organization_invitations WHERE token_hash = $1 FOR UPDATE;` verifying `status = 'PENDING' AND expires_at > clock_timestamp()` and matching authenticated customer's lowercased email before atomically updating `status = 'ACCEPTED'` and upserting `organization_memberships` (`status = 'ACTIVE'`). Two concurrent clicks/requests with the same invitation token result in strictly one `200`/`201` acceptance and one `409 INVITATION_ALREADY_CONSUMED`.

---

## 7. Security, Privacy & Testing Matrix

### 7.1 Dedicated Unit, Concurrency & Integration Suite (`tests/milestone_d_identity_security_tests.mjs`, Suite 23)
Must cover every scenario explicitly:
1. Customer registration (`PENDING_VERIFICATION`), email delivery capture, email token consumption -> `ACTIVE`, and email token replay rejection (`400`/`409`).
2. Password policy rejection (`<12` chars), salted `scrypt` verification, login lockout (`5` failures -> `423`).
3. Account enumeration protection (duplicate registration & unknown/inactive recovery return indistinguishable `202` payloads and timings/status).
4. Password recovery flow (`202` request, single-use 30m token confirm, token replay rejection, **all previous sessions immediately invalidated** on `/api/v1/auth/session` & tenant APIs).
5. Session expiration (`expiresAt` enforcement), explicit logout revocation (`user_sessions.revoked_at`), and `revoke-all` (`token_version` increment).
6. Secret rotation: signing with previous key verified cleanly when `JALNETRA_PREVIOUS_SESSION_SECRET` is configured, and rejected immediately (`401`) once previous key is removed.
7. Account suspension & deactivation: suspending/deactivating `customer_users` immediately invalidates active sessions (`401`/`403` on subsequent tenant calls).
8. Organization invitation lifecycle: role gating (`FACILITY_MANAGER` blocked `403` from inviting `OWNER_ADMIN`/`FACILITY_MANAGER`), expiration (`410`/`400`), email-mismatch rejection (`403`), and **concurrent invitation acceptance** (parallel `Promise.all` -> 1 succeeds, 1 rejected cleanly).
9. Membership lifecycle: role transitions (`OWNER_ADMIN` -> audit logged), membership suspension/revocation immediately revoking authorization on subsequent requests (`403`), and **concurrent last-owner removal** (parallel `Promise.all` trying to remove/demote the last two owners -> 1 succeeds, 1 fails with `409`, 1 `OWNER_ADMIN` always survives!).
10. Privilege isolation: `CUSTOMER` session (`rank = 0`) rejected (`403`) on `POST /api/v1/admin/seed`, `PATCH /api/v1/admin/users/[id]/status`, and full `GET /api/v1/admin/audit`; cross-organization access returns `403`.
11. Distributed PostgreSQL rate limiting:
    - Concurrent request burst (`Promise.all`) strictly enforces `limit` with zero overshoot.
    - Cross-process consistency across **two separate Node.js Next.js instances** hitting the same `jalnetra_staging` DB (`limit` enforced cumulatively across ports A & B, returning `429` + `Retry-After` + `X-RateLimit-*`).
    - Counter persistence across DB connection reset / container restart (proving WAL-logged `rate_limit_buckets` survives restart, unlike `UNLOGGED`!).
    - Trusted proxy IP spoofing defense (`X-Forwarded-For` ignored when `JALNETRA_TRUSTED_PROXY_CIDRS` omits caller, honored only when immediate upstream matches allowlist CIDR).
    - DB outage behavior (`503 RATE_LIMIT_BACKEND_UNAVAILABLE` on `auth_*` / `admin_ops` / `invite_accept` when PostgreSQL is offline; bounded fallback on `general_api`).
12. Audit log safety: confirm `security_audit_logs` persists redacted events in PostgreSQL and contains **zero** raw passwords, reset/verify/invite tokens, session secrets, or raw IP addresses.

### 7.2 Extended Real-Browser Playwright E2E (`tests/e2e/building_society_journey.spec.ts`)
Retain all existing Journeys A–I and extend with:
- Customer self-registration -> email verification (via test-only `EmailDelivery` capture hook) -> customer login & invalid password error check.
- Account password recovery flow in browser -> old session invalidated -> login with new password.
- Organization invitation creation by `OWNER_ADMIN` -> invitation acceptance by invited verified user -> role-based UI visibility check (`VIEWER` cannot see admin/budget/mutation actions; `OWNER_ADMIN` can) & member revocation blocking subsequent API/UI access.
- Session logout / revocation blocking subsequent navigation.
- Browser/API `429` rate-limit enforcement check & cross-tenant `403` denial.
- Complete **5-dimension `RATED`** browser workflow (posting verified `MEASURED` capture, reuse, closing storage gauge, asset inspection, and completed preventive schedule -> clicking `Evaluate & Save Snapshot` -> asserting `RATED` badge + star band rendered in UI!).

---

## 8. Deliverables Upon Approval (After Implementation)
- `docs/milestone_d_identity_implementation_report.md`
- Updated `docs/customer_identity_and_rate_limiting_design.md` (reflecting implemented logged PostgreSQL rate-limit design, route inventory, trusted-proxy CIDRs, email transport abstraction)
- Updated `docs/full_system_remediation_plan.md`
- Explicit Milestone D verdict (`IDENTITY AND SECURITY IMPLEMENTATION PASSED | PASSED WITH LIMITATIONS | NOT READY`).

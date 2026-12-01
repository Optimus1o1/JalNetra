# JALNETRA — Milestone D Implementation & Security Verification Report

**Verdict:** `IDENTITY AND SECURITY IMPLEMENTATION PASSED WITH LIMITATIONS`  
**Verification Date:** December 1, 2026 (verified against isolated local PostgreSQL 15.8 + PostGIS 3.4.3 staging container `jalnetra_staging_pg`)  
**Scope:** Multi-tenant PostgreSQL-backed customer accounts, revocable hybrid sessions, organization invitations and membership governance, strict municipal/customer privilege separation, CIDR-trusted client IP extraction, pluggable transactional email delivery, WAL-logged PostgreSQL distributed rate limiting, and extended browser E2E verification.

---

## 1. Executive Summary

Milestone D closes the remaining public-onboarding authentication and distributed rate-limiting launch gates without introducing an external IdP SaaS lock-in or unmeasured Redis/cluster infrastructure:

- **Customer Identity & Revocable Sessions:** Customer accounts (`customer_users`, synthetic handle `usr:<uuid>`, `"customer"` clearance with `rank: 0`) are stored in PostgreSQL with salted `scrypt` hashes, constant-time login comparison on unknown emails, 5-failure DB lockouts (`423`), email verification (`PENDING_VERIFICATION` -> `ACTIVE`), anti-enumeration `202 Accepted` registration/recovery endpoints, `JALNETRA_PREVIOUS_SESSION_SECRET` verification-only key-rotation support, and PostgreSQL-backed `user_sessions` / `token_version` revocation.
- **Strict Privilege Separation:** Municipal operators provisioned via `JALNETRA_OPERATOR_CREDENTIALS_JSON` (`lvl1`–`lvl3`) remain completely isolated from customer accounts. `authenticateMunicipalOperator` rejects customer cookies (`403`), and `authenticateTenantSession` fails closed (`503`) for customer accounts when PostgreSQL is unavailable.
- **Crash-Safe Distributed Rate Limiting:** `rate_limit_buckets` is created as a standard **WAL-logged** PostgreSQL table (never `UNLOGGED`), enforcing atomic `INSERT ... ON CONFLICT DO UPDATE ... RETURNING` across multiple Next.js worker processes, HMAC-SHA256 bucket keys (`deriveRateLimitBucketKey`), bounded expired-row pruning (`LIMIT 500`), fail-closed `503` responses on authentication/recovery/registration/invitation/admin/ledger-write tiers during DB outages, and bounded memory fallback only on `general_api`.
- **Trusted Proxy CIDR Handling:** `extractTrustedClientIp` ignores spoofable `X-Forwarded-For` / `X-Real-IP` headers unless the immediate upstream peer matches `JALNETRA_TRUSTED_PROXY_CIDRS` (`isIpInCidrList`).
- **Verdict Qualification (`WITH LIMITATIONS`):** All automated schema, build, unit, concurrency, DB-restart durability, multi-process HTTP `429`, and Playwright browser E2E checks passed cleanly against isolated staging PostgreSQL/PostGIS and an HMAC-signed local HTTP webhook email relay (`JALNETRA_EMAIL_WEBHOOK_URL`). Live Resend/SMTP delivery with production domain DNS (`RESEND_API_KEY` + `JALNETRA_EMAIL_FROM`) and managed cloud PostgreSQL deployment remain production operational prerequisites outside this local staging run.

---

## 2. Schema, Migration & Data Compatibility

Applied via additive, backward-compatible migration [`20261202000000_milestone_d_identity_and_rate_limiting/migration.sql`](../prisma/migrations/20261202000000_milestone_d_identity_and_rate_limiting/migration.sql) and synchronized in [`prisma/schema.prisma`](../prisma/schema.prisma):

| Table / Extension | Purpose | Integrity & Compatibility Controls |
|---|---|---|
| `customer_users` | Multi-tenant customer credentials & status | Normalized lowercased email, `actor_id = usr:<uuid>`, `status IN ('PENDING_VERIFICATION','ACTIVE','SUSPENDED','DEACTIVATED')`, `token_version`, `failed_login_attempts`, `locked_until` |
| `user_sessions` | Hybrid revocable session registry | `id` (`UUID` `jti`), nullable `user_id` (`NULL` for stateless-compatible operator tracking), `token_version`, `revoked_at`, `revoked_reason`, `expires_at`, `ip_hash` |
| `account_recovery_tokens` | Single-use email verify & password reset tokens | `purpose IN ('EMAIL_VERIFY','PASSWORD_RESET')`, SHA-256 `token_hash` unique index, `expires_at`, `consumed_at` |
| `organization_invitations` | Time-limited org membership invitations | `status IN ('PENDING','ACCEPTED','REVOKED','EXPIRED')`, SHA-256 `token_hash` unique index, `accepted_by_user_id`, `expires_at` |
| `organization_memberships` (extended) | Backward-compatible membership governance | Additive nullable `user_id` FK (`ON DELETE SET NULL`), `status` (`ACTIVE`/`SUSPENDED`/`REVOKED`, default `ACTIVE`), `updated_at`, `updated_by_actor_id` — preserves legacy operator `actor_id` rows without blind mapping |
| `security_audit_logs` | Persistent sanitized audit log | Stores `event_type`, `severity`, `actor_id`, `user_id`, `organization_id`, `ip_hash`, `details` without raw secrets, passwords, or tokens |
| `rate_limit_buckets` | WAL-logged distributed throttling table | Standard `relpersistence = 'p'` table, composite PK `(bucket_key, tier)`, non-negative `hit_count` check, `window_ms > 0` check, `expires_at` index |

Also fixed a pre-existing cross-tenant leakage vector in [`lib/repositories/buildingRepository.ts`](../lib/repositories/buildingRepository.ts) where `listAccessibleBuildings` matched `owner_actor_id = $1` unconditionally; updated to `(organization_id IS NULL AND owner_actor_id = $1)` so suspended or revoked organization members immediately lose access to buildings they registered inside that organization.

---

## 3. Implemented API Endpoints & UI Surfaces

### Authentication, Account Lifecycle & Admin APIs
- `POST` [`/api/v1/auth/register`](../app/api/v1/auth/register/route.ts) — Creates `PENDING_VERIFICATION` customer account with uniform `202` anti-enumeration output; dispatches single-use `EMAIL_VERIFY` token.
- `POST` [`/api/v1/auth/verify-email`](../app/api/v1/auth/verify-email/route.ts) — Consumes single-use verification token (`409` on replay) and activates user (`ACTIVE`).
- `POST` [`/api/v1/auth/login`](../app/api/v1/auth/login/route.ts), `POST` [`/api/v1/auth/logout`](../app/api/v1/auth/logout/route.ts), `GET` [`/api/v1/auth/session`](../app/api/v1/auth/session/route.ts) — Dual mode (`operator` vs `customer`), session DB persistence, cookie revocation on logout.
- `POST` [`/api/v1/auth/recovery/request`](../app/api/v1/auth/recovery/request/route.ts), `POST` [`/api/v1/auth/recovery/confirm`](../app/api/v1/auth/recovery/confirm/route.ts) — Uniform `202` recovery request; reset increments `token_version` and revokes all active `user_sessions`.
- `POST` [`/api/v1/auth/sessions/revoke-all`](../app/api/v1/auth/sessions/revoke-all/route.ts), `POST` [`/api/v1/auth/account/status`](../app/api/v1/auth/account/status/route.ts) — Global sign-out and password-verified customer self-deactivation.
- `PATCH` [`/api/v1/admin/users/[id]/status`](../app/api/v1/admin/users/[id]/status/route.ts), `POST` [`/api/v1/admin/seed`](../app/api/v1/admin/seed/route.ts), `GET` [`/api/v1/admin/audit`](../app/api/v1/admin/audit/route.ts) — Restricted to `lvl3` (`ADMIN_API_KEY` supported via `x-api-key`) or `lvl2+` operators; customers receive `403` on mutations and non-PII `PUBLIC_SUBSYSTEM_HEALTH` on `/admin/audit`.

### Organization Invitations, Membership Governance & Tenant APIs
- `GET` / `POST` [`/api/v1/organizations/[id]/invitations`](../app/api/v1/organizations/[id]/invitations/route.ts) & `DELETE` [`/api/v1/organizations/[id]/invitations/[inviteId]`](../app/api/v1/organizations/[id]/invitations/[inviteId]/route.ts) — Enforces `OWNER_ADMIN` (all roles) vs `FACILITY_MANAGER` (strictly capped to `MAINTENANCE_OPERATOR` / `VIEWER`, `403` on escalation).
- `POST` [`/api/v1/organizations/invitations/accept`](../app/api/v1/organizations/invitations/accept/route.ts) — Atomic `FOR UPDATE` single-use acceptance requiring verified matching customer email (`403` mismatch, `409` already used, `410` expired).
- `PATCH` / `DELETE` [`/api/v1/organizations/[id]/members/[memberId]`](../app/api/v1/organizations/[id]/members/[memberId]/route.ts) — Role updates, suspension, reactivation, and revocation serialized via parent `organizations FOR UPDATE` lock (`409 LAST_OWNER_REQUIRED` when attempting to remove/demote the last active `OWNER_ADMIN`).
- All 33 existing tenant routes (`buildings/`, `organizations/`, `assets/`, `water-ledger/`, `work-orders/`, `performance-ratings/`) migrated from synchronous `authenticateRequest` to `await authenticateTenantSession(request)`.

### Frontend Portal & Society UX
- [`app/login/page.tsx`](../app/login/page.tsx): Added portal mode switcher (`Operator`, `Customer`, `Register`, `Verify`, `Reset PW`, `Invite`) with URL query hydration (`?mode=...&token=...`).
- [`components/navigation/GlassNav.tsx`](../components/navigation/GlassNav.tsx): Displays `displayName` and `CUSTOMER ACCOUNT` badge cleanly for customer sessions.
- [`components/society/SocietyDashboard.tsx`](../components/society/SocietyDashboard.tsx) & [`components/society/SocietyOverview.tsx`](../components/society/SocietyOverview.tsx): Added `"Accept Organization Invitation Token"` flow, `"Invite Customer Member via Email"` form (`OWNER_ADMIN` all roles, `FACILITY_MANAGER` capped to `MAINTENANCE_OPERATOR`/`VIEWER`), pending invitation revocation, and member role/suspend/revoke controls (`OWNER_ADMIN` only; hidden for `VIEWER`).

---

## 4. Verification Results (Staging PostgreSQL 15.8 + PostGIS 3.4.3)

All checks below ran cleanly after the final code and test edits against isolated staging container `jalnetra_staging_pg` (`127.0.0.1:5433/jalnetra_staging`), followed by clean container teardown (`scripts/staging-db.ps1 -Action down`):

| Check | Command | Outcome | Notes |
|---|---|---|---|
| Migrations & Seed | `scripts/staging-db.ps1 -Action all` | **PASS** | 9/9 Prisma migrations applied, PostGIS `3.4.3`, `GiST_Indexes=3` |
| WAL Rate-Limit Restart Durability | `rate_limit_buckets` probe + `docker restart` | **PASS** | `WAL_RESTART_DURABILITY_COUNT=7` persisted across DB container restart; `relpersistence = 'p'` verified |
| Prisma Schema & Client | `npx prisma validate && npx prisma generate` | **PASS** | Prisma Client `v7.10.0` |
| TypeScript | `npx tsc --noEmit` | **PASS** | 0 errors |
| Scoped ESLint | `npm run lint:building-society` | **PASS** | 0 errors, 0 warnings |
| Repo ESLint | `npm run lint` | **PASS** | 0 errors, 112 pre-existing warnings outside Milestone D scope |
| Production Build | `npm run build` | **PASS** | Clean Next.js 16.1.6 Turbopack build (`Proxy` middleware + all API routes) |
| Unified Test Runner | `npm test` | **PASS** | **23/23 suites, 310/310 tests passed, 0 failed, 0 skipped** (includes [`tests/milestone_d_identity_security_tests.mjs`](../tests/milestone_d_identity_security_tests.mjs) 5/5 & [`tests/security_tests.mjs`](../tests/security_tests.mjs) 10/10) |
| Real-Browser Playwright E2E | `npm run test:e2e:browser` | **PASS** | **2/2 passed (1.1m)** in Chromium against production `next start`: Operator Journeys A–I **plus** Milestone D Customer onboarding, recovery session invalidation, invitation & role UX, revocation, `429` rate limit, and full 5-dimension **`RATED`** workflow |

### Multi-Process, Concurrency & Outage Scenarios Verified
- **Cross-Process Rate Limiting:** Two simultaneous `next start` servers (`ports 3111 & 3112`) shared PostgreSQL `rate_limit_buckets`, rejecting registration attempt #6 (`auth_register`, `5/hr`) and login bursts (`auth_login`, `10/15m`) with HTTP `429` and `Retry-After` / `X-RateLimit-*` headers.
- **Concurrent Invitation Acceptance Race:** `Promise.all` against ports `3111` & `3112` resolved `[200, 409]`; only one membership row was created.
- **Concurrent Last-`OWNER_ADMIN` Removal Race:** `Promise.all` attempting simultaneous removal of two remaining `OWNER_ADMIN`s resolved `[200, 409]`, preserving at least one active `OWNER_ADMIN`.
- **Rate-Limit Outage Semantics:** Verified `auth_login` fails closed (`allowed: false, dbUnavailable: true` -> `503`) while `general_api` degrades cleanly to bounded in-memory throttling (`backend: "fallback-memory"`).
- **Email & Audit Hygiene:** Confirmed zero raw passwords, session secrets, or verification/reset/invitation tokens in `security_audit_logs`, and verified `registerTestEmailTransport` throws in `NODE_ENV=production`.

---

## 5. Production Deployment Prerequisites (Remaining Ops Configuration)

Before opening live public customer registration in production:
1. Configure transactional email credentials (`RESEND_API_KEY` + verified domain `JALNETRA_EMAIL_FROM`, or signed `JALNETRA_EMAIL_WEBHOOK_URL` + `JALNETRA_EMAIL_WEBHOOK_SECRET`) — production email sending intentionally fails closed (`503`) if unconfigured.
2. Provision production managed PostgreSQL + PostGIS and run `npx prisma migrate deploy`.
3. Configure `JALNETRA_SESSION_SECRET` (≥ 32 random chars), `JALNETRA_RATE_LIMIT_KEY`, and `JALNETRA_TRUSTED_PROXY_CIDRS` matching the production reverse proxy/load-balancer subnets.

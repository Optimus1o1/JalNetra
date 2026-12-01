# JALNETRA — Final Production Security Closure Report

**Verdict:** `SECURITY CLOSURE COMPLETE — READY FOR INFRASTRUCTURE PROVISIONING & AUTHORIZED DEPLOYMENT`  
**Audit & Verification Date:** December 1, 2026  
**Baseline:** Milestone E (`12` production dependency advisories; unauthenticated legacy `alerts` & `models/custom` endpoints; silent HMAC key fallback to `JALNETRA_SESSION_SECRET` / static literals)  

---

## 1. Executive Summary

All planned engineering security closure work for JALNETRA is complete and verified against an isolated staging PostgreSQL `15.8` + PostGIS `3.4.3` database:

- **Critical, Moderate & Direct High Runtime Advisories Eliminated:** Upgraded `next` to `16.4.6` (with `eslint-config-next@16.4.6`), aligned `prisma`, `@prisma/client`, and `@prisma/adapter-pg` at `7.10.1` (explicitly remaining on Prisma ORM 7 rather than Prisma 8 RC), migrated all validation schemas and API routes to `zod@4.6.7` (eliminating `zod/v3` entirely), and applied non-breaking patches across `postcss`, `sharp`, `source-map-js`, `cross-spawn`, `fast-uri`, `deepmerge-ts`, and `mysql2`. `npm audit --omit=dev` dropped from **12 vulnerabilities (2 critical, 9 high, 1 moderate)** to **3 high chain entries from 1 CLI-only transitive package (`effect@3.20.0`)** (`0 critical, 0 moderate`).
- **Legacy Endpoint Authorization Enforced:** `POST /api/v1/alerts` now strictly requires `lvl2+` municipal operator clearance, and `POST /api/v1/models/custom` requires `lvl2+` for server inference and `lvl3` for champion model replacement. Customer accounts (`403`), anonymous callers (`401`), and revoked/forged sessions (`401`) are rejected fail-closed, and UI components ([`AlertsSection.tsx`](../components/sections/AlertsSection.tsx), [`ModelLabSection.tsx`](../components/sections/ModelLabSection.tsx)) no longer simulate local success after authorization failures.
- **Streaming Request-Body & Nesting-Depth Limits:** Added [`lib/security/requestBody.ts`](../lib/security/requestBody.ts) (`readBoundedJsonBody`) enforcing cumulative byte caps directly on the incoming stream (defending chunked / missing `Content-Length` requests with HTTP `413 PAYLOAD_TOO_LARGE`) plus pre-parse JSON nesting depth caps (`400 PAYLOAD_DEPTH_EXCEEDED`), wired across API `POST`/`PATCH` routes (`256 KB` model upload limit, `32 KB` inference/alert limits, `64 KB` domain/auth API limit).
- **Independent Fail-Closed Production HMAC Keys:** Removed all static literal fallbacks (`"jalnetra-local-ephemeral-rate-limit-hmac"`, `"jalnetra-ephemeral-audit-salt"`) and removed `JALNETRA_SESSION_SECRET` substitution. Production (`NODE_ENV=production`) now fails closed (`503`) unless dedicated `JALNETRA_RATE_LIMIT_KEY` and `JALNETRA_AUDIT_HASH_KEY` (`>= 32` characters) are configured, and [`GET /api/v1/health`](../app/api/v1/health/route.ts) exposes non-secret `rateLimitKeyConfigured`, `auditHashKeyConfigured`, and `dbSslStrictVerification` readiness flags.

---

## 2. Production Dependency Audit & Remediation (`npm audit --omit=dev`)

### 2.1 Before vs. After Summary

| Metric | Before Closure | After Closure |
|---|---|---|
| Critical advisories | 2 | **0** |
| High advisories | 9 | **3** (`effect@3.20.0` via `@prisma/config@7.10.1` -> `prisma@7.10.1` chain) |
| Moderate advisories | 1 | **0** |
| Low / Info advisories | 0 | **0** |
| Total `npm audit --omit=dev` entries | **12** | **3 (1 underlying CLI-only package)** |

### 2.2 Detailed Package Disposition Table

| Package | Prior -> Target | Dependency Path | Severity | Action & Runtime Exposure Assessment |
|---|---|---|---|---|
| `next` | `16.1.6` -> **`16.4.6`** | Direct (`package.json`) | Critical | **Fixed.** Non-breaking minor upgrade (`eslint-config-next` aligned to `16.4.6`). Resolves Windows RCE (`GHSA-p293-qw3h-jr36`), `use cache` RCE (`GHSA-673q-mjm6-r5xr`), Middleware/`proxy.ts` bypasses (`GHSA-492v-c6pp-mqqv`, `GHSA-26hh-7cqf-hhc6`, `GHSA-f3mh-rxg3-f5g2`), SSRF, XSS, cache poisoning, and DoS. |
| `postcss` | `8.4.31` -> patched via Next `16.4.6` | `next -> postcss` | High | **Fixed transitively** via `next@16.4.6`. |
| `sharp` | `0.34.5` -> patched via Next `16.4.6` | `next -> sharp` | High | **Fixed transitively** via `next@16.4.6`. |
| `source-map-js` | `1.2.1` -> patched (`>=1.2.2`) | `next -> postcss -> source-map-js` | High | **Fixed** via non-breaking `npm audit fix`. |
| `zod` | `3.25.76` -> **`4.6.7`** | Direct (`package.json`) | High | **Fixed (`GHSA-mrhx-c7xc-m3w5`).** Migrated all 8 validation/repository modules and `surrogate/route.ts` (`code: "custom"`, `z.treeifyError`, bounded collections & maps) to Zod 4 API. Verified `node_modules/zod` resolves `4.6.7` with zero `zod/v3` path. |
| `cross-spawn` | `7.0.6` -> patched (`>=7.1.0`) | `@prisma/client -> prisma -> @prisma/dev -> foreground-child` | Critical | **Fixed** via non-breaking `npm audit fix` + `prisma@7.10.1`. |
| `fast-uri` | `3.1.8` -> patched (`3.1.9`) | `@prisma/client -> prisma -> @prisma/dev -> ajv` | Moderate | **Fixed** via non-breaking `npm audit fix`. |
| `deepmerge-ts` | `7.1.5` -> patched (`>=8.0.0`) | `@prisma/client -> prisma -> @prisma/config` | High | **Fixed** via non-breaking `npm audit fix`. |
| `mysql2` | `3.15.3` -> patched (`>3.23.0`) | `@prisma/client -> prisma` | High | **Fixed** via non-breaking `npm audit fix`. |
| `prisma`, `@prisma/client`, `@prisma/adapter-pg` | `7.10.0` / `^7.5.0` -> **`7.10.1`** | Direct (`dependencies` & `devDependencies`) | High | **Aligned cleanly on latest stable Prisma 7 (`7.10.1`).** Avoided Prisma `8.0.0-rc.*` release-candidate tag. |
| `effect` (`@prisma/config` -> `prisma` chain) | `3.20.0` (retained) | `@prisma/client@7.10.1 -> prisma@7.10.1 -> @prisma/config@7.10.1 -> effect@3.20.0` | High (`GHSA-7589-6fvf-x4pw`) | **Residual Accepted CLI-Only Risk (Not Fixable Without Downgrading Prisma to `6.12.0`).** `npm audit fix --force` proposes breaking downgrade to `prisma@6.12.0`. `effect` is pulled strictly by `@prisma/config` (`prisma` CLI config loader) via `@prisma/client`'s peer dependency link; it is **not** imported by application runtime routes (`lib/`, `app/`, `proxy.ts`), which execute solely against `@prisma/client`, `@prisma/adapter-pg`, and `pg`. |

---

## 3. Legacy API Authorization & Payload Hardening

| Endpoint | Intended Caller & Enforcement | Auth / Tenant / Validation Controls | UI & Test Caller Alignment |
|---|---|---|---|
| `GET /api/v1/alerts` | Public / Dashboard read-only active triage feed | Read-only operational alert summary; emits no credentials or customer PII | Verified intact |
| `POST /api/v1/alerts` ([`app/api/v1/alerts/route.ts`](../app/api/v1/alerts/route.ts)) | **Municipal operator `lvl2+` only** (`authenticateMunicipalOperator(request, "lvl2")`) | `401` anonymous/tampered/revoked session; `403` `CUSTOMER` or `lvl1` (+ `recordUnauthorizedAccess`); `413`/`400` via `readBoundedJsonBody(..., { maxBytes: 32_768 })`; `503 PERSISTENCE_UNAVAILABLE` when DB down; audit event attributed to authenticated `opAuth.session.callSign` | [`AlertsSection.tsx`](../components/sections/AlertsSection.tsx) no longer fakes optimistic success on `401`/`403` and shows explicit authorization notice; updated `backend_service_tests.mjs`, `e2e_twin_tests.mjs`, `municipal_prisma_persistence_tests.mjs` |
| `GET /api/v1/models/custom` ([`app/api/v1/models/custom/route.ts`](../app/api/v1/models/custom/route.ts)) | Read-only Model Lab status & benchmark summary | Safe public projection (`projectSafePublicModelView`) omits `inferenceWeights`, `scaler`, and arbitrary metadata fields | Verified `ModelLabSection.tsx` gracefully uses client simulator defaults |
| `POST /api/v1/models/custom` ([`app/api/v1/models/custom/route.ts`](../app/api/v1/models/custom/route.ts)) | **`infer`: `lvl2+` municipal operator**; **Champion model upload: `lvl3` Incident Commander only** | `401` anonymous/tampered/revoked session; `403` `CUSTOMER`, `lvl1`, or `lvl2` attempting champion overwrite; streaming `256 KB` cap (`MODEL_UPLOAD_MAX_JSON_BODY_BYTES = 262_144`) + `32 KB` inference cap; Zod 4 `CustomModelUploadSchema` / `CustomModelInferInputSchema` finite numeric & array (`max(64)`) validation; `CUSTOM_MODEL_DEPLOYED` audit event | [`ModelLabSection.tsx`](../components/sections/ModelLabSection.tsx) surfaces clear `401`/`403` operator authorization errors |

**Known Single-Node Operational Limitation:** Custom champion uploads via `POST /api/v1/models/custom` currently update process-local `activeCustomModel` memory (appropriate for single-instance deployment; multi-replica deployments should externalize model registry storage in PostgreSQL/object storage before horizontal scaling).

---

## 4. Production Security Configuration Review

| Configuration Key / Area | Enforcement & Fail-Closed Behavior | Non-Secret Readiness / Verification |
|---|---|---|
| `JALNETRA_SESSION_SECRET` / `JALNETRA_PREVIOUS_SESSION_SECRET` | [`lib/security/auth.ts`](../lib/security/auth.ts): rejects missing, `<32` char, or known compromised keys; returns `null` fail-closed | `readiness.sessionSecretConfigured` |
| `JALNETRA_RATE_LIMIT_KEY` | [`lib/security/rateLimit.ts`](../lib/security/rateLimit.ts) & [`proxy.ts`](../proxy.ts): independent `>=32` char key required in production (no fallback to `JALNETRA_SESSION_SECRET` or static literals); rejects `/api/*` with `503 RATE_LIMIT_KEY_UNCONFIGURED` | `readiness.rateLimitKeyConfigured` |
| `JALNETRA_AUDIT_HASH_KEY` | [`lib/security/auditLog.ts`](../lib/security/auditLog.ts) & [`proxy.ts`](../proxy.ts): independent `>=32` char key required in production (no static literal fallback); domain-separated HMAC (`jalnetra-audit-id-v1:`); fails closed with `503 AUDIT_HASH_KEY_UNCONFIGURED` | `readiness.auditHashKeyConfigured` |
| `JALNETRA_DB_SSL_REJECT_UNAUTHORIZED` | [`lib/db.ts`](../lib/db.ts) & [`health/route.ts`](../app/api/v1/health/route.ts): strict TLS cert validation flag; in `NODE_ENV=production` against remote non-local DB hosts, `/api/v1/health?strict=true` fails readiness (`503`) if strict TLS verification is disabled | `readiness.dbSslStrictVerification` |
| `JALNETRA_TRUSTED_PROXY_CIDRS` | [`lib/security/orgAuth.ts`](../lib/security/orgAuth.ts): ignores spoofable `X-Forwarded-For` / `X-Real-IP` unless immediate peer matches allowlisted CIDRs | `readiness.trustedProxyConfigured` |
| `JALNETRA_PUBLIC_REGISTRATION_ENABLED` | [`app/api/v1/auth/register/route.ts`](../app/api/v1/auth/register/route.ts): fails closed with `403 REGISTRATION_DISABLED` unless explicitly `"true"` | `readiness.publicRegistrationEnabled` |
| Email Transport (`RESEND_API_KEY` + `JALNETRA_EMAIL_FROM` / `JALNETRA_EMAIL_WEBHOOK_URL`) | [`lib/security/emailDelivery.ts`](../lib/security/emailDelivery.ts): throws `503 EmailDeliveryUnavailableError` when unconfigured; blocks test transport in production | `readiness.emailProviderConfigured` |
| `ADMIN_API_KEY` & `TELEMETRY_INGESTION_KEY` | Constant-time `crypto.timingSafeEqual`; both fail closed when unconfigured | Verified in [`admin/seed`](../app/api/v1/admin/seed/route.ts), [`admin/users/[id]/status`](../app/api/v1/admin/users/%5Bid%5D/status/route.ts), [`sensors/observations`](../app/api/v1/sensors/observations/route.ts) |
| Security Headers & CSP | [`lib/security/headers.ts`](../lib/security/headers.ts) + [`next.config.ts`](../next.config.ts): omits `localhost`/`ws:` from `connect-src` in production; `X-Frame-Options: DENY`, `nosniff`, HSTS. (`'unsafe-inline'`/`'unsafe-eval'` remain for Next.js/Three.js shader runtime until nonce CSP phase.) | Verified in `milestone_e_readiness_tests.mjs` |

---

## 5. Complete Verification Outcomes (Post-Final-Edit Staging Run)

Executed sequentially against isolated `jalnetra_staging_pg` (PostgreSQL `15.8`, PostGIS `3.4.3`, `9/9` migrations, `3` GiST spatial indexes), followed by clean container removal via `scripts/staging-db.ps1 -Action down`:

| Check | Result | Observed Evidence |
|---|---|---|
| `npx prisma validate` & `npx prisma generate` | **PASS** | Schema valid; Prisma Client `v7.10.1` generated cleanly |
| `npx tsc --noEmit` | **PASS** | `0` errors across Next `16.4.6` & Zod `4.6.7` |
| `npm run lint:building-society` | **PASS** | `0` errors, `0` warnings |
| `npm run lint` | **PASS** | `0` errors, `106` pre-existing unused-var warnings (`0` new warnings) |
| `npm run build` | **PASS** | `Next.js 16.4.6` Turbopack production build compiled and prerendered cleanly |
| `npm test` (`25` suites) | **PASS** | **`318` passed, `0` failed, `0` skipped** (includes new [`tests/final_security_closure_tests.mjs`](../tests/final_security_closure_tests.mjs) `6/6`, covering Zod `4.6.7` bounds, streaming `413` without `Content-Length`, depth `400`, independent fail-closed HMAC keys, and `alerts`/`models/custom` RBAC/session revocation) |
| `npm run test:e2e:browser` | **PASS** | **`2/2` Playwright Chromium E2E tests passed (`1.0m`)** against production `next start` |
| `npm audit --omit=dev` | **COMPLETE** | `0 critical, 0 moderate, 3 high` (`effect@3.20.0` CLI-only transitive via `@prisma/config@7.10.1` -> `prisma@7.10.1`) |

---

## 6. Remaining Operational Prerequisites (Outside Repo Scope)

No engineering remediation items remain open. Transitioning to live public production requires only authorized external infrastructure & secrets provisioning:
1. Provision managed cloud PostgreSQL/PostGIS with PITR backups and inject `DATABASE_URL` + CA cert with `JALNETRA_DB_SSL_REJECT_UNAUTHORIZED="true"`.
2. Provision independent `>= 32`-character random secrets: `JALNETRA_SESSION_SECRET`, `JALNETRA_RATE_LIMIT_KEY`, `JALNETRA_AUDIT_HASH_KEY`, `ADMIN_API_KEY`, `TELEMETRY_INGESTION_KEY`.
3. Configure ingress `JALNETRA_TRUSTED_PROXY_CIDRS` and verify live transactional email (`RESEND_API_KEY` + `JALNETRA_EMAIL_FROM`, `SPF`/`DKIM`/`DMARC`) before enabling `JALNETRA_PUBLIC_REGISTRATION_ENABLED="true"`.
4. Run `npx prisma migrate deploy` against the provisioned production database and execute controlled release verification against `GET /api/v1/health?strict=true`.

# JALNETRA — Controlled Production Deployment & Transactional Email Runbook

**Mandatory Policy:** Keep `JALNETRA_PUBLIC_REGISTRATION_ENABLED="false"` throughout initial deployment. Never open public registration until production PostgreSQL, transactional email (`SPF`/`DKIM`/`DMARC` + live inbox delivery), monitoring, and tenant isolation are verified in production.

**Pre-Flight & Blueprint References:**
- Launch Preflight Report: [`final_production_launch_preflight_report.md`](./final_production_launch_preflight_report.md)
- Declarative Render Blueprint: [`render.yaml`](../render.yaml)
- Automated Smoke Verifier: [`scripts/production-smoke-check.mjs`](../scripts/production-smoke-check.mjs)

---

## 1. Transactional Email Pre-Flight Verification Checklist

Before setting `JALNETRA_PUBLIC_REGISTRATION_ENABLED="true"`:

1. **Sender Domain Ownership:** Configure dedicated sending subdomain/domain (e.g., `mail.<domain>`) inside Resend (or verified HTTPS relay).
2. **DNS Authentication Records:**
   - **SPF:** Valid `TXT` record authorizing Resend/provider relay IPs.
   - **DKIM:** Provider-issued RSA 2048-bit `CNAME` / `TXT` DKIM selectors verified `Verified`.
   - **DMARC:** `_dmarc.<domain>` `TXT` policy (`v=DMARC1; p=quarantine;` or `p=reject;` with reporting address).
3. **Provider Credentials:** Set `RESEND_API_KEY` and `JALNETRA_EMAIL_FROM="JALNETRA Security <no-reply@<verified-domain>>"` in hosting secret manager.
4. **Live External Verification Flows (Using Authorized Pilot Test Mailbox):**
   - **Registration Verification:** Temporarily enable test signup (or admin invite) -> confirm real inbox arrival, valid `https://` action URL pointing to `NEXT_PUBLIC_APP_URL`, single-use `POST /api/v1/auth/verify-email` (`200`), and replay rejection (`409`).
   - **Password Recovery:** Trigger `POST /api/v1/auth/recovery/request` -> confirm email delivery, confirm `recovery/confirm` resets password (`200`), verify all previous sessions immediately return `401`, and verify token replay returns `409`.
   - **Organization Invitations:** Send invitation -> confirm email arrival, accept with matching verified account (`200`), verify token replay returns `409` and expired invite returns `410`.
   - **Failure Semantics:** Confirm [`lib/security/emailDelivery.ts`](../lib/security/emailDelivery.ts) throws `EmailDeliveryUnavailableError` (`503`) if provider returns non-2xx or network error (no silent fake delivery).

---

## 2. 13-Step Controlled Release Strategy

1. **Infrastructure Provisioning:** Upgrade/provision paid Node web host (Render Starter/Standard or approved equivalent) and Managed PostgreSQL 15.8+ / PostGIS 3.4.x+ with automated encrypted backups + PITR.
2. **Pre-Release Database Backup & Validation:** Capture baseline cloud DB snapshot; verify PostGIS extension active (`SELECT postgis_version();`). **Never copy staging/DEMO rows or run `scripts/seed.sql` customer test accounts into live customer datasets.**
3. **Migration Review & Approval Gate:** Inspect every SQL file under `prisma/migrations/` (`9` migrations through `20261202000000_milestone_d_identity_and_rate_limiting`). Execute `npx prisma migrate deploy` against the direct (non-pooled) production admin DB URL **only after explicit owner sign-off**.
4. **Production Environment Configuration:** Populate all mandatory secrets per [`production_environment_variables.md`](./production_environment_variables.md) (`DATABASE_URL`, `JALNETRA_SESSION_SECRET`, `JALNETRA_RATE_LIMIT_KEY`, `JALNETRA_AUDIT_HASH_KEY`, `JALNETRA_DB_SSL_REJECT_UNAUTHORIZED="true"`, `NODE_EXTRA_CA_CERTS`, `NEXT_PUBLIC_APP_URL`, `ADMIN_API_KEY`, `TELEMETRY_INGESTION_KEY`, `RESEND_API_KEY`, `JALNETRA_EMAIL_FROM`, `JALNETRA_TRUSTED_PROXY_CIDRS`). Keep **`JALNETRA_PUBLIC_REGISTRATION_ENABLED="false"`** initially.
5. **Application Deployment Preparation:** Build clean commit on `main` (`npm ci && npm run build`) -> start (`npm run start`) with `NODE_ENV=production` (matching [`render.yaml`](../render.yaml)).
6. **Health, Auth Boundary & Security Header Smoke Tests:**
   - Execute `node scripts/production-smoke-check.mjs --url https://<production-origin>` (and pass `SMOKE_OPERATOR_CALLSIGN` / `SMOKE_OPERATOR_PASSCODE` via operator shell env to test login + logout revocation).
   - Verify `GET /api/v1/health?strict=true` returns HTTP `200`, `ready: true`, `database.connected: true`, `rateLimit.tableReady: true`, `readiness.sessionSecretConfigured: true`, `readiness.rateLimitKeyConfigured: true`, `readiness.auditHashKeyConfigured: true`, `readiness.dbSslStrictVerification: true`, `readiness.publicRegistrationEnabled: false`.
   - Verify `POST /api/v1/auth/register` returns HTTP `403 REGISTRATION_DISABLED`, unauthenticated `/api/v1/buildings`, `/api/v1/organizations`, `POST /api/v1/alerts`, and `POST /api/v1/models/custom` return HTTP `401`, and CSP excludes `localhost` (`connect-src`).
7. **Authentication & Admin Boundary Verification:** Verify unauthenticated tenant endpoints return `401`, customer accounts cannot hit `POST /api/v1/admin/seed` (`403`) or view PII in `/api/v1/admin/audit`, and municipal operator login works with configured `scrypt` credentials.
8. **Database Persistence Verification:** Verify `POST` -> `GET` round-trip under a controlled pilot test org/building (`DEMO` / smoke tag cleaned afterward).
9. **Tenant Isolation & Rate-Limit Verification:** Verify cross-organization requests return `403`, trusted proxy CIDR extracts real client IP (never honoring spoofed `X-Forwarded-For` from untrusted peers), and `rate_limit_buckets` increments (`X-RateLimit-Backend: postgres`).
10. **Live External Email Delivery Verification:** Execute Section 1 real-inbox checks for verification, password recovery, and organization invitation links.
11. **Monitoring & Backup Verification:** Confirm uptime monitor polling `/api/v1/health?strict=true`, PostgreSQL connection/disk/latency alerts, `503`/`429` log alerts, and verified PITR snapshot visibility.
12. **Rollback Readiness:** Confirm prior known-good image/commit tag in Render/host dashboard and verified pre-migration DB snapshot before opening customer traffic.
13. **Controlled Customer Onboarding:** Switch `JALNETRA_PUBLIC_REGISTRATION_ENABLED="true"` (or keep invite-only for initial pilot societies) after steps 1–12 pass 100%, onboard initial verified pilot societies, and monitor `429`/`503`/email error metrics closely for 48 hours.

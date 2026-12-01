# JALNETRA — Final Production Provisioning & Launch Preflight Report

**Status:** `PREFLIGHT READY — AWAITING EXPLICIT AUTHORIZATION FOR CLOUD PROVISIONING & DEPLOYMENT`  
**Date:** December 1, 2026  
**Verified Engineering Baseline:** `318/318` automated tests (`25/25` suites), `2/2` Playwright browser E2E tests, `Next.js 16.4.6`, `Prisma 7.10.1`, `Zod 4.6.7`, `0` critical and `0` moderate production advisories.  

---

## 1. Dependency Risk Closure (`effect@3.20.0` Inspection)

`npm audit --omit=dev` reports **3 HIGH chain entries** rooted at one transitive dependency (`effect@3.20.0`, `GHSA-7589-6fvf-x4pw`: ReDoS in `Schema.TemplateLiteral`) through `@prisma/config@7.10.1 -> prisma@7.10.1`.

### Direct Package & Build Artifact Inspection

| Inspection Target | Observed Result | Meaning |
|---|---|---|
| `npm ls effect @prisma/config prisma @prisma/client --omit=dev --all` | `@prisma/client@7.10.1 -> prisma@7.10.1 -> @prisma/config@7.10.1 -> effect@3.20.0` | `effect@3.20.0` enters solely via `prisma` CLI's config loader (`@prisma/config`). |
| [`node_modules/@prisma/client/package.json`](../node_modules/@prisma/client/package.json) | `dependencies`: `{ "@prisma/client-runtime-utils": "7.10.1" }` (zero dependencies of its own); `"prisma": "*"` is marked `peerDependenciesMeta.prisma.optional = true`. | `@prisma/client` runtime does **not** depend on or load `prisma` CLI or `@prisma/config`. |
| [`node_modules/@prisma/adapter-pg/package.json`](../node_modules/@prisma/adapter-pg/package.json) | Depends only on `pg`, `postgres-array`, `@types/pg`, `@prisma/driver-adapter-utils`. | Zero transitive path to `effect` or `@prisma/config`. |
| Application Source Scan (`app/`, `lib/`, `proxy.ts`) | **0 matches** for `effect`, `@prisma/config`, or `Schema.TemplateLiteral`. | No API route, Server Component, or middleware imports `effect`. |
| Production Build Traces (`78` `.next/**/*.nft.json` + `.next/required-server-files.json`) | **0 matches** across all `78` route trace manifests. | `next start` route tracing excludes `prisma`, `@prisma/config`, and `effect`. |
| Compiled Server Artifacts (`.next/server/` — `1,043` files) | **`NEXT_SERVER_EFFECT_REFERENCES=0`** across compiled chunks, manifests, and route bundles. | `effect@3.20.0` is **not** present in any compiled Next.js server runtime bundle. |

### Deployed Dependency Tree vs. Runtime Reachability Assessment
- **On-disk in single-stage Render build (`npm ci && npm run build`):** Because `prisma@7.10.1` is required at build time for `prisma generate` and offline CLI `prisma migrate deploy` (loading `prisma.config.ts`), `node_modules/@prisma/config` and `node_modules/effect@3.20.0` remain on disk unless pruned afterward (`npm prune --omit=dev` retains `prisma` if peer resolution preserves it; `--omit=peer` or multi-stage runtime pruning removes it completely because `prisma` is an optional peer).
- **Runtime reachability:** **Unreachable from HTTP requests (`0` route/chunk/trace references).** No user-controlled string ever reaches `effect`'s `Schema.TemplateLiteral`.
- **Decision:** Explicitly retain `prisma@7.10.1` + `@prisma/client@7.10.1`. Do **not** run `npm audit fix --force` (which attempts a breaking downgrade to `prisma@6.12.0`) and do **not** move to `prisma@8.0.0-rc.*` release candidates. Track future Prisma 7.x patches after launch to retire the audit entry cleanly.

---

## 2. Production Infrastructure Configuration

### 2.1 Render Web Service Blueprint ([`render.yaml`](../render.yaml))
Prepared declaratively in repository root (non-provisioning until explicitly applied):
- **Service Type / Name / Plan:** `web` (`jalnetra-web`, Node runtime, paid `starter` minimum for always-on telemetry, `pg.Pool`, and `proxy.ts` availability — never free tier).
- **Build & Start Commands:** `buildCommand: npm ci && npm run build`, `startCommand: npm run start`.
- **Health Check:** `healthCheckPath: /api/v1/health?strict=true`.
- **Safe Non-Secret Defaults Pinned in Blueprint:** `NODE_ENV=production`, `JALNETRA_PUBLIC_REGISTRATION_ENABLED="false"`, `JALNETRA_DB_SSL_REJECT_UNAUTHORIZED="true"`.
- **Protected Secrets (`sync: false`):** All credentials, database URL, app origin, email keys, and proxy CIDRs require out-of-band secret injection in the Render Dashboard.

### 2.2 Managed PostgreSQL + PostGIS Specification

| Control | Required Production Specification |
|---|---|
| **Engine & Spatial Extension** | PostgreSQL `15.8+` (`15.x` LTS / verified `16.x`) with `postgis` `3.4.x+` (`CREATE EXTENSION IF NOT EXISTS postgis`). |
| **Strict TLS & CA Cert** | `sslmode=require` in `DATABASE_URL`, `JALNETRA_DB_SSL_REJECT_UNAUTHORIZED="true"`, and `NODE_EXTRA_CA_CERTS` pointing to the cloud provider root CA PEM (checked by `readiness.dbSslStrictVerification` on `/api/v1/health`). |
| **Connection Pooling** | Size DB `max_connections` >= `(web_replicas * 10) + 15` (`lib/db.ts` uses `pg.Pool({ max: 10 })`). Keep a dedicated direct non-pooled admin connection URL for `npx prisma migrate deploy` (avoid PgBouncer transaction mode for DDL migrations). |
| **Persistent Storage** | Managed persistent SSD volume (>= `20 GB` initial with auto-expand); never ephemeral disk. Required for `water_ledger_entries`, `performance_ratings`, `security_audit_logs`, and WAL-logged `rate_limit_buckets`. |
| **Automated Backups & PITR** | Automated daily encrypted snapshots + continuous WAL Point-in-Time Recovery (`>= 7–30 days` retention). |
| **Monitoring & Alerts** | Uptime polling on `/api/v1/health?strict=true`, alerts on HTTP `503` / `429` spikes, PostgreSQL CPU/disk (`> 80%`), connection saturation (`> 80%`), slow queries (`> 500 ms`), and backup/WAL failure alarms. |

---

## 3. Production Secrets Provisioning Instructions

Never reuse staging/CI keys, never print secrets to logs, and **never modify `.env` for production deployment**. Generate independent secrets offline in an operator shell and inject directly into Render Environment Variables:

```bash
# Run locally inside an authorized operator terminal (values never pasted into git/chat):
openssl rand -hex 32   # 1. JALNETRA_SESSION_SECRET
openssl rand -hex 32   # 2. JALNETRA_RATE_LIMIT_KEY (must be independent)
openssl rand -hex 32   # 3. JALNETRA_AUDIT_HASH_KEY (must be independent)
openssl rand -hex 32   # 4. ADMIN_API_KEY
openssl rand -hex 32   # 5. TELEMETRY_INGESTION_KEY
```

| Variable | Provisioning Guidance |
|---|---|
| `JALNETRA_SESSION_SECRET` | Unique 64-char hex secret (`>= 32` chars; never placeholder words). Fail-closed in [`lib/security/auth.ts`](../lib/security/auth.ts). |
| `JALNETRA_RATE_LIMIT_KEY` | Dedicated 64-char hex secret independent of `JALNETRA_SESSION_SECRET`. Fail-closed `503 RATE_LIMIT_KEY_UNCONFIGURED` in [`proxy.ts`](../proxy.ts). |
| `JALNETRA_AUDIT_HASH_KEY` | Dedicated 64-char hex secret independent of session/rate-limit keys. Fail-closed `503 AUDIT_HASH_KEY_UNCONFIGURED` in [`proxy.ts`](../proxy.ts) & [`auditLog.ts`](../lib/security/auditLog.ts). |
| `ADMIN_API_KEY` | Independent 64-char hex key for `POST /api/v1/admin/seed` and `PATCH /api/v1/admin/users/[id]/status`. |
| `TELEMETRY_INGESTION_KEY` | Independent 64-char hex bearer secret for edge sensor ingestion (`POST /api/v1/sensors/observations`). |
| `RESEND_API_KEY` | Scoped Resend API token with sending permission strictly for the verified production domain. |
| `JALNETRA_TRUSTED_PROXY_CIDRS` | Exact comma-separated ingress CIDR(s) of Render / CDN edge proxy (`extractTrustedClientIp` ignores `X-Forwarded-For` from untrusted peers). |
| `JALNETRA_OPERATOR_CREDENTIALS_JSON` | Salted `scrypt` hashes generated for named municipal operators (`lvl1`/`lvl2`/`lvl3`), or `"[]"` if customer-only. |

*(Full inventory documented in [`docs/production_environment_variables.md`](./production_environment_variables.md).)*

---

## 4. Transactional Email Verification Checklist (Resend)

**Mandatory Policy:** `JALNETRA_PUBLIC_REGISTRATION_ENABLED` MUST remain `"false"` until every item below succeeds against a real external mailbox:

- [ ] **Sender Domain Verified in Resend:** Dedicated sending subdomain/domain added and showing `Verified`.
- [ ] **SPF Record:** DNS `TXT` record includes Resend's authorized SPF mechanism without exceeding the 10-lookup limit.
- [ ] **DKIM Record:** Resend 2048-bit RSA DKIM `CNAME`/`TXT` selectors verified in DNS and Resend dashboard.
- [ ] **DMARC Record:** `_dmarc.<domain>` `TXT` policy active (`p=quarantine` or `p=reject`, reporting address configured).
- [ ] **Sender Identity Header:** `JALNETRA_EMAIL_FROM` configured cleanly (e.g. `JALNETRA Security <no-reply@<verified-domain>>`) matching verified Resend domain + `NEXT_PUBLIC_APP_URL` set to canonical `https://` origin.
- [ ] **Registration Verification Flow:** Pilot verification email delivers to external inbox -> `https://` verification link succeeds (`POST /api/v1/auth/verify-email` `200`) -> token replay returns `409`.
- [ ] **Password Recovery Flow:** `POST /api/v1/auth/recovery/request` delivers email -> `recovery/confirm` resets password (`200`) -> prior session cookie immediately returns `401` -> token replay returns `409`.
- [ ] **Organization Invitation Flow:** Invitation email arrives -> acceptance succeeds (`200`) for matching verified user -> mismatch/replay returns `403`/`409`/`410`.

---

## 5. Database Migration Readiness Checklist

**Pre-Execution Gate (Do NOT run against production without explicit deployment sign-off):**

1. **Migration Inventory (`9/9` Additive Files in Chronological Order):**
   1. `20261129_add_building_society_foundation` (organizations, buildings, assessments, assets, ledger, maintenance_tasks)
   2. `20261130_checkpoint2_society_and_shared_assets` (`ON DELETE RESTRICT` FKs, shared asset constraints)
   3. `20261130_checkpoint3_water_ledger` (ledger columns, `corrects_entry_id` FK, `water_ledger_cost_nonneg_chk`)
   4. `20261130_checkpoint4_storage_scenarios` (`storage_optimization_scenarios` table & checks)
   5. `20261130_checkpoint5_maintenance_intelligence` (`asset_inspections`, `maintenance_work_orders`, `maintenance_schedules`)
   6. `20261130_checkpoint6_performance_ratings` (`performance_ratings` & 5-dimension snapshot checks)
   7. `20261130_phase1_fix_ledger_correction_constraint` (replaces legacy non-negative check with `water_ledger_volume_signed_rule_chk`)
   8. `20261201000000_municipal_postgis_baseline` (`CREATE EXTENSION IF NOT EXISTS postgis`, 12 municipal tables, 3 spatial GiST indexes: `wards_geom_gist_idx`, `catchment_sites_geom_gist_idx`, `sensor_nodes_geom_gist_idx`)
   9. `20261202000000_milestone_d_identity_and_rate_limiting` (`customer_users`, `user_sessions`, `account_recovery_tokens`, `organization_invitations`, `security_audit_logs`, WAL-logged `rate_limit_buckets`)
2. **Database Target & Pre-Migration Snapshot:** Verify exact production hostname/DB name (never staging/local URL), verify automated backups + manual pre-migration snapshot taken before running DDL, and verify direct non-pooled admin connection URL is used for `npx prisma migrate deploy`.
3. **PostGIS & Constraint Checks Post-Migrate:** Confirm `SELECT postgis_version();`, confirm all `9` rows in `_prisma_migrations` have `finished_at IS NOT NULL`, confirm `3` spatial GiST indexes + `rate_limit_buckets` `relpersistence = 'p'`, and ensure **zero staging `scripts/seed.sql` DEMO records** are injected into live customer databases.
4. **Rollback & Recovery Strategy:** Migrations are forward-only DDL. If any migration fails mid-apply, halt writes (`JALNETRA_PUBLIC_REGISTRATION_ENABLED="false"`), inspect `_prisma_migrations`, **never** run `prisma migrate resolve` blindly, and either restore the pre-migration snapshot / PITR timestamp cleanly or deploy an audited corrective forward migration.

---

## 6. Production Smoke-Test Plan & Verification Script

Automated non-destructive smoke verifier created at [`scripts/production-smoke-check.mjs`](../scripts/production-smoke-check.mjs) (`--url <https-origin>`) and paired with authenticated domain round-trip verification after deployment:

| Area | Verification Procedure | Expected Outcome |
|---|---|---|
| **Health & Readiness** | `GET /api/v1/health?strict=true` (automated in `production-smoke-check.mjs`) | HTTP `200`, `ready: true`, `database.connected: true`, `rateLimit.tableReady: true`, `sessionSecretConfigured: true`, `rateLimitKeyConfigured: true`, `auditHashKeyConfigured: true`, `dbSslStrictVerification: true`, `publicRegistrationEnabled: false`. |
| **Security Headers & Registration Gate** | Check headers & `POST /api/v1/auth/register` (automated) | `X-Frame-Options: DENY`, `nosniff`, HSTS present, no `localhost` in CSP `connect-src`; registration returns `403 REGISTRATION_DISABLED`. |
| **Authentication & Revocation** | `SMOKE_OPERATOR_CALLSIGN`/`PASSCODE` login -> `/auth/session` -> `/auth/logout` -> `/auth/session` (automated) | Login sets `HttpOnly; Secure; SameSite=Lax` cookie; logout immediately invalidates token (`authenticated: false`). |
| **Organization Isolation & Core Flows** | Controlled pilot tenant creation -> Building assessment -> Water ledger (positive + signed negative correction) -> Storage optimization -> Asset inspection/schedule -> 5-dimension `RATED` evaluation -> cross-tenant probe | Same-org workflows persist cleanly (`201`/`200`), cross-org access fails `403 FORBIDDEN`, and pilot test org/rows are cleaned post-check. |
| **Distributed Rate Limiting** | Check `X-RateLimit-Backend: postgres` and confirm `rate_limit_buckets` increments + repeated auth requests trigger `429 RATE_LIMIT_EXCEEDED` | Consistent multi-worker Postgres enforcement; `JALNETRA_TEST_RATE_LIMIT_BYPASS` remains unset. |
| **Email Delivery** | Live Resend test to pilot inbox across verification, recovery, and invitation links | Inbox delivery confirmed via SPF/DKIM/DMARC before opening registration. |
| **Backup Verification** | Trigger/verify initial managed snapshot & PITR timeline status after migration (`pg_dump`/`pg_restore` parity confirmed in staging via `scripts/staging-backup-restore-drill.ps1`) | Encrypted snapshot healthy and PITR timeline active. |

---

## 7. Remaining External Actions Before Live Launch

All application engineering and repository preflight deliverables are complete. Remaining external operations awaiting explicit owner authorization:
1. Un-suspend / provision paid Render Web Service (`render.yaml`) and Managed PostgreSQL `15.8+` + PostGIS `3.4.x+` with PITR backups + CA certificate.
2. Generate and inject all independent production secrets and exact `JALNETRA_TRUSTED_PROXY_CIDRS`.
3. Configure Resend DNS (`SPF`, `DKIM`, `DMARC`) and sender identity (`RESEND_API_KEY`, `JALNETRA_EMAIL_FROM`).
4. Capture pre-migration DB snapshot and execute `npx prisma migrate deploy` (when explicitly authorized).
5. Run `node scripts/production-smoke-check.mjs --url https://<production-domain>`, verify live Resend inbox flows & backups, and only then decide when to enable `JALNETRA_PUBLIC_REGISTRATION_ENABLED="true"`.

# JALNETRA — Milestone E Production Readiness Plan

**Objective:** Evaluate and harden JALNETRA for transition from isolated staging verification (`PostgreSQL 15.8 + PostGIS 3.4.3`, `310/310` tests, `2/2` Playwright E2E) to a managed production deployment without adding new product features or executing unapproved live deployment mutations.

---

## 1. Execution Workstreams

1. **Hosting & Database Architecture Analysis:** Audit documented Render + Supabase architecture, evaluate connection pooling, TLS verification, secret management, rollback, and scaling ([`milestone_e_infrastructure_architecture.md`](./milestone_e_infrastructure_architecture.md)).
2. **Environment & Secrets Inventory:** Document mandatory/optional secrets and proxy/email settings without recording real secrets ([`production_environment_variables.md`](./production_environment_variables.md)).
3. **Security Hardening & Dependency / Lint Audit:**
   - Gate public self-registration behind opt-in `JALNETRA_PUBLIC_REGISTRATION_ENABLED` (`403 REGISTRATION_DISABLED` when off).
   - Restrict CSP `http://localhost:*` / `ws://localhost:*` sockets strictly to non-production in [`lib/security/headers.ts`](../lib/security/headers.ts).
   - Add configurable TLS CA verification (`JALNETRA_DB_SSL_REJECT_UNAUTHORIZED`) in [`lib/db.ts`](../lib/db.ts).
   - Replace raw `x-forwarded-for` parsing in [`app/api/v1/alerts/route.ts`](../app/api/v1/alerts/route.ts) with `extractTrustedClientIp`.
   - Expose non-secret readiness check [`GET /api/v1/health`](../app/api/v1/health/route.ts).
   - Classify all ESLint warnings, fix all 6 `react-hooks/exhaustive-deps` warnings without rule suppression, and audit production dependencies via `npm audit --omit=dev`.
4. **Backup & Restore Verification:** Execute real staging `pg_dump` / `pg_restore` drill ([`scripts/staging-backup-restore-drill.ps1`](../scripts/staging-backup-restore-drill.ps1)) proving restoration across all Milestone A–D tables, GiST spatial indexes, and WAL `rate_limit_buckets`.
5. **Production-Like Release Testing & Operations Documentation:** Run [`tests/milestone_e_readiness_tests.mjs`](../tests/milestone_e_readiness_tests.mjs), full 24-suite `npm test`, and Playwright E2E, then document deployment, backup/recovery, incident response, and final go/no-go verdict.

---

## 2. Strict Stop Boundaries
Zero paid cloud resource provisioning, zero production DB reads/writes, zero production migrations, zero real secret injection, zero GitHub pushes, and zero DNS edits are performed in Milestone E.

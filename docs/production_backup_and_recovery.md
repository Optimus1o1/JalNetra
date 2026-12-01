# JALNETRA — Production Backup & Disaster Recovery Specification

**Verified Staging Drill Script:** [`scripts/staging-backup-restore-drill.ps1`](../scripts/staging-backup-restore-drill.ps1)  
**Verified Baseline:** PostgreSQL 15.8 + PostGIS 3.4.3 (`9/9` Prisma migrations, `3` PostGIS GiST indexes, WAL-logged `rate_limit_buckets`).

---

## 1. Backup Policy & Recovery Objectives

| Policy Control | Production Requirement | Implementation Standard |
|---|---|---|
| **Backup Frequency** | Continuous WAL archiving + automated daily full snapshot | Managed cloud PostgreSQL WAL streaming + 24h snapshot schedule (e.g., Supabase Pro / AWS RDS / Render Managed PG Pro) |
| **Retention Period** | 7–30 days PITR WAL logs + >= 30 days encrypted daily snapshots; >= 90 days pre-release migration snapshots | Long enough to detect silent data corruption or failed deployments |
| **Encryption** | AES-256 encryption at rest + TLS encrypted backup transport (`pg_dump` archives encrypted before off-site storage) | Never store unencrypted `.dump` / `.sql` customer snapshots on shared drives or git |
| **Access Control** | Least-privilege DBA / Platform Owner IAM role only; zero CI/developer access to live customer backups | Audit backup restore & download actions in cloud provider logs |
| **Target RPO (Recovery Point Objective)** | **<= 5 minutes** (with continuous WAL PITR); <= 24h on daily-snapshot-only plans (upgrade to PITR before live billing/compliance use) | Continuous WAL archiving ensures near-zero ledger transaction loss |
| **Target RTO (Recovery Time Objective)** | **<= 30 minutes** for database restoration + Next.js service reconnect | Verified via `pg_restore` drill + zero-state stateless Node web tier |
| **Point-in-Time Recovery (PITR)** | Mandatory for production multi-tenant customer tier | Allows exact timestamp rollback before destructive incident or bad backfill |

---

## 2. Staging Backup & Restore Drill Evidence (Verified Executed)

Executed [`scripts/staging-backup-restore-drill.ps1`](../scripts/staging-backup-restore-drill.ps1) against isolated local PostgreSQL 15.8 + PostGIS 3.4.3 (`jalnetra_staging_pg`):

1. Seeded synthetic `DEMO-DRILL-*` fixtures across all core tables (including signed `-1500 L` negative water-ledger correction under `water_ledger_volume_signed_rule_chk` and WAL-logged `rate_limit_buckets`).
2. Executed `pg_dump -Fc -f /tmp/jalnetra_drill.dump` inside PostgreSQL 15.8.
3. Created an empty target database `jalnetra_restore_drill` with `CREATE EXTENSION IF NOT EXISTS postgis;` and executed `pg_restore`.
4. Verified exact source-to-restored parity on **`jalnetra_restore_drill`**:
   - `customer_users`: source=1, restored=1
   - `organization_memberships`: source=1, restored=1
   - `buildings`: source=1, restored=1
   - `water_ledger_entries`: source=2, restored=2 (with `negative_correction=-1500` preserved)
   - `asset_inspections`: source=1, restored=1
   - `maintenance_schedules`: source=1, restored=1
   - `maintenance_work_orders`: source=1, restored=1
   - `performance_ratings`: source=1, restored=1
   - `security_audit_logs`: source=1, restored=1
   - `rate_limit_buckets`: source=1, restored=1 (`relpersistence = 'p'` WAL-logged verified)
   - PostGIS spatial/table indexes verified (`gist=9` GiST index entries across tables, `migrations=9` finished `_prisma_migrations` rows).
5. Cleaned up temporary dump, target restore DB, and synthetic fixtures (`RESTORE_DRILL_RESULT=PASS`).

*Quarterly Production Drill Cadence:* Repeat this restore verification drill into an isolated non-production restore target at least quarterly and prior to major migrations.

---

## 3. Database Migration Recovery Procedure

1. **Before Any Production Migration:**
   - Capture an explicit pre-migration snapshot (`manual snapshot` in cloud console or `pg_dump -Fc` to encrypted vault).
   - Inspect exact SQL inside `prisma/migrations/<id>/migration.sql` for locks, constraints, and backward compatibility.
2. **If a Migration Fails Mid-Execution:**
   - Keep `JALNETRA_PUBLIC_REGISTRATION_ENABLED="false"` and stop new write traffic / maintenance-page web tier if partial DDL occurred.
   - Inspect `_prisma_migrations` (`finished_at IS NULL` or `rolled_back_at`).
   - Do **not** run `prisma migrate resolve` blindly. Either apply the verified forward fix migration OR restore the pre-migration snapshot/PITR timestamp cleanly into a replacement database and swap `DATABASE_URL`.

---

## 4. Zero-Downtime Session Secret Rotation Procedure

Implemented cleanly in [`lib/security/auth.ts`](../lib/security/auth.ts) (`getValidatedPreviousSessionSecret`):
1. Copy the current `JALNETRA_SESSION_SECRET` into `JALNETRA_PREVIOUS_SESSION_SECRET`.
2. Generate a new cryptographically random `JALNETRA_SESSION_SECRET` (`openssl rand -hex 32`) and update both secrets in hosting secret manager; restart/roll application replicas.
3. During the grace window (session TTL = `4 hours`), new logins sign with the new `JALNETRA_SESSION_SECRET` while existing valid cookies signed with `JALNETRA_PREVIOUS_SESSION_SECRET` continue verifying cleanly.
4. Wait >= 4 hours (`SESSION_MAX_AGE_SECONDS = 4 * 60 * 60`), then delete `JALNETRA_PREVIOUS_SESSION_SECRET` and roll replicas. Any leaked legacy token immediately fails verification (`401`).
*(Note: For emergency compromise revocation across all sessions, clear `JALNETRA_PREVIOUS_SESSION_SECRET` immediately and execute `UPDATE user_sessions SET revoked_at = clock_timestamp(), revoked_reason = 'SECRET_ROTATION' WHERE revoked_at IS NULL;`)*

# JALNETRA — Milestone E Production Infrastructure & Managed Database Architecture

**Status:** Pre-Deployment Architecture & Database Specification (No Cloud Resources Provisioned)  
**Scope:** Application hosting evaluation, managed PostgreSQL + PostGIS database specification, TLS, connection pooling, rollback, and scaling for JALNETRA's production rollout.

---

## 1. Evidence-Backed Hosting Baseline

From repository artifacts ([`final_release_operations_report.md`](./final_release_operations_report.md), [`README.md`](../README.md), and [`package.json`](../package.json)):

- **Recorded Historical Application Host:** **Render Web Service** (`jalnetra-xam9`, Node.js runtime executing `npm run start`, built via `npm install; npm run build`, auto-deploy from `main`). Service state was previously recorded as `suspended` on Render's free-tier hours quota.
- **Recorded Historical Database Host:** **Supabase Managed PostgreSQL 15.8 + PostGIS 3.4.2** (`aws-east`, TLS connection). Reachability from local development sandboxes is network-gated / offline (`ENOTFOUND`), and **zero production migrations or reads were run against Supabase** during Milestones B–E.
- **Repository Configuration Note:** No `render.yaml`, `vercel.json`, or `Dockerfile` exists yet in the repository; runtime configuration uses Node.js 20/24+ with `next start` and Prisma v7 (`@prisma/adapter-pg` + `pg` pool).

---

## 2. Application Hosting Architecture Comparison

| Option | Runtime Fit (`proxy.ts`, `pg` Pool, Next.js 16) | Proxy & Trusted IP (`JALNETRA_TRUSTED_PROXY_CIDRS`) | Scaling & Rollback | Cost / Risk Tradeoff | Recommendation |
|---|---|---|---|---|---|
| **Option A: Render Web Service (Paid Starter/Standard Plan)** | Native long-lived Node.js container (`npm run start`); preserves singleton `pg.Pool` (`max: 10`), zero cold-start socket churn, full support for Node `crypto.scryptSync` & Next.js `proxy.ts` | Render ingress sits behind CloudFlare / Render load balancers (`X-Forwarded-For` unwrapping requires setting `JALNETRA_TRUSTED_PROXY_CIDRS` to verified ingress CIDRs, or preferring Render `true-client-ip` / proxy verification) | Native instant release rollback to prior immutable Docker/build slug in Render Dashboard; horizontal autoscaling supported on paid tiers | Free tier sleeps & has monthly hour limits (unusable for production telemetry & auth). Requires paid tier (`Starter`/`Standard`) for always-on availability | **Recommended (Continuity Match)** — Directly matches documented `jalnetra-xam9` target with persistent Node `pg.Pool` |
| **Option B: Vercel (Serverless / Fluid Compute) + External Pooled PG** | Requires external HTTP/transaction connection pooler (PgBouncer / Supavisor) to avoid exhausting Postgres `max_connections` under serverless concurrency spikes | Edge/CDN `x-forwarded-for` chain; requires configuring `JALNETRA_TRUSTED_PROXY_CIDRS` | Instant immutable deployment promotion & 1-click alias rollback; built-in DDoS & automatic HTTPS | Higher connection-pool sensitivity with direct `pg.Pool` + Prisma PG adapter; `JALNETRA_RATE_LIMIT` DB round-trips per serverless invocation add latency | Viable secondary option if paired with transaction-mode PgBouncer and Fluid Compute |
| **Option C: Containerized VPS / Cloud Run / Fly.io** | Full Docker control over Node runtime & `NODE_EXTRA_CA_CERTS` | Direct control over Nginx / Caddy / Envoy reverse proxy CIDR (`172.16.0.0/12`, `10.0.0.0/8`) | Blue/green or digest rollback; multi-instance horizontal scaling backed by WAL-logged `rate_limit_buckets` | Higher operational overhead (manual OS patching, cert renewal if custom VM) | Suitable if municipal IT requires on-prem / sovereign VPC hosting |

---

## 3. Managed PostgreSQL + PostGIS Production Specification

JALNETRA Milestones B–E are verified against **PostgreSQL 15.8 + PostGIS 3.4.3** (staging) and recorded historically on **PostgreSQL 15.8 + PostGIS 3.4.2** (Supabase).

| Parameter | Production Requirement | Rationale / Code Reference |
|---|---|---|
| **Engine & Extensions** | **PostgreSQL 15.8+** (15.x LTS or 16.x verified pre-deploy) with **`postgis` 3.4.x+** (`CREATE EXTENSION IF NOT EXISTS postgis`) | Staging verified `PostgreSQL 15.8` + `PostGIS 3.4.3`; all 3 spatial GiST indexes (`wards_geom_gist_idx`, `catchment_sites_geom_gist_idx`, `sensor_nodes_geom_gist_idx`) and `postgis_version()` health probe require PostGIS active |
| **Storage & Persistence** | Managed SSD/NVMe persistent block volume (>= 20 GB initial, auto-expand enabled; **never** ephemeral container disks) | Durable storage for append-only `water_ledger_entries`, `performance_ratings`, `security_audit_logs`, and **WAL-logged** `rate_limit_buckets` (`relpersistence = 'p'`) |
| **TLS Encryption** | Encrypted in transit (`sslmode=require` / CA-verified TLS) + provider encryption at rest (AES-256 KMS) | [`lib/db.ts`](../lib/db.ts) supports strict certificate validation when `JALNETRA_DB_SSL_REJECT_UNAUTHORIZED="true"` with `NODE_EXTRA_CA_CERTS` / provider root CA |
| **Connection Pooling** | Session-mode / transaction-safe pool sizing calibrated to `pg.Pool({ max: 10 })` per Node replica (`N_replicas * 10 + 10 headroom < DB max_connections`) | Dedicated direct non-pooled admin connection URL reserved strictly for `npx prisma migrate deploy` (PgBouncer transaction pooling can break advisory locks during migrations) |
| **Backups & PITR** | Daily automated encrypted snapshots + continuous WAL archiving (**Point-in-Time Recovery / PITR** >= 7–30 days on Supabase Pro / AWS RDS / Render Managed PG Pro) | Enables recovery to exact pre-incident timestamp without relying solely on midnight snapshots |
| **Monitoring** | Active alerts on connection pool saturation (> 80%), CPU/IOPS, disk space (> 80%), slow queries (> 500 ms), replication/WAL lag, and failed backups | Supported by [`GET /api/v1/health?strict=true`](../app/api/v1/health/route.ts) database latency & `rate_limit_buckets` check |
| **Migration Strategy** | **Forward-only additive `npx prisma migrate deploy`** gated by mandatory pre-migration backup snapshot & SQL diff review; **never** `prisma db push` or staging DEMO seed scripts (`scripts/seed.sql` / `DEMO` rows must never enter customer production) | Ensures schema parity with [`prisma/schema.prisma`](../prisma/schema.prisma) across all 9 migrations |
| **Restore Procedure** | Provision clean target DB + `CREATE EXTENSION postgis;` -> restore snapshot / PITR -> verify 9 `_prisma_migrations` + 3 GiST indexes + WAL `rate_limit_buckets` + ledger balance closure -> run `/api/v1/health?strict=true` smoke test | Proven cleanly via [`scripts/staging-backup-restore-drill.ps1`](../scripts/staging-backup-restore-drill.ps1) |

---

## 4. Production Deployment Controls Not Yet Provisioned

The following actions remain **unexecuted** until explicit user deployment authorization:
- Upgrading / un-suspending Render service (or selecting an alternative host) and configuring paid tier persistent compute.
- Provisioning or upgrading the production Supabase / Managed PostgreSQL + PostGIS instance with PITR backups enabled.
- Applying reviewed `prisma/migrations/*` to production database.

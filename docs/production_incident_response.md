# JALNETRA — Production Monitoring, Observability & Incident Response Runbook

**Readiness Endpoint:** [`GET /api/v1/health`](../app/api/v1/health/route.ts) (`?strict=true` returns HTTP `503` if PostgreSQL, `rate_limit_buckets`, or session signing config fails).

---

## 1. Critical Telemetry, Alerts & Thresholds

| Signal | Data Source | Warning / Critical Alert Threshold | Automated / Immediate Behavior |
|---|---|---|---|
| **Application Availability** | External uptime monitor polling `GET /api/v1/health?strict=true` every 60s | Critical on >= 2 consecutive non-200 (`503` / timeout) probes | Pages on-call engineer; separates Next.js process crash vs DB degradation |
| **API 5xx & `503` Rate** | Reverse proxy / platform HTTP logs + `rate_limit_backend_unavailable` responses | Warn > 1% over 5m; Critical > 5% or any sustained `503` on auth/ledger tiers | Auth/registration/recovery/write rate-limiters fail closed (`503`) rather than allowing unthrottled brute force |
| **HTTP `429` Rate-Limit Surge** | `proxy.ts` headers (`X-RateLimit-Backend: postgres`) + `security_audit_logs` (`event_type = 'RATE_LIMIT_EXCEEDED'`) | Warn > 50/min on `auth_login` / `auth_register`; Critical on sustained distributed flood | Inspect anonymized `bucket_key` prefixes & proxy IP config (`JALNETRA_TRUSTED_PROXY_CIDRS`); never inspect/log raw IPs outside privacy policy |
| **Authentication Failures & Lockouts** | `security_audit_logs` (`AUTH_FAILURE`, `AUTH_LOCKOUT`, `UNAUTHORIZED_ACCESS`) | Warn > 25 `AUTH_FAILURE` / 5m; Critical >= 5 `AUTH_LOCKOUT` or repeated `UNAUTHORIZED_ACCESS` on `/api/v1/admin/*` | 5 wrong customer passwords automatically trigger `423 ACCOUNT_LOCKED` (5m DB lockout) |
| **PostgreSQL Connections & Latency** | Cloud DB console + `/api/v1/health` `database.latencyMs` | Warn > 75% `max_connections` or health latency > 250ms; Critical > 90% connections or > 1000ms | Check pool saturation (`max: 10` per replica) and long-running transactions |
| **Failed Transactions / Check Constraints** | Application stderr + `security_audit_logs` | Any unexpected SQL `500` or surge in `409` / `23514` errors | Inspect route validation & migration parity |
| **Rate-Limit Table Growth & Activity** | `SELECT COUNT(*), COUNT(*) FILTER (WHERE expires_at < NOW()) FROM rate_limit_buckets;` | Warn if table exceeds 100k rows despite bounded cleanup | Bounded `LIMIT 500` sweep runs automatically inside `checkDistributedRateLimit` |
| **Transactional Email Delivery Failures** | Application stderr + HTTP `503 EMAIL_DELIVERY_UNAVAILABLE` | Critical on **any** `EMAIL_DELIVERY_UNAVAILABLE` error during active registration/reset | Verify Resend quota, API key, SPF/DKIM/DMARC DNS status; toggle `JALNETRA_PUBLIC_REGISTRATION_ENABLED="false"` during prolonged outage |
| **Disk Usage & Backup Failures** | Cloud PostgreSQL metrics & backup webhook | Warn > 75% DB storage; Critical >= 85% or **any** failed daily snapshot / broken WAL stream | Expand storage volume / prune stale expired `rate_limit_buckets` immediately |

---

## 2. Log Hygiene & Data Redaction Policy (Enforced)

Structured security logs and PostgreSQL `security_audit_logs` (`sanitizeAuditDetails`, `maskEmailForAudit`, `hashAuditIdentifier` in [`lib/security/auditLog.ts`](../lib/security/auditLog.ts)) MUST **never** contain:
- Raw plaintext passwords or scrypt password hashes
- `JALNETRA_SESSION_SECRET`, `JALNETRA_PREVIOUS_SESSION_SECRET`, `JALNETRA_RATE_LIMIT_KEY`, `ADMIN_API_KEY`, `RESEND_API_KEY`, or `DATABASE_URL`
- Raw session cookies (`jalnetra_session`), email verification tokens, password reset tokens, or organization invitation tokens
- Full unmasked customer email addresses or raw client IPs in `rate_limit_buckets` / public endpoints (`/api/v1/admin/audit` restricts `logs` to `SYSTEM_INIT` health entries for non-operator callers)

---

## 3. Incident Ownership & Response Playbooks

- **Incident Commander / Primary Owner:** Platform Owner & Lead Systems Architect (`ANIKET NANDI`, Kolkata IST — update with dedicated on-call rotation alias before multi-operator expansion).

### Playbook A: Credential Compromise / Brute-Force Attack
1. Set `JALNETRA_PUBLIC_REGISTRATION_ENABLED="false"` immediately if spam signup abuse is occurring.
2. Verify `JALNETRA_TRUSTED_PROXY_CIDRS` matches ingress proxy subnets so attackers are not collapsing into `"unknown"` shared buckets or spoofing `X-Forwarded-For`.
3. For targeted customer compromise: call `PATCH /api/v1/admin/users/{userId}/status` (`{"status": "SUSPENDED", "reason": "..."}`) with `lvl3` operator session or `ADMIN_API_KEY` (`x-api-key`) to revoke all active sessions immediately.
4. For signing secret compromise: execute emergency rotation ([`production_backup_and_recovery.md`](./production_backup_and_recovery.md#4-zero-downtime-session-secret-rotation-procedure)).

### Playbook B: PostgreSQL Outage / Degraded `503` Spike
1. Check `GET /api/v1/health?strict=true` and cloud PostgreSQL status.
2. Note expected fail-closed design: auth/registration/recovery/ledger-write endpoints return `503`, while non-DB municipal scenario views fall back transparently to `FALLBACK_MODE`.
3. Restore DB connectivity or promote backup/read-replica cleanly; Node `pg.Pool` recovers automatically on next request without container restart (verified in Milestone B outage/recovery tests).

### Playbook C: Transactional Email Provider Failure
1. If Resend or webhook relay rejects requests (`503 EMAIL_DELIVERY_UNAVAILABLE`), set `JALNETRA_PUBLIC_REGISTRATION_ENABLED="false"` to stop user friction cleanly.
2. Check Resend dashboard / DNS (`SPF`, `DKIM`, `DMARC`) and API key validity.
3. Re-enable `JALNETRA_PUBLIC_REGISTRATION_ENABLED="true"` only after live verification email & password recovery smoke tests succeed.

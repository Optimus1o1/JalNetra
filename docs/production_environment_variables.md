# JALNETRA — Production Environment Variables Inventory

**Security Rule:** Zero real secrets, passwords, API keys, or staging credentials are recorded in this document or in source control. Never reuse staging/test secrets in production.

---

## 1. Mandatory Production Variables

| Variable | Required? | Format / Constraints | Purpose & Enforcement |
|---|---|---|---|
| `DATABASE_URL` | **Mandatory** | `postgresql://<user>:<pass>@<host>:5432/<db>?sslmode=require` | Managed PostgreSQL 15+ / PostGIS connection string used by [`lib/db.ts`](../lib/db.ts). Never point production at local staging containers. |
| `JALNETRA_SESSION_SECRET` | **Mandatory** | Cryptographically random >= 32 chars (`openssl rand -hex 32`), never containing `"demo"`, `"test"`, `"default"`, `"placeholder"`, or `"change"` | Primary HMAC-SHA256 cookie signing secret ([`lib/security/auth.ts`](../lib/security/auth.ts)). Missing or weak value fails authentication closed. |
| `JALNETRA_RATE_LIMIT_KEY` | **Mandatory (Independent Secret)** | Cryptographically random >= 32 chars (`openssl rand -hex 32`), strictly independent from `JALNETRA_SESSION_SECRET` | Dedicated HMAC key for deriving `rate_limit_buckets` keys ([`lib/security/rateLimit.ts`](../lib/security/rateLimit.ts)). Fails closed (`503 RATE_LIMIT_KEY_UNCONFIGURED`) in production if missing or matching static literals; never falls back to `JALNETRA_SESSION_SECRET`. |
| `JALNETRA_AUDIT_HASH_KEY` | **Mandatory (Independent Secret)** | Cryptographically random >= 32 chars (`openssl rand -hex 32`), strictly independent from session and rate-limit keys | Dedicated HMAC key for hashing IP/identifier metadata in `security_audit_logs` ([`lib/security/auditLog.ts`](../lib/security/auditLog.ts)). Fails closed (`503 AUDIT_HASH_KEY_UNCONFIGURED`) in production if missing. |
| `NEXT_PUBLIC_APP_URL` | **Mandatory** | Canonical `https://` origin without trailing slash (e.g., `https://app.example.org`) | Canonical origin used in email verification, password reset, and organization invitation links ([`lib/security/emailDelivery.ts`](../lib/security/emailDelivery.ts)). |
| `JALNETRA_PUBLIC_REGISTRATION_ENABLED` | **Mandatory** | `"false"` (initial launch) / `"true"` (only post-verification) | Fail-closed kill switch on [`POST /api/v1/auth/register`](../app/api/v1/auth/register/route.ts). Defaults to disabled (`403 REGISTRATION_DISABLED`) unless explicitly set `"true"`. |
| `RESEND_API_KEY` + `JALNETRA_EMAIL_FROM` *(or Webhook Relay below)* | **Mandatory** for customer verification, reset, & invitations | Resend API key + verified sender domain header (e.g., `JALNETRA Security <no-reply@verified-domain>`) | Transactional email transport ([`lib/security/emailDelivery.ts`](../lib/security/emailDelivery.ts)). Fails closed with HTTP `503 EMAIL_DELIVERY_UNAVAILABLE` if absent. |
| `ADMIN_API_KEY` | **Mandatory** | Cryptographically random >= 32 chars (`openssl rand -hex 32`) | Authorizes machine/admin calls (`x-api-key`) to `/api/v1/admin/seed` and `/api/v1/admin/users/[id]/status` via constant-time comparison. |
| `TELEMETRY_INGESTION_KEY` | **Mandatory** (when edge telemetry active) | Cryptographically random >= 32 chars | Bearer secret for `POST /api/v1/sensors/observations` ([`route.ts`](../app/api/v1/sensors/observations/route.ts)). |

---

## 2. Strongly Recommended Security & Infrastructure Variables

| Variable | Requirement | Purpose |
|---|---|---|
| `JALNETRA_TRUSTED_PROXY_CIDRS` | **Mandatory behind reverse proxy / LB** | Comma-separated IPv4/IPv6 CIDR list matching the exact production load balancer / reverse proxy ingress (`extractTrustedClientIp` in [`lib/security/orgAuth.ts`](../lib/security/orgAuth.ts)). `X-Forwarded-For` / `X-Real-IP` are ignored unless immediate peer matches this allowlist. |
| `JALNETRA_DB_SSL_REJECT_UNAUTHORIZED` | **Recommended `"true"`** | Enables strict TLS certificate verification on remote PostgreSQL connections in [`lib/db.ts`](../lib/db.ts) when paired with `NODE_EXTRA_CA_CERTS` (Supabase/RDS root CA). |
| `NODE_EXTRA_CA_CERTS` | Required if `JALNETRA_DB_SSL_REJECT_UNAUTHORIZED="true"` with private/cloud root CA | Path to mounted PostgreSQL CA bundle PEM file. |
| `JALNETRA_OPERATOR_CREDENTIALS_JSON` | Optional (if municipal operator access enabled) | JSON array of provisioned operator profiles (`callSign`, `passcodeHash` as salted `scrypt$...`, `clearance`, `department`). Strict separation from `customer_users`. Leave `"[]"` if municipal operators are disabled in customer-only deployment. |
| `JALNETRA_PREVIOUS_SESSION_SECRET` | Optional (Key Rotation Window Only) | Previous >= 32-char HMAC secret retained **temporarily** during zero-downtime secret rotation ([`lib/security/auth.ts`](../lib/security/auth.ts)) and removed once session TTL (4 hours) elapses. |
| `JALNETRA_EMAIL_WEBHOOK_URL` + `JALNETRA_EMAIL_WEBHOOK_SECRET` | Optional Alternative to Resend | Custom HTTPS mail relay receiving HMAC-SHA256 signed (`x-jalnetra-email-sig`) payloads instead of Resend API. |

---

## 3. Environment-Specific & External Science Variables

| Variable | Environment Scope | Notes |
|---|---|---|
| `NODE_ENV` | Production runtime (`"production"`) | Enforces `HttpOnly; Secure` cookies, omits `localhost` sockets from CSP `connect-src`, and strictly blocks `registerTestEmailTransport`. |
| `PORT` | Host runtime (e.g., Render injects `10000`) | Listening HTTP port bound by `next start`. |
| `JALNETRA_TEST_RATE_LIMIT_BYPASS` | **NEVER SET IN PRODUCTION** (Test runners only) | Must remain **unset** in production and staging smoke environments; client bypass headers are never honored. |
| `NASA_EARTHDATA_TOKEN`, `COPERNICUS_CLIENT_ID`, `COPERNICUS_CLIENT_SECRET`, `NOAA_CPC_API_ENDPOINT`, `MQTT_BROKER_URL`, `MQTT_INGESTION_TOPIC` | Optional Science/IoT Feeds | Leave blank unless live satellite/MQTT ingestion pipelines are authorized and active. |

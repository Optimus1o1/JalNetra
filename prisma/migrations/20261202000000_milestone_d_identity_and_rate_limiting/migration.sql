-- JALNETRA Milestone D: Customer Identity, Organization Memberships, Invitations,
-- Revocable Sessions, Security Audit Logs & WAL-Logged Distributed Rate Limiting

CREATE TABLE IF NOT EXISTS "customer_users" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "email" TEXT NOT NULL,
  "actor_id" TEXT NOT NULL,
  "full_name" TEXT NOT NULL,
  "password_hash" TEXT,
  "email_verified_at" TIMESTAMPTZ(6),
  "status" TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION',
  "token_version" INTEGER NOT NULL DEFAULT 1,
  "failed_login_attempts" INTEGER NOT NULL DEFAULT 0,
  "locked_until" TIMESTAMPTZ(6),
  "deactivated_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "customer_users_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customer_users_status_chk" CHECK (
    "status" IN ('PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED')
  ),
  CONSTRAINT "customer_users_token_ver_chk" CHECK ("token_version" >= 1)
);

CREATE UNIQUE INDEX IF NOT EXISTS "customer_users_email_uq"
  ON "customer_users" (LOWER("email"));

CREATE UNIQUE INDEX IF NOT EXISTS "customer_users_actor_id_uq"
  ON "customer_users" ("actor_id");

CREATE INDEX IF NOT EXISTS "customer_users_status_idx"
  ON "customer_users" ("status");

CREATE TABLE IF NOT EXISTS "user_sessions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID,
  "actor_id" TEXT NOT NULL,
  "account_type" TEXT NOT NULL DEFAULT 'CUSTOMER',
  "token_version" INTEGER NOT NULL DEFAULT 1,
  "ip_hash" TEXT,
  "user_agent" TEXT,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "revoked_at" TIMESTAMPTZ(6),
  "revoked_reason" TEXT,
  "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "user_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "user_sessions_user_fkey"
    FOREIGN KEY ("user_id") REFERENCES "customer_users"("id")
    ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "user_sessions_acct_type_chk" CHECK ("account_type" IN ('CUSTOMER', 'OPERATOR'))
);

CREATE INDEX IF NOT EXISTS "user_sessions_user_idx"
  ON "user_sessions" ("user_id", "revoked_at", "expires_at");

CREATE INDEX IF NOT EXISTS "user_sessions_actor_idx"
  ON "user_sessions" ("actor_id", "revoked_at");

CREATE TABLE IF NOT EXISTS "account_recovery_tokens" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "purpose" TEXT NOT NULL,
  "token_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "consumed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "account_recovery_tokens_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "account_recovery_tokens_user_fkey"
    FOREIGN KEY ("user_id") REFERENCES "customer_users"("id")
    ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "account_recovery_tokens_purpose_chk" CHECK (
    "purpose" IN ('EMAIL_VERIFY', 'PASSWORD_RESET')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "account_recovery_tokens_hash_uq"
  ON "account_recovery_tokens" ("token_hash");

CREATE INDEX IF NOT EXISTS "account_recovery_tokens_user_idx"
  ON "account_recovery_tokens" ("user_id", "purpose", "expires_at");

CREATE TABLE IF NOT EXISTS "organization_invitations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "invited_email" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "token_hash" TEXT NOT NULL,
  "invited_by_actor_id" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "accepted_by_user_id" UUID,
  "accepted_at" TIMESTAMPTZ(6),
  "revoked_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "organization_invitations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "organization_invitations_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
    ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "organization_invitations_accepted_user_fkey"
    FOREIGN KEY ("accepted_by_user_id") REFERENCES "customer_users"("id")
    ON DELETE SET NULL ON UPDATE NO ACTION,
  CONSTRAINT "organization_invitations_role_chk" CHECK (
    "role" IN ('OWNER_ADMIN', 'FACILITY_MANAGER', 'MAINTENANCE_OPERATOR', 'VIEWER')
  ),
  CONSTRAINT "organization_invitations_status_chk" CHECK (
    "status" IN ('PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "organization_invitations_hash_uq"
  ON "organization_invitations" ("token_hash");

CREATE INDEX IF NOT EXISTS "organization_invitations_org_idx"
  ON "organization_invitations" ("organization_id", "status", "expires_at");

CREATE INDEX IF NOT EXISTS "organization_invitations_email_idx"
  ON "organization_invitations" (LOWER("invited_email"), "status");

-- Additive, backward-compatible extension of organization_memberships:
-- Preserves all existing rows; does not blindly link legacy operator actor_id values.
ALTER TABLE "organization_memberships"
  ADD COLUMN IF NOT EXISTS "user_id" UUID,
  ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  ADD COLUMN IF NOT EXISTS "updated_by_actor_id" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'org_memberships_user_fkey'
  ) THEN
    ALTER TABLE "organization_memberships"
      ADD CONSTRAINT "org_memberships_user_fkey"
      FOREIGN KEY ("user_id") REFERENCES "customer_users"("id")
      ON DELETE SET NULL ON UPDATE NO ACTION;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'org_memberships_status_chk'
  ) THEN
    ALTER TABLE "organization_memberships"
      ADD CONSTRAINT "org_memberships_status_chk"
      CHECK ("status" IN ('ACTIVE', 'SUSPENDED', 'REVOKED'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'org_memberships_role_chk'
  ) THEN
    ALTER TABLE "organization_memberships"
      ADD CONSTRAINT "org_memberships_role_chk"
      CHECK ("role" IN ('OWNER_ADMIN', 'FACILITY_MANAGER', 'MAINTENANCE_OPERATOR', 'VIEWER'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "org_memberships_org_status_idx"
  ON "organization_memberships" ("organization_id", "status");

CREATE INDEX IF NOT EXISTS "org_memberships_user_idx"
  ON "organization_memberships" ("user_id");

CREATE TABLE IF NOT EXISTS "security_audit_logs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "event_type" TEXT NOT NULL,
  "severity" TEXT NOT NULL DEFAULT 'INFO',
  "actor_id" TEXT NOT NULL,
  "user_id" UUID,
  "organization_id" UUID,
  "ip_hash" TEXT,
  "details" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "security_audit_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "security_audit_logs_sev_chk" CHECK ("severity" IN ('INFO', 'WARN', 'CRITICAL'))
);

CREATE INDEX IF NOT EXISTS "security_audit_logs_created_idx"
  ON "security_audit_logs" ("created_at" DESC);

CREATE INDEX IF NOT EXISTS "security_audit_logs_org_idx"
  ON "security_audit_logs" ("organization_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "security_audit_logs_actor_idx"
  ON "security_audit_logs" ("actor_id", "created_at" DESC);

-- Standard WAL-logged PostgreSQL table (crash-safe & replicated) for atomic multi-instance rate limiting
CREATE TABLE IF NOT EXISTS "rate_limit_buckets" (
  "bucket_key" TEXT NOT NULL,
  "tier" TEXT NOT NULL,
  "window_ms" BIGINT NOT NULL,
  "window_start" TIMESTAMPTZ(6) NOT NULL,
  "hit_count" INTEGER NOT NULL DEFAULT 1,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "rate_limit_buckets_pkey" PRIMARY KEY ("bucket_key", "tier"),
  CONSTRAINT "rate_limit_buckets_window_chk" CHECK ("window_ms" > 0),
  CONSTRAINT "rate_limit_buckets_hits_chk" CHECK ("hit_count" >= 0)
);

CREATE INDEX IF NOT EXISTS "rate_limit_buckets_expires_idx"
  ON "rate_limit_buckets" ("expires_at");

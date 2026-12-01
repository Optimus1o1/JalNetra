-- Migration: Checkpoint 2 — Society Management & Shared Infrastructure Ownership
-- Generated for Prisma 7 / PostgreSQL 15+
-- Note: Do not apply to production without explicit authorization.

-- 1. Extend organizations with full registration metadata & duplicate protection
ALTER TABLE "organizations"
  ADD COLUMN IF NOT EXISTS "postal_code" TEXT,
  ADD COLUMN IF NOT EXISTS "expected_building_count" INTEGER,
  ADD COLUMN IF NOT EXISTS "total_units" INTEGER,
  ADD COLUMN IF NOT EXISTS "property_management_info" TEXT,
  ADD COLUMN IF NOT EXISTS "description" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "organizations_name_postal_uq"
  ON "organizations" (LOWER("name"), COALESCE("postal_code", ''));

-- 2. Extend water_assets with explicit ownership_scope & current_level_l
ALTER TABLE "water_assets"
  ADD COLUMN IF NOT EXISTS "ownership_scope" TEXT NOT NULL DEFAULT 'BUILDING',
  ADD COLUMN IF NOT EXISTS "current_level_l" DOUBLE PRECISION;

CREATE INDEX IF NOT EXISTS "water_assets_org_scope_idx"
  ON "water_assets"("organization_id", "ownership_scope");

-- Prevent duplicate shared asset names within the same organization
CREATE UNIQUE INDEX IF NOT EXISTS "water_assets_shared_org_name_uq"
  ON "water_assets" ("organization_id", LOWER("name"))
  WHERE "ownership_scope" = 'ORGANIZATION_SHARED' AND "organization_id" IS NOT NULL;

-- Backfill consistency before constraints
UPDATE "water_assets"
SET "ownership_scope" = CASE WHEN "is_shared_asset" = true THEN 'ORGANIZATION_SHARED' ELSE 'BUILDING' END;

ALTER TABLE "water_assets"
  DROP CONSTRAINT IF EXISTS "water_assets_ownership_chk",
  ADD CONSTRAINT "water_assets_ownership_chk" CHECK (
    ("ownership_scope" = 'ORGANIZATION_SHARED' AND "organization_id" IS NOT NULL AND "building_id" IS NULL AND "is_shared_asset" = true)
    OR
    ("ownership_scope" = 'BUILDING' AND "building_id" IS NOT NULL AND "is_shared_asset" = false)
  );

ALTER TABLE "water_assets"
  DROP CONSTRAINT IF EXISTS "water_assets_capacity_chk",
  ADD CONSTRAINT "water_assets_capacity_chk" CHECK ("capacity_l" IS NULL OR "capacity_l" >= 0);

ALTER TABLE "water_assets"
  DROP CONSTRAINT IF EXISTS "water_assets_level_chk",
  ADD CONSTRAINT "water_assets_level_chk" CHECK (
    "current_level_l" IS NULL
    OR ("current_level_l" >= 0 AND ("capacity_l" IS NULL OR "current_level_l" <= "capacity_l"))
  );

-- 3. Protect operational records from silent cascade deletion when an organization is deleted
ALTER TABLE "water_assets"
  DROP CONSTRAINT IF EXISTS "water_assets_organization_id_fkey",
  ADD CONSTRAINT "water_assets_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "water_ledger_entries"
  DROP CONSTRAINT IF EXISTS "water_ledger_entries_organization_id_fkey",
  ADD CONSTRAINT "water_ledger_entries_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "maintenance_tasks"
  DROP CONSTRAINT IF EXISTS "maintenance_tasks_organization_id_fkey",
  ADD CONSTRAINT "maintenance_tasks_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

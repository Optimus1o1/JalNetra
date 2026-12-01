-- Migration: Building & Society Water Intelligence Foundation
-- Generated for Prisma 7 / PostgreSQL 15+
-- Note: Do not apply to production without explicit authorization.

CREATE TABLE IF NOT EXISTS "organizations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "org_type" TEXT NOT NULL,
    "ward_number" INTEGER,
    "address" TEXT,
    "city" TEXT NOT NULL DEFAULT 'Kolkata',
    "state" TEXT NOT NULL DEFAULT 'West Bengal',
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "organizations_org_key_key" ON "organizations"("org_key");
CREATE INDEX IF NOT EXISTS "organizations_type_idx" ON "organizations"("org_type");
CREATE INDEX IF NOT EXISTS "organizations_ward_idx" ON "organizations"("ward_number");

CREATE TABLE IF NOT EXISTS "organization_memberships" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "actor_id" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'VIEWER',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "organization_memberships_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "organization_memberships_organization_id_fkey"
        FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX IF NOT EXISTS "org_memberships_org_actor_uq" ON "organization_memberships"("organization_id", "actor_id");
CREATE INDEX IF NOT EXISTS "org_memberships_actor_idx" ON "organization_memberships"("actor_id");

CREATE TABLE IF NOT EXISTS "buildings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "building_key" TEXT NOT NULL,
    "organization_id" UUID,
    "owner_actor_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "location_address" TEXT NOT NULL,
    "ward_number" INTEGER,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "roof_area_sq_m" DOUBLE PRECISION NOT NULL CHECK ("roof_area_sq_m" >= 0),
    "open_ground_area_sq_m" DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK ("open_ground_area_sq_m" >= 0),
    "roof_material" TEXT NOT NULL,
    "runoff_coefficient" DOUBLE PRECISION NOT NULL CHECK ("runoff_coefficient" >= 0 AND "runoff_coefficient" <= 1),
    "collection_efficiency" DOUBLE PRECISION NOT NULL CHECK ("collection_efficiency" >= 0 AND "collection_efficiency" <= 1),
    "has_existing_rwh" BOOLEAN NOT NULL DEFAULT false,
    "has_filtration" BOOLEAN NOT NULL DEFAULT false,
    "has_first_flush" BOOLEAN NOT NULL DEFAULT false,
    "has_gutters_downpipes" BOOLEAN NOT NULL DEFAULT true,
    "has_overflow_arrangement" BOOLEAN NOT NULL DEFAULT false,
    "has_recharge_structure" BOOLEAN NOT NULL DEFAULT false,
    "existing_storage_capacity_l" DOUBLE PRECISION NOT NULL CHECK ("existing_storage_capacity_l" >= 0),
    "current_storage_level_l" DOUBLE PRECISION CHECK ("current_storage_level_l" IS NULL OR ("current_storage_level_l" >= 0 AND "current_storage_level_l" <= "existing_storage_capacity_l")),
    "daily_non_potable_demand_l" DOUBLE PRECISION NOT NULL CHECK ("daily_non_potable_demand_l" >= 0),
    "floors" INTEGER,
    "unit_count" INTEGER,
    "soil_infiltration_rate_mm_hr" DOUBLE PRECISION,
    "depth_to_water_table_m" DOUBLE PRECISION,
    "parameter_provenance" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "buildings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "buildings_organization_id_fkey"
        FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX IF NOT EXISTS "buildings_building_key_key" ON "buildings"("building_key");
CREATE INDEX IF NOT EXISTS "buildings_org_idx" ON "buildings"("organization_id");
CREATE INDEX IF NOT EXISTS "buildings_owner_idx" ON "buildings"("owner_actor_id");
CREATE INDEX IF NOT EXISTS "buildings_category_idx" ON "buildings"("category");
CREATE INDEX IF NOT EXISTS "buildings_ward_idx" ON "buildings"("ward_number");

CREATE TABLE IF NOT EXISTS "building_assessments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "building_id" UUID NOT NULL,
    "organization_id" UUID,
    "scenario_hash" TEXT NOT NULL,
    "calculation_version" TEXT NOT NULL,
    "model_version" TEXT NOT NULL,
    "assessment_date" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
    "rainfall_input_mode" TEXT NOT NULL DEFAULT 'SINGLE_EVENT',
    "rainfall_mm" DOUBLE PRECISION NOT NULL,
    "gross_rainfall_l" DOUBLE PRECISION NOT NULL,
    "potential_harvest_l" DOUBLE PRECISION NOT NULL,
    "estimated_capture_l" DOUBLE PRECISION NOT NULL,
    "actual_measured_capture_l" DOUBLE PRECISION,
    "monthly_potential_l" JSONB,
    "annual_potential_l" DOUBLE PRECISION,
    "uncollected_runoff_l" DOUBLE PRECISION NOT NULL,
    "existing_storage_capacity_l" DOUBLE PRECISION NOT NULL,
    "estimated_available_storage_l" DOUBLE PRECISION NOT NULL,
    "estimated_reuse_l" DOUBLE PRECISION NOT NULL,
    "actual_measured_reuse_l" DOUBLE PRECISION,
    "potential_overflow_l" DOUBLE PRECISION NOT NULL,
    "recharge_suitability" TEXT NOT NULL,
    "demand_offset_pct" DOUBLE PRECISION NOT NULL,
    "proposed_improvements" JSONB NOT NULL,
    "input_snapshot" JSONB NOT NULL,
    "result_snapshot" JSONB NOT NULL,
    "provenance_summary" JSONB NOT NULL,
    "data_quality_state" TEXT NOT NULL DEFAULT 'VALID',
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "building_assessments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "building_assessments_building_id_fkey"
        FOREIGN KEY ("building_id") REFERENCES "buildings"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "building_assessments_organization_id_fkey"
        FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE NO ACTION
);

CREATE INDEX IF NOT EXISTS "building_assessments_bldg_created_idx" ON "building_assessments"("building_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "building_assessments_hash_idx" ON "building_assessments"("scenario_hash");
CREATE INDEX IF NOT EXISTS "building_assessments_org_idx" ON "building_assessments"("organization_id");

CREATE TABLE IF NOT EXISTS "water_assets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID,
    "building_id" UUID,
    "is_shared_asset" BOOLEAN NOT NULL DEFAULT false,
    "name" TEXT NOT NULL,
    "asset_type" TEXT NOT NULL,
    "capacity_l" DOUBLE PRECISION,
    "status" TEXT NOT NULL DEFAULT 'OPERATIONAL',
    "install_date" TIMESTAMPTZ(6),
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "water_assets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "water_assets_organization_id_fkey"
        FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "water_assets_building_id_fkey"
        FOREIGN KEY ("building_id") REFERENCES "buildings"("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

CREATE INDEX IF NOT EXISTS "water_assets_org_shared_idx" ON "water_assets"("organization_id", "is_shared_asset");
CREATE INDEX IF NOT EXISTS "water_assets_building_idx" ON "water_assets"("building_id");

CREATE TABLE IF NOT EXISTS "water_ledger_entries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID,
    "building_id" UUID,
    "water_asset_id" UUID,
    "entry_date" TIMESTAMPTZ(6) NOT NULL,
    "category" TEXT NOT NULL,
    "volume_l" DOUBLE PRECISION NOT NULL CHECK ("volume_l" >= 0),
    "source_label" TEXT NOT NULL,
    "cost_paisa" BIGINT,
    "supplier_ref" TEXT,
    "notes" TEXT,
    "provenance_class" TEXT NOT NULL DEFAULT 'USER_PROVIDED',
    "quality_state" TEXT NOT NULL DEFAULT 'VALID',
    "idempotency_key" TEXT,
    "fingerprint_hash" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "water_ledger_entries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "water_ledger_entries_organization_id_fkey"
        FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "water_ledger_entries_building_id_fkey"
        FOREIGN KEY ("building_id") REFERENCES "buildings"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "water_ledger_entries_water_asset_id_fkey"
        FOREIGN KEY ("water_asset_id") REFERENCES "water_assets"("id") ON DELETE SET NULL ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX IF NOT EXISTS "water_ledger_entries_idempotency_key_key" ON "water_ledger_entries"("idempotency_key");
CREATE INDEX IF NOT EXISTS "water_ledger_org_date_idx" ON "water_ledger_entries"("organization_id", "entry_date" DESC);
CREATE INDEX IF NOT EXISTS "water_ledger_bldg_date_idx" ON "water_ledger_entries"("building_id", "entry_date" DESC);
CREATE INDEX IF NOT EXISTS "water_ledger_fingerprint_idx" ON "water_ledger_entries"("fingerprint_hash");

CREATE TABLE IF NOT EXISTS "maintenance_tasks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID,
    "building_id" UUID,
    "water_asset_id" UUID,
    "title" TEXT NOT NULL,
    "asset_category" TEXT NOT NULL,
    "due_date" TIMESTAMPTZ(6) NOT NULL,
    "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "recurrence_days" INTEGER,
    "inspection_notes" TEXT,
    "completed_at" TIMESTAMPTZ(6),
    "completed_by" TEXT,
    "supporting_ref" TEXT,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "maintenance_tasks_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "maintenance_tasks_organization_id_fkey"
        FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "maintenance_tasks_building_id_fkey"
        FOREIGN KEY ("building_id") REFERENCES "buildings"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "maintenance_tasks_water_asset_id_fkey"
        FOREIGN KEY ("water_asset_id") REFERENCES "water_assets"("id") ON DELETE SET NULL ON UPDATE NO ACTION
);

CREATE INDEX IF NOT EXISTS "maintenance_org_status_due_idx" ON "maintenance_tasks"("organization_id", "status", "due_date");
CREATE INDEX IF NOT EXISTS "maintenance_bldg_status_idx" ON "maintenance_tasks"("building_id", "status");

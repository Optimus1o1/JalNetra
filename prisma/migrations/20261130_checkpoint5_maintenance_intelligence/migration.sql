-- JALNETRA Checkpoint 5: Maintenance & Infrastructure Health Intelligence
-- Additive schema extensions preserving water_assets boundaries, append-only inspections,
-- validated work-order lifecycles (integer paisa), and preventive schedules.

ALTER TABLE "water_assets"
  ADD COLUMN IF NOT EXISTS "condition_state" TEXT NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN IF NOT EXISTS "manufacturer" TEXT,
  ADD COLUMN IF NOT EXISTS "model" TEXT,
  ADD COLUMN IF NOT EXISTS "expected_service_life_years" INTEGER,
  ADD COLUMN IF NOT EXISTS "warranty_expiry" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "documentation_ref" TEXT,
  ADD COLUMN IF NOT EXISTS "last_inspection_date" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "last_maintenance_date" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "next_scheduled_maintenance_date" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "last_condition_updated_by" TEXT,
  ADD COLUMN IF NOT EXISTS "last_condition_updated_at" TIMESTAMPTZ(6);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'water_assets_service_life_nonneg_chk'
  ) THEN
    ALTER TABLE "water_assets"
      ADD CONSTRAINT "water_assets_service_life_nonneg_chk"
      CHECK ("expected_service_life_years" IS NULL OR "expected_service_life_years" > 0);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "asset_inspections" (
  "id"                   UUID NOT NULL DEFAULT gen_random_uuid(),
  "water_asset_id"       UUID NOT NULL,
  "organization_id"      UUID,
  "building_id"          UUID,
  "inspection_date"      TIMESTAMPTZ(6) NOT NULL,
  "inspector_actor_id"   TEXT NOT NULL,
  "inspection_category"  TEXT NOT NULL,
  "observed_condition"   TEXT NOT NULL,
  "operational_status"   TEXT NOT NULL,
  "identified_defects"   TEXT,
  "severity"             TEXT NOT NULL DEFAULT 'LOW',
  "recommended_action"   TEXT,
  "notes"                TEXT,
  "evidence_ref"         TEXT,
  "next_inspection_date" TIMESTAMPTZ(6),
  "provenance_class"     TEXT NOT NULL DEFAULT 'USER_PROVIDED',
  "created_at"           TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

  CONSTRAINT "asset_inspections_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "asset_inspections_asset_fkey"
    FOREIGN KEY ("water_asset_id") REFERENCES "water_assets"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "asset_inspections_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT "asset_inspections_bldg_fkey"
    FOREIGN KEY ("building_id") REFERENCES "buildings"("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

CREATE INDEX IF NOT EXISTS "asset_inspections_asset_date_idx" ON "asset_inspections"("water_asset_id", "inspection_date" DESC);
CREATE INDEX IF NOT EXISTS "asset_inspections_org_date_idx" ON "asset_inspections"("organization_id", "inspection_date" DESC);
CREATE INDEX IF NOT EXISTS "asset_inspections_bldg_date_idx" ON "asset_inspections"("building_id", "inspection_date" DESC);

CREATE TABLE IF NOT EXISTS "maintenance_work_orders" (
  "id"                     UUID NOT NULL DEFAULT gen_random_uuid(),
  "water_asset_id"         UUID NOT NULL,
  "organization_id"        UUID,
  "building_id"            UUID,
  "title"                  TEXT NOT NULL,
  "description"            TEXT,
  "priority"               TEXT NOT NULL DEFAULT 'MEDIUM',
  "status"                 TEXT NOT NULL DEFAULT 'OPEN',
  "reported_issue"         TEXT,
  "assigned_to"            TEXT,
  "target_completion_date" TIMESTAMPTZ(6),
  "actual_completion_date" TIMESTAMPTZ(6),
  "resolution_notes"       TEXT,
  "estimated_cost_paisa"   BIGINT,
  "actual_cost_paisa"      BIGINT,
  "supporting_evidence"    TEXT,
  "status_history"         JSONB NOT NULL DEFAULT '[]'::jsonb,
  "created_by"             TEXT NOT NULL,
  "updated_by"             TEXT NOT NULL,
  "created_at"             TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  "updated_at"             TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

  CONSTRAINT "maintenance_work_orders_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "work_orders_costs_nonneg_chk" CHECK (
    ("estimated_cost_paisa" IS NULL OR "estimated_cost_paisa" >= 0)
    AND ("actual_cost_paisa" IS NULL OR "actual_cost_paisa" >= 0)
  ),
  CONSTRAINT "work_orders_asset_fkey"
    FOREIGN KEY ("water_asset_id") REFERENCES "water_assets"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "work_orders_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT "work_orders_bldg_fkey"
    FOREIGN KEY ("building_id") REFERENCES "buildings"("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

CREATE INDEX IF NOT EXISTS "work_orders_org_status_idx" ON "maintenance_work_orders"("organization_id", "status", "priority");
CREATE INDEX IF NOT EXISTS "work_orders_bldg_status_idx" ON "maintenance_work_orders"("building_id", "status");
CREATE INDEX IF NOT EXISTS "work_orders_asset_status_idx" ON "maintenance_work_orders"("water_asset_id", "status");

CREATE TABLE IF NOT EXISTS "maintenance_schedules" (
  "id"                 UUID NOT NULL DEFAULT gen_random_uuid(),
  "water_asset_id"     UUID NOT NULL,
  "organization_id"    UUID,
  "building_id"        UUID,
  "title"              TEXT NOT NULL,
  "description"        TEXT,
  "recurrence_kind"    TEXT NOT NULL DEFAULT 'QUARTERLY',
  "interval_days"      INTEGER,
  "next_due_date"      TIMESTAMPTZ(6) NOT NULL,
  "last_executed_date" TIMESTAMPTZ(6),
  "active"             BOOLEAN NOT NULL DEFAULT true,
  "created_by"         TEXT NOT NULL,
  "created_at"         TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  "updated_at"         TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

  CONSTRAINT "maintenance_schedules_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "maint_sched_interval_chk" CHECK ("interval_days" IS NULL OR "interval_days" > 0),
  CONSTRAINT "maint_sched_asset_fkey"
    FOREIGN KEY ("water_asset_id") REFERENCES "water_assets"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "maint_sched_org_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT "maint_sched_bldg_fkey"
    FOREIGN KEY ("building_id") REFERENCES "buildings"("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

CREATE INDEX IF NOT EXISTS "maint_sched_org_due_idx" ON "maintenance_schedules"("organization_id", "active", "next_due_date");
CREATE INDEX IF NOT EXISTS "maint_sched_bldg_due_idx" ON "maintenance_schedules"("building_id", "active", "next_due_date");
CREATE INDEX IF NOT EXISTS "maint_sched_asset_idx" ON "maintenance_schedules"("water_asset_id");

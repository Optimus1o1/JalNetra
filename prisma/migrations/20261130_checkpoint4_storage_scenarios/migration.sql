-- JALNETRA Checkpoint 4: Storage, Capture & Demand Optimization Scenario Snapshots
-- Minimal additive schema table preserving tenant isolation and immutable hashes.

CREATE TABLE IF NOT EXISTS "storage_optimization_scenarios" (
  "id"                     UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id"        UUID,
  "building_id"            UUID,
  "scope_type"             TEXT NOT NULL,
  "scenario_hash"          TEXT NOT NULL,
  "rainfall_mode"          TEXT NOT NULL,
  "rainfall_total_mm"      DOUBLE PRECISION NOT NULL,
  "installed_storage_l"    DOUBLE PRECISION NOT NULL,
  "candidate_capacities_l" JSONB NOT NULL,
  "input_snapshot"         JSONB NOT NULL,
  "result_snapshot"        JSONB NOT NULL,
  "provenance_class"       TEXT NOT NULL DEFAULT 'SIMULATED',
  "data_quality_state"     TEXT NOT NULL DEFAULT 'VALID',
  "created_by"             TEXT NOT NULL,
  "created_at"             TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

  CONSTRAINT "storage_optimization_scenarios_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "storage_opt_scope_chk" CHECK ("scope_type" IN ('BUILDING', 'ORGANIZATION')),
  CONSTRAINT "storage_opt_nonneg_chk" CHECK ("rainfall_total_mm" >= 0 AND "installed_storage_l" >= 0)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'storage_optimization_scenarios_organization_id_fkey'
  ) THEN
    ALTER TABLE "storage_optimization_scenarios"
      ADD CONSTRAINT "storage_optimization_scenarios_organization_id_fkey"
      FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
      ON DELETE RESTRICT ON UPDATE NO ACTION;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'storage_optimization_scenarios_building_id_fkey'
  ) THEN
    ALTER TABLE "storage_optimization_scenarios"
      ADD CONSTRAINT "storage_optimization_scenarios_building_id_fkey"
      FOREIGN KEY ("building_id") REFERENCES "buildings"("id")
      ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "storage_opt_org_created_idx"
  ON "storage_optimization_scenarios"("organization_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "storage_opt_bldg_created_idx"
  ON "storage_optimization_scenarios"("building_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "storage_opt_hash_idx"
  ON "storage_optimization_scenarios"("scenario_hash");

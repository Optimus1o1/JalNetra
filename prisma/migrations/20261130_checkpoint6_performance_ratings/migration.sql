-- JALNETRA Checkpoint 6: Provisional Building & Society Water Performance Rating Snapshots
-- Append-only versioned rating snapshots preserving input hashes, methodology versions, and auditability.

CREATE TABLE IF NOT EXISTS "performance_ratings" (
  "id"                     UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id"        UUID,
  "building_id"            UUID,
  "scope_type"             TEXT NOT NULL,
  "reporting_period_start" TIMESTAMPTZ(6) NOT NULL,
  "reporting_period_end"   TIMESTAMPTZ(6) NOT NULL,
  "overall_score"          DOUBLE PRECISION,
  "star_rating"            INTEGER,
  "rating_status"          TEXT NOT NULL,
  "dimension_scores"       JSONB NOT NULL,
  "evidence_coverage"      JSONB NOT NULL,
  "methodology_version"    TEXT NOT NULL,
  "calculation_version"    TEXT NOT NULL,
  "input_hash"             TEXT NOT NULL,
  "calculated_at"          TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  "created_by"             TEXT NOT NULL,
  "provenance_summary"     JSONB NOT NULL,
  "exclusion_reasons"      JSONB NOT NULL DEFAULT '[]'::jsonb,
  "limitations"            JSONB NOT NULL DEFAULT '[]'::jsonb,
  "result_snapshot"        JSONB NOT NULL,

  CONSTRAINT "performance_ratings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "performance_ratings_scope_chk" CHECK ("scope_type" IN ('BUILDING', 'ORGANIZATION')),
  CONSTRAINT "performance_ratings_status_chk" CHECK ("rating_status" IN ('RATED', 'NOT_RATED', 'UNDER_REVIEW')),
  CONSTRAINT "performance_ratings_score_chk" CHECK ("overall_score" IS NULL OR ("overall_score" >= 0 AND "overall_score" <= 100)),
  CONSTRAINT "performance_ratings_star_chk" CHECK ("star_rating" IS NULL OR ("star_rating" >= 1 AND "star_rating" <= 5)),
  CONSTRAINT "performance_ratings_period_chk" CHECK ("reporting_period_end" >= "reporting_period_start")
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'performance_ratings_organization_id_fkey'
  ) THEN
    ALTER TABLE "performance_ratings"
      ADD CONSTRAINT "performance_ratings_organization_id_fkey"
      FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
      ON DELETE RESTRICT ON UPDATE NO ACTION;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'performance_ratings_building_id_fkey'
  ) THEN
    ALTER TABLE "performance_ratings"
      ADD CONSTRAINT "performance_ratings_building_id_fkey"
      FOREIGN KEY ("building_id") REFERENCES "buildings"("id")
      ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "perf_ratings_org_calc_idx"
  ON "performance_ratings"("organization_id", "calculated_at" DESC);

CREATE INDEX IF NOT EXISTS "perf_ratings_bldg_calc_idx"
  ON "performance_ratings"("building_id", "calculated_at" DESC);

CREATE INDEX IF NOT EXISTS "perf_ratings_hash_idx"
  ON "performance_ratings"("input_hash");

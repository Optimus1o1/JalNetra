-- JALNETRA Checkpoint 3: Water Usage, Tanker Dependency & Financial Ledger Extensions
-- Additive & non-destructive extensions to water_ledger_entries for immutable append-only accounting.

ALTER TABLE "water_ledger_entries"
  ADD COLUMN IF NOT EXISTS "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  ADD COLUMN IF NOT EXISTS "transaction_type" TEXT NOT NULL DEFAULT 'INFLOW',
  ADD COLUMN IF NOT EXISTS "usage_category" TEXT,
  ADD COLUMN IF NOT EXISTS "volume_unit" TEXT NOT NULL DEFAULT 'L',
  ADD COLUMN IF NOT EXISTS "tanker_capacity_l" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "payment_status" TEXT,
  ADD COLUMN IF NOT EXISTS "measurement_method" TEXT NOT NULL DEFAULT 'MANUAL_LOG',
  ADD COLUMN IF NOT EXISTS "meter_ref" TEXT,
  ADD COLUMN IF NOT EXISTS "supporting_ref" TEXT,
  ADD COLUMN IF NOT EXISTS "corrects_entry_id" UUID;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'water_ledger_entries_corrects_entry_id_fkey'
  ) THEN
    ALTER TABLE "water_ledger_entries"
      ADD CONSTRAINT "water_ledger_entries_corrects_entry_id_fkey"
      FOREIGN KEY ("corrects_entry_id") REFERENCES "water_ledger_entries"("id")
      ON DELETE RESTRICT ON UPDATE NO ACTION;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'water_ledger_cost_nonneg_chk'
  ) THEN
    ALTER TABLE "water_ledger_entries"
      ADD CONSTRAINT "water_ledger_cost_nonneg_chk"
      CHECK (
        ("cost_paisa" IS NULL OR "cost_paisa" >= 0 OR "transaction_type" = 'CORRECTION')
        AND ("tanker_capacity_l" IS NULL OR "tanker_capacity_l" > 0)
        AND (
          "transaction_type" = 'CORRECTION'
          OR "volume_l" > 0
        )
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "water_ledger_org_cat_date_idx"
  ON "water_ledger_entries"("organization_id", "category", "entry_date" DESC);

CREATE INDEX IF NOT EXISTS "water_ledger_corrects_idx"
  ON "water_ledger_entries"("corrects_entry_id");

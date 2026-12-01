-- JALNETRA Phase 1 Remediation (F-03): Signed Water Ledger Correction Constraint
-- Resolves the conflict between the 20261129 inline column check ("volume_l" >= 0)
-- and Checkpoint 3 signed correction deltas (positive or negative non-zero "volume_l").

DO $$
DECLARE
  rec RECORD;
BEGIN
  -- Drop legacy named constraint if present
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'water_ledger_entries'::regclass
      AND conname = 'water_ledger_entries_volume_l_check'
  ) THEN
    ALTER TABLE "water_ledger_entries" DROP CONSTRAINT "water_ledger_entries_volume_l_check";
  END IF;

  -- Defensive drop of any auto-generated check constraint matching legacy (volume_l >= 0)
  FOR rec IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'water_ledger_entries'::regclass
      AND contype = 'c'
      AND conname <> 'water_ledger_cost_nonneg_chk'
      AND conname <> 'water_ledger_volume_signed_rule_chk'
      AND pg_get_constraintdef(oid) ~* 'volume_l\s*>=\s*0'
  LOOP
    EXECUTE format('ALTER TABLE "water_ledger_entries" DROP CONSTRAINT %I', rec.conname);
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'water_ledger_entries'::regclass
      AND conname = 'water_ledger_volume_signed_rule_chk'
  ) THEN
    ALTER TABLE "water_ledger_entries" DROP CONSTRAINT "water_ledger_volume_signed_rule_chk";
  END IF;
END $$;

ALTER TABLE "water_ledger_entries"
  ADD CONSTRAINT "water_ledger_volume_signed_rule_chk" CHECK (
    (
      "transaction_type" = 'CORRECTION'
      AND "category" = 'CORRECTION'
      AND "corrects_entry_id" IS NOT NULL
      AND "volume_l" <> 0
    )
    OR (
      "transaction_type" <> 'CORRECTION'
      AND "category" <> 'CORRECTION'
      AND "corrects_entry_id" IS NULL
      AND "volume_l" > 0
    )
  );

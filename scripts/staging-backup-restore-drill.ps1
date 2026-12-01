<#
.SYNOPSIS
  JALNETRA Milestone E Staging Backup (pg_dump) & Restore Verification Drill.
.DESCRIPTION
  Executes a real PostgreSQL backup + restore verification against an isolated staging container
  (`jalnetra_staging_pg`), seeding synthetic DEMO records across all Milestone A-D tables, dumping
  with pg_dump -Fc, restoring into a clean database `jalnetra_restore_drill`, asserting exact row
  counts, PostGIS spatial indexes, constraints, and WAL-logged rate_limit_buckets structure, and
  cleaning up drill artifacts afterwards.
#>
param(
  [string]$ContainerName = "jalnetra_staging_pg",
  [string]$Username = "jalnetra_stage",
  [string]$SourceDb = "jalnetra_staging",
  [string]$RestoreDb = "jalnetra_restore_drill"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$DrillTag = "DEMO-DRILL-" + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()

function Invoke-PsqlScalar([string]$Db, [string]$Sql) {
  $out = (docker exec $ContainerName psql -U $Username -d $Db -v ON_ERROR_STOP=1 -tAc $Sql).Trim()
  if ($LASTEXITCODE -ne 0) {
    throw "psql query failed on database '$Db': $Sql"
  }
  return $out
}

Write-Host "[Restore Drill] Ensuring isolated staging database '$ContainerName' is up and migrated..."
& (Join-Path $RepoRoot "scripts\staging-db.ps1") -Action all
if ($LASTEXITCODE -ne 0) {
  throw "Failed to prepare staging DB."
}

$urlFile = Join-Path $RepoRoot "scratch\.staging_db_url"
$StagingUrl = (Get-Content -Path $urlFile -Raw).Trim()

$SeedSql = @"
DO `$`$
DECLARE
  v_user_id uuid := gen_random_uuid();
  v_org_id uuid := gen_random_uuid();
  v_bld_id uuid := gen_random_uuid();
  v_asset_id uuid := gen_random_uuid();
  v_ledger_in_id uuid := gen_random_uuid();
  v_rating_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO customer_users (id, email, actor_id, full_name, password_hash, status, email_verified_at, token_version)
  VALUES (v_user_id, '$($DrillTag.ToLower())@demo.jalnetra.local', 'usr:' || v_user_id::text, '$DrillTag DEMO Coordinator', 'scrypt`$0000`$0000', 'ACTIVE', clock_timestamp(), 1);

  INSERT INTO organizations (id, org_key, name, org_type, address, city, state, postal_code, created_by)
  VALUES (v_org_id, 'org-$($DrillTag.ToLower())', '$DrillTag DEMO Residency', 'HOUSING_SOCIETY', 'DEMO Plot 1', 'Kolkata', 'West Bengal', '700091', 'usr:' || v_user_id::text);

  INSERT INTO organization_memberships (organization_id, actor_id, user_id, role, status)
  VALUES (v_org_id, 'usr:' || v_user_id::text, v_user_id, 'OWNER_ADMIN', 'ACTIVE');

  INSERT INTO buildings (id, building_key, organization_id, owner_actor_id, name, category, location_address, roof_area_sq_m, open_ground_area_sq_m, roof_material, runoff_coefficient, collection_efficiency, has_existing_rwh, existing_storage_capacity_l, daily_non_potable_demand_l)
  VALUES (v_bld_id, 'bld-$($DrillTag.ToLower())', v_org_id, 'usr:' || v_user_id::text, '$DrillTag DEMO Tower', 'RESIDENTIAL_HIGH_RISE', 'DEMO Block A', 1500, 300, 'RCC_CONCRETE', 0.85, 0.90, true, 80000, 12000);

  INSERT INTO water_assets (id, organization_id, building_id, is_shared_asset, ownership_scope, name, asset_type, capacity_l, current_level_l, condition_state, status)
  VALUES (v_asset_id, v_org_id, NULL, true, 'ORGANIZATION_SHARED', '$DrillTag DEMO Sump', 'STORAGE_TANK', 120000, 45000, 'GOOD', 'OPERATIONAL');

  INSERT INTO water_ledger_entries (id, organization_id, building_id, category, transaction_type, usage_category, volume_l, volume_unit, cost_paisa, payment_status, measurement_method, provenance_class, entry_date, source_label, fingerprint_hash, created_by, idempotency_key)
  VALUES (v_ledger_in_id, v_org_id, v_bld_id, 'RAINWATER_CAPTURE', 'INFLOW', 'GENERAL', 25000, 'L', 0, 'NOT_APPLICABLE', 'FLOW_METER', 'DEMONSTRATION', clock_timestamp(), '$DrillTag DEMO Meter', '$DrillTag-fp-1', 'usr:' || v_user_id::text, '$DrillTag-cap');

  INSERT INTO water_ledger_entries (organization_id, building_id, category, transaction_type, usage_category, volume_l, volume_unit, cost_paisa, payment_status, measurement_method, provenance_class, entry_date, source_label, corrects_entry_id, notes, fingerprint_hash, created_by, idempotency_key)
  VALUES (v_org_id, v_bld_id, 'CORRECTION', 'CORRECTION', 'GENERAL', -1500, 'L', 0, 'NOT_APPLICABLE', 'FLOW_METER', 'DEMONSTRATION', clock_timestamp(), '$DrillTag DEMO Meter Correction', v_ledger_in_id, 'DEMO calibration delta', '$DrillTag-fp-2', 'usr:' || v_user_id::text, '$DrillTag-corr');

  INSERT INTO asset_inspections (water_asset_id, organization_id, building_id, inspection_date, inspector_actor_id, inspection_category, observed_condition, operational_status, severity, provenance_class)
  VALUES (v_asset_id, v_org_id, NULL, clock_timestamp(), 'usr:' || v_user_id::text, 'ROUTINE', 'GOOD', 'OPERATIONAL', 'LOW', 'DEMONSTRATION');

  INSERT INTO maintenance_schedules (water_asset_id, organization_id, building_id, title, recurrence_kind, next_due_date, active, created_by)
  VALUES (v_asset_id, v_org_id, NULL, '$DrillTag DEMO Quarterly Flush', 'QUARTERLY', clock_timestamp() + interval '30 days', true, 'usr:' || v_user_id::text);

  INSERT INTO maintenance_work_orders (water_asset_id, organization_id, building_id, title, priority, status, status_history, created_by, updated_by)
  VALUES (v_asset_id, v_org_id, NULL, '$DrillTag DEMO Valve Check', 'MEDIUM', 'OPEN', '[]'::jsonb, 'usr:' || v_user_id::text, 'usr:' || v_user_id::text);

  INSERT INTO performance_ratings (id, scope_type, organization_id, building_id, methodology_version, calculation_version, rating_status, overall_score, star_rating, reporting_period_start, reporting_period_end, dimension_scores, evidence_coverage, input_hash, provenance_summary, result_snapshot, created_by)
  VALUES (v_rating_id, 'ORGANIZATION', v_org_id, NULL, 'PROVISIONAL-PILOT-v1.0.0', '1.0.0', 'NOT_RATED', NULL, NULL, clock_timestamp() - interval '30 days', clock_timestamp(), '[]'::jsonb, '{"demo":true}'::jsonb, '$DrillTag-hash', '{"note":"DEMO"}'::jsonb, '{"demo":true}'::jsonb, 'usr:' || v_user_id::text);

  INSERT INTO security_audit_logs (event_type, severity, actor_id, user_id, organization_id, ip_hash, details)
  VALUES ('CUSTOMER_REGISTERED', 'INFO', 'usr:' || v_user_id::text, v_user_id, v_org_id, 'drill-hash', '$DrillTag DEMO audit log event');

  INSERT INTO rate_limit_buckets (bucket_key, tier, window_ms, window_start, hit_count, expires_at)
  VALUES ('$DrillTag-bucket', 'auth_login', 900000, clock_timestamp(), 2, clock_timestamp() + interval '15 minutes');
END `$`$;
"@

try {
  Write-Host "[Restore Drill] Seeding synthetic DEMO backup verification fixture ($DrillTag)..."
  $SeedSql | docker exec -i $ContainerName psql -U $Username -d $SourceDb -v ON_ERROR_STOP=1 | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Failed to seed drill fixture." }

  $srcCounts = @{
    customer_users          = [int](Invoke-PsqlScalar $SourceDb "SELECT COUNT(*) FROM customer_users WHERE full_name LIKE '$DrillTag%'")
    organization_memberships= [int](Invoke-PsqlScalar $SourceDb "SELECT COUNT(*) FROM organization_memberships om JOIN organizations o ON o.id = om.organization_id WHERE o.name LIKE '$DrillTag%'")
    buildings               = [int](Invoke-PsqlScalar $SourceDb "SELECT COUNT(*) FROM buildings WHERE name LIKE '$DrillTag%'")
    water_ledger_entries    = [int](Invoke-PsqlScalar $SourceDb "SELECT COUNT(*) FROM water_ledger_entries WHERE source_label LIKE '$DrillTag%'")
    asset_inspections       = [int](Invoke-PsqlScalar $SourceDb "SELECT COUNT(*) FROM asset_inspections ai JOIN water_assets wa ON wa.id = ai.water_asset_id WHERE wa.name LIKE '$DrillTag%'")
    maintenance_schedules   = [int](Invoke-PsqlScalar $SourceDb "SELECT COUNT(*) FROM maintenance_schedules WHERE title LIKE '$DrillTag%'")
    maintenance_work_orders = [int](Invoke-PsqlScalar $SourceDb "SELECT COUNT(*) FROM maintenance_work_orders WHERE title LIKE '$DrillTag%'")
    performance_ratings     = [int](Invoke-PsqlScalar $SourceDb "SELECT COUNT(*) FROM performance_ratings WHERE input_hash = '$DrillTag-hash'")
    security_audit_logs     = [int](Invoke-PsqlScalar $SourceDb "SELECT COUNT(*) FROM security_audit_logs WHERE details LIKE '$DrillTag%'")
    rate_limit_buckets      = [int](Invoke-PsqlScalar $SourceDb "SELECT COUNT(*) FROM rate_limit_buckets WHERE bucket_key = '$DrillTag-bucket'")
  }

  Write-Host "[Restore Drill] Creating pg_dump custom archive (/tmp/jalnetra_drill.dump)..."
  docker exec $ContainerName pg_dump -U $Username -d $SourceDb -Fc -f /tmp/jalnetra_drill.dump | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "pg_dump failed." }

  Write-Host "[Restore Drill] Provisioning clean target restore DB '$RestoreDb' with PostGIS..."
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    docker exec $ContainerName psql -U $Username -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS `"$RestoreDb`";" 2>$null | Out-Null
    docker exec $ContainerName psql -U $Username -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE `"$RestoreDb`";" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "CREATE DATABASE failed." }
    docker exec $ContainerName psql -U $Username -d $RestoreDb -v ON_ERROR_STOP=1 -c "CREATE EXTENSION IF NOT EXISTS postgis;" 2>$null | Out-Null

    Write-Host "[Restore Drill] Executing pg_restore into '$RestoreDb'..."
    cmd /c "docker exec $ContainerName pg_restore -U $Username -d $RestoreDb --no-owner --no-privileges /tmp/jalnetra_drill.dump 2>nul" | Out-Null
  } finally {
    $ErrorActionPreference = $prevPref
  }

  Write-Host "[Restore Drill] Verifying restored database objects, constraints & row parity..."
  $Checks = @(
    @{ Name = "customer_users"; Sql = "SELECT COUNT(*) FROM customer_users WHERE full_name LIKE '$DrillTag%'" },
    @{ Name = "organization_memberships"; Sql = "SELECT COUNT(*) FROM organization_memberships om JOIN organizations o ON o.id = om.organization_id WHERE o.name LIKE '$DrillTag%'" },
    @{ Name = "buildings"; Sql = "SELECT COUNT(*) FROM buildings WHERE name LIKE '$DrillTag%'" },
    @{ Name = "water_ledger_entries"; Sql = "SELECT COUNT(*) FROM water_ledger_entries WHERE source_label LIKE '$DrillTag%'" },
    @{ Name = "asset_inspections"; Sql = "SELECT COUNT(*) FROM asset_inspections ai JOIN water_assets wa ON wa.id = ai.water_asset_id WHERE wa.name LIKE '$DrillTag%'" },
    @{ Name = "maintenance_schedules"; Sql = "SELECT COUNT(*) FROM maintenance_schedules WHERE title LIKE '$DrillTag%'" },
    @{ Name = "maintenance_work_orders"; Sql = "SELECT COUNT(*) FROM maintenance_work_orders WHERE title LIKE '$DrillTag%'" },
    @{ Name = "performance_ratings"; Sql = "SELECT COUNT(*) FROM performance_ratings WHERE input_hash = '$DrillTag-hash'" },
    @{ Name = "security_audit_logs"; Sql = "SELECT COUNT(*) FROM security_audit_logs WHERE details LIKE '$DrillTag%'" },
    @{ Name = "rate_limit_buckets"; Sql = "SELECT COUNT(*) FROM rate_limit_buckets WHERE bucket_key = '$DrillTag-bucket'" }
  )

  foreach ($c in $Checks) {
    $restored = [int](Invoke-PsqlScalar $RestoreDb $c.Sql)
    $expected = $srcCounts[$c.Name]
    if ($restored -ne $expected -or $restored -lt 1) {
      throw "Restore parity mismatch for $($c.Name): expected=$expected restored=$restored"
    }
    Write-Host "  PASS | $($c.Name): source=$expected restored=$restored"
  }

  $walRel = Invoke-PsqlScalar $RestoreDb "SELECT relpersistence FROM pg_class WHERE relname = 'rate_limit_buckets'"
  if ($walRel -ne "p") { throw "Restored rate_limit_buckets relpersistence expected 'p', got '$walRel'" }
  $gistCount = [int](Invoke-PsqlScalar $RestoreDb "SELECT COUNT(*) FROM pg_indexes WHERE indexdef ILIKE '%USING gist%'")
  if ($gistCount -lt 3) { throw "Restored GiST index count expected >= 3, got $gistCount" }
  $migCount = [int](Invoke-PsqlScalar $RestoreDb "SELECT COUNT(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL")
  if ($migCount -lt 9) { throw "Restored migration count expected >= 9, got $migCount" }
  $signedDelta = [double](Invoke-PsqlScalar $RestoreDb "SELECT volume_l FROM water_ledger_entries WHERE source_label = '$DrillTag DEMO Meter Correction'")
  if ($signedDelta -ne -1500) { throw "Restored negative water ledger correction failed: volume_l=$signedDelta" }

  Write-Host "RESTORE_DRILL_RESULT=PASS wal=$walRel gist=$gistCount migrations=$migCount negative_correction=$signedDelta"
} finally {
  $ErrorActionPreference = "Continue"
  Write-Host "[Restore Drill] Cleaning up temporary dump, restore DB, and DEMO drill fixtures..."
  cmd /c "docker exec $ContainerName rm -f /tmp/jalnetra_drill.dump 2>nul" | Out-Null
  cmd /c "docker exec $ContainerName psql -U $Username -d postgres -c ""DROP DATABASE IF EXISTS $RestoreDb;"" 2>nul" | Out-Null
  $CleanupSql = @"
DELETE FROM rate_limit_buckets WHERE bucket_key = '$DrillTag-bucket';
DELETE FROM security_audit_logs WHERE details LIKE '$DrillTag%';
DELETE FROM performance_ratings WHERE input_hash = '$DrillTag-hash';
DELETE FROM maintenance_work_orders WHERE title LIKE '$DrillTag%';
DELETE FROM maintenance_schedules WHERE title LIKE '$DrillTag%';
DELETE FROM asset_inspections WHERE water_asset_id IN (SELECT id FROM water_assets WHERE name LIKE '$DrillTag%');
DELETE FROM water_ledger_entries WHERE source_label LIKE '$DrillTag%' AND corrects_entry_id IS NOT NULL;
DELETE FROM water_ledger_entries WHERE source_label LIKE '$DrillTag%';
DELETE FROM water_assets WHERE name LIKE '$DrillTag%';
DELETE FROM buildings WHERE name LIKE '$DrillTag%';
DELETE FROM organization_memberships WHERE organization_id IN (SELECT id FROM organizations WHERE name LIKE '$DrillTag%');
DELETE FROM organizations WHERE name LIKE '$DrillTag%';
DELETE FROM customer_users WHERE full_name LIKE '$DrillTag%';
"@
  $CleanupSql | docker exec -i $ContainerName psql -U $Username -d $SourceDb 2>$null | Out-Null
}

-- JALNETRA Milestone B: Idempotent Municipal & PostGIS Schema Baseline
-- Ensures clean `prisma migrate deploy` provisioning on fresh staging/CI databases
-- while remaining 100% non-destructive on databases where legacy municipal tables already exist.

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS "wards" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ward_number" INTEGER NOT NULL,
    "ward_name" TEXT NOT NULL,
    "borough" TEXT NOT NULL,
    "area_sq_km" DOUBLE PRECISION NOT NULL,
    "population" INTEGER NOT NULL,
    "elevation_baseline_m" DOUBLE PRECISION NOT NULL,
    "imperviousness_pct" DOUBLE PRECISION NOT NULL,
    "base_drainage_capacity_cumec" DOUBLE PRECISION NOT NULL,
    "critical_infrastructure" JSONB DEFAULT '[]',
    "geometry" JSONB,
    "geom" geometry,
    "created_at" TIMESTAMPTZ(6) DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(6) DEFAULT clock_timestamp(),

    CONSTRAINT "wards_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "catchment_sites" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "site_key" TEXT NOT NULL,
    "ward_number" INTEGER NOT NULL,
    "ward_name" TEXT NOT NULL,
    "borough" TEXT NOT NULL,
    "site_name" TEXT NOT NULL,
    "site_type" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "roof_area_sq_m" DOUBLE PRECISION NOT NULL,
    "open_ground_area_sq_m" DOUBLE PRECISION NOT NULL,
    "total_catchment_area_sq_m" DOUBLE PRECISION NOT NULL,
    "runoff_coefficient" DOUBLE PRECISION NOT NULL,
    "collection_efficiency" DOUBLE PRECISION NOT NULL,
    "existing_tank_capacity_l" DOUBLE PRECISION NOT NULL,
    "current_tank_storage_l" DOUBLE PRECISION NOT NULL,
    "daily_non_potable_demand_l" DOUBLE PRECISION NOT NULL,
    "soil_infiltration_rate_mm_hr" DOUBLE PRECISION NOT NULL,
    "depth_to_water_table_m" DOUBLE PRECISION NOT NULL,
    "recharge_suitability" TEXT NOT NULL DEFAULT 'MEDIUM',
    "provenance" JSONB DEFAULT '{}',
    "geom" geometry,
    "created_at" TIMESTAMPTZ(6) DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(6) DEFAULT clock_timestamp(),

    CONSTRAINT "catchment_sites_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "hooghly_tide_records" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "station_name" TEXT NOT NULL DEFAULT 'Outram Ghat',
    "recorded_at" TIMESTAMPTZ(6) DEFAULT clock_timestamp(),
    "stage_m_msl" DOUBLE PRECISION NOT NULL,
    "tide_type" TEXT NOT NULL DEFAULT 'SPRING',
    "sluice_interlock_active" BOOLEAN NOT NULL DEFAULT false,
    "minutes_to_high_tide" INTEGER NOT NULL DEFAULT 0,
    "surge_anomaly_m" DOUBLE PRECISION NOT NULL DEFAULT 0.0,

    CONSTRAINT "hooghly_tide_records_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "incident_alerts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "alert_code" TEXT NOT NULL,
    "ward_id" UUID,
    "severity" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "trigger_mechanism" TEXT NOT NULL,
    "confidence_score" DOUBLE PRECISION NOT NULL DEFAULT 0.85,
    "affected_infrastructure" JSONB DEFAULT '[]',
    "recommended_actions" JSONB DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "acknowledged_by" TEXT,
    "acknowledged_at" TIMESTAMPTZ(6),
    "issued_at" TIMESTAMPTZ(6) DEFAULT clock_timestamp(),

    CONSTRAINT "incident_alerts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "intervention_options" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "intervention_key" TEXT NOT NULL,
    "site_id" UUID,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "design_capacity_l" DOUBLE PRECISION NOT NULL,
    "estimated_cost_inr" DOUBLE PRECISION NOT NULL,
    "annual_harvest_potential_ml" DOUBLE PRECISION NOT NULL,
    "annual_runoff_avoided_ml" DOUBLE PRECISION NOT NULL,
    "priority_score" DOUBLE PRECISION NOT NULL,
    "implementation_timeline_weeks" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PROPOSED',
    "owner" TEXT NOT NULL,
    "provenance" TEXT NOT NULL DEFAULT 'SIMULATED',
    "created_at" TIMESTAMPTZ(6) DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(6) DEFAULT clock_timestamp(),

    CONSTRAINT "intervention_options_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "model_records" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "model_key" TEXT NOT NULL,
    "model_name" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "architecture" TEXT NOT NULL,
    "brier_score" DOUBLE PRECISION NOT NULL,
    "crps" DOUBLE PRECISION NOT NULL,
    "spatial_iou" DOUBLE PRECISION NOT NULL,
    "freshness_min" INTEGER NOT NULL,
    "parameters" TEXT NOT NULL DEFAULT '14.2M',
    "inference_latency_ms" INTEGER NOT NULL DEFAULT 45,
    "status" TEXT NOT NULL DEFAULT 'PRODUCTION_ACTIVE',
    "last_trained_at" TIMESTAMPTZ(6) DEFAULT clock_timestamp(),

    CONSTRAINT "model_records_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "persisted_scenarios" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "scenario_hash" TEXT NOT NULL,
    "scenario_name" TEXT NOT NULL,
    "ward_number" INTEGER NOT NULL,
    "rainfall_event_mm" DOUBLE PRECISION NOT NULL,
    "calculation_version" TEXT NOT NULL,
    "model_version" TEXT NOT NULL,
    "inputs" JSONB NOT NULL,
    "results" JSONB NOT NULL,
    "provenance" TEXT NOT NULL DEFAULT 'SIMULATED',
    "created_at" TIMESTAMPTZ(6) DEFAULT clock_timestamp(),

    CONSTRAINT "persisted_scenarios_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "rainfall_forecasts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "model_name" TEXT NOT NULL DEFAULT 'TCN_Spatiotemporal_Ensemble',
    "forecast_run_at" TIMESTAMPTZ(6) DEFAULT clock_timestamp(),
    "horizon" TEXT NOT NULL,
    "p10_mm" DOUBLE PRECISION NOT NULL,
    "p50_mm" DOUBLE PRECISION NOT NULL,
    "p90_mm" DOUBLE PRECISION NOT NULL,
    "pop_heavy_pct" DOUBLE PRECISION NOT NULL,
    "intensity_category" TEXT NOT NULL,
    "return_period_years" DOUBLE PRECISION NOT NULL DEFAULT 1.0,

    CONSTRAINT "rainfall_forecasts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "risk_snapshots" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ward_id" UUID,
    "computed_at" TIMESTAMPTZ(6) DEFAULT clock_timestamp(),
    "hazard_index" DOUBLE PRECISION NOT NULL,
    "exposure_index" DOUBLE PRECISION NOT NULL,
    "vulnerability_index" DOUBLE PRECISION NOT NULL,
    "composite_risk_score" DOUBLE PRECISION NOT NULL,
    "ponding_depth_cm" DOUBLE PRECISION NOT NULL,
    "treeshap_decomposition" JSONB DEFAULT '[]',
    "flood_status" TEXT NOT NULL DEFAULT 'NORMAL',

    CONSTRAINT "risk_snapshots_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "sensor_nodes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "node_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "ward_id" UUID,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "elevation_m" DOUBLE PRECISION NOT NULL DEFAULT 3.0,
    "hardware_spec" TEXT NOT NULL DEFAULT 'ESP32-S3',
    "firmware_version" TEXT NOT NULL DEFAULT 'v2.4.1-rc3',
    "status" TEXT NOT NULL DEFAULT 'ONLINE',
    "battery_pct" INTEGER NOT NULL DEFAULT 100,
    "last_water_level_m" DOUBLE PRECISION,
    "last_discharge_cumec" DOUBLE PRECISION,
    "last_ping_at" TIMESTAMPTZ(6) DEFAULT clock_timestamp(),
    "geom" geometry,
    "created_at" TIMESTAMPTZ(6) DEFAULT clock_timestamp(),
    "updated_at" TIMESTAMPTZ(6) DEFAULT clock_timestamp(),

    CONSTRAINT "sensor_nodes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "sensor_observations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "sensor_id" UUID,
    "recorded_at" TIMESTAMPTZ(6) DEFAULT clock_timestamp(),
    "water_level_m" DOUBLE PRECISION,
    "discharge_rate_cumec" DOUBLE PRECISION,
    "siltation_depth_cm" DOUBLE PRECISION,
    "pump_operating_rate_pct" DOUBLE PRECISION,
    "salinity_ppt" DOUBLE PRECISION,
    "quality_flag" TEXT NOT NULL DEFAULT 'QC_PASSED',
    "raw_payload" JSONB,
    "provenance" TEXT NOT NULL DEFAULT 'MEASURED',

    CONSTRAINT "sensor_observations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "simulation_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "scenario_name" TEXT NOT NULL,
    "created_by" TEXT NOT NULL DEFAULT 'OPERATOR_CONSOLE',
    "inputs" JSONB NOT NULL,
    "outcomes" JSONB NOT NULL,
    "dispatched_resources" JSONB,
    "created_at" TIMESTAMPTZ(6) DEFAULT clock_timestamp(),

    CONSTRAINT "simulation_runs_pkey" PRIMARY KEY ("id")
);

-- Defensive column additions for databases initialized via legacy scripts/init_db.sql
ALTER TABLE "wards" ADD COLUMN IF NOT EXISTS "geom" geometry;
ALTER TABLE "sensor_nodes" ADD COLUMN IF NOT EXISTS "geom" geometry;
ALTER TABLE "sensor_observations" ADD COLUMN IF NOT EXISTS "provenance" TEXT NOT NULL DEFAULT 'MEASURED';

-- Indexes
CREATE UNIQUE INDEX IF NOT EXISTS "catchment_sites_site_key_key" ON "catchment_sites"("site_key");
CREATE INDEX IF NOT EXISTS "catchment_sites_geom_gist_idx" ON "catchment_sites" USING GIST ("geom");
CREATE INDEX IF NOT EXISTS "catchment_sites_recharge_idx" ON "catchment_sites"("recharge_suitability");
CREATE INDEX IF NOT EXISTS "catchment_sites_ward_idx" ON "catchment_sites"("ward_number");

CREATE UNIQUE INDEX IF NOT EXISTS "incident_alerts_alert_code_key" ON "incident_alerts"("alert_code");

CREATE UNIQUE INDEX IF NOT EXISTS "intervention_options_intervention_key_key" ON "intervention_options"("intervention_key");
CREATE INDEX IF NOT EXISTS "interventions_status_idx" ON "intervention_options"("status");
CREATE INDEX IF NOT EXISTS "interventions_type_idx" ON "intervention_options"("type");

CREATE UNIQUE INDEX IF NOT EXISTS "model_records_model_key_key" ON "model_records"("model_key");

CREATE UNIQUE INDEX IF NOT EXISTS "persisted_scenarios_scenario_hash_key" ON "persisted_scenarios"("scenario_hash");
CREATE INDEX IF NOT EXISTS "persisted_scenarios_hash_idx" ON "persisted_scenarios"("scenario_hash");
CREATE INDEX IF NOT EXISTS "persisted_scenarios_version_idx" ON "persisted_scenarios"("calculation_version", "model_version");
CREATE INDEX IF NOT EXISTS "persisted_scenarios_ward_idx" ON "persisted_scenarios"("ward_number");

CREATE UNIQUE INDEX IF NOT EXISTS "sensor_nodes_node_key_key" ON "sensor_nodes"("node_key");
CREATE INDEX IF NOT EXISTS "sensor_nodes_geom_gist_idx" ON "sensor_nodes" USING GIST ("geom");
CREATE INDEX IF NOT EXISTS "sensor_nodes_status_idx" ON "sensor_nodes"("status");
CREATE INDEX IF NOT EXISTS "sensor_nodes_type_idx" ON "sensor_nodes"("type");

CREATE INDEX IF NOT EXISTS "sensor_obs_quality_idx" ON "sensor_observations"("quality_flag");
CREATE INDEX IF NOT EXISTS "sensor_obs_sensor_recorded_idx" ON "sensor_observations"("sensor_id", "recorded_at" DESC);

CREATE UNIQUE INDEX IF NOT EXISTS "wards_ward_number_key" ON "wards"("ward_number");
CREATE INDEX IF NOT EXISTS "wards_geom_gist_idx" ON "wards" USING GIST ("geom");
CREATE INDEX IF NOT EXISTS "wards_ward_number_idx" ON "wards"("ward_number");

-- Foreign Keys (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'incident_alerts_ward_id_fkey') THEN
    ALTER TABLE "incident_alerts" ADD CONSTRAINT "incident_alerts_ward_id_fkey"
      FOREIGN KEY ("ward_id") REFERENCES "wards"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'intervention_options_site_id_fkey') THEN
    ALTER TABLE "intervention_options" ADD CONSTRAINT "intervention_options_site_id_fkey"
      FOREIGN KEY ("site_id") REFERENCES "catchment_sites"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'risk_snapshots_ward_id_fkey') THEN
    ALTER TABLE "risk_snapshots" ADD CONSTRAINT "risk_snapshots_ward_id_fkey"
      FOREIGN KEY ("ward_id") REFERENCES "wards"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sensor_nodes_ward_id_fkey') THEN
    ALTER TABLE "sensor_nodes" ADD CONSTRAINT "sensor_nodes_ward_id_fkey"
      FOREIGN KEY ("ward_id") REFERENCES "wards"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sensor_observations_sensor_id_fkey') THEN
    ALTER TABLE "sensor_observations" ADD CONSTRAINT "sensor_observations_sensor_id_fkey"
      FOREIGN KEY ("sensor_id") REFERENCES "sensor_nodes"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
  END IF;
END $$;

import type { Prisma, PrismaClient } from "@prisma/client";
import { PILOT_GRID_CELLS } from "@/lib/data/pilotRegionData";
import { IOT_SENSOR_NODES } from "@/lib/data/sensorNodesData";
import { INITIAL_ALERTS } from "@/lib/data/alertsData";
import { MODEL_REGISTRY } from "@/lib/data/modelsData";
import { KMC_CATCHMENT_SITES } from "@/lib/data/rainwaterSitesData";
import { FALLBACK_INTERVENTIONS, clearInterventionsCache } from "./interventionRepository";
import { clearCatchmentSitesCache } from "./catchmentSiteRepository";

export interface MunicipalSeedCounts {
  wards: number;
  sites: number;
  interventions: number;
  sensors: number;
  alerts: number;
  models: number;
}

/**
 * Seeds the 24 Kolkata pilot wards, 6 catchment sites, 5 municipal interventions,
 * 12 IoT sensor nodes, Hooghly estuary tidal state, 5 incident alerts, and ML registry
 * using strongly typed Prisma Client delegates plus parameterized PostGIS geometries.
 */
export async function seedMunicipalBaseline(prisma: PrismaClient): Promise<MunicipalSeedCounts> {
  // 1. Seed Wards + PostGIS polygon geometry (approx 1.6 km envelope matching scripts/seed.sql)
  let wardsCreated = 0;
  for (const cell of PILOT_GRID_CELLS) {
    const population = Math.round(cell.populationDensity * 2.4);
    const criticalInfra: Prisma.InputJsonValue = [
      ...cell.criticalAssets.hospitals,
      ...cell.criticalAssets.pumpingStations,
      ...cell.criticalAssets.transitCorridors,
    ];

    const wardRow = await prisma.wards.upsert({
      where: { ward_number: cell.wardNumber },
      update: {
        ward_name: cell.wardName,
        borough: cell.borough,
        elevation_baseline_m: cell.elevation,
        imperviousness_pct: cell.imperviousness,
        population,
        critical_infrastructure: criticalInfra,
      },
      create: {
        ward_number: cell.wardNumber,
        ward_name: cell.wardName,
        borough: cell.borough,
        area_sq_km: 2.4,
        population,
        elevation_baseline_m: cell.elevation,
        imperviousness_pct: cell.imperviousness,
        base_drainage_capacity_cumec: cell.drainageCapacity,
        critical_infrastructure: criticalInfra,
      },
    });

    const [lat, lng] = cell.coordinates;
    await prisma.$executeRaw`
      UPDATE wards
      SET geom = ST_SetSRID(ST_MakeEnvelope(${lng - 0.008}, ${lat - 0.008}, ${lng + 0.008}, ${lat + 0.008}, 4326), 4326)
      WHERE id = ${wardRow.id}::uuid
    `;
    wardsCreated++;
  }

  // 2. Seed Sensor Nodes + PostGIS point geometry
  let sensorsCreated = 0;
  for (const node of IOT_SENSOR_NODES) {
    const dischargeCumec = Number((node.dischargeCusecs * 0.0283168).toFixed(2));
    const statusValue =
      node.status === "online" ? "ONLINE" : node.status === "warning" ? "WARN" : "OFFLINE";

    const sensorRow = await prisma.sensor_nodes.upsert({
      where: { node_key: node.id },
      update: {
        name: node.name,
        type: node.type,
        latitude: node.coordinates[0],
        longitude: node.coordinates[1],
        status: statusValue,
        battery_pct: node.batteryPct,
        last_water_level_m: node.waterLevelM,
        last_discharge_cumec: dischargeCumec,
      },
      create: {
        node_key: node.id,
        name: node.name,
        type: node.type,
        latitude: node.coordinates[0],
        longitude: node.coordinates[1],
        elevation_m: 3.4,
        status: statusValue,
        battery_pct: node.batteryPct,
        last_water_level_m: node.waterLevelM,
        last_discharge_cumec: dischargeCumec,
      },
    });

    await prisma.$executeRaw`
      UPDATE sensor_nodes
      SET geom = ST_SetSRID(ST_MakePoint(${node.coordinates[1]}, ${node.coordinates[0]}), 4326)
      WHERE id = ${sensorRow.id}::uuid
    `;
    sensorsCreated++;
  }

  // 3. Seed Hooghly Tide Record (idempotent insert if none exists for Outram Ghat baseline)
  const existingTide = await prisma.hooghly_tide_records.findFirst({
    orderBy: { recorded_at: "desc" },
  });
  if (!existingTide) {
    await prisma.hooghly_tide_records.create({
      data: {
        station_name: "Outram Ghat (Hooghly Estuary)",
        stage_m_msl: 5.42,
        tide_type: "SPRING",
        sluice_interlock_active: true,
        minutes_to_high_tide: 160,
        surge_anomaly_m: 0.45,
      },
    });
  }

  // 4. Seed Incident Alerts
  let alertsCreated = 0;
  for (const alert of INITIAL_ALERTS) {
    await prisma.incident_alerts.upsert({
      where: { alert_code: alert.alertCode },
      update: {
        title: alert.title,
        severity: alert.severity.toUpperCase(),
        description: alert.primaryCause,
        status: alert.status.toUpperCase(),
      },
      create: {
        alert_code: alert.alertCode,
        severity: alert.severity.toUpperCase(),
        title: alert.title,
        description: alert.primaryCause,
        trigger_mechanism: "Compound Surge & Rainfall Confluence",
        confidence_score: alert.confidenceScore,
        affected_infrastructure: alert.affectedInfrastructure as Prisma.InputJsonValue,
        recommended_actions: alert.recommendedCivilActions as Prisma.InputJsonValue,
        status: alert.status.toUpperCase(),
      },
    });
    alertsCreated++;
  }

  // 5. Seed Model Registry (filter out surrogate if separate, or upsert all)
  let modelsCreated = 0;
  for (const m of MODEL_REGISTRY) {
    await prisma.model_records.upsert({
      where: { model_key: m.id },
      update: {
        model_name: m.name,
        version: m.version,
        brier_score: m.metrics.brierScore,
        crps: m.metrics.crpsScore,
        spatial_iou: m.metrics.spatialIoU,
      },
      create: {
        model_key: m.id,
        model_name: m.name,
        version: m.version,
        architecture: m.type,
        brier_score: m.metrics.brierScore,
        crps: m.metrics.crpsScore,
        spatial_iou: m.metrics.spatialIoU,
        freshness_min: 15,
        parameters: "14.2M",
        inference_latency_ms: m.metrics.latencyMs,
      },
    });
    modelsCreated++;
  }

  // 6. Seed Catchment Sites + PostGIS point geometry
  const siteIdByKey = new Map<string, string>();
  let sitesCreated = 0;
  for (const site of KMC_CATCHMENT_SITES) {
    const provenanceJson = site.provenance as unknown as Prisma.InputJsonValue;
    const siteRow = await prisma.catchment_sites.upsert({
      where: { site_key: site.id },
      update: {
        site_name: site.siteName,
        ward_number: site.wardNumber,
        ward_name: site.wardName,
        borough: site.borough,
        site_type: site.siteType,
        latitude: site.coordinates[0],
        longitude: site.coordinates[1],
        roof_area_sq_m: site.roofAreaSqM,
        open_ground_area_sq_m: site.openGroundAreaSqM,
        total_catchment_area_sq_m: site.totalCatchmentAreaSqM,
        runoff_coefficient: site.runoffCoefficient,
        collection_efficiency: site.collectionEfficiency,
        existing_tank_capacity_l: site.existingTankCapacityL,
        current_tank_storage_l: site.currentTankStorageL,
        daily_non_potable_demand_l: site.dailyNonPotableDemandL,
        soil_infiltration_rate_mm_hr: site.soilInfiltrationRateMmHr,
        depth_to_water_table_m: site.depthToWaterTableM,
        recharge_suitability: site.rechargeSuitability,
        provenance: provenanceJson,
      },
      create: {
        site_key: site.id,
        site_name: site.siteName,
        ward_number: site.wardNumber,
        ward_name: site.wardName,
        borough: site.borough,
        site_type: site.siteType,
        latitude: site.coordinates[0],
        longitude: site.coordinates[1],
        roof_area_sq_m: site.roofAreaSqM,
        open_ground_area_sq_m: site.openGroundAreaSqM,
        total_catchment_area_sq_m: site.totalCatchmentAreaSqM,
        runoff_coefficient: site.runoffCoefficient,
        collection_efficiency: site.collectionEfficiency,
        existing_tank_capacity_l: site.existingTankCapacityL,
        current_tank_storage_l: site.currentTankStorageL,
        daily_non_potable_demand_l: site.dailyNonPotableDemandL,
        soil_infiltration_rate_mm_hr: site.soilInfiltrationRateMmHr,
        depth_to_water_table_m: site.depthToWaterTableM,
        recharge_suitability: site.rechargeSuitability,
        provenance: provenanceJson,
      },
    });

    await prisma.$executeRaw`
      UPDATE catchment_sites
      SET geom = ST_SetSRID(ST_MakePoint(${site.coordinates[1]}, ${site.coordinates[0]}), 4326)
      WHERE id = ${siteRow.id}::uuid
    `;
    siteIdByKey.set(site.id, siteRow.id);
    sitesCreated++;
  }

  // 7. Seed Municipal Interventions
  let interventionsCreated = 0;
  for (const intv of FALLBACK_INTERVENTIONS) {
    const linkedSiteId = siteIdByKey.get(intv.siteId) ?? null;
    await prisma.intervention_options.upsert({
      where: { intervention_key: intv.id },
      update: {
        site_id: linkedSiteId,
        name: intv.name,
        type: intv.type,
        design_capacity_l: intv.designCapacityL,
        estimated_cost_inr: intv.estimatedCostINR,
        annual_harvest_potential_ml: intv.annualHarvestPotentialML,
        annual_runoff_avoided_ml: intv.annualRunoffAvoidedML,
        priority_score: intv.priorityScore,
        implementation_timeline_weeks: intv.implementationTimelineWeeks,
        status: intv.status,
        owner: intv.owner,
      },
      create: {
        intervention_key: intv.id,
        site_id: linkedSiteId,
        name: intv.name,
        type: intv.type,
        design_capacity_l: intv.designCapacityL,
        estimated_cost_inr: intv.estimatedCostINR,
        annual_harvest_potential_ml: intv.annualHarvestPotentialML,
        annual_runoff_avoided_ml: intv.annualRunoffAvoidedML,
        priority_score: intv.priorityScore,
        implementation_timeline_weeks: intv.implementationTimelineWeeks,
        status: intv.status,
        owner: intv.owner,
        provenance: "SIMULATED",
      },
    });
    interventionsCreated++;
  }

  clearCatchmentSitesCache();
  clearInterventionsCache();

  return {
    wards: wardsCreated,
    sites: sitesCreated,
    interventions: interventionsCreated,
    sensors: sensorsCreated,
    alerts: alertsCreated,
    models: modelsCreated,
  };
}

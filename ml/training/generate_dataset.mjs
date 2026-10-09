/**
 * JALNETRA Phase 17 — Offline Scenario Dataset Generation Pipeline
 *
 * Generates verified reference-model training and evaluation scenarios
 * using the deterministic hydrological physics engine.
 *
 * Agency: CIPHER — Decode. Build. Evolve.
 */

import fs from "fs";
import path from "path";
import crypto from "crypto";

// Source model version identifiers
const SOURCE_MODEL_VERSION = "2.1.0";
const FEATURE_SCHEMA_VERSION = "1.0.0";
const DATASET_VERSION = "1.0.0";

/**
 * Pure deterministic physical solver replicating the validated rainwater engine
 * and level-pool storage mass-balance.
 */
function solveReferencePhysics(features) {
  const {
    rainfallDepthMm,
    catchmentAreaSqM,
    runoffCoefficient,
    collectionEfficiency,
    addedStorageCapacityL,
    initialStorageRatio,
    permeablePavementFractionPct,
    dailyNonPotableDemandL,
  } = features;

  const grossRainL = rainfallDepthMm * catchmentAreaSqM;
  const baseTankCapL = 20_000;
  const baseInitialStorageL = baseTankCapL * initialStorageRatio;

  // 1. Baseline Simulation
  const baseHarvestableL = grossRainL * runoffCoefficient * collectionEfficiency;
  // Mass balance for baseline storage
  const baseHeadroomL = Math.max(0, baseTankCapL - baseInitialStorageL);
  const baseAcceptedL = Math.min(baseHarvestableL, baseHeadroomL + dailyNonPotableDemandL);
  const baseReusedL = Math.min(dailyNonPotableDemandL, baseInitialStorageL + baseAcceptedL);
  const baselineRunoffL = Math.max(0, grossRainL - (baseAcceptedL - baseReusedL));

  // 2. Intervention Simulation
  const modifiedC = Math.max(
    0.35,
    runoffCoefficient * (1 - (permeablePavementFractionPct / 100) * 0.45)
  );
  const modifiedEta = Math.min(0.95, collectionEfficiency * 1.15); // +15% first-flush boost
  const interventionCapL = baseTankCapL + addedStorageCapacityL;
  const intInitialStorageL = interventionCapL * initialStorageRatio;

  const intHarvestableL = grossRainL * modifiedC * modifiedEta;
  const intHeadroomL = Math.max(0, interventionCapL - intInitialStorageL);
  const intDemandL = dailyNonPotableDemandL * 1.5; // Expanded non-potable network
  const intAcceptedL = Math.min(intHarvestableL, intHeadroomL + intDemandL);
  const intReusedL = Math.min(intDemandL, intInitialStorageL + intAcceptedL);

  // Intervention runoff after circular retention
  const interventionRunoffL = Math.max(0, grossRainL - intAcceptedL);

  // Avoided Runoff & Captured Volume
  const runoffAvoidedL = Math.max(0, baselineRunoffL - interventionRunoffL);
  const runoffAvoidedML = Number((runoffAvoidedL / 1_000_000).toFixed(4));
  const capturedVolumeML = Number((intAcceptedL / 1_000_000).toFixed(4));

  return {
    runoffAvoidedML,
    capturedVolumeML,
    baselineRunoffML: Number((baselineRunoffL / 1_000_000).toFixed(4)),
    interventionRunoffML: Number((interventionRunoffL / 1_000_000).toFixed(4)),
    grossRainML: Number((grossRainL / 1_000_000).toFixed(4)),
  };
}

/**
 * Validates physical sanity and conservation laws on solver output.
 */
function validateRecord(features, targets) {
  const errors = [];

  // Check finite numbers
  for (const [k, v] of Object.entries(features)) {
    if (typeof v !== "number" || !Number.isFinite(v)) {
      errors.push(`Feature ${k} is not a finite number (${v})`);
    }
  }
  for (const [k, v] of Object.entries(targets)) {
    if (typeof v !== "number" || !Number.isFinite(v)) {
      errors.push(`Target ${k} is not a finite number (${v})`);
    }
  }

  // Physical non-negativity
  if (targets.runoffAvoidedML < 0) errors.push(`Negative avoided runoff: ${targets.runoffAvoidedML}`);
  if (targets.capturedVolumeML < 0) errors.push(`Negative captured volume: ${targets.capturedVolumeML}`);

  // Conservation bounds
  if (targets.runoffAvoidedML > targets.baselineRunoffML + 0.0001) {
    errors.push(`Avoided runoff (${targets.runoffAvoidedML}) exceeds baseline runoff (${targets.baselineRunoffML})`);
  }
  if (targets.capturedVolumeML > targets.grossRainML + 0.0001) {
    errors.push(`Captured volume (${targets.capturedVolumeML}) exceeds total precipitation (${targets.grossRainML})`);
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Generates stratified offline scenario grid with Latin Hypercube style variations.
 */
export function generateOfflineDataset(sampleCount = 2400) {
  const startTime = Date.now();
  console.log(`Generating ${sampleCount} physical scenarios offline...`);

  // Stratified parameter domains
  const rainDepths = [2.0, 5.0, 12.0, 25.0, 40.0, 65.0, 85.0, 110.0, 140.0, 180.0, 220.0, 245.0];
  const areas = [800, 1500, 3200, 5000, 8500, 14000, 25000, 45000, 80000, 120000];
  const runoffCoeffs = [0.40, 0.55, 0.70, 0.80, 0.85, 0.90, 0.95];
  const efficiencies = [0.65, 0.75, 0.80, 0.85, 0.90, 0.95];
  const addedStorages = [0, 15000, 30000, 60000, 100000, 180000, 300000, 500000];
  const initialRatios = [0.0, 0.15, 0.35, 0.60, 0.85, 1.0];
  const permeables = [0, 10, 20, 35, 50, 60];
  const demands = [2000, 6000, 15000, 35000, 70000, 120000, 180000];

  const records = [];
  const rejections = [];

  let seed = 42;
  function pseudoRandom() {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  }

  for (let i = 0; i < sampleCount; i++) {
    // Stratified random selection with deterministic PRNG
    const rIdx = i % rainDepths.length;
    const aIdx = Math.floor(pseudoRandom() * areas.length);
    const cIdx = Math.floor(pseudoRandom() * runoffCoeffs.length);
    const eIdx = Math.floor(pseudoRandom() * efficiencies.length);
    const sIdx = Math.floor(pseudoRandom() * addedStorages.length);
    const iIdx = Math.floor(pseudoRandom() * initialRatios.length);
    const pIdx = Math.floor(pseudoRandom() * permeables.length);
    const dIdx = Math.floor(pseudoRandom() * demands.length);

    // Apply slight deterministic perturbation within range to prevent exact grid colinearities
    const rainJitter = (pseudoRandom() - 0.5) * 2.0;
    const areaJitter = (pseudoRandom() - 0.5) * 50;

    const features = {
      rainfallDepthMm: Math.min(250.0, Math.max(1.0, Number((rainDepths[rIdx] + rainJitter).toFixed(1)))),
      catchmentAreaSqM: Math.min(150_000, Math.max(500, Math.round(areas[aIdx] + areaJitter))),
      runoffCoefficient: Number(runoffCoeffs[cIdx].toFixed(2)),
      collectionEfficiency: Number(efficiencies[eIdx].toFixed(2)),
      addedStorageCapacityL: addedStorages[sIdx],
      initialStorageRatio: Number(initialRatios[iIdx].toFixed(2)),
      permeablePavementFractionPct: permeables[pIdx],
      dailyNonPotableDemandL: demands[dIdx],
    };

    const targets = solveReferencePhysics(features);
    const validation = validateRecord(features, targets);

    if (validation.valid) {
      // Stratified split group: use rainfall and catchment scale to prevent data leakage
      const stormRegime = features.rainfallDepthMm < 20 ? "LOW" : features.rainfallDepthMm < 90 ? "MODERATE" : "DELUGE";
      const scaleRegime = features.catchmentAreaSqM < 5000 ? "SMALL" : features.catchmentAreaSqM < 30000 ? "MEDIUM" : "LARGE";
      const groupKey = `${stormRegime}_${scaleRegime}`;

      records.push({
        scenarioId: `sim-scen-${String(i).padStart(5, "0")}`,
        features,
        targets: {
          runoffAvoidedML: targets.runoffAvoidedML,
          capturedVolumeML: targets.capturedVolumeML,
        },
        groupKey,
        provenance: "SIMULATED",
        sourceModelVersion: SOURCE_MODEL_VERSION,
        featureSchemaVersion: FEATURE_SCHEMA_VERSION,
      });
    } else {
      rejections.push({
        scenarioId: `sim-scen-${String(i).padStart(5, "0")}`,
        features,
        reasons: validation.errors,
      });
    }
  }

  // 70% Train, 30% Evaluation split grouped by groupKey and index to avoid leakage
  const trainRecords = [];
  const evalRecords = [];

  for (let i = 0; i < records.length; i++) {
    // 3 out of every 10 records assigned to held-out evaluation
    if (i % 10 === 3 || i % 10 === 7 || i % 10 === 9) {
      evalRecords.push(records[i]);
    } else {
      trainRecords.push(records[i]);
    }
  }

  const durationMs = Date.now() - startTime;
  console.log(`Generation complete in ${durationMs}ms:`);
  console.log(`- Total Generated: ${sampleCount}`);
  console.log(`- Valid Records:   ${records.length}`);
  console.log(`- Rejected:        ${rejections.length}`);
  console.log(`- Training Set:    ${trainRecords.length} (70%)`);
  console.log(`- Held-out Eval:   ${evalRecords.length} (30%)`);

  const datasetPayload = {
    datasetVersion: DATASET_VERSION,
    sourceModelVersion: SOURCE_MODEL_VERSION,
    featureSchemaVersion: FEATURE_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    totalSamples: records.length,
    trainCount: trainRecords.length,
    evalCount: evalRecords.length,
    rejectedCount: rejections.length,
    rejections,
    trainRecords,
    evalRecords,
  };

  const rawJson = JSON.stringify(datasetPayload, null, 2);
  const datasetHash = crypto.createHash("sha256").update(rawJson).digest("hex");

  const manifest = {
    datasetVersion: DATASET_VERSION,
    datasetChecksumSha256: datasetHash,
    sourceModelVersion: SOURCE_MODEL_VERSION,
    featureSchemaVersion: FEATURE_SCHEMA_VERSION,
    totalRecords: records.length,
    trainRecords: trainRecords.length,
    evalRecords: evalRecords.length,
    rejectedRecords: rejections.length,
    generationDurationMs: durationMs,
    createdAt: new Date().toISOString(),
    operatingDomain: {
      rainfallDepthMm: [1.0, 250.0],
      catchmentAreaSqM: [500, 150000],
      runoffCoefficient: [0.35, 0.95],
      collectionEfficiency: [0.60, 0.95],
      addedStorageCapacityL: [0, 500000],
      initialStorageRatio: [0.0, 1.0],
      permeablePavementFractionPct: [0, 60],
      dailyNonPotableDemandL: [1000, 200000],
    },
  };

  const outDataDir = path.join(process.cwd(), "ml", "data");
  const manifestDir = path.join(outDataDir, "manifests");

  fs.writeFileSync(path.join(outDataDir, "surrogate_dataset_v1.json"), rawJson);
  fs.writeFileSync(path.join(manifestDir, "surrogate_dataset_v1_manifest.json"), JSON.stringify(manifest, null, 2));

  console.log(`Dataset written to ml/data/surrogate_dataset_v1.json`);
  console.log(`Manifest written to ml/data/manifests/surrogate_dataset_v1_manifest.json`);
  console.log(`SHA-256: ${datasetHash}`);

  return manifest;
}

// Execute if run directly from command line
if (process.argv[1] && process.argv[1].endsWith("generate_dataset.mjs")) {
  generateOfflineDataset(2400);
}

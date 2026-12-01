import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";

const require = createRequire(import.meta.url);
const PROJECT_ROOT = process.cwd();
const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3000";
const COMMON_HEADERS = {
  "Content-Type": "application/json",
  "x-test-env": "true",
};

let tmpOutDir = "";

function compileTsModuleToCache(relPath, visited = new Set()) {
  const absTs = path.resolve(PROJECT_ROOT, relPath);
  if (visited.has(absTs)) return;
  visited.add(absTs);

  const source = fs.readFileSync(absTs, "utf8");
  const importRegex = /(?:from|import)\s+["']([^"']+)["']/g;
  let match;
  while ((match = importRegex.exec(source)) !== null) {
    const spec = match[1];
    let targetRel = null;
    if (spec.startsWith("@/")) {
      targetRel = `${spec.slice(2).replace(/\.ts$/, "")}.ts`;
    } else if (spec.startsWith(".")) {
      const joined = path.resolve(path.dirname(absTs), `${spec.replace(/\.ts$/, "")}.ts`);
      if (fs.existsSync(joined)) {
        targetRel = path.relative(PROJECT_ROOT, joined);
      }
    }
    if (targetRel && fs.existsSync(path.resolve(PROJECT_ROOT, targetRel))) {
      compileTsModuleToCache(targetRel, visited);
    }
  }

  const rewritten = source.replace(
    /((?:from|import)\s+["'])(@\/[^"']+|\.[^"']+)(["'])/g,
    (_all, p1, spec, p3) => {
      if (spec.startsWith("@/")) {
        const targetAbs = path.join(tmpOutDir, `${spec.slice(2).replace(/\.ts$/, "")}.cjs`);
        const fromDir = path.dirname(path.join(tmpOutDir, relPath));
        let rel = path.relative(fromDir, targetAbs).replace(/\\/g, "/");
        if (!rel.startsWith(".")) rel = `./${rel}`;
        return `${p1}${rel}${p3}`;
      }
      const stripped = spec.replace(/\.(ts|cjs)$/, "");
      return `${p1}${stripped}.cjs${p3}`;
    }
  );

  const transpiled = ts.transpileModule(rewritten, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
      skipLibCheck: true,
    },
  });

  const outFile = path.join(tmpOutDir, relPath.replace(/\.ts$/, ".cjs"));
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, transpiled.outputText, "utf8");
}

function loadCompiled(relPath) {
  compileTsModuleToCache(relPath);
  const target = path.join(tmpOutDir, relPath.replace(/\.ts$/, ".cjs"));
  return require(target);
}

let captureOpt;
let storageOpt;
let storageVal;
let rainwaterEngine;
let orgAuth;

async function authenticateOperatorCookie() {
  const callSign = process.env.TEST_OPERATOR_CALLSIGN;
  const passcode = process.env.TEST_OPERATOR_PASSCODE;
  const clearance = process.env.TEST_OPERATOR_CLEARANCE || "lvl3";
  assert.ok(
    callSign && passcode,
    "TEST_OPERATOR_CALLSIGN and TEST_OPERATOR_PASSCODE must be provisioned in test environment (run via npm test)"
  );
  const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
    method: "POST",
    headers: COMMON_HEADERS,
    body: JSON.stringify({ callSign, passcode, clearance }),
  });
  assert.equal(res.status, 200, "Operator login must succeed");
  const setCookie = res.headers.get("set-cookie");
  assert.ok(setCookie && setCookie.includes("jalnetra_session="));
  return setCookie.split(";")[0];
}

describe("JALNETRA Checkpoint 4 — Storage, Rainwater Capture & Demand Optimization Tests", () => {
  before(() => {
    tmpOutDir = fs.mkdtempSync(path.join(PROJECT_ROOT, ".tmp-cp4-test-"));
    captureOpt = loadCompiled("lib/domain/captureOptimizer.ts");
    storageOpt = loadCompiled("lib/domain/storageOptimizer.ts");
    storageVal = loadCompiled("lib/domain/storageOptimizationValidation.ts");
    rainwaterEngine = loadCompiled("lib/domain/rainwaterEngine.ts");
    orgAuth = loadCompiled("lib/security/orgAuth.ts");
  });

  after(() => {
    if (tmpOutDir && fs.existsSync(tmpOutDir)) {
      fs.rmSync(tmpOutDir, { recursive: true, force: true });
    }
  });

  it("Reuses rainwaterEngine formula accurately across single & multi-catchment buildings and rejects missing data silently", () => {
    const demo = storageOpt.getDemoGreenResidencyPortfolio();
    const towerA = demo.buildings[0];
    const catchments = captureOpt.buildBuildingCatchments(towerA, [
      {
        id: "annex-catchment",
        label: "Tower A Podium Canopy",
        scope: "BUILDING",
        buildingId: towerA.id,
        roofAreaSqM: 300,
        runoffCoefficient: 0.9,
        collectionEfficiency: 0.85,
        provenance: "MEASURED",
      },
    ]);

    const cap = captureOpt.evaluateRainwaterCapture({
      scope: "BUILDING",
      catchments,
      templateBuilding: towerA,
      rainfallMm: 100,
      actualMeasuredCaptureL: 85000,
    });

    // Primary roof: 100 * roofArea * C * eta; Annex: 100 * 300 * 0.9 * 0.85 = 22950
    const directPrimary = rainwaterEngine.calculateHarvestableVolume(
      {
        id: towerA.id,
        wardNumber: 1,
        wardName: "W1",
        borough: "B1",
        siteName: towerA.name,
        siteType: "RESIDENTIAL_CLUSTER",
        coordinates: [22.57, 88.36],
        roofAreaSqM: towerA.roofAreaSqM,
        openGroundAreaSqM: 0,
        totalCatchmentAreaSqM: towerA.roofAreaSqM,
        runoffCoefficient: towerA.runoffCoefficient,
        collectionEfficiency: towerA.collectionEfficiency,
        existingTankCapacityL: towerA.existingStorageCapacityL,
        currentTankStorageL: 0,
        dailyNonPotableDemandL: towerA.dailyNonPotableDemandL,
        soilInfiltrationRateMmHr: 10,
        depthToWaterTableM: 4,
        rechargeSuitability: "MEDIUM",
        provenance: {
          roofArea: "MEASURED",
          runoffCoefficient: "ASSUMED",
          demand: "ASSUMED",
          existingTankCapacity: "MEASURED",
          soilInfiltrationRate: "ASSUMED",
        },
      },
      100
    );

    assert.equal(cap.catchmentCount, 2);
    assert.equal(cap.expectedCaptureL, directPrimary.harvestableVolumeL + 22950);
    assert.equal(cap.actualMeasuredCaptureL, 85000);
    assert.ok(cap.harvestablePotentialL >= cap.expectedCaptureL);

    // Missing rainfall must yield MISSING_RAINFALL and null outputs instead of fabricating 0
    const missing = captureOpt.evaluateRainwaterCapture({
      scope: "BUILDING",
      catchments,
      templateBuilding: towerA,
      rainfallMm: null,
    });
    assert.equal(missing.rainfallInputMode, "MISSING_RAINFALL");
    assert.equal(missing.expectedCaptureL, null);
    assert.equal(missing.dataQualityState, "INSUFFICIENT_EVIDENCE");
  });

  it("Enforces storage capacity bounds (0 <= S <= C), MISSING DATA telemetry handling & shared-tank zero double-counting", () => {
    const demo = storageOpt.getDemoGreenResidencyPortfolio();
    const bldgs = demo.buildings;
    const sharedTank = demo.waterAssets.find(
      (a) => a.ownershipScope === "ORGANIZATION_SHARED"
    );
    assert.ok(sharedTank);

    // Duplicate the shared tank in input array to test strict deduplication
    const orgStorage = storageOpt.buildStorageCapacitySummary({
      scope: "ORGANIZATION",
      buildings: bldgs,
      waterAssets: [...demo.waterAssets, sharedTank],
    });
    assert.equal(orgStorage.buildingOwnedCapacityL, 285000);
    assert.equal(orgStorage.organizationSharedCapacityL, 100000);
    assert.equal(orgStorage.installedStorageCapacityL, 385000);

    // Building scope MUST NOT absorb shared org storage silently
    const towerA = { ...bldgs[0], currentStorageLevelL: null };
    const bldgStorage = storageOpt.buildStorageCapacitySummary({
      scope: "BUILDING",
      buildings: [towerA],
      waterAssets: demo.waterAssets,
    });
    assert.equal(bldgStorage.installedStorageCapacityL, towerA.existingStorageCapacityL);
    assert.equal(bldgStorage.organizationSharedCapacityL, 0);
    assert.equal(bldgStorage.recordedCurrentStorageL, null);
    assert.equal(bldgStorage.utilizationStatus, "MISSING DATA");
  });

  it("Enforces water-balance conservation, overflow handling, insufficient storage vs excess water & HVAC quality gates", () => {
    const demo = storageOpt.getDemoGreenResidencyPortfolio();
    const towerA = {
      ...demo.buildings[0],
      existingStorageCapacityL: 20000, // Small tank -> insufficient storage -> overflow
      currentStorageLevelL: 15000,
      dailyNonPotableDemandL: 2000,
      hasFiltration: false,
    };

    const res = storageOpt.runStorageOptimizationAnalysis({
      scope: "BUILDING",
      buildings: [towerA],
      waterAssets: [],
      request: {
        rainfallMm: 120,
        periodDays: 1,
        customCapacityL: 250000,
        hvacCoolingPermitted: false,
      },
    });

    const base = res.baselineScenario;
    assert.ok(base.massBalanceClosed, `Mass balance error too large: ${base.massBalanceErrorL}`);
    assert.ok(base.expectedOverflowL > 0, "Small 20 kL tank under 120mm storm must overflow");
    assert.ok(base.finalStorageL <= base.candidateCapacityL);
    assert.ok(base.finalStorageL >= 0);

    const hvacCat = base.demandMatching.categories.find((c) => c.category === "COOLING_HVAC");
    assert.equal(hvacCat.eligible, false);
    assert.equal(hvacCat.allocatedReuseL, 0);
    assert.ok(res.recommendations.some((r) => r.code === "FILTRATION_REQUIRED_FOR_HVAC"));
    assert.ok(res.recommendations.some((r) => r.code === "ADDITIONAL_STORAGE_USEFUL"));

    // Excess rainwater > demand with huge storage leaves unusedRainwaterL > 0 without exceeding demand
    const hugeTankCustom = res.candidateScenarios.find((s) => s.kind === "USER_DEFINED");
    assert.ok(hugeTankCustom.allocatedReuseL <= hugeTankCustom.demandMatching.eligibleNonPotableDemandL);
    assert.ok(hugeTankCustom.demandMatching.unusedRainwaterL >= 0);

    // Zero demand returns INSUFFICIENT_EVIDENCE instead of fake 100% offset
    const zeroDemandBldg = { ...towerA, dailyNonPotableDemandL: 0 };
    const noDemandRes = storageOpt.runStorageOptimizationAnalysis({
      scope: "BUILDING",
      buildings: [zeroDemandBldg],
      waterAssets: [],
      request: { rainfallMm: 50, periodDays: 1 },
    });
    assert.equal(noDemandRes.baselineScenario.demandMatching.status, "INSUFFICIENT_EVIDENCE");
    assert.equal(noDemandRes.baselineScenario.rainwaterDemandOffsetPct, null);
    assert.ok(noDemandRes.recommendations.some((r) => r.code === "INSUFFICIENT_DEMAND_EVIDENCE"));
  });

  it("Runs 12-month time-series candidate optimization on Green Residency DEMO with exact balance closure & DEMO label", () => {
    const demo = storageOpt.buildDemoGreenResidencyStorageOptimization({
      customCapacityL: 600000,
    });
    assert.equal(demo.isDemo, true);
    assert.equal(demo.demoLabel, "DEMO");
    assert.equal(demo.storage.installedStorageCapacityL, 385000);
    assert.equal(demo.candidateScenarios.length, 5); // Existing, +10%, +25%, +50%, Custom

    for (const sc of demo.candidateScenarios) {
      assert.equal(sc.provenance, "SIMULATED");
      assert.equal(sc.utilizationProvenance, "SIMULATED_TIME_SERIES");
      assert.ok(sc.massBalanceClosed, `12-month mass balance failed for ${sc.label}: ${sc.massBalanceErrorL}`);
      assert.ok(sc.finalStorageL >= 0 && sc.finalStorageL <= sc.candidateCapacityL);
      assert.ok(sc.rankingScore >= 0 && sc.rankingScore <= 100);
    }
  });

  it("Rejects invalid/extreme scenario request inputs & verifies cross-organization RBAC guards", () => {
    assert.throws(() =>
      storageVal.validateStorageScenarioRequest({ rainfallMm: -10 })
    );
    assert.throws(() =>
      storageVal.validateStorageScenarioRequest({
        rainfallMm: 50,
        monthlyRainfallMm: [10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10],
      })
    );
    assert.throws(() =>
      storageVal.validateStorageScenarioRequest({
        candidateCapacitiesL: new Array(11).fill(50000),
      })
    );
    assert.throws(() =>
      storageVal.validateStorageScenarioRequest({
        demandProfile: {
          name: "Bad",
          toiletFlushingPct: 80,
          landscapeIrrigationPct: 80,
          coolingHvacPct: 0,
          streetCleaningPct: 0,
          provenance: "ASSUMED",
        },
      })
    );

    const crossOrgCheck = orgAuth.authorizeOrgAction({
      actorId: "intruder-actor",
      organizationId: "org-green-residency",
      memberships: [{ id: "m1", organizationId: "org-other", actorId: "intruder-actor", role: "OWNER_ADMIN" }],
      minimumRole: "VIEWER",
    });
    assert.equal(crossOrgCheck.allowed, false);
  });

  it("Enforces 401 unauthenticated, 400 validation & explicit 503 offline on Checkpoint 4 API routes", async (t) => {
    const routes = [
      { url: `${BASE_URL}/api/v1/buildings/bldg-1/storage-analysis`, method: "GET" },
      { url: `${BASE_URL}/api/v1/buildings/bldg-1/storage-scenarios`, method: "POST", body: {} },
      { url: `${BASE_URL}/api/v1/organizations/org-1/storage-analysis`, method: "GET" },
      { url: `${BASE_URL}/api/v1/organizations/org-1/storage-scenarios`, method: "POST", body: {} },
    ];

    for (const r of routes) {
      const res = await fetch(r.url, {
        method: r.method,
        headers: COMMON_HEADERS,
        body: r.body ? JSON.stringify(r.body) : undefined,
      });
      assert.equal(res.status, 401, `${r.method} ${r.url} must enforce HTTP 401`);
    }

    const cookie = await authenticateOperatorCookie();

    // Invalid rainfall query parameter -> 400
    const badGet = await fetch(`${BASE_URL}/api/v1/buildings/bldg-1/storage-analysis?rainfallMm=-5`, {
      method: "GET",
      headers: { ...COMMON_HEADERS, Cookie: cookie },
    });
    assert.equal(badGet.status, 400);

    // Malformed JSON -> 400
    const badJson = await fetch(`${BASE_URL}/api/v1/organizations/org-1/storage-scenarios`, {
      method: "POST",
      headers: { ...COMMON_HEADERS, Cookie: cookie },
      body: "{bad-json",
    });
    assert.equal(badJson.status, 400);

    // Live or explicit 503 persistence check
    const liveOrOffline = await fetch(`${BASE_URL}/api/v1/organizations/org-1/storage-scenarios`, {
      method: "POST",
      headers: { ...COMMON_HEADERS, Cookie: cookie },
      body: JSON.stringify({ rainfallMm: 65, persist: true }),
    });
    if (liveOrOffline.status === 503) {
      const body = await liveOrOffline.json();
      assert.equal(body.code, "PERSISTENCE_UNAVAILABLE");
      t.skip("PostgreSQL offline in environment; verified HTTP 401, 400, and explicit 503 PERSISTENCE_UNAVAILABLE.");
      return;
    }

    assert.ok([200, 201, 403, 404].includes(liveOrOffline.status));
  });
});

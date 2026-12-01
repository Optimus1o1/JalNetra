import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";

const require = createRequire(import.meta.url);
const PROJECT_ROOT = process.cwd();
let tmpOutDir = "";

function compileTsModuleToCache(relPath, visited = new Set()) {
  const absTs = path.resolve(PROJECT_ROOT, relPath);
  if (visited.has(absTs)) return;
  visited.add(absTs);

  const source = fs.readFileSync(absTs, "utf8");

  // Resolve and compile local dependencies recursively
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

  // Rewrite @/ and relative extensionless imports in a single pass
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

let domain;
let validation;
let typesMod;
let orgAuth;
let buildingRepo;

describe("JALNETRA Checkpoint 1 — Building Assessment Domain & RBAC Certification", () => {
  before(() => {
    tmpOutDir = fs.mkdtempSync(path.join(PROJECT_ROOT, ".tmp-cp1-test-"));
    domain = loadCompiled("lib/domain/buildingAssessment.ts");
    validation = loadCompiled("lib/domain/buildingAssessmentValidation.ts");
    typesMod = loadCompiled("lib/domain/buildingTypes.ts");
    orgAuth = loadCompiled("lib/security/orgAuth.ts");
    buildingRepo = loadCompiled("lib/repositories/buildingRepository.ts");
  });

  after(() => {
    if (tmpOutDir && fs.existsSync(tmpOutDir)) {
      fs.rmSync(tmpOutDir, { recursive: true, force: true });
    }
  });

  const baseBuilding = () => ({
    name: "Tower A — Green Residency",
    category: "RESIDENTIAL_HIGH_RISE",
    locationAddress: "EM Bypass, Kolkata Ward 108",
    wardNumber: 108,
    roofAreaSqM: 1850,
    openGroundAreaSqM: 420,
    roofMaterial: "RCC_CONCRETE",
    runoffCoefficient: 0.85,
    collectionEfficiency: 0.82,
    hasExistingRwh: true,
    hasFiltration: false,
    hasFirstFlush: true,
    hasGuttersDownpipes: true,
    hasOverflowArrangement: true,
    hasRechargeStructure: false,
    existingStorageCapacityL: 100_000,
    currentStorageLevelL: 24_000,
    dailyNonPotableDemandL: 18_500,
    soilInfiltrationRateMmHr: 12.5,
    depthToWaterTableM: 4.6,
  });

  it("1. Enforces exact rainwater yield unit conversion (1 mm over 1 m² = 1 L)", () => {
    const unitBuilding = {
      ...baseBuilding(),
      roofAreaSqM: 1,
      runoffCoefficient: 1.0,
      collectionEfficiency: 1.0,
      existingStorageCapacityL: 100,
      currentStorageLevelL: 0,
      dailyNonPotableDemandL: 0,
    };
    const res = domain.assessBuildingRainwater(unitBuilding, { rainfallEventMm: 1 });
    assert.equal(res.metrics.grossRainfallL, 1);
    assert.equal(res.metrics.potentialHarvestL, 1);
    assert.equal(res.metrics.estimatedCaptureL, 1);
  });

  it("2. Enforces runoff coefficient physical boundaries [0.10, 1.00]", () => {
    const tooLow = validation.validateBuildingAssessmentInputs(
      { ...baseBuilding(), runoffCoefficient: 0.05 },
      { rainfallEventMm: 50 }
    );
    assert.equal(tooLow.valid, false);
    assert.equal(tooLow.qualityState, "INVALID");

    const tooHigh = validation.validateBuildingAssessmentInputs(
      { ...baseBuilding(), runoffCoefficient: 1.15 },
      { rainfallEventMm: 50 }
    );
    assert.equal(tooHigh.valid, false);

    const minOk = validation.validateBuildingAssessmentInputs(
      { ...baseBuilding(), runoffCoefficient: 0.1 },
      { rainfallEventMm: 50 }
    );
    assert.equal(minOk.valid, true);
  });

  it("3. Enforces collection efficiency physical boundaries [0.50, 1.00]", () => {
    const tooLow = validation.validateBuildingAssessmentInputs(
      { ...baseBuilding(), collectionEfficiency: 0.3 },
      { rainfallEventMm: 50 }
    );
    assert.equal(tooLow.valid, false);

    const tooHigh = validation.validateBuildingAssessmentInputs(
      { ...baseBuilding(), collectionEfficiency: 1.05 },
      { rainfallEventMm: 50 }
    );
    assert.equal(tooHigh.valid, false);

    const validBoundary = validation.validateBuildingAssessmentInputs(
      { ...baseBuilding(), collectionEfficiency: 0.5 },
      { rainfallEventMm: 50 }
    );
    assert.equal(validBoundary.valid, true);
  });

  it("4. Handles zero rainfall deterministically with zero yield and no NaN", () => {
    const res = domain.assessBuildingRainwater(baseBuilding(), { rainfallEventMm: 0 });
    assert.equal(res.metrics.grossRainfallL, 0);
    assert.equal(res.metrics.potentialHarvestL, 0);
    assert.equal(res.metrics.estimatedCaptureL, 0);
    assert.equal(res.metrics.potentialOverflowL, 0);
  });

  it("5. Handles zero catchment area deterministically with zero yield", () => {
    const res = domain.assessBuildingRainwater(
      { ...baseBuilding(), roofAreaSqM: 0 },
      { rainfallEventMm: 75 }
    );
    assert.equal(res.metrics.grossRainfallL, 0);
    assert.equal(res.metrics.potentialHarvestL, 0);
    assert.equal(res.metrics.estimatedCaptureL, 0);
  });

  it("6. Rejects missing rainfall data as MISSING instead of assuming 0 mm", () => {
    const check = validation.validateBuildingAssessmentInputs(baseBuilding(), {});
    assert.equal(check.valid, false);
    assert.equal(check.qualityState, "MISSING");
    assert.ok(check.errors.some((e) => e.field === "rainfallEventMm"));
  });

  it("7. Enforces storage tank capacity invariants (0 <= S <= C) and rejects current > capacity", () => {
    const badStorage = validation.validateBuildingAssessmentInputs(
      { ...baseBuilding(), existingStorageCapacityL: 20_000, currentStorageLevelL: 35_000 },
      { rainfallEventMm: 40 }
    );
    assert.equal(badStorage.valid, false);

    const smallTankHeavyRain = domain.assessBuildingRainwater(
      { ...baseBuilding(), existingStorageCapacityL: 20_000, currentStorageLevelL: 18_000, dailyNonPotableDemandL: 2_000 },
      { rainfallEventMm: 100 }
    );
    assert.ok(smallTankHeavyRain.metrics.estimatedAvailableStorageL >= 0);
    assert.ok(smallTankHeavyRain.metrics.estimatedAvailableStorageL <= 20_000);

    const dryDemand = domain.assessBuildingRainwater(
      { ...baseBuilding(), existingStorageCapacityL: 50_000, currentStorageLevelL: 1_000, dailyNonPotableDemandL: 40_000 },
      { rainfallEventMm: 0 }
    );
    assert.ok(dryDemand.metrics.estimatedAvailableStorageL >= 0);
  });

  it("8. Computes exact overflow and closes mass-balance equation (delta < 1e-4 L)", () => {
    const b = {
      ...baseBuilding(),
      roofAreaSqM: 2000,
      runoffCoefficient: 0.85,
      collectionEfficiency: 0.85,
      existingStorageCapacityL: 50_000,
      currentStorageLevelL: 20_000,
      dailyNonPotableDemandL: 10_000,
    };
    const res = domain.assessBuildingRainwater(b, { rainfallEventMm: 60 });
    // Expected capture = 60 * 2000 * 0.85 * 0.85 = 86,700 L
    // Total water = 20,000 + 86,700 = 106,700 L
    // Reuse = 10,000 L -> remaining before cap = 96,700 L -> end storage = 50,000 L, overflow = 46,700 L
    assert.equal(res.metrics.estimatedCaptureL, 86_700);
    assert.equal(res.metrics.estimatedReuseL, 10_000);
    assert.equal(res.metrics.estimatedAvailableStorageL, 50_000);
    assert.equal(res.metrics.potentialOverflowL, 46_700);
    assert.ok(res.metrics.massBalanceClosureDeltaL < 1e-4);
  });

  it("9. Separates Potential Harvest, Estimated Capture, and Actual Capture; refuses actual efficiency without measurements", () => {
    const resNoActual = domain.assessBuildingRainwater(baseBuilding(), { rainfallEventMm: 65 });
    assert.ok(resNoActual.metrics.potentialHarvestL > resNoActual.metrics.estimatedCaptureL);
    assert.equal(resNoActual.metrics.actualMeasuredCaptureL, null);
    assert.equal(resNoActual.metrics.actualCollectionEfficiencyPct, null);
    assert.equal(resNoActual.provenanceSummary.actualCapture, "MISSING");
    assert.equal(resNoActual.qualitySummary.actualMeasurementQuality, "INSUFFICIENT_EVIDENCE");

    const resWithActual = domain.assessBuildingRainwater(baseBuilding(), {
      rainfallEventMm: 65,
      actualCapturedWaterL: 75_000,
      actualMeasurementsProvenance: "MEASURED",
    });
    assert.equal(resWithActual.metrics.actualMeasuredCaptureL, 75_000);
    assert.ok(typeof resWithActual.metrics.actualCollectionEfficiencyPct === "number");
    assert.equal(resWithActual.provenanceSummary.actualCapture, "MEASURED");
    assert.equal(resWithActual.qualitySummary.actualMeasurementQuality, "VALID");
  });

  it("10. Marks single-event sizing as estimated while supporting 12-month carryover balance", () => {
    const single = domain.assessBuildingRainwater(baseBuilding(), { rainfallEventMm: 65 });
    assert.equal(single.storageSizingBasis, "ESTIMATED_SINGLE_EVENT");
    assert.equal(single.monthlyPotential, null);
    assert.equal(single.annualSummary, null);

    const monthly = domain.assessBuildingRainwater(baseBuilding(), {
      monthlyRainfallMm: typesMod.DEMO_TOWER_A_TEMPLATE.demoMonthlyRainfallMm,
    });
    assert.equal(monthly.storageSizingBasis, "MONTHLY_WATER_BALANCE");
    assert.equal(monthly.monthlyPotential.length, 12);
    assert.ok(monthly.annualSummary.annualEstimatedCaptureL > 0);
    assert.ok(monthly.metrics.massBalanceClosureDeltaL < 1e-4);
  });

  it("11. Produces reproducible SHA-256 scenario hashes matching node:crypto", () => {
    const r1 = domain.assessBuildingRainwater(baseBuilding(), { rainfallEventMm: 65 });
    const r2 = domain.assessBuildingRainwater(baseBuilding(), { rainfallEventMm: 65 });
    const rDiff = domain.assessBuildingRainwater(
      { ...baseBuilding(), roofAreaSqM: 1900 },
      { rainfallEventMm: 65 }
    );

    assert.equal(r1.scenarioHash, r2.scenarioHash);
    assert.equal(r1.scenarioHash.length, 24);
    assert.notEqual(r1.scenarioHash, rDiff.scenarioHash);

    // Cross-verify our pure-TS FIPS SHA-256 matches Node native crypto byte-for-byte
    const expected = crypto.createHash("sha256").update("jalnetra-sha256-verify").digest("hex");
    assert.equal(domain.sha256Hex("jalnetra-sha256-verify"), expected);
  });

  it("12. Enforces organization-level RBAC and rejects cross-organization access", () => {
    const memberships = [
      { organizationId: "org-a", actorId: "user-a", role: "FACILITY_MANAGER" },
      { organizationId: "org-a", actorId: "viewer-a", role: "VIEWER" },
      { organizationId: "org-b", actorId: "user-b", role: "OWNER_ADMIN" },
    ];

    const buildingInOrgA = { id: "b-1", organizationId: "org-a", ownerActorId: "user-a" };
    const standaloneUserA = { id: "b-2", organizationId: null, ownerActorId: "user-a" };

    // Authorized member checks
    assert.equal(
      orgAuth.authorizeBuildingAccess({
        actorId: "user-a",
        building: buildingInOrgA,
        memberships,
        minimumOrgRole: "FACILITY_MANAGER",
      }).allowed,
      true
    );

    // VIEWER can read but cannot modify
    assert.equal(
      orgAuth.authorizeBuildingAccess({
        actorId: "viewer-a",
        building: buildingInOrgA,
        memberships,
        minimumOrgRole: "VIEWER",
      }).allowed,
      true
    );
    assert.equal(
      orgAuth.authorizeBuildingAccess({
        actorId: "viewer-a",
        building: buildingInOrgA,
        memberships,
        minimumOrgRole: "FACILITY_MANAGER",
      }).allowed,
      false
    );

    // Cross-organization rejection: Society B's OWNER_ADMIN cannot read Society A's building
    assert.equal(
      orgAuth.authorizeBuildingAccess({
        actorId: "user-b",
        building: buildingInOrgA,
        memberships,
        minimumOrgRole: "VIEWER",
      }).allowed,
      false
    );

    // Standalone ownership isolation
    assert.equal(
      orgAuth.authorizeBuildingAccess({
        actorId: "user-b",
        building: standaloneUserA,
        memberships,
        minimumOrgRole: "VIEWER",
      }).allowed,
      false
    );
  });

  it("13. Never silently falls back to fake memory storage when PostgreSQL is unavailable", async () => {
    const prevDbUrl = process.env.DATABASE_URL;
    const prevGlobalPool = global.pgPoolGlobal;
    const prevHealth = global.dbHealthCache;
    try {
      delete process.env.DATABASE_URL;
      global.pgPoolGlobal = undefined;
      global.dbHealthCache = undefined;

      await assert.rejects(
        () => buildingRepo.listAccessibleBuildings("KMC-HYD-40892"),
        (err) => err instanceof buildingRepo.PersistenceUnavailableError && err.status === 503
      );
    } finally {
      if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
      global.pgPoolGlobal = prevGlobalPool;
      global.dbHealthCache = prevHealth;
    }
  });
});

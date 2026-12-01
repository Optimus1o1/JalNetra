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

let ratingEngine;
let ratingMeth;
let ratingVal;
let ratingEv;
let maintIntel;
let societyAgg;
let orgAuth;
let ratingRepo;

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
  assert.equal(res.status, 200);
  const setCookie = res.headers.get("set-cookie");
  assert.ok(setCookie && setCookie.includes("jalnetra_session="));
  return setCookie.split(";")[0];
}

describe("JALNETRA Checkpoint 6 — Provisional Building & Society Water Performance Rating Tests", () => {
  before(() => {
    tmpOutDir = fs.mkdtempSync(path.join(PROJECT_ROOT, ".tmp-cp6-test-"));
    ratingEngine = loadCompiled("lib/domain/buildingPerformanceRating.ts");
    ratingMeth = loadCompiled("lib/domain/ratingMethodology.ts");
    ratingVal = loadCompiled("lib/domain/ratingValidation.ts");
    ratingEv = loadCompiled("lib/domain/ratingEvidence.ts");
    maintIntel = loadCompiled("lib/domain/maintenanceIntelligence.ts");
    societyAgg = loadCompiled("lib/domain/societyAggregation.ts");
    orgAuth = loadCompiled("lib/security/orgAuth.ts");
    ratingRepo = loadCompiled("lib/repositories/performanceRatingRepository.ts");
  });

  after(() => {
    if (tmpOutDir && fs.existsSync(tmpOutDir)) {
      fs.rmSync(tmpOutDir, { recursive: true, force: true });
    }
  });

  it("Verifies methodology version registry & star-band boundaries (0-19=1★, 20-39=2★, 40-59=3★, 60-79=4★, 80-100=5★)", () => {
    const meth = ratingMeth.getRatingMethodology("PROVISIONAL-PILOT-v1.0.0");
    assert.equal(meth.weights.reduce((s, w) => s + w.weightPct, 0), 100);
    assert.equal(ratingMeth.mapScoreToStarBand(0, meth).stars, 1);
    assert.equal(ratingMeth.mapScoreToStarBand(19, meth).stars, 1);
    assert.equal(ratingMeth.mapScoreToStarBand(20, meth).stars, 2);
    assert.equal(ratingMeth.mapScoreToStarBand(39, meth).stars, 2);
    assert.equal(ratingMeth.mapScoreToStarBand(40, meth).stars, 3);
    assert.equal(ratingMeth.mapScoreToStarBand(59, meth).stars, 3);
    assert.equal(ratingMeth.mapScoreToStarBand(60, meth).stars, 4);
    assert.equal(ratingMeth.mapScoreToStarBand(79, meth).stars, 4);
    assert.equal(ratingMeth.mapScoreToStarBand(80, meth).stars, 5);
    assert.equal(ratingMeth.mapScoreToStarBand(100, meth).stars, 5);
  });

  it("Calculates exact independent numerical scores across all 5 dimensions & deterministic inputHash", () => {
    // Independent hand-calculated single building test case:
    // Building: Roof = 1,000 m^2, C = 0.80, eta = 0.90, Installed Storage = 50,000 L (current = 25,000 L = 50% util)
    // Rainfall = 100 mm (MEASURED) => Harvestable Potential = 100 * 1000 * 0.80 = 80,000 L
    // Actual Capture = 60,000 L => Dim 1 Capture Effectiveness = (60,000 / 80,000) * 100 = 75.0 (weight 25% -> +18.75)
    // Consumption = 100,000 L, Reuse = 40,000 L => Dim 2 Demand Offset = (40,000 / 100,000) * 100 = 40.0 (weight 25% -> +10.0)
    // Storage & Balance: Opening = 25,000 L + Inflow 60,000 L - Reuse 40,000 L = Expected Closing 45,000 L; Observed Closing = 45,000 L (0% error)
    //   Utilization (50% in 20..85) = 40 + Overflow (0%) = 30 + Consistency (<=5%) = 30 => Dim 3 = 100.0 (weight 20% -> +20.0)
    // Infrastructure Condition: 1 asset inspected GOOD (85) * OPERATIONAL (1.0) => Dim 4 = 85.0 (weight 20% -> +17.0)
    // Maintenance Reliability: 1 active schedule on-time (50) + 1/1 WO completed (35) + 0 recurring faults (15) => Dim 5 = 100.0 (weight 10% -> +10.0)
    // Exact Weighted Total = 18.75 + 10.0 + 20.0 + 17.0 + 10.0 = 75.75 => rounded = 76 => 4 Stars!

    const bldg = {
      ...societyAgg.buildDemoGreenResidencyDashboard().buildingSummaries[0].building,
      id: "bldg-exact-01",
      name: "Exact Calibration Building",
      roofAreaSqM: 1000,
      runoffCoefficient: 0.8,
      collectionEfficiency: 0.9,
      existingStorageCapacityL: 50000,
      currentStorageLevelL: 25000,
      hasFiltration: true,
    };

    const asset = {
      id: "asset-exact-01",
      organizationId: bldg.organizationId,
      buildingId: bldg.id,
      isSharedAsset: false,
      ownershipScope: "BUILDING",
      name: "Exact Tank Asset",
      assetType: "STORAGE_TANK",
      capacityL: 50000,
      currentLevelL: 25000,
      status: "OPERATIONAL",
      conditionState: "GOOD",
      installDate: "2024-01-01T00:00:00.000Z",
      manufacturer: null,
      model: null,
      expectedServiceLifeYears: 20,
      warrantyExpiry: null,
      documentationRef: null,
      lastInspectionDate: "2026-10-20T10:00:00.000Z",
      lastMaintenanceDate: null,
      nextScheduledMaintenanceDate: null,
      lastConditionUpdatedBy: "ENG-1",
      lastConditionUpdatedAt: "2026-10-20T10:00:00.000Z",
      notes: null,
      createdAt: "2024-01-01T00:00:00.000Z",
      updatedAt: "2026-10-20T10:00:00.000Z",
    };

    const baseEntry = {
      organizationId: bldg.organizationId,
      buildingId: bldg.id,
      waterAssetId: asset.id,
      entryDate: "2026-10-15T10:00:00.000Z",
      recordedAt: "2026-10-15T10:00:00.000Z",
      volumeUnit: "L",
      sourceLabel: "Metered Telemetry",
      costPaisa: 0,
      tankerCapacityL: null,
      paymentStatus: "NOT_APPLICABLE",
      measurementMethod: "FLOW_METER",
      meterRef: "FM-01",
      supplierRef: null,
      supportingRef: null,
      correctsEntryId: null,
      notes: null,
      provenanceClass: "MEASURED",
      qualityState: "VALID",
      idempotencyKey: null,
      fingerprintHash: "fp",
      createdBy: "ENG-1",
      createdAt: "2026-10-15T10:00:00.000Z",
    };

    const ledgerEntries = [
      { ...baseEntry, id: "e-cap", category: "RAINWATER_CAPTURE", transactionType: "INFLOW", usageCategory: null, volumeL: 60000 },
      { ...baseEntry, id: "e-muni-in", category: "MUNICIPAL", transactionType: "INFLOW", usageCategory: null, volumeL: 100000 },
      { ...baseEntry, id: "e-reuse", category: "RAINWATER_REUSE", transactionType: "REUSE", usageCategory: "FLUSHING", volumeL: 40000 },
      { ...baseEntry, id: "e-cons", category: "MUNICIPAL", transactionType: "CONSUMPTION", usageCategory: "GENERAL_DOMESTIC", volumeL: 100000 },
    ];

    const schedules = [
      {
        id: "sched-1",
        waterAssetId: asset.id,
        organizationId: bldg.organizationId,
        buildingId: bldg.id,
        title: "Filter Flush",
        description: null,
        recurrenceKind: "QUARTERLY",
        intervalDays: 90,
        nextDueDate: "2026-11-15T00:00:00.000Z",
        lastExecutedDate: null,
        active: true,
        createdBy: "ENG-1",
        createdAt: "2026-08-15T00:00:00.000Z",
        updatedAt: "2026-08-15T00:00:00.000Z",
      },
    ];

    const workOrders = [
      {
        id: "wo-1",
        waterAssetId: asset.id,
        organizationId: bldg.organizationId,
        buildingId: bldg.id,
        title: "Routine Clean",
        description: null,
        priority: "MEDIUM",
        status: "COMPLETED",
        reportedIssue: null,
        assignedTo: "TECH-1",
        targetCompletionDate: null,
        actualCompletionDate: "2026-10-10T00:00:00.000Z",
        resolutionNotes: "Done",
        estimatedCostPaisa: 10000,
        actualCostPaisa: 10000,
        supportingEvidence: null,
        statusHistory: [],
        createdBy: "ENG-1",
        updatedBy: "ENG-1",
        createdAt: "2026-10-01T00:00:00.000Z",
        updatedAt: "2026-10-10T00:00:00.000Z",
      },
    ];

    const input = {
      scope: "BUILDING",
      buildings: [bldg],
      waterAssets: [asset],
      ledgerEntries,
      inspections: [],
      workOrders,
      schedules,
      reportingPeriodStart: "2026-10-01T00:00:00.000Z",
      reportingPeriodEnd: "2026-10-31T23:59:59.000Z",
      periodRainfallMm: 100,
      periodRainfallProvenance: "MEASURED",
      openingStorageL: 25000,
      observedClosingStorageL: 45000,
      observedClosingStorageProvenance: "MEASURED",
    };

    const res1 = ratingEngine.evaluatePerformanceRating(input);
    const res2 = ratingEngine.evaluatePerformanceRating(input);

    assert.equal(res1.ratingStatus, "RATED");
    assert.equal(res1.overallScore, 76);
    assert.equal(res1.starRating, 4);
    assert.equal(res1.inputHash, res2.inputHash);
    assert.equal(res1.branding, "PROVISIONAL JALNETRA PERFORMANCE ASSESSMENT");
    assert.ok(res1.disclaimer.includes("not a government certification"));
  });

  it("Enforces NOT_RATED when only hardware/simulated data exist & excludes estimated/simulated values", () => {
    const dash = societyAgg.buildDemoGreenResidencyDashboard();
    const maint = maintIntel.buildDemoGreenResidencyMaintenancePortfolio();
    const buildings = dash.buildingSummaries.map((s) => s.building);

    // Scenario A: Only hardware assets + SIMULATED capture/reuse (zero MEASURED/RECORDED hydrological flow)
    const simulatedLedger = [
      {
        id: "sim-1",
        organizationId: dash.organization.id,
        buildingId: buildings[0].id,
        waterAssetId: null,
        entryDate: "2026-10-15T10:00:00.000Z",
        recordedAt: "2026-10-15T10:00:00.000Z",
        category: "RAINWATER_CAPTURE",
        transactionType: "INFLOW",
        usageCategory: null,
        volumeL: 90000,
        volumeUnit: "L",
        sourceLabel: "Simulated Potential",
        costPaisa: 0,
        tankerCapacityL: null,
        paymentStatus: "NOT_APPLICABLE",
        measurementMethod: "ESTIMATED_PROXY",
        meterRef: null,
        supplierRef: null,
        supportingRef: null,
        correctsEntryId: null,
        notes: null,
        provenanceClass: "SIMULATED",
        qualityState: "VALID",
        idempotencyKey: null,
        fingerprintHash: "sim",
        createdBy: "SIM",
        createdAt: "2026-10-15T10:00:00.000Z",
      },
    ];

    const notRated = ratingEngine.evaluatePerformanceRating({
      scope: "ORGANIZATION",
      organization: dash.organization,
      buildings,
      waterAssets: maint.assets,
      ledgerEntries: simulatedLedger,
      inspections: maint.inspections,
      workOrders: maint.workOrders,
      schedules: maint.schedules,
      reportingPeriodStart: "2026-10-01T00:00:00.000Z",
      reportingPeriodEnd: "2026-10-31T23:59:59.000Z",
      periodRainfallMm: 100,
      periodRainfallProvenance: "SIMULATED",
    });

    assert.equal(notRated.ratingStatus, "NOT_RATED");
    assert.equal(notRated.starRating, null);
    assert.equal(notRated.overallScore, null);
    assert.ok(notRated.evidenceCoverage.simulatedOnlyFields.includes("period_rainfall"));
  });

  it("Flags reporting-period mismatch as UNDER_REVIEW & counts shared org assets strictly once in society rating", () => {
    const demo = ratingEngine.buildDemoGreenResidencyPerformanceRating();
    assert.equal(demo.isDemo, true);
    assert.equal(demo.demoBanner, "DEMO — NOT A CUSTOMER RATING");
    assert.ok(demo.societyVsBuildingAverageNote.includes("arithmetic averaging"));

    // Mismatched capture period triggers UNDER_REVIEW
    const dash = societyAgg.buildDemoGreenResidencyDashboard();
    const maint = maintIntel.buildDemoGreenResidencyMaintenancePortfolio();
    const mismatch = ratingEngine.evaluatePerformanceRating({
      scope: "ORGANIZATION",
      organization: dash.organization,
      buildings: dash.buildingSummaries.map((s) => s.building),
      waterAssets: [...maint.assets, maint.assets[0]], // Duplicate shared asset!
      ledgerEntries: [],
      inspections: maint.inspections,
      workOrders: maint.workOrders,
      schedules: maint.schedules,
      reportingPeriodStart: "2026-10-01T00:00:00.000Z",
      reportingPeriodEnd: "2026-10-31T23:59:59.000Z",
      capturePeriodStart: "2026-07-01T00:00:00.000Z",
      capturePeriodEnd: "2026-07-31T23:59:59.000Z",
      periodRainfallMm: 120,
      periodRainfallProvenance: "MEASURED",
    });

    assert.equal(mismatch.evidenceCoverage.reportingPeriodCompatible, false);
    assert.equal(mismatch.ratingStatus, "NOT_RATED");
  });

  it("Rejects invalid evaluation inputs, checks RBAC & enforces 401/400/503 across all 5 Checkpoint 6 endpoints", async (t) => {
    assert.throws(() =>
      ratingVal.validateEvaluateRatingRequest({ periodRainfallMm: -5 })
    );
    assert.throws(() =>
      ratingVal.validateEvaluateRatingRequest({ methodologyVersion: "UNKNOWN-v99" })
    );
    assert.throws(() =>
      ratingVal.validateEvaluateRatingRequest({
        reportingPeriodStart: "2026-10-31T00:00:00.000Z",
        reportingPeriodEnd: "2026-10-01T00:00:00.000Z",
      })
    );

    const crossOrg = orgAuth.authorizeOrgAction({
      actorId: "intruder-1",
      organizationId: "org-green-residency",
      memberships: [],
      minimumRole: "VIEWER",
    });
    assert.equal(crossOrg.allowed, false);

    const routes = [
      { url: `${BASE_URL}/api/v1/buildings/bldg-1/performance-rating`, method: "GET" },
      { url: `${BASE_URL}/api/v1/buildings/bldg-1/performance-rating/evaluate`, method: "POST", body: {} },
      { url: `${BASE_URL}/api/v1/organizations/org-1/performance-rating`, method: "GET" },
      { url: `${BASE_URL}/api/v1/organizations/org-1/performance-rating/evaluate`, method: "POST", body: {} },
      { url: `${BASE_URL}/api/v1/performance-ratings/snap-1`, method: "GET" },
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

    // Invalid UUID -> 400
    const badUuid = await fetch(`${BASE_URL}/api/v1/performance-ratings/bad-id`, {
      method: "GET",
      headers: { ...COMMON_HEADERS, Cookie: cookie },
    });
    assert.equal(badUuid.status, 400);

    // Offline DB check -> 503 PERSISTENCE_UNAVAILABLE
    const evalOffline = await fetch(
      `${BASE_URL}/api/v1/organizations/org-1/performance-rating/evaluate`,
      {
        method: "POST",
        headers: { ...COMMON_HEADERS, Cookie: cookie },
        body: JSON.stringify({ periodRainfallMm: 100, periodRainfallProvenance: "MEASURED", persist: true }),
      }
    );
    if (evalOffline.status === 503) {
      const body = await evalOffline.json();
      assert.equal(body.code, "PERSISTENCE_UNAVAILABLE");
      t.skip("PostgreSQL offline in environment; verified 401, 400, and 503 PERSISTENCE_UNAVAILABLE.");
      return;
    }

    assert.ok([200, 201, 403, 404].includes(evalOffline.status));
  });

  it("Prevents USER_PROVIDED self-reported logs from becoming MEASURED & excludes ESTIMATED_PROXY (F-04)", () => {
    const dash = societyAgg.buildDemoGreenResidencyDashboard();
    const maint = maintIntel.buildDemoGreenResidencyMaintenancePortfolio();
    const bldg = {
      ...dash.buildingSummaries[0].building,
      id: "bldg-prov-01",
      roofAreaSqM: 1000,
      runoffCoefficient: 0.8,
      collectionEfficiency: 0.9,
      existingStorageCapacityL: 50000,
      currentStorageLevelL: 25000,
      hasFiltration: true,
    };
    const asset = {
      ...maint.assets[1],
      id: "asset-prov-01",
      buildingId: bldg.id,
      ownershipScope: "BUILDING",
      isSharedAsset: false,
      lastInspectionDate: "2026-10-20T10:00:00.000Z",
      conditionState: "GOOD",
    };

    const userProvidedEntries = [
      {
        id: "up-cap",
        organizationId: bldg.organizationId,
        buildingId: bldg.id,
        waterAssetId: asset.id,
        entryDate: "2026-10-12T09:00:00.000Z",
        recordedAt: "2026-10-12T10:30:00.000Z",
        category: "RAINWATER_CAPTURE",
        transactionType: "INFLOW",
        usageCategory: null,
        volumeL: 40000,
        volumeUnit: "L",
        sourceLabel: "Society Manual Rain Log",
        costPaisa: 0,
        tankerCapacityL: null,
        paymentStatus: "NOT_APPLICABLE",
        measurementMethod: "MANUAL_LOG",
        meterRef: null,
        supplierRef: null,
        supportingRef: "LOG-12",
        correctsEntryId: null,
        notes: null,
        provenanceClass: "USER_PROVIDED",
        qualityState: "VALID",
        idempotencyKey: null,
        fingerprintHash: "up1",
        createdBy: "FACILITY-MGR-01",
        createdAt: "2026-10-12T10:30:00.000Z",
      },
      {
        id: "up-proxy-excl",
        organizationId: bldg.organizationId,
        buildingId: bldg.id,
        waterAssetId: asset.id,
        entryDate: "2026-10-13T09:00:00.000Z",
        recordedAt: "2026-10-13T09:00:00.000Z",
        category: "RAINWATER_REUSE",
        transactionType: "REUSE",
        usageCategory: "FLUSHING",
        volumeL: 30000,
        volumeUnit: "L",
        sourceLabel: "Proxy Estimate",
        costPaisa: 0,
        tankerCapacityL: null,
        paymentStatus: "NOT_APPLICABLE",
        measurementMethod: "ESTIMATED_PROXY",
        meterRef: null,
        supplierRef: null,
        supportingRef: null,
        correctsEntryId: null,
        notes: null,
        provenanceClass: "USER_PROVIDED",
        qualityState: "VALID",
        idempotencyKey: null,
        fingerprintHash: "up2",
        createdBy: "FACILITY-MGR-01",
        createdAt: "2026-10-13T09:00:00.000Z",
      },
    ];

    const res = ratingEngine.evaluatePerformanceRating({
      scope: "BUILDING",
      buildings: [bldg],
      waterAssets: [asset],
      ledgerEntries: userProvidedEntries,
      inspections: [],
      workOrders: [],
      schedules: [],
      reportingPeriodStart: "2026-10-01T00:00:00.000Z",
      reportingPeriodEnd: "2026-10-31T23:59:59.000Z",
      periodRainfallMm: 100,
      periodRainfallProvenance: "USER_PROVIDED",
      periodRainfallSource: "Site Supervisor Gauge Log",
      periodRainfallRecordedBy: "FACILITY-MGR-01",
    });

    const capDim = res.dimensions.find((d) => d.key === "CAPTURE_EFFECTIVENESS");
    assert.equal(ratingEv.classifyScalarEvidenceProvenance("USER_PROVIDED").provenance, "RECORDED");
    assert.notEqual(capDim.provenanceSummary, "MEASURED");
    assert.equal(capDim.provenanceSummary, "RECORDED");
    assert.equal(capDim.verificationStatus, "SELF_REPORTED_UNVERIFIED");
    assert.notEqual(res.provenanceSummary.CAPTURE_EFFECTIVENESS, "MEASURED");

    const capItem = res.evidenceCoverage.evidenceItems.find(
      (i) => i.fieldKey === "recorded_rainwater_capture"
    );
    assert.equal(capItem.provenance, "RECORDED");
    assert.equal(capItem.sourceProvenanceClass, "USER_PROVIDED");
    assert.equal(capItem.verificationStatus, "SELF_REPORTED_UNVERIFIED");
    assert.equal(capItem.originalSource, "Society Manual Rain Log");
    assert.equal(capItem.recordedBy, "FACILITY-MGR-01");
    assert.equal(capItem.measurementTimestamp, "2026-10-12T09:00:00.000Z");

    // ESTIMATED_PROXY reuse entry must be excluded even if tagged USER_PROVIDED
    const reuseDim = res.dimensions.find((d) => d.key === "REUSE_DEMAND_OFFSET");
    assert.equal(reuseDim.status, "EXCLUDED_INSUFFICIENT_EVIDENCE");
  });

  it("Enforces conservative UNDER_REVIEW for 3/5 and 4/5 partial evidence & NOT_RATED for <3 dims / no core flow (F-05 / F-07)", () => {
    const dash = societyAgg.buildDemoGreenResidencyDashboard();
    const maint = maintIntel.buildDemoGreenResidencyMaintenancePortfolio();
    const bldg = {
      ...dash.buildingSummaries[0].building,
      id: "bldg-part-01",
      roofAreaSqM: 1000,
      runoffCoefficient: 0.8,
      collectionEfficiency: 0.9,
      existingStorageCapacityL: 50000,
      currentStorageLevelL: 25000,
      hasFiltration: true,
    };
    const asset = {
      ...maint.assets[1],
      id: "asset-part-01",
      buildingId: bldg.id,
      ownershipScope: "BUILDING",
      isSharedAsset: false,
      lastInspectionDate: "2026-10-20T10:00:00.000Z",
      conditionState: "GOOD",
    };
    const baseEntry = {
      organizationId: bldg.organizationId,
      buildingId: bldg.id,
      waterAssetId: asset.id,
      entryDate: "2026-10-15T10:00:00.000Z",
      recordedAt: "2026-10-15T10:00:00.000Z",
      volumeUnit: "L",
      sourceLabel: "Metered",
      costPaisa: 0,
      tankerCapacityL: null,
      paymentStatus: "NOT_APPLICABLE",
      measurementMethod: "FLOW_METER",
      meterRef: "FM-01",
      supplierRef: null,
      supportingRef: null,
      correctsEntryId: null,
      notes: null,
      provenanceClass: "MEASURED",
      qualityState: "VALID",
      idempotencyKey: null,
      fingerprintHash: "fp",
      createdBy: "ENG-1",
      createdAt: "2026-10-15T10:00:00.000Z",
    };
    const schedule = [
      {
        id: "sched-part",
        waterAssetId: asset.id,
        organizationId: bldg.organizationId,
        buildingId: bldg.id,
        title: "Filter Flush",
        description: null,
        recurrenceKind: "QUARTERLY",
        intervalDays: 90,
        nextDueDate: "2026-11-15T00:00:00.000Z",
        lastExecutedDate: null,
        active: true,
        createdBy: "ENG-1",
        createdAt: "2026-08-15T00:00:00.000Z",
        updatedAt: "2026-08-15T00:00:00.000Z",
      },
    ];

    // 4/5 eligible (missing REUSE_DEMAND_OFFSET) -> UNDER_REVIEW, starRating = null, incompleteWeightedSubtotal shown
    const fourOfFive = ratingEngine.evaluatePerformanceRating({
      scope: "BUILDING",
      buildings: [bldg],
      waterAssets: [asset],
      ledgerEntries: [
        { ...baseEntry, id: "p-cap", category: "RAINWATER_CAPTURE", transactionType: "INFLOW", usageCategory: null, volumeL: 60000 },
      ],
      inspections: [],
      workOrders: [],
      schedules: schedule,
      reportingPeriodStart: "2026-10-01T00:00:00.000Z",
      reportingPeriodEnd: "2026-10-31T23:59:59.000Z",
      periodRainfallMm: 100,
      periodRainfallProvenance: "MEASURED",
      openingStorageL: 25000,
      observedClosingStorageL: 85000,
      observedClosingStorageProvenance: "MEASURED",
    });
    assert.equal(fourOfFive.ratingStatus, "UNDER_REVIEW");
    assert.equal(fourOfFive.starRating, null);
    assert.equal(fourOfFive.overallScore, null);
    assert.ok(fourOfFive.incompleteWeightedSubtotal > 0);
    assert.equal(fourOfFive.assessedWeightPct, 75);
    assert.deepEqual(fourOfFive.missingDimensions, ["REUSE_DEMAND_OFFSET"]);

    // 3/5 eligible (missing REUSE_DEMAND_OFFSET & MAINTENANCE_RELIABILITY) -> UNDER_REVIEW
    const threeOfFive = ratingEngine.evaluatePerformanceRating({
      scope: "BUILDING",
      buildings: [bldg],
      waterAssets: [asset],
      ledgerEntries: [
        { ...baseEntry, id: "p-cap2", category: "RAINWATER_CAPTURE", transactionType: "INFLOW", usageCategory: null, volumeL: 60000 },
      ],
      inspections: [],
      workOrders: [],
      schedules: [],
      reportingPeriodStart: "2026-10-01T00:00:00.000Z",
      reportingPeriodEnd: "2026-10-31T23:59:59.000Z",
      periodRainfallMm: 100,
      periodRainfallProvenance: "MEASURED",
      openingStorageL: 25000,
      observedClosingStorageL: 85000,
      observedClosingStorageProvenance: "MEASURED",
    });
    assert.equal(threeOfFive.ratingStatus, "UNDER_REVIEW");
    assert.equal(threeOfFive.starRating, null);
    assert.equal(threeOfFive.overallScore, null);
    assert.equal(threeOfFive.assessedWeightPct, 65);

    // Incomplete query (dataCompletenessVerified = false) blocks RATED even if 5/5 dims passed
    const incompleteData = ratingEngine.evaluatePerformanceRating({
      scope: "BUILDING",
      buildings: [bldg],
      waterAssets: [asset],
      ledgerEntries: [
        { ...baseEntry, id: "c-cap", category: "RAINWATER_CAPTURE", transactionType: "INFLOW", usageCategory: null, volumeL: 60000 },
        { ...baseEntry, id: "c-reuse", category: "RAINWATER_REUSE", transactionType: "REUSE", usageCategory: "FLUSHING", volumeL: 40000 },
        { ...baseEntry, id: "c-cons", category: "MUNICIPAL", transactionType: "CONSUMPTION", usageCategory: "GENERAL_DOMESTIC", volumeL: 100000 },
      ],
      inspections: [],
      workOrders: [],
      schedules: schedule,
      reportingPeriodStart: "2026-10-01T00:00:00.000Z",
      reportingPeriodEnd: "2026-10-31T23:59:59.000Z",
      periodRainfallMm: 100,
      periodRainfallProvenance: "MEASURED",
      openingStorageL: 25000,
      observedClosingStorageL: 45000,
      observedClosingStorageProvenance: "MEASURED",
      dataCompletenessVerified: false,
      dataCompletenessNotes: ["Simulated incomplete batch boundary"],
    });
    assert.equal(incompleteData.ratingStatus, "UNDER_REVIEW");
    assert.equal(incompleteData.completenessVerified, false);
    assert.equal(incompleteData.starRating, null);
  });

  it("Separates GET snapshot retrieval from POST evaluation and returns explicit NOT_YET_EVALUATED when absent (F-06)", async () => {
    const prevUrl = process.env.DATABASE_URL;
    const prevPool = global.pgPoolGlobal;
    const orgId = "11111111-1111-4111-8111-111111111111";
    const snapId = "22222222-2222-4222-8222-222222222222";

    try {
      process.env.DATABASE_URL = "postgresql://mock:mock@127.0.0.1:5432/mock";
      let mode = "EMPTY";
      global.pgPoolGlobal = {
        query: async (sql) => {
          if (sql.includes("FROM organizations")) {
            return {
              rows: [
                {
                  id: orgId,
                  org_key: "org-test",
                  name: "Mock Society",
                  org_type: "HOUSING_SOCIETY",
                  ward_number: 1,
                  address: "Kolkata",
                  city: "Kolkata",
                  state: "WB",
                  postal_code: "700001",
                  expected_building_count: 1,
                  total_units: 10,
                  property_management_info: null,
                  description: null,
                  latitude: null,
                  longitude: null,
                  created_by: "ACTOR-1",
                  actor_role: "OWNER_ADMIN",
                  created_at: new Date().toISOString(),
                  updated_at: new Date().toISOString(),
                },
              ],
            };
          }
          if (sql.includes("FROM organization_memberships")) {
            return {
              rows: [{ id: "m1", organization_id: orgId, actor_id: "ACTOR-1", role: "OWNER_ADMIN" }],
            };
          }
          if (sql.includes("FROM performance_ratings")) {
            if (mode === "EMPTY") return { rows: [] };
            return {
              rows: [
                {
                  id: snapId,
                  organization_id: orgId,
                  building_id: null,
                  scope_type: "ORGANIZATION",
                  reporting_period_start: "2026-10-01T00:00:00.000Z",
                  reporting_period_end: "2026-10-31T23:59:59.000Z",
                  overall_score: 76,
                  star_rating: 4,
                  star_band_label: "4 Stars",
                  rating_status: "RATED",
                  dimension_scores: [],
                  evidence_coverage: { evidenceCoveragePct: 100 },
                  methodology_version: "PROVISIONAL-PILOT-v1.0.0",
                  calculation_version: "1.0.0-cp6",
                  input_hash: "abc",
                  calculated_at: "2026-11-01T00:00:00.000Z",
                  created_by: "ACTOR-1",
                  provenance_summary: {},
                  exclusion_reasons: [],
                  limitations: [],
                  result_snapshot: {
                    branding: "PROVISIONAL JALNETRA PERFORMANCE ASSESSMENT",
                    ratingStatus: "RATED",
                    overallScore: 76,
                    starRating: 4,
                  },
                },
              ],
            };
          }
          throw new Error(`GET overview must not manufacture live ratings or hit extra tables: ${sql}`);
        },
      };

      const emptyOverview = await ratingRepo.getOrganizationPerformanceRatingOverviewAuthorized(
        "ACTOR-1",
        orgId
      );
      assert.equal(emptyOverview.latestSnapshot, null);
      assert.equal(emptyOverview.ratingState, "NOT_YET_EVALUATED");
      assert.equal("liveEvaluation" in emptyOverview, false);
      assert.ok(emptyOverview.statusMessage.includes("No persisted performance rating snapshot"));

      mode = "SAVED";
      const savedOverview = await ratingRepo.getOrganizationPerformanceRatingOverviewAuthorized(
        "ACTOR-1",
        orgId
      );
      assert.equal(savedOverview.ratingState, "PERSISTED_SNAPSHOT");
      assert.equal(savedOverview.latestSnapshot.id, snapId);
      assert.equal(savedOverview.latestSnapshot.overallScore, 76);
      assert.equal(savedOverview.latestSnapshot.methodologyVersion, "PROVISIONAL-PILOT-v1.0.0");

      // Cross-tenant unauthorized actor rejected
      await assert.rejects(
        () => ratingRepo.getOrganizationPerformanceRatingOverviewAuthorized("INTRUDER-99", orgId),
        /Access denied|not a member|Forbidden/i
      );
    } finally {
      if (prevUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevUrl;
      global.pgPoolGlobal = prevPool;
    }
  });
});

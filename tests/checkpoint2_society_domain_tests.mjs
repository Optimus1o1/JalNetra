import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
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

let societyValidation;
let societyAggregation;
let societyTypes;
let buildingAssessment;
let orgAuth;
let orgRepo;

describe("JALNETRA Checkpoint 2 — Society Management, Deduplication & Tenant Security", () => {
  before(() => {
    tmpOutDir = fs.mkdtempSync(path.join(PROJECT_ROOT, ".tmp-cp2-test-"));
    societyValidation = loadCompiled("lib/domain/societyValidation.ts");
    societyAggregation = loadCompiled("lib/domain/societyAggregation.ts");
    societyTypes = loadCompiled("lib/domain/societyTypes.ts");
    buildingAssessment = loadCompiled("lib/domain/buildingAssessment.ts");
    orgAuth = loadCompiled("lib/security/orgAuth.ts");
    orgRepo = loadCompiled("lib/repositories/organizationRepository.ts");
  });

  after(() => {
    if (tmpOutDir && fs.existsSync(tmpOutDir)) {
      fs.rmSync(tmpOutDir, { recursive: true, force: true });
    }
  });

  const makeBuilding = (id, name, roofAreaSqM, storageL, currentL = null, orgId = "11111111-1111-4111-8111-111111111111") => ({
    id,
    buildingKey: `key-${id}`,
    organizationId: orgId,
    ownerActorId: "ADMIN-1",
    name,
    category: "RESIDENTIAL_HIGH_RISE",
    locationAddress: "EM Bypass Sector V",
    wardNumber: 108,
    roofAreaSqM,
    openGroundAreaSqM: 120,
    roofMaterial: "RCC_CONCRETE",
    runoffCoefficient: 0.85,
    collectionEfficiency: 0.85,
    hasExistingRwh: true,
    hasFiltration: true,
    hasFirstFlush: true,
    hasGuttersDownpipes: true,
    hasOverflowArrangement: true,
    hasRechargeStructure: false,
    existingStorageCapacityL: storageL,
    currentStorageLevelL: currentL,
    dailyNonPotableDemandL: 15_000,
    parameterProvenance: {
      roofArea: "USER_PROVIDED",
      runoffCoefficient: "ASSUMED",
      collectionEfficiency: "ASSUMED",
      existingStorageCapacity: "USER_PROVIDED",
      currentStorageLevel: currentL !== null ? "USER_PROVIDED" : "MISSING",
      dailyNonPotableDemand: "USER_PROVIDED",
      rainfall: "USER_PROVIDED",
      hydrogeology: "ASSUMED",
    },
    createdAt: "2026-10-01T00:00:00Z",
    updatedAt: "2026-10-01T00:00:00Z",
  });

  it("1. Validates organization registration inputs and rejects missing/invalid fields", () => {
    const valid = societyValidation.OrganizationCreateSchema.safeParse({
      name: "Green Residency",
      orgType: "HOUSING_SOCIETY",
      address: "Plot 14, EM Bypass",
      city: "Kolkata",
      state: "West Bengal",
      postalCode: "700091",
    });
    assert.equal(valid.success, true);

    const invalidType = societyValidation.OrganizationCreateSchema.safeParse({
      name: "X",
      orgType: "INVALID_TYPE",
      address: "ab",
      city: "",
      state: "",
      postalCode: "",
    });
    assert.equal(invalidType.success, false);
  });

  it("2. Validates WaterAsset ownership invariants and rejects invalid capacities/double bindings", () => {
    const validShared = societyValidation.WaterAssetCreateSchema.safeParse({
      organizationId: "11111111-1111-4111-8111-111111111111",
      buildingId: null,
      ownershipScope: "ORGANIZATION_SHARED",
      name: "Common 100kL Sump",
      assetType: "STORAGE_TANK",
      capacityL: 100_000,
      currentLevelL: 35_000,
    });
    assert.equal(validShared.success, true);

    // Rejects shared asset attached to a building (double-counting guard)
    const sharedWithBuilding = societyValidation.WaterAssetCreateSchema.safeParse({
      organizationId: "11111111-1111-4111-8111-111111111111",
      buildingId: "22222222-2222-4222-8222-222222222222",
      ownershipScope: "ORGANIZATION_SHARED",
      name: "Ambiguous Shared Sump",
      assetType: "STORAGE_TANK",
      capacityL: 100_000,
    });
    assert.equal(sharedWithBuilding.success, false);

    // Rejects negative capacity and currentLevel > capacity
    const negativeCap = societyValidation.WaterAssetCreateSchema.safeParse({
      organizationId: "11111111-1111-4111-8111-111111111111",
      buildingId: null,
      ownershipScope: "ORGANIZATION_SHARED",
      name: "Broken Tank",
      assetType: "STORAGE_TANK",
      capacityL: -500,
    });
    assert.equal(negativeCap.success, false);

    const overfill = societyValidation.WaterAssetCreateSchema.safeParse({
      organizationId: "11111111-1111-4111-8111-111111111111",
      buildingId: null,
      ownershipScope: "ORGANIZATION_SHARED",
      name: "Overfilled Tank",
      assetType: "STORAGE_TANK",
      capacityL: 10_000,
      currentLevelL: 15_000,
    });
    assert.equal(overfill.success, false);
  });

  it("3. Counts shared 100 kL tank strictly once across 5 Green Residency buildings (zero double-counting)", () => {
    const demo = societyAggregation.buildDemoGreenResidencyDashboard();
    // Tower A (100k) + Tower B (80k) + Tower C (60k) + Clubhouse (20k) + Community Centre (25k) = 285,000 L
    // Shared common cistern = 100,000 L counted ONCE -> Total = 385,000 L (never 285k + 5*100k = 785k)
    assert.equal(demo.kpis.totalRegisteredBuildings.value, 5);
    assert.equal(demo.storageBreakdown.buildingDeclaredStorageCapacityL, 285_000);
    assert.equal(demo.storageBreakdown.organizationSharedStorageCapacityL, 100_000);
    assert.equal(demo.storageBreakdown.totalUniqueStorageCapacityL, 385_000);
    assert.equal(demo.kpis.totalInstalledStorageCapacityL.value, 385_000);
    assert.equal(demo.kpis.sharedInfrastructureCount.value, 3);
  });

  it("4. Deduplicates repeated asset references and handles zero-capacity assets cleanly", () => {
    const b1 = makeBuilding("b-1", "Tower A", 1000, 50_000);
    const b2 = makeBuilding("b-2", "Tower B", 1200, 0);
    const sharedAsset = {
      id: "asset-shared-1",
      organizationId: "11111111-1111-4111-8111-111111111111",
      buildingId: null,
      isSharedAsset: true,
      ownershipScope: "ORGANIZATION_SHARED",
      name: "Shared Tank",
      assetType: "STORAGE_TANK",
      capacityL: 100_000,
      currentLevelL: null,
      status: "OPERATIONAL",
      notes: null,
      createdAt: "2026-10-01T00:00:00Z",
      updatedAt: "2026-10-01T00:00:00Z",
    };
    const zeroCapAsset = {
      ...sharedAsset,
      id: "asset-shared-meter",
      name: "Common Meter",
      assetType: "WATER_METER",
      capacityL: 0,
    };

    // Pass duplicate array references intentionally
    const storage = societyAggregation.computeDeduplicatedSocietyStorage(
      [b1, b1, b2],
      [sharedAsset, sharedAsset, zeroCapAsset]
    );
    assert.equal(storage.uniqueBuildingCount, 2);
    assert.equal(storage.totalUniqueStorageCapacityL, 150_000);
    assert.equal(storage.uniqueSharedAssetCount, 2);
  });

  it("5. Aggregates roof area, separates measured vs simulated, and returns null (DATA NOT AVAILABLE) when unmeasured", () => {
    const b1 = makeBuilding("b-1", "Tower A", 1800, 80_000, null);
    const b2 = makeBuilding("b-2", "Tower B", 1200, 40_000, null);
    const a1 = buildingAssessment.assessBuildingRainwater(b1, { rainfallEventMm: 60 });
    const a2 = buildingAssessment.assessBuildingRainwater(b2, { rainfallEventMm: 60 });

    const dash = societyAggregation.aggregateSocietyWaterPortfolio({
      organization: societyTypes.DEMO_GREEN_RESIDENCY_ORG,
      buildings: [b1, b2],
      latestAssessmentsByBuildingId: { "b-1": a1, "b-2": a2 },
      waterAssets: [],
    });

    assert.equal(dash.kpis.totalRooftopAreaSqM.value, 3000);
    assert.equal(dash.kpis.aggregateHarvestingPotentialL.provenance, "SIMULATED");
    assert.equal(dash.kpis.measuredRainwaterCollectionL.value, null);
    assert.equal(dash.kpis.measuredRainwaterCollectionL.quality, "INSUFFICIENT_EVIDENCE");
    assert.equal(dash.kpis.currentAvailableStorageL.value, null);
    assert.equal(dash.kpis.currentAvailableStorageL.quality, "MISSING");
  });

  it("6. Refuses combining incompatible SINGLE_EVENT and MONTHLY_SERIES assessment periods", () => {
    const b1 = makeBuilding("b-1", "Tower A", 1800, 80_000);
    const b2 = makeBuilding("b-2", "Tower B", 1200, 40_000);
    const single = buildingAssessment.assessBuildingRainwater(b1, { rainfallEventMm: 65 });
    const monthly = buildingAssessment.assessBuildingRainwater(b2, {
      monthlyRainfallMm: [14, 22, 34, 58, 138, 295, 365, 348, 285, 145, 24, 9],
    });

    const dash = societyAggregation.aggregateSocietyWaterPortfolio({
      organization: societyTypes.DEMO_GREEN_RESIDENCY_ORG,
      buildings: [b1, b2],
      latestAssessmentsByBuildingId: { "b-1": single, "b-2": monthly },
      waterAssets: [],
    });

    assert.equal(dash.periodComparability, "MIXED_ASSESSMENT_PERIODS");
    assert.equal(dash.kpis.aggregateHarvestingPotentialL.value, null);
    assert.equal(dash.kpis.estimatedRainwaterOverflowL.value, null);
    assert.ok(dash.comparabilityWarnings.length >= 1);

    const comp = societyAggregation.compareSocietyBuildings(dash.buildingSummaries);
    assert.equal(comp.comparable, false);
    assert.ok(comp.comparabilityWarnings.some((w) => w.includes("Incompatible comparison")));
  });

  it("7. Enforces full 4-role RBAC matrix and strict cross-organization isolation", () => {
    const memberships = [
      { organizationId: "org-green", actorId: "owner-1", role: "OWNER_ADMIN" },
      { organizationId: "org-green", actorId: "fm-1", role: "FACILITY_MANAGER" },
      { organizationId: "org-green", actorId: "op-1", role: "MAINTENANCE_OPERATOR" },
      { organizationId: "org-green", actorId: "view-1", role: "VIEWER" },
      { organizationId: "org-other", actorId: "owner-other", role: "OWNER_ADMIN" },
    ];

    // Cross-org ID swap is strictly denied even for another org's OWNER_ADMIN
    assert.equal(
      orgAuth.authorizeOrgAction({
        actorId: "owner-other",
        organizationId: "org-green",
        memberships,
        minimumRole: "VIEWER",
      }).allowed,
      false
    );

    // VIEWER: read allowed, facility/owner mutations denied
    assert.equal(
      orgAuth.authorizeOrgAction({
        actorId: "view-1",
        organizationId: "org-green",
        memberships,
        minimumRole: "VIEWER",
      }).allowed,
      true
    );
    assert.equal(
      orgAuth.authorizeOrgAction({
        actorId: "view-1",
        organizationId: "org-green",
        memberships,
        minimumRole: "FACILITY_MANAGER",
      }).allowed,
      false
    );

    // FACILITY_MANAGER: building/asset allowed, OWNER_ADMIN org administration denied
    assert.equal(
      orgAuth.authorizeOrgAction({
        actorId: "fm-1",
        organizationId: "org-green",
        memberships,
        minimumRole: "FACILITY_MANAGER",
      }).allowed,
      true
    );
    assert.equal(
      orgAuth.authorizeOrgAction({
        actorId: "fm-1",
        organizationId: "org-green",
        memberships,
        minimumRole: "OWNER_ADMIN",
      }).allowed,
      false
    );

    // Standalone building isolation preserved
    const standalone = { id: "b-solo", organizationId: null, ownerActorId: "fm-1" };
    assert.equal(
      orgAuth.authorizeBuildingAccess({
        actorId: "owner-1",
        building: standalone,
        memberships,
        minimumOrgRole: "VIEWER",
      }).allowed,
      false
    );
    assert.equal(
      orgAuth.authorizeBuildingAccess({
        actorId: "fm-1",
        building: standalone,
        memberships,
        minimumOrgRole: "VIEWER",
      }).allowed,
      true
    );
  });

  it("8. Executes atomic organization + OWNER_ADMIN rollback on DB failure and refuses fake memory persistence when offline", async () => {
    const prevDbUrl = process.env.DATABASE_URL;
    const prevPool = global.pgPoolGlobal;
    const prevHealth = global.dbHealthCache;
    const executedSql = [];

    try {
      // Case A: Offline -> explicit 503 PersistenceUnavailableError
      delete process.env.DATABASE_URL;
      global.pgPoolGlobal = undefined;
      global.dbHealthCache = undefined;

      await assert.rejects(
        () => orgRepo.listAccessibleOrganizations("KMC-HYD-40892"),
        (err) => err && err.code === "PERSISTENCE_UNAVAILABLE" && err.status === 503
      );

      // Case B: Mocked pgPool boundary simulating membership insert failure -> must issue ROLLBACK (no partial org)
      process.env.DATABASE_URL = "postgresql://mock:mock@127.0.0.1:5432/mock";
      global.dbHealthCache = undefined;
      global.pgPoolGlobal = {
        connect: async () => ({
          query: async (sql) => {
            const trimmed = String(sql).trim();
            executedSql.push(trimmed.split("\n")[0]);
            if (trimmed.startsWith("SELECT id FROM organizations")) return { rows: [] };
            if (trimmed.startsWith("INSERT INTO organizations")) {
              return {
                rows: [
                  {
                    id: "org-uuid-txn-test",
                    org_key: "org-txn",
                    name: "Green Residency",
                    org_type: "HOUSING_SOCIETY",
                    address: "EM Bypass",
                    city: "Kolkata",
                    state: "West Bengal",
                    postal_code: "700091",
                    created_by: "CMD-KMC-001",
                    created_at: new Date(),
                    updated_at: new Date(),
                  },
                ],
              };
            }
            if (trimmed.startsWith("INSERT INTO organization_memberships")) {
              throw new Error("Simulated membership constraint failure");
            }
            return { rows: [] };
          },
          release: () => {},
        }),
      };

      await assert.rejects(() =>
        orgRepo.createOrganizationWithOwner("CMD-KMC-001", {
          name: "Green Residency",
          orgType: "HOUSING_SOCIETY",
          address: "EM Bypass Sector V",
          city: "Kolkata",
          state: "West Bengal",
          postalCode: "700091",
        })
      );

      assert.ok(executedSql.includes("BEGIN"), "Transaction must start with BEGIN");
      assert.ok(executedSql.includes("ROLLBACK"), "Failed membership insert must ROLLBACK organization creation");
    } finally {
      if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
      else delete process.env.DATABASE_URL;
      global.pgPoolGlobal = prevPool;
      global.dbHealthCache = prevHealth;
    }
  });
});

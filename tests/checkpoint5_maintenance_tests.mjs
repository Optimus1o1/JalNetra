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

let maintVal;
let maintAlerts;
let maintIntel;
let societyAgg;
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
  assert.equal(res.status, 200);
  const setCookie = res.headers.get("set-cookie");
  assert.ok(setCookie && setCookie.includes("jalnetra_session="));
  return setCookie.split(";")[0];
}

describe("JALNETRA Checkpoint 5 — Maintenance & Infrastructure Health Intelligence Tests", () => {
  before(() => {
    tmpOutDir = fs.mkdtempSync(path.join(PROJECT_ROOT, ".tmp-cp5-test-"));
    maintVal = loadCompiled("lib/domain/maintenanceValidation.ts");
    maintAlerts = loadCompiled("lib/domain/maintenanceAlerts.ts");
    maintIntel = loadCompiled("lib/domain/maintenanceIntelligence.ts");
    societyAgg = loadCompiled("lib/domain/societyAggregation.ts");
    orgAuth = loadCompiled("lib/security/orgAuth.ts");
  });

  after(() => {
    if (tmpOutDir && fs.existsSync(tmpOutDir)) {
      fs.rmSync(tmpOutDir, { recursive: true, force: true });
    }
  });

  it("Validates extended asset registration, ownership invariants & independent condition/operational states", () => {
    const validShared = maintVal.ExtendedWaterAssetCreateSchema.parse({
      organizationId: "00000000-0000-4000-8000-000000000101",
      buildingId: null,
      ownershipScope: "ORGANIZATION_SHARED",
      name: "Central Dual-Media Filter",
      assetType: "FILTRATION_UNIT",
      status: "OPERATIONAL",
      conditionState: "POOR", // Operational but in poor physical condition!
    });
    assert.equal(validShared.status, "OPERATIONAL");
    assert.equal(validShared.conditionState, "POOR");

    // Reject shared asset carrying buildingId (double-counting boundary violation)
    assert.throws(() =>
      maintVal.ExtendedWaterAssetCreateSchema.parse({
        organizationId: "00000000-0000-4000-8000-000000000101",
        buildingId: "00000000-0000-4000-8000-000000000201",
        ownershipScope: "ORGANIZATION_SHARED",
        name: "Invalid Dual Bound Tank",
        assetType: "STORAGE_TANK",
        capacityL: 50000,
      })
    );

    // Reject current level > capacity
    assert.throws(() =>
      maintVal.ExtendedWaterAssetCreateSchema.parse({
        buildingId: "00000000-0000-4000-8000-000000000201",
        ownershipScope: "BUILDING",
        name: "Overfilled Tank",
        assetType: "STORAGE_TANK",
        capacityL: 10000,
        currentLevelL: 12000,
      })
    );
  });

  it("Enforces work-order state transitions, audited reopening & manager cancellation RBAC", () => {
    // Normal progression allowed
    assert.equal(
      maintVal.validateWorkOrderTransition({
        fromStatus: "OPEN",
        toStatus: "IN_PROGRESS",
        actorRole: "MAINTENANCE_OPERATOR",
      }).allowed,
      true
    );

    // Operator cannot cancel work order
    assert.equal(
      maintVal.validateWorkOrderTransition({
        fromStatus: "OPEN",
        toStatus: "CANCELLED",
        actorRole: "MAINTENANCE_OPERATOR",
      }).allowed,
      false
    );

    // Completed work order cannot silently return to OPEN without audit reason & reopenWithAudit
    assert.equal(
      maintVal.validateWorkOrderTransition({
        fromStatus: "COMPLETED",
        toStatus: "OPEN",
        actorRole: "OWNER_ADMIN",
        reopenWithAudit: false,
      }).allowed,
      false
    );
    assert.equal(
      maintVal.validateWorkOrderTransition({
        fromStatus: "COMPLETED",
        toStatus: "OPEN",
        actorRole: "MAINTENANCE_OPERATOR",
        reopenWithAudit: true,
        reason: "Defect recurred after pump restart",
      }).allowed,
      false
    );
    const auditedReopen = maintVal.validateWorkOrderTransition({
      fromStatus: "COMPLETED",
      toStatus: "OPEN",
      actorRole: "FACILITY_MANAGER",
      reopenWithAudit: true,
      reason: "Seal leakage observed after 48-hour pressure test",
    });
    assert.equal(auditedReopen.allowed, true);
    assert.equal(auditedReopen.isReopenAudit, true);
  });

  it("Validates preventive schedules, integer-paisa work-order costs & financial redaction", () => {
    const customSched = maintVal.CreateMaintenanceScheduleSchema.parse({
      title: "Custom 45-Day First Flush Service",
      recurrenceKind: "CUSTOM_DAYS",
      intervalDays: 45,
      nextDueDate: "2026-12-15T00:00:00.000Z",
    });
    assert.equal(
      maintVal.resolveScheduleIntervalDays(customSched.recurrenceKind, customSched.intervalDays),
      45
    );

    // Reject CUSTOM_DAYS without intervalDays
    assert.throws(() =>
      maintVal.CreateMaintenanceScheduleSchema.parse({
        title: "Invalid Custom",
        recurrenceKind: "CUSTOM_DAYS",
        nextDueDate: "2026-12-15T00:00:00.000Z",
      })
    );

    assert.equal(maintVal.resolveCostPaisaInput(undefined, 7650.25), 765025);
    assert.throws(() => maintVal.resolveCostPaisaInput(-100, undefined));

    const demo = maintIntel.buildDemoGreenResidencyMaintenancePortfolio();
    assert.equal(maintVal.canRoleViewMaintenanceFinancials("OWNER_ADMIN"), true);
    assert.equal(maintVal.canRoleViewMaintenanceFinancials("MAINTENANCE_OPERATOR"), false);
    const masked = maintVal.redactWorkOrderFinancials(demo.workOrders[1], false);
    assert.equal(masked.actualCostPaisa, null);
    assert.equal(masked.estimatedCostPaisa, null);
    assert.equal(masked.isRedactedFinancials, true);
  });

  it("Generates deduplicated alerts distinguishing reminders from faults without claiming age-based failure", () => {
    const demo = maintIntel.buildDemoGreenResidencyMaintenancePortfolio();
    // Duplicate an overdue schedule for the same asset — alert must still deduplicate!
    const dupSched = { ...demo.schedules[0], id: "demo-sched-dup" };

    // Add a 35-year-old asset with GOOD condition & valid recent inspection -> MUST NOT become CRITICAL from age!
    const oldHealthyAsset = {
      ...demo.assets[1],
      id: "old-healthy-001",
      name: "Legacy Masonry Cistern (1991)",
      installDate: "1991-01-01T00:00:00.000Z",
      conditionState: "GOOD",
      status: "OPERATIONAL",
      lastInspectionDate: "2026-11-20T00:00:00.000Z",
      warrantyExpiry: null,
    };

    const alerts = maintAlerts.generateMaintenanceAlerts({
      assets: [...demo.assets, oldHealthyAsset],
      schedules: [...demo.schedules, dupSched],
      workOrders: demo.workOrders,
      asOfIso: "2026-11-30T00:00:00.000Z",
    });

    const overdueAlertsForAsset = alerts.filter(
      (a) => a.code === "MAINTENANCE_OVERDUE" && a.assetId === demo.schedules[0].waterAssetId
    );
    assert.equal(overdueAlertsForAsset.length, 1, "Overdue alerts must deduplicate per asset+code");
    assert.equal(overdueAlertsForAsset[0].alertNature, "ADMINISTRATIVE_REMINDER");
    assert.equal(
      alerts.some((a) => a.assetId === "old-healthy-001" && a.code === "ASSET_DEGRADED"),
      false,
      "Age alone must never trigger degraded/critical failure alert"
    );
  });

  it("Deduplicates shared assets in society summary, isolates building vs org spend & respects cross-tenant security", () => {
    const dash = societyAgg.buildDemoGreenResidencyDashboard();
    const demo = maintIntel.buildDemoGreenResidencyMaintenancePortfolio();
    const sharedAsset = demo.assets.find((a) => a.ownershipScope === "ORGANIZATION_SHARED");
    assert.ok(sharedAsset);

    const summary = maintIntel.buildMaintenanceIntelligenceSummary({
      scope: "ORGANIZATION",
      organization: demo.organization,
      buildings: dash.buildingSummaries.map((s) => s.building),
      assets: [...demo.assets, sharedAsset], // Inject duplicate shared asset
      inspections: demo.inspections,
      workOrders: [...demo.workOrders, demo.workOrders[1]], // Duplicate WO reference
      schedules: demo.schedules,
      asOfIso: "2026-11-30T00:00:00.000Z",
      isDemo: true,
    });

    assert.equal(summary.isDemo, true);
    assert.equal(summary.demoLabel, "DEMO");
    assert.equal(summary.overview.totalRegisteredAssets, demo.assets.length);
    // Recorded actual expenditure (765,000 paisa) is on shared asset; building spend rows remain 0 and estimated budget (450k + 800k = 1.25M) is separate!
    assert.equal(summary.overview.recordedExpenditurePaisa, "765000");
    assert.equal(summary.overview.sharedAssetExpenditurePaisa, "765000");
    assert.equal(summary.overview.estimatedBudgetPaisa, "1250000");
    assert.equal(summary.overview.overdueSchedulesCount, 1);
    assert.equal(summary.overview.completionRatePct, 50);

    for (const bRow of summary.buildingSummaries) {
      assert.equal(bRow.recordedExpenditurePaisa, "0");
    }

    const crossOrg = orgAuth.authorizeOrgAction({
      actorId: "outside-actor",
      organizationId: demo.organization.id,
      memberships: [],
      minimumRole: "VIEWER",
    });
    assert.equal(crossOrg.allowed, false);
  });

  it("Enforces 401 unauthenticated, 400 validation & explicit 503 offline on Checkpoint 5 maintenance endpoints", async (t) => {
    const routes = [
      { url: `${BASE_URL}/api/v1/organizations/org-1/maintenance`, method: "GET" },
      { url: `${BASE_URL}/api/v1/organizations/org-1/maintenance`, method: "POST", body: {} },
      { url: `${BASE_URL}/api/v1/organizations/org-1/maintenance/summary`, method: "GET" },
      { url: `${BASE_URL}/api/v1/buildings/bldg-1/maintenance`, method: "GET" },
      { url: `${BASE_URL}/api/v1/assets/asset-1/maintenance`, method: "GET" },
      { url: `${BASE_URL}/api/v1/assets/asset-1/inspections`, method: "POST", body: {} },
      { url: `${BASE_URL}/api/v1/assets/asset-1/work-orders`, method: "POST", body: {} },
      { url: `${BASE_URL}/api/v1/work-orders/wo-1`, method: "PATCH", body: {} },
      { url: `${BASE_URL}/api/v1/assets/asset-1/maintenance-schedules`, method: "POST", body: {} },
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

    // Invalid UUID / malformed JSON -> 400
    const badUuid = await fetch(`${BASE_URL}/api/v1/assets/not-a-uuid/maintenance`, {
      method: "GET",
      headers: { ...COMMON_HEADERS, Cookie: cookie },
    });
    assert.equal(badUuid.status, 400);

    const badJson = await fetch(`${BASE_URL}/api/v1/organizations/org-1/maintenance`, {
      method: "POST",
      headers: { ...COMMON_HEADERS, Cookie: cookie },
      body: "{malformed",
    });
    assert.equal(badJson.status, 400);

    // Offline DB check -> 503 PERSISTENCE_UNAVAILABLE (without fallback)
    const dbCheck = await fetch(
      `${BASE_URL}/api/v1/assets/00000000-0000-4000-8000-000000000301/inspections`,
      {
        method: "POST",
        headers: { ...COMMON_HEADERS, Cookie: cookie },
        body: JSON.stringify({
          inspectionDate: "2026-11-30T00:00:00.000Z",
          inspectionCategory: "ROUTINE",
          observedCondition: "GOOD",
          operationalStatus: "OPERATIONAL",
        }),
      }
    );
    if (dbCheck.status === 503) {
      const body = await dbCheck.json();
      assert.equal(body.code, "PERSISTENCE_UNAVAILABLE");
      t.skip("PostgreSQL offline in environment; verified 401, 400, and 503 PERSISTENCE_UNAVAILABLE.");
      return;
    }

    assert.ok([201, 403, 404].includes(dbCheck.status));
  });
});

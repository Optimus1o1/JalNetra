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

let waterTypes;
let waterValidation;
let tankerDependency;
let waterDemandOffset;
let waterCostAnalysis;
let waterBalance;
let waterAlerts;
let waterTrends;
let waterRepo;
let sharedRepo;

describe("JALNETRA Checkpoint 3 — Water Usage, Tanker Dependency & Financial Domain Tests", () => {
  before(() => {
    tmpOutDir = fs.mkdtempSync(path.join(PROJECT_ROOT, ".tmp-cp3-test-"));
    waterTypes = loadCompiled("lib/domain/waterLedgerTypes.ts");
    waterValidation = loadCompiled("lib/domain/waterLedgerValidation.ts");
    tankerDependency = loadCompiled("lib/domain/tankerDependency.ts");
    waterDemandOffset = loadCompiled("lib/domain/waterDemandOffset.ts");
    waterCostAnalysis = loadCompiled("lib/domain/waterCostAnalysis.ts");
    waterBalance = loadCompiled("lib/domain/waterAccountingBalance.ts");
    waterAlerts = loadCompiled("lib/domain/waterAlerts.ts");
    waterTrends = loadCompiled("lib/domain/waterTrends.ts");
    waterRepo = loadCompiled("lib/repositories/waterLedgerRepository.ts");
    sharedRepo = loadCompiled("lib/repositories/shared.ts");
  });

  after(() => {
    if (tmpOutDir && fs.existsSync(tmpOutDir)) {
      fs.rmSync(tmpOutDir, { recursive: true, force: true });
    }
  });

  it("Validates water ledger inputs, converts units/INR->paisa precisely, and rejects invalid payloads", () => {
    const normalized = waterValidation.validateAndNormalizeWaterLedgerInput({
      organizationId: "org-green-residency",
      entryDate: "2026-10-10T10:00:00.000Z",
      category: "TANKER",
      transactionType: "INFLOW",
      volume: 14,
      volumeUnit: "KL",
      tankerCapacityL: 12000,
      sourceLabel: "Morning Private Tanker",
      costInr: 1820.5,
      measurementMethod: "TANKER_INVOICE",
      provenanceClass: "USER_PROVIDED",
    });

    assert.equal(normalized.volumeL, 14000);
    assert.equal(normalized.costPaisa, 182050);
    assert.ok(normalized.fingerprintHash.length === 64);
    assert.ok(
      normalized.warnings.some((w) => w.includes("exceeds nominal tanker capacity")),
      "Should warn when delivered tanker volume exceeds nominal capacity"
    );

    assert.equal(waterValidation.formatPaisaToInr("1110000"), "₹11,100.00");

    // Reject zero/negative volume, missing org+building, negative cost, far future date
    assert.throws(() =>
      waterValidation.validateAndNormalizeWaterLedgerInput({
        organizationId: "org-1",
        entryDate: "2026-10-10T10:00:00.000Z",
        category: "MUNICIPAL",
        volume: -5,
        sourceLabel: "Invalid",
      })
    );
    assert.throws(() =>
      waterValidation.validateAndNormalizeWaterLedgerInput({
        entryDate: "2026-10-10T10:00:00.000Z",
        category: "MUNICIPAL",
        volume: 1000,
        sourceLabel: "Missing Scope",
      })
    );
    assert.throws(() =>
      waterValidation.validateAndNormalizeWaterLedgerInput({
        organizationId: "org-1",
        entryDate: "2099-01-01T00:00:00.000Z",
        category: "MUNICIPAL",
        volume: 1000,
        sourceLabel: "Future Date",
      })
    );
  });

  it("Computes Tanker Dependency accurately, returns INSUFFICIENT_EVIDENCE on zero inflow, and excludes modeled/duplicate entries", () => {
    const emptyRes = tankerDependency.calculateTankerDependency([]);
    assert.equal(emptyRes.status, "INSUFFICIENT_EVIDENCE");
    assert.equal(emptyRes.tankerDependencyPct, null);

    const demoEntries = [...waterTypes.DEMO_GREEN_RESIDENCY_WATER_LEDGER];
    // Inject a modeled simulated harvesting potential row & duplicate row — MUST be excluded!
    demoEntries.push(
      {
        ...demoEntries[2],
        id: "sim-potential-999",
        volumeL: 500000,
        provenanceClass: "SIMULATED",
        qualityState: "VALID",
      },
      {
        ...demoEntries[1],
        id: "dup-tanker-999",
        volumeL: 48000,
        qualityState: "DUPLICATE_EXCLUDED",
      }
    );

    const dep = tankerDependency.calculateTankerDependency(demoEntries);
    // Recorded inflows in demo: Municipal 95,000 + Tanker (48,000+36,000=84,000) + RWH Capture 36,000 = 215,000 L
    assert.equal(dep.municipalInflowL, 95000);
    assert.equal(dep.tankerVolumeL, 84000);
    assert.equal(dep.rainwaterCaptureL, 36000);
    assert.equal(dep.totalSupplyInflowL, 215000);
    assert.equal(dep.excludedEntryCount, 2);
    assert.equal(dep.tankerDependencyPct, 39.1);
  });

  it("Applies append-only CORRECTION entries cleanly without modifying historical rows", () => {
    const base = [...waterTypes.DEMO_GREEN_RESIDENCY_WATER_LEDGER];
    const correction = {
      ...base[1],
      id: "corr-001",
      category: "CORRECTION",
      transactionType: "CORRECTION",
      correctsEntryId: base[1].id,
      volumeL: -12000,
      costPaisa: -156000,
      notes: "Reversal of 12 kL tanker delivery invoice error",
    };

    const dep = tankerDependency.calculateTankerDependency([...base, correction]);
    assert.equal(dep.tankerVolumeL, 72000);
    assert.equal(dep.totalSupplyInflowL, 203000);
  });

  it("Computes Rainwater Demand Offset separating MEASURED vs ESTIMATED reuse and capping surplus >100%", () => {
    const zeroCons = waterDemandOffset.calculateRainwaterDemandOffset([
      {
        ...waterTypes.DEMO_GREEN_RESIDENCY_WATER_LEDGER[3],
        volumeL: 20000,
      },
    ]);
    assert.equal(zeroCons.status, "INSUFFICIENT_EVIDENCE");
    assert.equal(zeroCons.rainwaterDemandOffsetPct, null);

    const demoOffset = waterDemandOffset.calculateRainwaterDemandOffset(
      waterTypes.DEMO_GREEN_RESIDENCY_WATER_LEDGER
    );
    // Reuse: 28,000 L MEASURED + 14,000 L ESTIMATED = 42,000 L vs Consumption 165,000 L -> 25.5%
    assert.equal(demoOffset.measuredReuseL, 28000);
    assert.equal(demoOffset.estimatedReuseL, 14000);
    assert.equal(demoOffset.rainwaterDemandOffsetPct, 25.5);
    assert.equal(demoOffset.measuredDemandOffsetPct, 17.0);
    assert.equal(demoOffset.estimatedDemandOffsetPct, 8.5);
    assert.equal(demoOffset.provenanceLabel, "MIXED");

    const surplusOffset = waterDemandOffset.calculateRainwaterDemandOffset([
      { ...waterTypes.DEMO_GREEN_RESIDENCY_WATER_LEDGER[3], volumeL: 50000 },
      { ...waterTypes.DEMO_GREEN_RESIDENCY_WATER_LEDGER[5], volumeL: 30000 },
    ]);
    assert.equal(surplusOffset.rainwaterDemandOffsetPct, 100);
    assert.equal(surplusOffset.surplusReuseDetected, true);
    assert.equal(surplusOffset.surplusReuseL, 20000);
  });

  it("Computes exact integer paisa totals & enforces 4 preconditions for ESTIMATED TANKER COST AVOIDANCE", () => {
    const cost = waterCostAnalysis.calculateWaterCostAnalysis(
      waterTypes.DEMO_GREEN_RESIDENCY_WATER_LEDGER
    );
    // Demo tanker spend: 624,000 + 486,000 = 1,110,000 paisa (₹11,100.00) over 84 kL => 13,214 paisa/kL
    assert.equal(cost.tankerSpendPaisa, "1110000");
    assert.equal(cost.municipalSpendPaisa, "142500");
    assert.equal(cost.totalWaterSpendPaisa, "1252500");
    assert.equal(cost.avoidanceLabel, "ESTIMATED TANKER COST AVOIDANCE");
    assert.equal(cost.eligibility.eligible, true);
    assert.ok(BigInt(cost.estimatedTankerCostAvoidancePaisa) > BigInt(0));
    assert.ok(cost.disclaimer.includes("Not audited cash savings"));

    // Reject avoidance when reuse = 0 or rate/provenance missing
    const ineligible = waterCostAnalysis.calculateWaterCostAnalysis(
      [waterTypes.DEMO_GREEN_RESIDENCY_WATER_LEDGER[0]],
      { rainwaterReuseL: 25000, benchmarkTankerRatePaisaPerKl: 14000, benchmarkRateProvenance: "" }
    );
    assert.equal(ineligible.eligibility.eligible, false);
    assert.equal(ineligible.estimatedTankerCostAvoidancePaisa, null);
  });

  it("Computes Water Accounting Mass Balance with shared asset deduplication & unaccounted loss visibility", () => {
    const bal = waterBalance.calculateWaterAccountingBalance(
      waterTypes.DEMO_GREEN_RESIDENCY_WATER_LEDGER,
      { openingStorageL: 45000, observedClosingStorageL: 50000 }
    );
    // Inflows = 215,000 L; Outflows = 165,000 + 28,000 + 14,000 = 207,000 L; Expected = 45,000 + 215,000 - 207,000 = 53,000 L
    assert.equal(bal.recordedInflowsL, 215000);
    assert.equal(bal.recordedOutflowsL, 207000);
    assert.equal(bal.expectedClosingStorageL, 53000);
    assert.equal(bal.unaccountedDifferenceL, 3000);
    assert.equal(bal.sharedAssetInflowL, 95000);
    assert.equal(bal.buildingOwnedInflowL, 120000);
  });

  it("Aggregates chronological trends across all 5 period granularities & generates alerts", () => {
    for (const period of ["DAILY", "WEEKLY", "MONTHLY", "QUARTERLY", "ANNUAL"]) {
      const buckets = waterTrends.aggregateWaterTrends(
        waterTypes.DEMO_GREEN_RESIDENCY_WATER_LEDGER,
        period
      );
      assert.ok(buckets.length >= 1, `Expected buckets for ${period}`);
    }

    const dep = tankerDependency.calculateTankerDependency(
      waterTypes.DEMO_GREEN_RESIDENCY_WATER_LEDGER
    );
    const offset = waterDemandOffset.calculateRainwaterDemandOffset(
      waterTypes.DEMO_GREEN_RESIDENCY_WATER_LEDGER
    );
    const cost = waterCostAnalysis.calculateWaterCostAnalysis(
      waterTypes.DEMO_GREEN_RESIDENCY_WATER_LEDGER
    );
    const bal = waterBalance.calculateWaterAccountingBalance(
      waterTypes.DEMO_GREEN_RESIDENCY_WATER_LEDGER
    );

    const alerts = waterAlerts.evaluateWaterAlerts({
      entries: waterTypes.DEMO_GREEN_RESIDENCY_WATER_LEDGER,
      tankerDependency: dep,
      demandOffset: offset,
      costAnalysis: cost,
      accountingBalance: bal,
    });
    assert.ok(alerts.some((a) => a.code === "HIGH_TANKER_DEPENDENCY"));
  });

  it("Enforces RBAC write restrictions & masks sensitive supplier/cost fields for Viewer and Operator", () => {
    assert.equal(waterRepo.canRoleViewWaterFinancials("OWNER_ADMIN"), true);
    assert.equal(waterRepo.canRoleViewWaterFinancials("FACILITY_MANAGER"), true);
    assert.equal(waterRepo.canRoleViewWaterFinancials("MAINTENANCE_OPERATOR"), false);
    assert.equal(waterRepo.canRoleViewWaterFinancials("VIEWER"), false);

    assert.equal(
      waterRepo.canRoleWriteWaterEntry("MAINTENANCE_OPERATOR", {
        category: "TANKER",
        transactionType: "INFLOW",
        costPaisa: 50000,
      }).allowed,
      false
    );
    assert.equal(
      waterRepo.canRoleWriteWaterEntry("MAINTENANCE_OPERATOR", {
        category: "RAINWATER_CAPTURE",
        transactionType: "INFLOW",
        costPaisa: 0,
      }).allowed,
      true
    );
    assert.equal(
      waterRepo.canRoleWriteWaterEntry("VIEWER", {
        category: "MUNICIPAL",
        transactionType: "INFLOW",
        costPaisa: 0,
      }).allowed,
      false
    );

    const redacted = waterValidation.redactSensitiveFinancialFields(
      waterTypes.DEMO_GREEN_RESIDENCY_WATER_LEDGER[1],
      false
    );
    assert.equal(redacted.costPaisa, null);
    assert.equal(redacted.supplierRef, "[REDACTED]");
    assert.equal(redacted.supportingRef, "[REDACTED]");
    assert.equal(redacted.isRedactedFinancials, true);
  });

  it("Enforces signed correction domain/SQL constraint agreement & verifies corrective migration (F-03)", () => {
    // Ordinary positive inflow/outflow allowed; zero or negative rejected
    assert.equal(
      waterValidation.assertWaterLedgerConstraintAgreement({
        category: "MUNICIPAL",
        transactionType: "INFLOW",
        volumeL: 5000,
        correctsEntryId: null,
      }).valid,
      true
    );
    assert.equal(
      waterValidation.assertWaterLedgerConstraintAgreement({
        category: "RAINWATER_REUSE",
        transactionType: "REUSE",
        volumeL: 1200,
        correctsEntryId: null,
      }).valid,
      true
    );
    assert.equal(
      waterValidation.assertWaterLedgerConstraintAgreement({
        category: "TANKER",
        transactionType: "INFLOW",
        volumeL: 0,
        correctsEntryId: null,
      }).valid,
      false
    );
    assert.equal(
      waterValidation.assertWaterLedgerConstraintAgreement({
        category: "TANKER",
        transactionType: "INFLOW",
        volumeL: -500,
        correctsEntryId: null,
      }).valid,
      false
    );

    // Negative & positive non-zero CORRECTION deltas allowed when attached to target entry
    assert.equal(
      waterValidation.assertWaterLedgerConstraintAgreement({
        category: "CORRECTION",
        transactionType: "CORRECTION",
        volumeL: -2500,
        correctsEntryId: "11111111-1111-1111-1111-111111111111",
      }).valid,
      true
    );
    assert.equal(
      waterValidation.assertWaterLedgerConstraintAgreement({
        category: "CORRECTION",
        transactionType: "CORRECTION",
        volumeL: 1500,
        correctsEntryId: "11111111-1111-1111-1111-111111111111",
      }).valid,
      true
    );
    // Zero-delta and orphan corrections rejected
    assert.equal(
      waterValidation.assertWaterLedgerConstraintAgreement({
        category: "CORRECTION",
        transactionType: "CORRECTION",
        volumeL: 0,
        correctsEntryId: "11111111-1111-1111-1111-111111111111",
      }).valid,
      false
    );
    assert.equal(
      waterValidation.assertWaterLedgerConstraintAgreement({
        category: "CORRECTION",
        transactionType: "CORRECTION",
        volumeL: -500,
        correctsEntryId: null,
      }).valid,
      false
    );

    // Verify additive migration drops legacy volume_l >= 0 check and adds signed rule
    const migSql = fs.readFileSync(
      path.resolve(
        PROJECT_ROOT,
        "prisma/migrations/20261130_phase1_fix_ledger_correction_constraint/migration.sql"
      ),
      "utf8"
    );
    assert.ok(migSql.includes("water_ledger_entries_volume_l_check"));
    assert.ok(migSql.includes("water_ledger_volume_signed_rule_chk"));
    assert.ok(migSql.includes('"volume_l" <> 0'));
    assert.ok(migSql.includes('"volume_l" > 0'));
  });

  it("Processes >5,000 ledger rows across bounded keyset batches with zero silent truncation (F-07)", async () => {
    const totalSimulated = 5250;
    const rows = Array.from({ length: totalSimulated }, (_, idx) => ({
      id: `row-${String(idx).padStart(5, "0")}`,
      idx,
      volumeL: 100,
    }));

    const res = await sharedRepo.fetchAllKeysetBatches({
      batchSize: 500,
      getRowId: (r) => r.id,
      getCursor: (r) => r.idx,
      fetchBatch: async (cursor, limit) => {
        const start = cursor === null ? 0 : cursor + 1;
        return rows.slice(start, start + limit);
      },
    });

    assert.equal(res.completenessVerified, true);
    assert.equal(res.truncationReason, null);
    assert.equal(res.rows.length, totalSimulated);
    assert.equal(res.batchCount, 11);

    // Safety ceiling marks completenessVerified = false instead of silently claiming complete
    const capped = await sharedRepo.fetchAllKeysetBatches({
      batchSize: 500,
      maxSafetyRows: 1000,
      getRowId: (r) => r.id,
      getCursor: (r) => r.idx,
      fetchBatch: async (cursor, limit) => {
        const start = cursor === null ? 0 : cursor + 1;
        return rows.slice(start, start + limit);
      },
    });
    assert.equal(capped.completenessVerified, false);
    assert.ok(capped.truncationReason.includes("safety bound"));
  });
});

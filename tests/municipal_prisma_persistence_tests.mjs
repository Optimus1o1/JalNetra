import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { spawn, execSync } from "node:child_process";
import ts from "typescript";
import pg from "pg";

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const BASE_URL = process.env.TEST_BASE_URL || process.env.TEST_APP_URL || "http://localhost:3000";
const DB_URL = process.env.DATABASE_URL || "";
const isLocalDb =
  DB_URL.includes("localhost") ||
  DB_URL.includes("127.0.0.1") ||
  DB_URL.includes("sslmode=disable");

let tmpOutDir = "";
const compiledVisited = new Set();

function compileTsModuleToCache(relPath) {
  const absTs = path.resolve(ROOT, relPath);
  if (compiledVisited.has(absTs)) return;
  compiledVisited.add(absTs);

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
        targetRel = path.relative(ROOT, joined);
      }
    }
    if (targetRel && fs.existsSync(path.resolve(ROOT, targetRel))) {
      compileTsModuleToCache(targetRel);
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

let wardRepo;
let siteRepo;
let intvRepo;
let dbMod;

async function waitForServer(url, timeoutMs = 25_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/v1/auth/session`);
      if (res.ok) return;
    } catch {
      // keep polling
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for offline-test Next.js server at ${url}`);
}

describe("JALNETRA Milestone C — Municipal Prisma Delegates, Spatial Persistence & Fail-Closed Semantics", () => {
  before(() => {
    tmpOutDir = fs.mkdtempSync(path.join(ROOT, ".tmp-municipal-test-"));
    wardRepo = loadCompiled("lib/repositories/wardRepository.ts");
    siteRepo = loadCompiled("lib/repositories/catchmentSiteRepository.ts");
    intvRepo = loadCompiled("lib/repositories/interventionRepository.ts");
    dbMod = loadCompiled("lib/db.ts");
  });

  after(() => {
    if (tmpOutDir && fs.existsSync(tmpOutDir)) {
      fs.rmSync(tmpOutDir, { recursive: true, force: true });
    }
  });

  it("1. Executes typed Prisma delegates and spatial PostGIS verification when PostgreSQL is online", async (t) => {
    if (!DB_URL || !dbMod.isDatabaseConnected()) {
      t.skip("DATABASE_URL not configured in environment.");
      return;
    }

    const client = new pg.Client({
      connectionString: DB_URL,
      ssl: isLocalDb ? false : { rejectUnauthorized: false },
      connectionTimeoutMillis: 3000,
    });
    try {
      await client.connect();
    } catch {
      t.skip("PostgreSQL TCP unreachable in current environment.");
      return;
    }

    try {
      // A. Authorized POST /api/v1/admin/seed executes real snake_case Prisma delegates + PostGIS geom updates
      const adminApiKey = process.env.ADMIN_API_KEY || "";
      assert.ok(adminApiKey, "ADMIN_API_KEY must be set in test runner environment");
      const seedRes = await fetch(`${BASE_URL}/api/v1/admin/seed`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": adminApiKey,
        },
        body: JSON.stringify({}),
      });
      assert.equal(seedRes.status, 200, "Authenticated POST /api/v1/admin/seed must succeed on live DB");
      const seedBody = await seedRes.json();
      assert.equal(seedBody.persisted, true);
      assert.equal(seedBody.operationalMode, "DATABASE_MODE");
      assert.equal(seedBody.recordsCreated.wards, 24);
      assert.equal(seedBody.recordsCreated.sites, 6);
      assert.equal(seedBody.recordsCreated.interventions, 5);
      assert.equal(seedBody.recordsCreated.sensors, 12);

      // B. Verify generated Prisma Client delegates directly in-process
      const prisma = dbMod.getPrismaClient();
      assert.ok(prisma, "Prisma Client must be instantiated when DB is online");
      const wardDirect = await prisma.wards.findFirst({ where: { ward_number: 66 } });
      assert.ok(wardDirect, "prisma.wards.findFirst({ where: { ward_number: 66 } }) must resolve");
      const siteDirect = await prisma.catchment_sites.findUnique({ where: { site_key: "site-w071-sskm" } });
      assert.ok(siteDirect, "prisma.catchment_sites.findUnique must resolve SSKM site");
      const intvDirect = await prisma.intervention_options.findUnique({
        where: { intervention_key: "intv-01-sskm-cistern" },
      });
      assert.ok(intvDirect, "prisma.intervention_options.findUnique must resolve intervention");
      assert.equal(intvDirect.site_id, siteDirect.id, "Intervention site_id FK must link to catchment_sites.id");

      // C. Verify TwinRiskService & TidalHydroService resolve from PostgreSQL (DATABASE_MODE) without fallback errors
      const apiCellRes = await fetch(`${BASE_URL}/api/v1/twin/cells/cell-w066`);
      assert.equal(apiCellRes.status, 200);
      const apiCellJson = await apiCellRes.json();
      assert.equal(apiCellJson.operationalMode, "DATABASE_MODE");
      assert.equal(apiCellJson.dataSource, "POSTGRESQL_POSTGIS");
      assert.equal(apiCellJson.wardNumber, 66);

      const forecastRes = await fetch(`${BASE_URL}/api/v1/water/forecast`);
      assert.equal(forecastRes.status, 200);
      const forecastJson = await forecastRes.json();
      assert.equal(forecastJson.sensors.length, 12);
      assert.ok(forecastJson.hooghlyTide.stageMSL > 0);

      // D. Verify Ward, CatchmentSite & Intervention repositories return DATABASE_MODE
      const wardsList = await wardRepo.listWards();
      assert.equal(wardsList.operationalMode, "DATABASE_MODE");
      assert.equal(wardsList.wards.length, 24);
      const ward66 = await wardRepo.getWardByNumber(66);
      assert.equal(ward66.operationalMode, "DATABASE_MODE");
      assert.ok(ward66.ward);

      const sitesRes = await siteRepo.getAllSites();
      assert.equal(sitesRes.operationalMode, "DATABASE_MODE");
      assert.ok(sitesRes.sites.length >= 6);
      const singleSite = await siteRepo.getSiteById("site-w071-sskm");
      assert.equal(singleSite.operationalMode, "DATABASE_MODE");
      assert.ok(singleSite.site);

      const intvRes = await intvRepo.getAllInterventions();
      assert.equal(intvRes.operationalMode, "DATABASE_MODE");
      assert.ok(intvRes.interventions.length >= 5);

      // E. Verify PostGIS spatial geometries on all 24 wards, 6 catchment sites & 12 sensors
      const geomRes = await client.query(`
        SELECT
          (SELECT count(*)::int FROM wards WHERE geom IS NOT NULL AND ST_GeometryType(geom) = 'ST_Polygon') AS ward_polys,
          (SELECT count(*)::int FROM catchment_sites WHERE geom IS NOT NULL AND ST_GeometryType(geom) = 'ST_Point') AS site_pts,
          (SELECT count(*)::int FROM sensor_nodes WHERE geom IS NOT NULL AND ST_GeometryType(geom) = 'ST_Point') AS sensor_pts
      `);
      assert.equal(geomRes.rows[0].ward_polys, 24, "All 24 seeded wards must have PostGIS ST_Polygon geom");
      assert.equal(geomRes.rows[0].site_pts, 6, "All 6 catchment_sites must have PostGIS ST_Point geom");
      assert.equal(geomRes.rows[0].sensor_pts, 12, "All 12 sensor_nodes must have PostGIS ST_Point geom");
    } finally {
      await client.end();
    }
  });

  it("2. Refuses silent fake persistence on municipal mutation APIs when PostgreSQL is unavailable", async () => {
    const offlinePort = "3096";
    const offlineBase = `http://localhost:${offlinePort}`;
    const adminKey = process.env.ADMIN_API_KEY || "offline-test-admin-key-1234";
    const telemetryKey = process.env.TELEMETRY_INGESTION_KEY || "offline-test-tel-key-1234";

    const nextBin = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");
    const offlineServer = spawn(process.execPath, [nextBin, "start", "-p", offlinePort], {
      cwd: ROOT,
      env: {
        ...process.env,
        DATABASE_URL: "postgresql://offline:offline@127.0.0.1:59999/offline_none?schema=public&sslmode=disable",
        ADMIN_API_KEY: adminKey,
        TELEMETRY_INGESTION_KEY: telemetryKey,
        JALNETRA_RATE_LIMIT_KEY:
          process.env.JALNETRA_RATE_LIMIT_KEY || "offline-test-rate-limit-key-32bytes!",
        JALNETRA_AUDIT_HASH_KEY:
          process.env.JALNETRA_AUDIT_HASH_KEY || "offline-test-audit-hash-key-32bytes!",
        JALNETRA_TEST_RATE_LIMIT_BYPASS: "true",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    try {
      await waitForServer(offlineBase);

      const seedRes = await fetch(`${offlineBase}/api/v1/admin/seed`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": adminKey },
        body: JSON.stringify({}),
      });
      assert.equal(seedRes.status, 503, "POST /api/v1/admin/seed must fail closed with HTTP 503 when DB is down");
      const seedJson = await seedRes.json();
      assert.equal(seedJson.code, "PERSISTENCE_UNAVAILABLE");
      assert.equal(seedJson.persisted, false);

      // Unauthenticated alert mutation must be rejected before persistence
      const unauthAlertRes = await fetch(`${offlineBase}/api/v1/alerts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ alertId: "JAL-CRIT-W66", actionTaken: "Offline test" }),
      });
      assert.equal(unauthAlertRes.status, 401, "Unauthenticated POST /api/v1/alerts must return HTTP 401");

      // Authenticated municipal operator alerts write still fails closed with HTTP 503 when DB is down
      const opLoginRes = await fetch(`${offlineBase}/api/v1/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          callSign: process.env.TEST_OPERATOR_CALLSIGN,
          passcode: process.env.TEST_OPERATOR_PASSCODE,
          clearance: process.env.TEST_OPERATOR_CLEARANCE || "lvl3",
        }),
      });
      assert.equal(opLoginRes.status, 200);
      const opCookieMatch = (opLoginRes.headers.get("set-cookie") || "").match(/jalnetra_session=([^;]+)/);
      assert.ok(opCookieMatch, "Expected operator session cookie");

      const alertRes = await fetch(`${offlineBase}/api/v1/alerts`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `jalnetra_session=${opCookieMatch[1]}`,
        },
        body: JSON.stringify({ alertId: "JAL-CRIT-W66", actionTaken: "Offline test" }),
      });
      assert.equal(alertRes.status, 503, "Authenticated POST /api/v1/alerts must fail closed with HTTP 503 when DB is down");
      const alertJson = await alertRes.json();
      assert.equal(alertJson.code, "PERSISTENCE_UNAVAILABLE");
      assert.equal(alertJson.persisted, false);

      const obsRes = await fetch(`${offlineBase}/api/v1/sensors/observations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${telemetryKey}`,
        },
        body: JSON.stringify({ sensorId: "sn-rwh-09", metric: "waterLevelM", value: 2.5 }),
      });
      assert.equal(obsRes.status, 503, "POST /api/v1/sensors/observations must fail closed with HTTP 503 when DB is down");
      const obsJson = await obsRes.json();
      assert.equal(obsJson.code, "PERSISTENCE_UNAVAILABLE");
      assert.equal(obsJson.persisted, false);
    } finally {
      if (offlineServer.pid != null) {
        try {
          if (process.platform === "win32") {
            execSync(`taskkill /PID ${offlineServer.pid} /T /F`, { stdio: "ignore" });
          } else {
            offlineServer.kill("SIGTERM");
          }
        } catch {
          // ignore
        }
      }
    }
  });
});

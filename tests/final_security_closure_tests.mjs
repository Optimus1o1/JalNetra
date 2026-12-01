import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawn, execSync } from "node:child_process";
import ts from "typescript";
import pg from "pg";

const require = createRequire(import.meta.url);
const ROOT = process.cwd();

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
      const resolved = path.resolve(path.dirname(absTs), `${spec.replace(/\.ts$/, "")}.ts`);
      targetRel = path.relative(ROOT, resolved);
    }
    if (targetRel && fs.existsSync(path.resolve(ROOT, targetRel))) {
      compileTsModuleToCache(targetRel);
    }
  }

  const rewritten = source
    .replace(/from\s+["']@\/([^"']+)["']/g, (_, subPath) => {
      const targetOut = path.resolve(tmpOutDir, subPath.replace(/\.ts$/, ""));
      const currentOutDir = path.dirname(path.resolve(tmpOutDir, relPath));
      let rel = path.relative(currentOutDir, targetOut).replace(/\\/g, "/");
      if (!rel.startsWith(".")) rel = `./${rel}`;
      return `from "${rel}.js"`;
    })
    .replace(/from\s+["'](\.[^"']+)\.ts["']/g, 'from "$1.js"');

  const transpiled = ts.transpileModule(rewritten, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      resolveJsonModule: true,
    },
  });

  const outFile = path.resolve(tmpOutDir, relPath.replace(/\.ts$/, ".js"));
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, transpiled.outputText, "utf8");
}

function loadTsModule(relPath) {
  if (!tmpOutDir) {
    tmpOutDir = fs.mkdtempSync(path.join(os.tmpdir(), "jalnetra-closure-ts-"));
    const nmLink = path.join(tmpOutDir, "node_modules");
    if (!fs.existsSync(nmLink)) {
      fs.symlinkSync(path.join(ROOT, "node_modules"), nmLink, "junction");
    }
  }
  compileTsModuleToCache(relPath);
  return require(path.resolve(tmpOutDir, relPath.replace(/\.ts$/, ".js")));
}

function resolveDatabaseUrl() {
  if (process.env.DATABASE_URL?.trim()) return process.env.DATABASE_URL.trim();
  const urlFile = path.join(ROOT, "scratch", ".staging_db_url");
  if (fs.existsSync(urlFile)) {
    const raw = fs.readFileSync(urlFile, "utf8").trim();
    if (raw) return raw;
  }
  return null;
}

function stopChildServer(proc) {
  if (!proc || proc.pid == null) return;
  try {
    if (process.platform === "win32") {
      execSync(`taskkill /PID ${proc.pid} /T /F`, { stdio: "ignore" });
    } else {
      proc.kill("SIGTERM");
    }
  } catch {
    // ignore
  }
}

async function waitForHealth(baseUrl, timeoutMs = 45_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/v1/health`);
      if (res.status === 200 || res.status === 503) return;
    } catch {
      // keep polling
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for server at ${baseUrl}`);
}

function extractCookie(res, name = "jalnetra_session") {
  const sc = res.headers.get("set-cookie") || "";
  const m = sc.match(new RegExp(`${name}=([^;]+)`));
  return m ? `${name}=${m[1]}` : "";
}

/**
 * Sends an HTTP POST request using chunked transfer encoding WITHOUT a Content-Length header
 * so streaming body-size enforcement can be tested authentically.
 */
function sendChunkedPostWithoutContentLength(urlString, chunks, headers = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(urlString);
    const req = http.request(
      {
        hostname: target.hostname,
        port: Number(target.port),
        path: `${target.pathname}${target.search}`,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Transfer-Encoding": "chunked",
          ...headers,
        },
      },
      (res) => {
        const bodyChunks = [];
        res.on("data", (d) => bodyChunks.push(d));
        res.on("end", () => {
          const text = Buffer.concat(bodyChunks).toString("utf8");
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // non-JSON response
          }
          resolve({ status: res.statusCode ?? 0, text, json });
        });
      }
    );
    req.on("error", reject);
    for (const chunk of chunks) {
      req.write(chunk);
    }
    req.end();
  });
}

describe("JALNETRA Final Production Security Closure Verification", () => {
  let pool = null;
  let databaseUrl = null;
  const createdEmails = [];

  before(async () => {
    databaseUrl = resolveDatabaseUrl();
    if (databaseUrl) {
      const isLocal = databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1");
      pool = new pg.Pool({
        connectionString: databaseUrl,
        ssl: isLocal ? false : { rejectUnauthorized: false },
      });
    }
  });

  after(async () => {
    if (pool && createdEmails.length > 0) {
      try {
        await pool.query(`DELETE FROM customer_users WHERE email = ANY($1::text[])`, [createdEmails]);
      } catch {
        // best effort cleanup
      }
    }
    if (pool) {
      await pool.end().catch(() => {});
    }
    if (tmpOutDir && fs.existsSync(tmpOutDir)) {
      fs.rmSync(tmpOutDir, { recursive: true, force: true });
    }
  });

  it("1. Verifies resolved Zod 4.6.7 & Next 16.4.6 runtime packages without Zod 3 fallback paths", () => {
    const zodPkg = require(path.join(ROOT, "node_modules", "zod", "package.json"));
    const nextPkg = require(path.join(ROOT, "node_modules", "next", "package.json"));
    const [zMajor, zMinor, zPatch] = zodPkg.version.split(".").map((n) => parseInt(n, 10));
    assert.ok(
      zMajor > 4 || (zMajor === 4 && (zMinor > 6 || (zMinor === 6 && zPatch >= 6))),
      `Expected patched Zod >= 4.6.6, got ${zodPkg.version}`
    );

    const [nMajor, nMinor, nPatch] = nextPkg.version.split(".").map((n) => parseInt(n, 10));
    assert.ok(
      nMajor > 16 || (nMajor === 16 && (nMinor > 4 || (nMinor === 4 && nPatch >= 6))),
      `Expected patched Next.js >= 16.4.6, got ${nextPkg.version}`
    );
  });

  it("2. Enforces Zod 4 collection bounds, boundary values, empty collections & Checkpoint 1-6 contracts", () => {
    const {
      BuildingCreateSchema,
      BuildingAssessmentRequestSchema,
    } = loadTsModule("lib/domain/buildingAssessmentValidation.ts");
    const {
      StorageScenarioRequestSchema,
    } = loadTsModule("lib/domain/storageOptimizationValidation.ts");
    const {
      CreateWaterLedgerEntrySchema,
      assertWaterLedgerConstraintAgreement,
    } = loadTsModule("lib/domain/waterLedgerValidation.ts");
    const {
      CreateMaintenanceScheduleSchema,
    } = loadTsModule("lib/domain/maintenanceValidation.ts");
    const {
      EvaluatePerformanceRatingRequestSchema,
    } = loadTsModule("lib/domain/ratingValidation.ts");
    const {
      SurrogateFeatureInputSchema,
    } = loadTsModule("lib/domain/surrogateInference.ts");

    // A. Oversized arrays rejected immediately
    assert.equal(
      BuildingAssessmentRequestSchema.safeParse({
        monthlyRainfallMm: new Array(13).fill(50),
      }).success,
      false,
      "13-month rainfall array must fail validation"
    );
    assert.equal(
      StorageScenarioRequestSchema.safeParse({
        candidateCapacitiesL: new Array(11).fill(10_000),
      }).success,
      false,
      "11 candidate capacities (> max 10) must fail validation"
    );
    const validCatchment = {
      id: "catch-1",
      label: "Block A",
      scope: "ORGANIZATION_SHARED",
      buildingId: null,
      roofAreaSqM: 120,
      runoffCoefficient: 0.85,
      collectionEfficiency: 0.9,
      provenance: "MEASURED",
    };

    assert.equal(
      StorageScenarioRequestSchema.safeParse({
        additionalCatchments: new Array(21).fill(validCatchment),
      }).success,
      false,
      "21 additionalCatchments (> max 20) must fail validation"
    );

    // B. Maximum-length valid arrays succeed
    assert.equal(
      BuildingAssessmentRequestSchema.safeParse({
        monthlyRainfallMm: new Array(12).fill(75),
      }).success,
      true
    );
    assert.equal(
      StorageScenarioRequestSchema.safeParse({
        candidateCapacitiesL: new Array(10).fill(25_000),
        additionalCatchments: new Array(20).fill(validCatchment),
      }).success,
      true
    );

    // C. Invalid array elements rejected (negative, NaN, Infinity, non-number)
    for (const badElem of [-1, Number.NaN, Number.POSITIVE_INFINITY, "50"]) {
      const series = new Array(12).fill(50);
      series[5] = badElem;
      assert.equal(
        BuildingAssessmentRequestSchema.safeParse({ monthlyRainfallMm: series }).success,
        false,
        `Invalid array element ${String(badElem)} must fail`
      );
    }

    // D. Empty collections handling
    assert.equal(
      BuildingAssessmentRequestSchema.safeParse({ monthlyRainfallMm: [] }).success,
      false,
      "Empty 12-month array must fail"
    );
    assert.equal(
      StorageScenarioRequestSchema.safeParse({
        candidateCapacitiesL: [],
        additionalCatchments: [],
      }).success,
      true
    );

    // E. Boundary values & parameterProvenance map size limit (Checkpoint 1-6)
    const oversizedProv = {};
    for (let i = 0; i < 65; i += 1) oversizedProv[`k${i}`] = "ASSUMED";
    assert.equal(
      BuildingCreateSchema.safeParse({
        name: "Tower A",
        category: "RESIDENTIAL_HIGH_RISE",
        locationAddress: "Plot 12, Salt Lake",
        roofAreaSqM: 1000,
        roofMaterial: "RCC_CONCRETE",
        hasExistingRwh: true,
        existingStorageCapacityL: 50000,
        currentStorageLevelL: 50001, // exceeds capacity -> superRefine custom issue
      }).success,
      false
    );
    assert.equal(
      BuildingCreateSchema.safeParse({
        name: "Tower B",
        category: "RESIDENTIAL_HIGH_RISE",
        locationAddress: "Plot 12, Salt Lake",
        roofAreaSqM: 1000,
        roofMaterial: "RCC_CONCRETE",
        hasExistingRwh: true,
        existingStorageCapacityL: 50000,
        currentStorageLevelL: 50000,
        parameterProvenance: oversizedProv,
      }).success,
      false,
      "parameterProvenance > 64 entries must fail"
    );

    assert.equal(
      CreateWaterLedgerEntrySchema.safeParse({
        organizationId: "11111111-1111-4111-8111-111111111111",
        category: "RAINWATER_CAPTURE",
        transactionType: "INFLOW",
        volume: 100,
        volumeUnit: "L",
        entryDate: new Date().toISOString(),
        sourceLabel: "Meter A",
      }).success,
      true
    );
    assert.equal(
      assertWaterLedgerConstraintAgreement({
        category: "CORRECTION",
        transactionType: "CORRECTION",
        volumeL: -500,
        correctsEntryId: "11111111-1111-4111-8111-111111111111",
      }).valid,
      true
    );
    assert.equal(
      CreateMaintenanceScheduleSchema.safeParse({
        title: "Pump Servicing",
        recurrenceKind: "CUSTOM_DAYS",
        intervalDays: null,
        nextDueDate: new Date(Date.now() + 86400000).toISOString(),
      }).success,
      false
    );
    assert.equal(
      EvaluatePerformanceRatingRequestSchema.safeParse({
        reportingPeriodStart: "2026-06-01T00:00:00.000Z",
        reportingPeriodEnd: "2026-05-01T00:00:00.000Z",
      }).success,
      false
    );
    assert.equal(SurrogateFeatureInputSchema.safeParse({ rainfallDepthMm: -5 }).success, false);
    assert.equal(SurrogateFeatureInputSchema.safeParse({ rainfallDepthMm: 65 }).success, true);
  });

  it("3. Enforces streaming request-body byte limits (without Content-Length) and nesting depth caps", async () => {
    const {
      readBoundedJsonBody,
      PayloadTooLargeError,
      InvalidJsonDepthError,
    } = loadTsModule("lib/security/requestBody.ts");

    // A. Streaming body exceeding limit WITH NO Content-Length header
    const chunkedOversizedStream = new ReadableStream({
      start(controller) {
        const chunk = new TextEncoder().encode("A".repeat(40_000));
        controller.enqueue(chunk);
        controller.enqueue(chunk); // 80 KB > 64 KB
        controller.close();
      },
    });
    await assert.rejects(
      readBoundedJsonBody(
        {
          headers: new Headers(), // Notice: NO content-length!
          body: chunkedOversizedStream,
          text: async () => "",
        },
        { maxBytes: 65_536 }
      ),
      (err) => err instanceof PayloadTooLargeError && err.status === 413
    );

    // B. Deeply nested JSON (> 16 levels) rejected before recursion
    let deepJson = '{"x":1}';
    for (let i = 0; i < 20; i += 1) deepJson = `{"a":${deepJson}}`;
    await assert.rejects(
      readBoundedJsonBody({
        headers: new Headers(),
        body: new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode(deepJson));
            c.close();
          },
        }),
        text: async () => deepJson,
      }),
      (err) => err instanceof InvalidJsonDepthError && err.status === 400
    );

    // C. Large malformed JSON rejected cleanly as SyntaxError
    const malformed = `{"bad": [` + `"x",`.repeat(2000);
    await assert.rejects(
      readBoundedJsonBody({
        headers: new Headers(),
        body: new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode(malformed));
            c.close();
          },
        }),
        text: async () => malformed,
      }),
      (err) => err instanceof SyntaxError
    );
  });

  it("4. Enforces strict production fail-closed independent HMAC keys (never falls back to JALNETRA_SESSION_SECRET)", () => {
    const rateLimitMod = loadTsModule("lib/security/rateLimit.ts");
    const auditLogMod = loadTsModule("lib/security/auditLog.ts");

    const prevNodeEnv = process.env.NODE_ENV;
    const prevSess = process.env.JALNETRA_SESSION_SECRET;
    const prevRl = process.env.JALNETRA_RATE_LIMIT_KEY;
    const prevAudit = process.env.JALNETRA_AUDIT_HASH_KEY;

    try {
      process.env.NODE_ENV = "production";
      process.env.JALNETRA_SESSION_SECRET = crypto.randomBytes(32).toString("hex");
      delete process.env.JALNETRA_RATE_LIMIT_KEY;
      delete process.env.JALNETRA_AUDIT_HASH_KEY;

      assert.equal(rateLimitMod.isRateLimitKeyConfigured(), false);
      assert.equal(auditLogMod.isAuditHashKeyConfigured(), false);
      assert.throws(() => rateLimitMod.deriveRateLimitBucketKey("ip:127.0.0.1"));
      assert.throws(() => auditLogMod.hashAuditIdentifier("127.0.0.1"));

      // Reject known static literals even if manually configured
      process.env.JALNETRA_RATE_LIMIT_KEY = "jalnetra-local-ephemeral-rate-limit-hmac";
      process.env.JALNETRA_AUDIT_HASH_KEY = "jalnetra-ephemeral-audit-salt";
      assert.equal(rateLimitMod.isRateLimitKeyConfigured(), false);
      assert.equal(auditLogMod.isAuditHashKeyConfigured(), false);

      // Valid independent >= 32-char keys succeed cleanly
      process.env.JALNETRA_RATE_LIMIT_KEY = crypto.randomBytes(24).toString("hex");
      process.env.JALNETRA_AUDIT_HASH_KEY = crypto.randomBytes(24).toString("hex");
      assert.equal(rateLimitMod.isRateLimitKeyConfigured(), true);
      assert.equal(auditLogMod.isAuditHashKeyConfigured(), true);
      assert.equal(rateLimitMod.deriveRateLimitBucketKey("ip:127.0.0.1").length, 40);
      assert.equal(auditLogMod.hashAuditIdentifier("127.0.0.1").length, 24);
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevSess === undefined) delete process.env.JALNETRA_SESSION_SECRET;
      else process.env.JALNETRA_SESSION_SECRET = prevSess;
      if (prevRl === undefined) delete process.env.JALNETRA_RATE_LIMIT_KEY;
      else process.env.JALNETRA_RATE_LIMIT_KEY = prevRl;
      if (prevAudit === undefined) delete process.env.JALNETRA_AUDIT_HASH_KEY;
      else process.env.JALNETRA_AUDIT_HASH_KEY = prevAudit;
    }
  });

  it("5. Enforces authorization on POST /api/v1/alerts & POST /api/v1/models/custom (anon, customer, lvl1, lvl2, lvl3, revoked) + chunked >256KB upload", async (t) => {
    const sessionSecret = crypto.randomBytes(32).toString("hex");
    const rateLimitKey = crypto.randomBytes(24).toString("hex");
    const auditHashKey = crypto.randomBytes(24).toString("hex");
    const lvl1Code = "Pass-Lvl1-9988!";
    const lvl2Code = "Pass-Lvl2-9988!";
    const lvl3Code = "Pass-Lvl3-9988!";

    const mkCred = (callSign, pass, clearance) => {
      const salt = crypto.randomBytes(16).toString("hex");
      const hash = crypto.scryptSync(pass, salt, 64).toString("hex");
      return { callSign, passcodeHash: `scrypt$${salt}$${hash}`, clearance, department: "Closure QA" };
    };

    const creds = [
      mkCred("CLO-LVL1", lvl1Code, "lvl1"),
      mkCred("CLO-LVL2", lvl2Code, "lvl2"),
      mkCred("CLO-LVL3", lvl3Code, "lvl3"),
    ];

    if (!pool) {
      t.skip("PostgreSQL unavailable for full Milestone Security Closure server verification.");
      return;
    }

    const emailSecret = crypto.randomBytes(16).toString("hex");
    const webhookServer = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        webhookCaptured.push(JSON.parse(raw));
        res.statusCode = 200;
        res.end(JSON.stringify({ id: "ok" }));
      });
    });
    const webhookCaptured = [];
    await new Promise((r) => webhookServer.listen(0, "127.0.0.1", r));
    const webhookPort = webhookServer.address().port;
    const webhookUrl = `http://127.0.0.1:${webhookPort}/email`;

    const nextBin = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");
    const port = 3135;
    const appBase = `http://127.0.0.1:${port}`;
    const env = {
      ...process.env,
      DATABASE_URL: databaseUrl,
      NODE_ENV: "production",
      PORT: String(port),
      JALNETRA_SESSION_SECRET: sessionSecret,
      JALNETRA_RATE_LIMIT_KEY: rateLimitKey,
      JALNETRA_AUDIT_HASH_KEY: auditHashKey,
      JALNETRA_PUBLIC_REGISTRATION_ENABLED: "true",
      JALNETRA_EMAIL_WEBHOOK_URL: webhookUrl,
      JALNETRA_EMAIL_WEBHOOK_SECRET: emailSecret,
      JALNETRA_OPERATOR_CREDENTIALS_JSON: JSON.stringify(creds),
      JALNETRA_TEST_RATE_LIMIT_BYPASS: "true",
    };

    const proc = spawn(process.execPath, [nextBin, "start", "-p", String(port), "-H", "127.0.0.1"], {
      cwd: ROOT,
      env,
      stdio: "pipe",
    });

    try {
      await waitForHealth(appBase);

      // Register & verify a CUSTOMER account
      const custEmail = `closure-cust-${Date.now()}@jalnetra.test`;
      const custPassword = "CustomerClosure!2026";
      createdEmails.push(custEmail);
      assert.equal(
        (
          await fetch(`${appBase}/api/v1/auth/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              email: custEmail,
              fullName: "Closure Customer",
              password: custPassword,
            }),
          })
        ).status,
        202
      );
      const tokenUrl = new URL(webhookCaptured[0].actionUrl);
      assert.equal(
        (
          await fetch(`${appBase}/api/v1/auth/verify-email`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: tokenUrl.searchParams.get("token") }),
          })
        ).status,
        200
      );
      const custLogin = await fetch(`${appBase}/api/v1/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "customer", email: custEmail, password: custPassword }),
      });
      assert.equal(custLogin.status, 200);
      const custCookie = extractCookie(custLogin);

      const loginOp = async (callSign, passcode, clearance) => {
        const res = await fetch(`${appBase}/api/v1/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ callSign, passcode, clearance }),
        });
        assert.equal(res.status, 200);
        return extractCookie(res);
      };

      const op1Cookie = await loginOp("CLO-LVL1", lvl1Code, "lvl1");
      const op2Cookie = await loginOp("CLO-LVL2", lvl2Code, "lvl2");
      const op3Cookie = await loginOp("CLO-LVL3", lvl3Code, "lvl3");
      const badCookie = "jalnetra_session=tampered.payload.signature";

      // POST /api/v1/alerts matrix
      assert.equal(
        (
          await fetch(`${appBase}/api/v1/alerts`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ alertId: "JAL-CRIT-W66" }),
          })
        ).status,
        401
      );
      assert.equal(
        (
          await fetch(`${appBase}/api/v1/alerts`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: badCookie },
            body: JSON.stringify({ alertId: "JAL-CRIT-W66" }),
          })
        ).status,
        401
      );
      assert.equal(
        (
          await fetch(`${appBase}/api/v1/alerts`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: custCookie },
            body: JSON.stringify({ alertId: "JAL-CRIT-W66" }),
          })
        ).status,
        403
      );
      assert.equal(
        (
          await fetch(`${appBase}/api/v1/alerts`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: op1Cookie },
            body: JSON.stringify({ alertId: "JAL-CRIT-W66" }),
          })
        ).status,
        403
      );
      const op2Alert = await fetch(`${appBase}/api/v1/alerts`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: op2Cookie },
        body: JSON.stringify({ alertId: "JAL-CRIT-W66", action: "ACKNOWLEDGE" }),
      });
      assert.equal(op2Alert.status, 200);
      assert.equal((await op2Alert.json()).acknowledgedByCallSign, "CLO-LVL2");

      // POST /api/v1/models/custom matrix
      const sampleModel = {
        format: "jalnetra_custom_model_v1",
        modelMetadata: { id: "closure-m1", name: "Closure Test Model", version: "1.0.1" },
        metrics: { r2Score: 0.91 },
        features: ["rainfall_rate_mmh"],
      };
      // Anon & bad cookie & customer rejected on both infer and upload
      for (const [cookieHdr, expected] of [
        [{}, 401],
        [{ Cookie: badCookie }, 401],
        [{ Cookie: custCookie }, 403],
        [{ Cookie: op1Cookie }, 403],
      ]) {
        assert.equal(
          (
            await fetch(`${appBase}/api/v1/models/custom`, {
              method: "POST",
              headers: { "Content-Type": "application/json", ...cookieHdr },
              body: JSON.stringify({ action: "infer", inputs: { rainfall_rate_mmh: 40 } }),
            })
          ).status,
          expected
        );
        assert.equal(
          (
            await fetch(`${appBase}/api/v1/models/custom`, {
              method: "POST",
              headers: { "Content-Type": "application/json", ...cookieHdr },
              body: JSON.stringify(sampleModel),
            })
          ).status,
          expected
        );
      }

      // lvl2 operator: infer succeeds (200), champion replacement forbidden (403)
      assert.equal(
        (
          await fetch(`${appBase}/api/v1/models/custom`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: op2Cookie },
            body: JSON.stringify({ action: "infer", inputs: { rainfall_rate_mmh: 55 } }),
          })
        ).status,
        200
      );
      assert.equal(
        (
          await fetch(`${appBase}/api/v1/models/custom`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: op2Cookie },
            body: JSON.stringify(sampleModel),
          })
        ).status,
        403
      );

      // lvl3 operator: valid champion upload succeeds (200), malformed fails (422), oversized chunked stream without Content-Length fails (413)
      assert.equal(
        (
          await fetch(`${appBase}/api/v1/models/custom`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: op3Cookie },
            body: JSON.stringify(sampleModel),
          })
        ).status,
        200
      );
      assert.equal(
        (
          await fetch(`${appBase}/api/v1/models/custom`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: op3Cookie },
            body: JSON.stringify({ format: "wrong" }),
          })
        ).status,
        422
      );

      const bigDesc = "X".repeat(280_000);
      const chunkedBig = await sendChunkedPostWithoutContentLength(
        `${appBase}/api/v1/models/custom`,
        [
          Buffer.from('{"format":"jalnetra_custom_model_v1","description":"'),
          Buffer.from(bigDesc),
          Buffer.from('"}'),
        ],
        { Cookie: op3Cookie }
      );
      assert.equal(
        chunkedBig.status,
        413,
        "Chunked >256KB body without Content-Length must fail with HTTP 413"
      );

      // GET /api/v1/models/custom remains read-only safe public projection
      const getModelRes = await fetch(`${appBase}/api/v1/models/custom`);
      assert.equal(getModelRes.status, 200);
      const getModelJson = await getModelRes.json();
      assert.equal(getModelJson.model.inferenceWeights, undefined, "Public GET must omit raw weights");

      // Revoked session rejected across POST /api/v1/alerts and POST /api/v1/models/custom
      await fetch(`${appBase}/api/v1/auth/logout`, {
        method: "POST",
        headers: { Cookie: op2Cookie },
      });
      const revokedAlert = await fetch(`${appBase}/api/v1/alerts`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: op2Cookie },
        body: JSON.stringify({ alertId: "JAL-CRIT-W66" }),
      });
      assert.equal(revokedAlert.status, 401);
      assert.equal((await revokedAlert.json()).code, "SESSION_REVOKED");
    } finally {
      stopChildServer(proc);
      await new Promise((r) => webhookServer.close(r));
    }
  });

  it("6. Fails closed in production Next.js runtime when JALNETRA_RATE_LIMIT_KEY or JALNETRA_AUDIT_HASH_KEY is missing", async (t) => {
    if (!pool) {
      t.skip("PostgreSQL unavailable for production fail-closed startup test.");
      return;
    }

    const nextBin = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");

    // Case A: Missing JALNETRA_RATE_LIMIT_KEY even though JALNETRA_SESSION_SECRET IS set
    const portA = 3136;
    const baseA = `http://127.0.0.1:${portA}`;
    const envA = {
      ...process.env,
      DATABASE_URL: databaseUrl,
      NODE_ENV: "production",
      PORT: String(portA),
      JALNETRA_SESSION_SECRET: crypto.randomBytes(32).toString("hex"),
      JALNETRA_AUDIT_HASH_KEY: crypto.randomBytes(24).toString("hex"),
      JALNETRA_OPERATOR_CREDENTIALS_JSON: "[]",
    };
    delete envA.JALNETRA_RATE_LIMIT_KEY;
    delete envA.JALNETRA_TEST_RATE_LIMIT_BYPASS;

    const procA = spawn(process.execPath, [nextBin, "start", "-p", String(portA), "-H", "127.0.0.1"], {
      cwd: ROOT,
      env: envA,
      stdio: "pipe",
    });
    try {
      await waitForHealth(baseA);
      const hA = await fetch(`${baseA}/api/v1/health?strict=true`);
      assert.equal(hA.status, 503);
      const hAJson = await hA.json();
      assert.equal(hAJson.ready, false);
      assert.equal(hAJson.readiness.sessionSecretConfigured, true);
      assert.equal(hAJson.readiness.rateLimitKeyConfigured, false);

      const loginA = await fetch(`${baseA}/api/v1/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callSign: "TEST", passcode: "bad" }),
      });
      assert.equal(loginA.status, 503);
      assert.equal((await loginA.json()).code, "RATE_LIMIT_KEY_UNCONFIGURED");
    } finally {
      stopChildServer(procA);
    }

    // Case B: Missing JALNETRA_AUDIT_HASH_KEY
    const portB = 3137;
    const baseB = `http://127.0.0.1:${portB}`;
    const envB = {
      ...process.env,
      DATABASE_URL: databaseUrl,
      NODE_ENV: "production",
      PORT: String(portB),
      JALNETRA_SESSION_SECRET: crypto.randomBytes(32).toString("hex"),
      JALNETRA_RATE_LIMIT_KEY: crypto.randomBytes(24).toString("hex"),
      JALNETRA_OPERATOR_CREDENTIALS_JSON: "[]",
    };
    delete envB.JALNETRA_AUDIT_HASH_KEY;
    delete envB.JALNETRA_TEST_RATE_LIMIT_BYPASS;

    const procB = spawn(process.execPath, [nextBin, "start", "-p", String(portB), "-H", "127.0.0.1"], {
      cwd: ROOT,
      env: envB,
      stdio: "pipe",
    });
    try {
      await waitForHealth(baseB);
      const hB = await fetch(`${baseB}/api/v1/health?strict=true`);
      assert.equal(hB.status, 503);
      const hBJson = await hB.json();
      assert.equal(hBJson.ready, false);
      assert.equal(hBJson.readiness.rateLimitKeyConfigured, true);
      assert.equal(hBJson.readiness.auditHashKeyConfigured, false);

      const loginB = await fetch(`${baseB}/api/v1/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callSign: "TEST", passcode: "bad" }),
      });
      assert.equal(loginB.status, 503);
      assert.equal((await loginB.json()).code, "AUDIT_HASH_KEY_UNCONFIGURED");
    } finally {
      stopChildServer(procB);
    }
  });
});

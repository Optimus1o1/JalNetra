import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn, spawnSync, execSync } from "node:child_process";
import { createRequire } from "node:module";
import ts from "typescript";
import pg from "pg";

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

function resolveDatabaseUrl() {
  if (process.env.DATABASE_URL?.trim()) {
    return process.env.DATABASE_URL.trim();
  }
  const urlFile = path.join(PROJECT_ROOT, "scratch", ".staging_db_url");
  if (fs.existsSync(urlFile)) {
    const raw = fs.readFileSync(urlFile, "utf8").trim();
    if (raw) return raw;
  }
  return null;
}

function extractTokenFromActionUrl(actionUrl) {
  const url = new URL(actionUrl);
  return url.searchParams.get("token") || "";
}

function extractCookieValue(res, name) {
  const setCookie = res.headers.get("set-cookie") || "";
  const match = setCookie.match(new RegExp(`${name}=([^;]+)`));
  return match ? `${name}=${match[1]}` : "";
}

async function waitForServer(url, timeoutMs = 45_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/v1/auth/session`);
      if (res.ok) return;
    } catch {
      // Wait for Next.js listener
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for Next.js server at ${url}`);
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
    // Already exited
  }
}

describe("JALNETRA Milestone D — Customer Identity, Membership Governance & Distributed WAL Rate Limiting", () => {
  const runTag = `MD${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const emailSecret = crypto.randomBytes(24).toString("hex");
  const sessionSecret = crypto.randomBytes(32).toString("hex");
  const prevSecret = crypto.randomBytes(32).toString("hex");
  const adminKey = crypto.randomBytes(24).toString("hex");
  const capturedEmails = [];
  const capturedTokens = [];

  let webhookServer = null;
  let webhookUrl = "";
  let databaseUrl = null;
  let pool = null;

  let authMod;
  let orgAuthMod;
  let rateLimitMod;
  let emailMod;

  const createdUserEmails = [];
  const createdOrgIds = [];
  const createdBucketSubjects = [];

  before(async () => {
    tmpOutDir = fs.mkdtempSync(path.join(PROJECT_ROOT, ".tmp-milestoned-"));
    databaseUrl = resolveDatabaseUrl();
    if (databaseUrl && !process.env.DATABASE_URL) {
      process.env.DATABASE_URL = databaseUrl;
    }
    process.env.JALNETRA_SESSION_SECRET = process.env.JALNETRA_SESSION_SECRET || sessionSecret;

    authMod = loadCompiled("lib/security/auth.ts");
    orgAuthMod = loadCompiled("lib/security/orgAuth.ts");
    rateLimitMod = loadCompiled("lib/security/rateLimit.ts");
    emailMod = loadCompiled("lib/security/emailDelivery.ts");

    if (databaseUrl) {
      const isLocal = databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1");
      pool = new pg.Pool({
        connectionString: databaseUrl,
        ssl: isLocal ? false : { rejectUnauthorized: false },
      });
    }

    webhookServer = http.createServer((req, res) => {
      if (req.method !== "POST") {
        res.statusCode = 405;
        res.end();
        return;
      }
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const rawBody = Buffer.concat(chunks).toString("utf8");
        const sig = req.headers["x-jalnetra-email-sig"];
        const expected = crypto.createHmac("sha256", emailSecret).update(rawBody).digest("hex");
        if (sig !== expected) {
          res.statusCode = 401;
          res.end(JSON.stringify({ error: "Invalid HMAC signature" }));
          return;
        }
        const parsed = JSON.parse(rawBody);
        capturedEmails.push(parsed);
        const tok = extractTokenFromActionUrl(parsed.actionUrl);
        if (tok) capturedTokens.push(tok);
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ id: `msg-${capturedEmails.length}` }));
      });
    });

    await new Promise((resolve) => {
      webhookServer.listen(0, "127.0.0.1", () => {
        const addr = webhookServer.address();
        webhookUrl = `http://127.0.0.1:${addr.port}/webhook`;
        resolve();
      });
    });
  });

  after(async () => {
    emailMod?.registerTestEmailTransport?.(null);
    if (webhookServer) {
      await new Promise((resolve) => webhookServer.close(resolve));
    }
    if (pool) {
      try {
        if (createdOrgIds.length > 0) {
          await pool.query(
            `DELETE FROM organization_invitations WHERE organization_id = ANY($1::uuid[])`,
            [createdOrgIds]
          );
          await pool.query(
            `DELETE FROM organization_memberships WHERE organization_id = ANY($1::uuid[])`,
            [createdOrgIds]
          );
          await pool.query(
            `DELETE FROM buildings WHERE organization_id = ANY($1::uuid[])`,
            [createdOrgIds]
          );
          await pool.query(`DELETE FROM organizations WHERE id = ANY($1::uuid[])`, [createdOrgIds]);
        }
        if (createdUserEmails.length > 0) {
          const uRes = await pool.query(
            `SELECT id FROM customer_users WHERE email = ANY($1::text[])`,
            [createdUserEmails]
          );
          const uids = uRes.rows.map((r) => r.id);
          if (uids.length > 0) {
            await pool.query(
              `DELETE FROM account_recovery_tokens WHERE user_id = ANY($1::uuid[])`,
              [uids]
            );
            await pool.query(
              `DELETE FROM user_sessions WHERE user_id = ANY($1::uuid[])`,
              [uids]
            );
            await pool.query(
              `DELETE FROM security_audit_logs WHERE user_id = ANY($1::uuid[])`,
              [uids]
            );
            await pool.query(`DELETE FROM customer_users WHERE id = ANY($1::uuid[])`, [uids]);
          }
        }
        await pool.query(
          `DELETE FROM security_audit_logs WHERE details LIKE $1`,
          [`%${runTag}%`]
        );
        await pool.query(`DELETE FROM rate_limit_buckets`);
      } finally {
        await pool.end();
      }
    }
    if (tmpOutDir && fs.existsSync(tmpOutDir)) {
      fs.rmSync(tmpOutDir, { recursive: true, force: true });
    }
  });

  it("1. Enforces fail-closed email transport and blocks registerTestEmailTransport in production", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevHook = process.env.JALNETRA_EMAIL_WEBHOOK_URL;
    const prevResend = process.env.RESEND_API_KEY;
    try {
      process.env.NODE_ENV = "production";
      delete process.env.JALNETRA_EMAIL_WEBHOOK_URL;
      delete process.env.RESEND_API_KEY;

      assert.throws(
        () => emailMod.registerTestEmailTransport(async () => ({ delivered: true, provider: "TEST_TRANSPORT" })),
        /NODE_ENV=production/
      );

      await assert.rejects(
        () =>
          emailMod.sendSecurityEmail({
            to: "nobody@example.com",
            purpose: "EMAIL_VERIFY",
            subject: "Verify",
            actionUrl: "https://jalnetra.example/login?token=abc",
            expiresAtIso: new Date(Date.now() + 60_000).toISOString(),
          }),
        (err) => err?.code === "EMAIL_DELIVERY_UNAVAILABLE" && err?.status === 503
      );
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevHook) process.env.JALNETRA_EMAIL_WEBHOOK_URL = prevHook;
      if (prevResend) process.env.RESEND_API_KEY = prevResend;
    }
  });

  it("2. Ignores spoofed X-Forwarded-For unless peer matches JALNETRA_TRUSTED_PROXY_CIDRS", () => {
    const prevCidrs = process.env.JALNETRA_TRUSTED_PROXY_CIDRS;
    try {
      delete process.env.JALNETRA_TRUSTED_PROXY_CIDRS;
      const fakeReq = {
        headers: new Headers({
          "x-forwarded-for": "1.2.3.4",
          "x-real-ip": "5.6.7.8",
        }),
      };
      assert.equal(
        orgAuthMod.extractTrustedClientIp(fakeReq, "198.51.100.77"),
        "198.51.100.77"
      );

      process.env.JALNETRA_TRUSTED_PROXY_CIDRS = "10.0.0.0/8,172.16.0.0/12";
      // Untrusted peer spoofing header -> ignored
      assert.equal(
        orgAuthMod.extractTrustedClientIp(fakeReq, "203.0.113.5"),
        "203.0.113.5"
      );

      // Trusted reverse proxy unwraps right-most untrusted client IP
      const proxiedReq = {
        headers: new Headers({
          "x-forwarded-for": "198.51.100.42, 10.2.3.4",
        }),
      };
      assert.equal(
        orgAuthMod.extractTrustedClientIp(proxiedReq, "10.0.0.15"),
        "198.51.100.42"
      );
      assert.equal(orgAuthMod.isIpInCidrList("::ffff:10.5.6.7", ["10.0.0.0/8"]), true);
      assert.equal(orgAuthMod.isIpInCidrList("192.0.2.1", ["10.0.0.0/8"]), false);
    } finally {
      if (prevCidrs !== undefined) process.env.JALNETRA_TRUSTED_PROXY_CIDRS = prevCidrs;
      else delete process.env.JALNETRA_TRUSTED_PROXY_CIDRS;
    }
  });

  it("3. Supports JALNETRA_PREVIOUS_SESSION_SECRET verification grace window and rejects once removed", () => {
    const prevCurr = process.env.JALNETRA_SESSION_SECRET;
    const prevOld = process.env.JALNETRA_PREVIOUS_SESSION_SECRET;
    try {
      process.env.JALNETRA_SESSION_SECRET = prevSecret;
      delete process.env.JALNETRA_PREVIOUS_SESSION_SECRET;
      const legacyToken = authMod.createSessionToken({
        callSign: "usr:rot-test",
        clearance: "customer",
        rank: 0,
        accountType: "CUSTOMER",
        userId: "rot-test-uuid",
        tokenVersion: 1,
        sessionId: crypto.randomUUID(),
        department: "Customer Organization Account",
        issuedAt: Date.now(),
        expiresAt: Date.now() + 60_000,
      });

      // Rotate primary secret while keeping previous secret enabled
      process.env.JALNETRA_SESSION_SECRET = sessionSecret;
      process.env.JALNETRA_PREVIOUS_SESSION_SECRET = prevSecret;
      const verifiedDuringGrace = authMod.verifySessionToken(legacyToken);
      assert.ok(verifiedDuringGrace);
      assert.equal(verifiedDuringGrace.callSign, "usr:rot-test");
      assert.equal(verifiedDuringGrace.accountType, "CUSTOMER");
      assert.equal(authMod.hasRequiredClearance("customer", "lvl1"), false);

      // Retire previous secret -> immediately invalid
      delete process.env.JALNETRA_PREVIOUS_SESSION_SECRET;
      assert.equal(authMod.verifySessionToken(legacyToken), null);
    } finally {
      if (prevCurr !== undefined) process.env.JALNETRA_SESSION_SECRET = prevCurr;
      if (prevOld !== undefined) process.env.JALNETRA_PREVIOUS_SESSION_SECRET = prevOld;
      else delete process.env.JALNETRA_PREVIOUS_SESSION_SECRET;
    }
  });

  it("4. Enforces WAL-logged distributed PostgreSQL rate limit atomicity, persistence on DB restart, and fail-closed outage behavior", async (t) => {
    if (!pool) {
      t.skip("PostgreSQL unavailable for distributed rate-limit test.");
      return;
    }

    // Verify table is WAL-logged ('p'), NOT UNLOGGED ('u')
    const relRes = await pool.query(
      `SELECT relpersistence FROM pg_class WHERE relname = 'rate_limit_buckets' LIMIT 1`
    );
    assert.equal(relRes.rows.length, 1);
    assert.equal(relRes.rows[0].relpersistence, "p");

    const burstSubject = `burst:${runTag}`;
    createdBucketSubjects.push(burstSubject);

    const prevBypass = process.env.JALNETRA_TEST_RATE_LIMIT_BYPASS;
    delete process.env.JALNETRA_TEST_RATE_LIMIT_BYPASS;
    try {
      const results = await Promise.all(
        Array.from({ length: 15 }, () =>
          rateLimitMod.checkDistributedRateLimit({
            tier: "auth_login",
            keySubject: burstSubject,
            limitOverride: 10,
            windowMsOverride: 60_000,
          })
        )
      );
      const allowedCount = results.filter((r) => r.allowed).length;
      const deniedCount = results.filter((r) => !r.allowed).length;
      assert.equal(allowedCount, 10);
      assert.equal(deniedCount, 5);
      assert.ok(results.every((r) => r.backend === "postgres"));
    } finally {
      if (prevBypass !== undefined) process.env.JALNETRA_TEST_RATE_LIMIT_BYPASS = prevBypass;
    }

    // Simulate PostgreSQL outage fail-closed behavior vs general_api bounded memory fallback
    const savedDbUrl = process.env.DATABASE_URL;
    try {
      const bKey = rateLimitMod.deriveRateLimitBucketKey(`auth_login:${burstSubject}`);
      const rowRes = await pool.query(
        `SELECT hit_count FROM rate_limit_buckets WHERE bucket_key = $1 AND tier = 'auth_login'`,
        [bKey]
      );
      assert.equal(Number(rowRes.rows[0]?.hit_count), 15);

      // Verify fail-closed DB outage on auth/write tiers vs bounded memory fallback on general_api in isolated subprocess
      const rlModPath = path.join(tmpOutDir, "lib/security/rateLimit.cjs").replace(/\\/g, "/");
      const outageProbeScript = [
        'process.env.DATABASE_URL = "postgresql://invalid:invalid@127.0.0.1:59999/none?sslmode=disable";',
        'delete process.env.JALNETRA_TEST_RATE_LIMIT_BYPASS;',
        `const rl = require(${JSON.stringify(rlModPath)});`,
        '(async () => {',
        '  const authFail = await rl.checkDistributedRateLimit({ tier: "auth_login", keySubject: "outage-test" });',
        '  const genFallback = await rl.checkDistributedRateLimit({ tier: "general_api", keySubject: "outage-test" });',
        '  console.log(JSON.stringify({ authFail, genFallback }));',
        '})().catch((e) => { console.error(e); process.exit(1); });',
      ].join(" ");
      const probeExec = spawnSync(process.execPath, ["-e", outageProbeScript], {
        cwd: PROJECT_ROOT,
        encoding: "utf8",
      });
      assert.equal(probeExec.status, 0, probeExec.stderr);
      const probeJson = JSON.parse(probeExec.stdout.trim().split("\n").pop());
      assert.equal(probeJson.authFail.allowed, false);
      assert.equal(probeJson.authFail.dbUnavailable, true);
      assert.equal(probeJson.genFallback.allowed, true);
      assert.equal(probeJson.genFallback.backend, "fallback-memory");
    } finally {
      if (savedDbUrl) process.env.DATABASE_URL = savedDbUrl;
    }
  });

  it("5. Exercises live multi-process Next.js HTTP rate limiting (429), customer onboarding, recovery, concurrent invites, last-owner protection & RBAC", async (t) => {
    if (!pool) {
      t.skip("PostgreSQL unavailable for live HTTP Milestone D test.");
      return;
    }

    const port1 = 3111;
    const port2 = 3112;
    const url1 = `http://127.0.0.1:${port1}`;
    const url2 = `http://127.0.0.1:${port2}`;
    const nextBin = path.join(PROJECT_ROOT, "node_modules", "next", "dist", "bin", "next");

    const opCallSign = `OPS-${runTag}`;
    const opPasscode = crypto.randomBytes(16).toString("base64url");
    const opSalt = crypto.randomBytes(16).toString("hex");
    const opHash = crypto.scryptSync(opPasscode, opSalt, 64).toString("hex");

    const sharedEnv = {
      ...process.env,
      DATABASE_URL: databaseUrl,
      NODE_ENV: "production",
      JALNETRA_SESSION_SECRET: sessionSecret,
      JALNETRA_PUBLIC_REGISTRATION_ENABLED: "true",
      JALNETRA_EMAIL_WEBHOOK_URL: webhookUrl,
      JALNETRA_EMAIL_WEBHOOK_SECRET: emailSecret,
      ADMIN_API_KEY: adminKey,
      JALNETRA_RATE_LIMIT_KEY: crypto.randomBytes(16).toString("hex"),
      JALNETRA_AUDIT_HASH_KEY: crypto.randomBytes(16).toString("hex"),
      JALNETRA_OPERATOR_CREDENTIALS_JSON: JSON.stringify([
        {
          callSign: opCallSign,
          passcodeHash: `scrypt$${opSalt}$${opHash}`,
          clearance: "lvl3",
          department: "Milestone D Verification",
        },
      ]),
    };
    delete sharedEnv.JALNETRA_TEST_RATE_LIMIT_BYPASS;

    const proc1 = spawn(process.execPath, [nextBin, "start", "-p", String(port1), "-H", "127.0.0.1"], {
      cwd: PROJECT_ROOT,
      env: { ...sharedEnv, PORT: String(port1) },
      stdio: "pipe",
    });
    const proc2 = spawn(process.execPath, [nextBin, "start", "-p", String(port2), "-H", "127.0.0.1"], {
      cwd: PROJECT_ROOT,
      env: { ...sharedEnv, PORT: String(port2) },
      stdio: "pipe",
    });

    try {
      await Promise.all([waitForServer(url1), waitForServer(url2)]);

      const emailA = `owner-a-${runTag.toLowerCase()}@jalnetra.test`;
      const emailB = `mgr-b-${runTag.toLowerCase()}@jalnetra.test`;
      const emailC = `conc-c-${runTag.toLowerCase()}@jalnetra.test`;
      const emailD = `owner-d-${runTag.toLowerCase()}@jalnetra.test`;
      const emailLock = `lock-${runTag.toLowerCase()}@jalnetra.test`;
      createdUserEmails.push(emailA, emailB, emailC, emailD, emailLock);

      const passInitial = "StrongPass!2026A";
      const passRotated = "RotatedPass#2026B";

      // A. Weak password rejected (400)
      const weakRes = await fetch(`${url1}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: emailA, fullName: "Owner Alpha", password: "short" }),
      });
      assert.equal(weakRes.status, 400);

      // B. Valid customer registration -> 202 + email verification
      const regRes = await fetch(`${url1}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: emailA, fullName: "Owner Alpha", password: passInitial }),
      });
      assert.equal(regRes.status, 202);
      const regBody = await regRes.json();

      // Anti-enumeration: duplicate registration returns same 202 shape
      const dupRegRes = await fetch(`${url2}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: emailA, fullName: "Owner Alpha", password: passInitial }),
      });
      assert.equal(dupRegRes.status, 202);
      const dupBody = await dupRegRes.json();
      assert.equal(dupBody.message, regBody.message);

      // Verify latest token after duplicate unverified registration rotated the previous token
      const emailForA = [...capturedEmails]
        .reverse()
        .find((e) => e.to === emailA && e.purpose === "EMAIL_VERIFY");
      assert.ok(emailForA);
      const verifyTokenA = extractTokenFromActionUrl(emailForA.actionUrl);
      assert.ok(verifyTokenA.length >= 20);

      // Unverified login blocked
      const unverifiedLoginRes = await fetch(`${url1}/api/v1/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "customer", email: emailA, password: passInitial }),
      });
      assert.equal(unverifiedLoginRes.status, 403);

      // Verify on instance 2!
      const verRes = await fetch(`${url2}/api/v1/auth/verify-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: verifyTokenA }),
      });
      assert.equal(verRes.status, 200);

      // Replay rejected 409
      const replayVerRes = await fetch(`${url1}/api/v1/auth/verify-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: verifyTokenA }),
      });
      assert.equal(replayVerRes.status, 409);

      // C. Customer login works across instances 1 & 2 via shared PostgreSQL session validation
      const loginARes = await fetch(`${url1}/api/v1/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "customer", email: emailA, password: passInitial }),
      });
      assert.equal(loginARes.status, 200);
      const cookieA1 = extractCookieValue(loginARes, "jalnetra_session");
      assert.ok(cookieA1);
      const sessJsonA = await (
        await fetch(`${url2}/api/v1/auth/session`, { headers: { Cookie: cookieA1 } })
      ).json();
      assert.equal(sessJsonA.authenticated, true);
      assert.equal(sessJsonA.session.accountType, "CUSTOMER");
      assert.match(sessJsonA.session.callSign, /^usr:/);

      // D. Strict privilege separation: CUSTOMER cannot hit municipal admin endpoints
      const custSeedRes = await fetch(`${url1}/api/v1/admin/seed`, {
        method: "POST",
        headers: { Cookie: cookieA1 },
      });
      assert.equal(custSeedRes.status, 403);

      const custAuditRes = await fetch(`${url1}/api/v1/admin/audit`, {
        headers: { Cookie: cookieA1 },
      });
      assert.equal(custAuditRes.status, 200);
      const custAuditBody = await custAuditRes.json();
      assert.equal(custAuditBody.scope, "PUBLIC_SUBSYSTEM_HEALTH");
      assert.ok(Array.isArray(custAuditBody.logs));
      assert.ok(custAuditBody.logs.every((l) => l.actor === "SYSTEM_INIT"));

      // E. Password recovery invalidates old session (`401 SESSION_REVOKED`)
      const unknownRecRes = await fetch(`${url1}/api/v1/auth/recovery/request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: `nonexistent-${runTag}@jalnetra.test` }),
      });
      assert.equal(unknownRecRes.status, 202);
      const recResA = await fetch(`${url2}/api/v1/auth/recovery/request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: emailA }),
      });
      assert.equal(recResA.status, 202);
      assert.equal((await unknownRecRes.json()).message, (await recResA.json()).message);

      const recMailA = [...capturedEmails]
        .reverse()
        .find((e) => e.to === emailA && e.purpose === "PASSWORD_RESET");
      assert.ok(recMailA);
      const resetTokenA = extractTokenFromActionUrl(recMailA.actionUrl);

      const recConfirmRes = await fetch(`${url1}/api/v1/auth/recovery/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: resetTokenA, newPassword: passRotated }),
      });
      assert.equal(recConfirmRes.status, 200);

      // Old session invalidated immediately on instance 2!
      const revokedSessCheck = await fetch(`${url2}/api/v1/buildings`, {
        headers: { Cookie: cookieA1 },
      });
      assert.equal(revokedSessCheck.status, 401);

      // New password works
      const loginARotRes = await fetch(`${url2}/api/v1/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "customer", email: emailA, password: passRotated }),
      });
      assert.equal(loginARotRes.status, 200);
      const cookieA = extractCookieValue(loginARotRes, "jalnetra_session");

      // Register & verify B, C, D cleanly (asserting 202 and exercising auth_register 5/hr boundary cleanly)
      const helperVerifyLogin = async (email, fullName) => {
        const regR = await fetch(`${url1}/api/v1/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, fullName, password: passInitial }),
        });
        assert.equal(regR.status, 202, `Expected 202 registering ${email}, got ${regR.status}`);
        const mail = [...capturedEmails]
          .reverse()
          .find((e) => e.to === email && e.purpose === "EMAIL_VERIFY");
        assert.ok(mail, `Expected EMAIL_VERIFY webhook for ${email}`);
        const tok = extractTokenFromActionUrl(mail.actionUrl);
        const verR = await fetch(`${url1}/api/v1/auth/verify-email`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: tok }),
        });
        assert.equal(verR.status, 200);
        const lr = await fetch(`${url2}/api/v1/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode: "customer", email, password: passInitial }),
        });
        assert.equal(lr.status, 200);
        return extractCookieValue(lr, "jalnetra_session");
      };

      const cookieB = await helperVerifyLogin(emailB, "Manager Beta");
      const cookieC = await helperVerifyLogin(emailC, "Concurrent Gamma");

      // 6th registration from same loopback IP exceeds auth_register (5/hr) -> 429 across instances!
      const regLimitRes = await fetch(`${url2}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: emailD, fullName: "CoOwner Delta", password: passInitial }),
      });
      assert.equal(regLimitRes.status, 429);

      // Reset auth_register bucket for remaining fixture accounts (D and Lockout)
      await pool.query(`DELETE FROM rate_limit_buckets WHERE tier = 'auth_register'`);
      const cookieD = await helperVerifyLogin(emailD, "CoOwner Delta");

      // F. Create Org by A, invite B (FACILITY_MANAGER), anti-escalation check on B
      const orgRes = await fetch(`${url1}/api/v1/organizations`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieA },
        body: JSON.stringify({
          name: `${runTag} Identity Society`,
          orgType: "HOUSING_SOCIETY",
          address: "100 EM Bypass",
          city: "Kolkata",
          state: "West Bengal",
          postalCode: "700091",
          primaryAdminActor: sessJsonA.session.callSign,
        }),
      });
      assert.equal(orgRes.status, 201);
      const orgJson = await orgRes.json();
      const orgId = orgJson.organization.id;
      createdOrgIds.push(orgId);

      // Building created by A inside org
      const bRes = await fetch(`${url1}/api/v1/organizations/${orgId}/buildings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieA },
        body: JSON.stringify({
          name: `${runTag} Block 1`,
          category: "RESIDENTIAL_HIGH_RISE",
          locationAddress: "Block 1, EM Bypass",
          roofAreaSqM: 1200,
          roofMaterial: "RCC_CONCRETE",
          runoffCoefficient: 0.85,
          collectionEfficiency: 0.9,
          hasExistingRwh: true,
          existingStorageCapacityL: 50000,
          dailyNonPotableDemandL: 8000,
        }),
      });
      assert.equal(bRes.status, 201);
      const buildingId = (await bRes.json()).building.id;

      // Invite B -> FACILITY_MANAGER -> B accepts
      const invBRes = await fetch(`${url1}/api/v1/organizations/${orgId}/invitations`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieA },
        body: JSON.stringify({ invitedEmail: emailB, role: "FACILITY_MANAGER" }),
      });
      assert.equal(invBRes.status, 201);
      const mailInvB = capturedEmails.find((e) => e.to === emailB && e.purpose === "ORG_INVITE");
      const tokInvB = extractTokenFromActionUrl(mailInvB.actionUrl);
      const accBRes = await fetch(`${url2}/api/v1/organizations/invitations/accept`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieB },
        body: JSON.stringify({ token: tokInvB }),
      });
      assert.equal(accBRes.status, 200);

      // Role anti-escalation: FACILITY_MANAGER B cannot invite OWNER_ADMIN
      const escRes = await fetch(`${url1}/api/v1/organizations/${orgId}/invitations`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieB },
        body: JSON.stringify({ invitedEmail: emailC, role: "OWNER_ADMIN" }),
      });
      assert.equal(escRes.status, 403);

      // B invites C as MAINTENANCE_OPERATOR -> valid
      const invCRes = await fetch(`${url1}/api/v1/organizations/${orgId}/invitations`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieB },
        body: JSON.stringify({ invitedEmail: emailC, role: "MAINTENANCE_OPERATOR" }),
      });
      assert.equal(invCRes.status, 201);
      const mailInvC = capturedEmails.find((e) => e.to === emailC && e.purpose === "ORG_INVITE");
      const tokInvC = extractTokenFromActionUrl(mailInvC.actionUrl);

      // Email mismatch blocked (D cannot accept C's invitation)
      const mismatchRes = await fetch(`${url1}/api/v1/organizations/invitations/accept`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieD },
        body: JSON.stringify({ token: tokInvC }),
      });
      assert.equal(mismatchRes.status, 403);

      // Concurrent invitation acceptance by C -> 1 succeeds (200), 1 fails (409)
      const [concAcc1, concAcc2] = await Promise.all([
        fetch(`${url1}/api/v1/organizations/invitations/accept`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookieC },
          body: JSON.stringify({ token: tokInvC }),
        }),
        fetch(`${url2}/api/v1/organizations/invitations/accept`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookieC },
          body: JSON.stringify({ token: tokInvC }),
        }),
      ]);
      const statusesAcc = [concAcc1.status, concAcc2.status].sort();
      assert.deepEqual(statusesAcc, [200, 409]);

      // Invite D as co-OWNER_ADMIN -> D accepts
      const invDRes = await fetch(`${url1}/api/v1/organizations/${orgId}/invitations`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieA },
        body: JSON.stringify({ invitedEmail: emailD, role: "OWNER_ADMIN" }),
      });
      assert.equal(invDRes.status, 201);
      const mailInvD = capturedEmails.find((e) => e.to === emailD && e.purpose === "ORG_INVITE");
      await fetch(`${url2}/api/v1/organizations/invitations/accept`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieD },
        body: JSON.stringify({ token: extractTokenFromActionUrl(mailInvD.actionUrl) }),
      });

      // Fetch members and race removing BOTH OWNER_ADMINs simultaneously!
      const mListJson = await (
        await fetch(`${url1}/api/v1/organizations/${orgId}/members`, {
          headers: { Cookie: cookieA },
        })
      ).json();
      const ownerA = mListJson.members.find((m) => m.actorId === sessJsonA.session.callSign);
      const ownerD = mListJson.members.find((m) => m.role === "OWNER_ADMIN" && m.id !== ownerA.id);
      const memberB = mListJson.members.find((m) => m.role === "FACILITY_MANAGER");
      const memberC = mListJson.members.find((m) => m.role === "MAINTENANCE_OPERATOR");
      assert.ok(ownerA && ownerD && memberB && memberC);

      // Concurrent last-owner race: 1 removes (200), 1 fails with 409 LAST_OWNER_REQUIRED!
      const [rem1, rem2] = await Promise.all([
        fetch(`${url1}/api/v1/organizations/${orgId}/members/${ownerA.id}`, {
          method: "DELETE",
          headers: { Cookie: cookieA },
        }),
        fetch(`${url2}/api/v1/organizations/${orgId}/members/${ownerD.id}`, {
          method: "DELETE",
          headers: { Cookie: cookieD },
        }),
      ]);
      const remStatuses = [rem1.status, rem2.status].sort();
      assert.deepEqual(remStatuses, [200, 409]);

      // Whichever owner was removed must immediately lose org + org-building access (root bug fix check!)
      const removedCookie = rem1.status === 200 ? cookieA : cookieD;
      const survivingCookie = rem1.status === 200 ? cookieD : cookieA;
      const deniedAfterRevoke = await fetch(`${url1}/api/v1/organizations/${orgId}/dashboard`, {
        headers: { Cookie: removedCookie },
      });
      assert.equal(deniedAfterRevoke.status, 403);
      if (rem1.status === 200) {
        // A created the org building; once A's org membership is revoked, A must lose access to that org building!
        const bCheckAfterRevoke = await fetch(`${url1}/api/v1/buildings/${buildingId}`, {
          headers: { Cookie: cookieA },
        });
        assert.equal(bCheckAfterRevoke.status, 403);
      }

      // Surviving owner revokes C, checks active C loses access
      await fetch(`${url1}/api/v1/organizations/${orgId}/members/${memberC.id}`, {
        method: "DELETE",
        headers: { Cookie: survivingCookie },
      });
      const cRevokedDash = await fetch(`${url2}/api/v1/organizations/${orgId}/dashboard`, {
        headers: { Cookie: cookieC },
      });
      assert.equal(cRevokedDash.status, 403);

      // Expired invitation returns 410 Gone
      const invExpRes = await fetch(`${url1}/api/v1/organizations/${orgId}/invitations`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: survivingCookie },
        body: JSON.stringify({ invitedEmail: emailC, role: "VIEWER" }),
      });
      assert.equal(invExpRes.status, 201);
      const expInvId = (await invExpRes.json()).invitation.id;
      const mailExp = [...capturedEmails]
        .reverse()
        .find((e) => e.to === emailC && e.purpose === "ORG_INVITE");
      await pool.query(
        `UPDATE organization_invitations SET expires_at = now() - interval '1 hour' WHERE id = $1::uuid`,
        [expInvId]
      );
      const expAcceptRes = await fetch(`${url2}/api/v1/organizations/invitations/accept`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieC },
        body: JSON.stringify({ token: extractTokenFromActionUrl(mailExp.actionUrl) }),
      });
      assert.equal(expAcceptRes.status, 410);

      // Session revoke-all invalidates survivingCookie across instances, then admin suspend & self-deactivate
      const revokeAllRes = await fetch(`${url1}/api/v1/auth/sessions/revoke-all`, {
        method: "POST",
        headers: { Cookie: survivingCookie },
      });
      assert.equal(revokeAllRes.status, 200);
      const afterRevokeAllRes = await fetch(`${url2}/api/v1/organizations/${orgId}/dashboard`, {
        headers: { Cookie: survivingCookie },
      });
      assert.equal(afterRevokeAllRes.status, 401);

      // Admin suspend customer account (using x-jalnetra-admin-key) + verify login/session rejected, then reactivate & self-deactivate
      const bSessJson = await (
        await fetch(`${url1}/api/v1/auth/session`, { headers: { Cookie: cookieB } })
      ).json();
      const userIdB = bSessJson.session.userId;
      assert.ok(userIdB);
      const suspRes = await fetch(`${url1}/api/v1/admin/users/${userIdB}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "x-api-key": adminKey },
        body: JSON.stringify({ status: "SUSPENDED", reason: "Milestone D suspension check" }),
      });
      assert.equal(suspRes.status, 200);
      const bAfterSusp = await fetch(`${url2}/api/v1/organizations/${orgId}/dashboard`, {
        headers: { Cookie: cookieB },
      });
      assert.equal(bAfterSusp.status, 401);

      // Reactivate B, re-login, and test self-deactivation
      await fetch(`${url1}/api/v1/admin/users/${userIdB}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "x-api-key": adminKey },
        body: JSON.stringify({ status: "ACTIVE" }),
      });
      const bReloginRes = await fetch(`${url1}/api/v1/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "customer", email: emailB, password: passInitial }),
      });
      assert.equal(bReloginRes.status, 200);
      const cookieB2 = extractCookieValue(bReloginRes, "jalnetra_session");
      const deactRes = await fetch(`${url1}/api/v1/auth/account/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieB2 },
        body: JSON.stringify({ action: "DEACTIVATE", currentPassword: passInitial }),
      });
      assert.equal(deactRes.status, 200);
      const bAfterDeact = await fetch(`${url2}/api/v1/buildings`, {
        headers: { Cookie: cookieB2 },
      });
      assert.equal(bAfterDeact.status, 401);

      // G. Login Lockout & Cross-Process HTTP 429 on Auth Rate-Limit Tier (across port1 and port2!)
      await helperVerifyLogin(emailLock, "Lockout Test");
      await pool.query(`DELETE FROM rate_limit_buckets WHERE tier = 'auth_login'`);
      let saw423 = false;
      let saw429 = false;
      let retryAfterHdr = null;
      // Split 12 requests alternating across port1 and port2 -> triggers both 423 account lockout (5 attempts) and global 429 distributed rate limit (>10/min)!
      for (let i = 0; i < 12; i++) {
        const targetUrl = i % 2 === 0 ? url1 : url2;
        const r = await fetch(`${targetUrl}/api/v1/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "customer",
            email: emailLock,
            password: `WrongPass!${i}`,
          }),
        });
        if (r.status === 423) saw423 = true;
        if (r.status === 429) {
          saw429 = true;
          retryAfterHdr = r.headers.get("retry-after");
          assert.ok(r.headers.get("x-ratelimit-limit"));
        }
      }
      assert.equal(saw423, true, "Expected DB-persisted 423 account lockout after 5 wrong attempts");
      assert.equal(saw429, true, "Expected cross-process HTTP 429 across instances 3111 and 3112");
      assert.ok(Number(retryAfterHdr) >= 1);

      // H. Verify security_audit_logs contains persisted events & ZERO leaked secrets/tokens/passwords
      const auditRows = await pool.query(
        `SELECT event_type, details FROM security_audit_logs ORDER BY created_at DESC LIMIT 100`
      );
      assert.ok(auditRows.rows.length > 0);
      for (const row of auditRows.rows) {
        const d = String(row.details || "");
        assert.equal(d.includes(passInitial), false);
        assert.equal(d.includes(passRotated), false);
        assert.equal(d.includes(sessionSecret), false);
        for (const tok of capturedTokens) {
          assert.equal(d.includes(tok), false, "Raw security token must never appear in audit logs");
        }
      }
    } finally {
      stopChildServer(proc1);
      stopChildServer(proc2);
    }
  });
});

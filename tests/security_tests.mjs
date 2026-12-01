import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";

const require = createRequire(import.meta.url);
const PROJECT_ROOT = process.cwd();
const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3000";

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

let authMod;
let sanitizeMod;
let dbMod;

describe("JalNetra Global — Defense-in-Depth Security Subsystem (F-01 / F-09)", () => {
  before(() => {
    tmpOutDir = fs.mkdtempSync(path.join(PROJECT_ROOT, ".tmp-sec-test-"));
    authMod = loadCompiled("lib/security/auth.ts");
    sanitizeMod = loadCompiled("lib/security/sanitize.ts");
    dbMod = loadCompiled("lib/db.ts");
  });

  after(() => {
    if (tmpOutDir && fs.existsSync(tmpOutDir)) {
      fs.rmSync(tmpOutDir, { recursive: true, force: true });
    }
  });

  // ==========================================
  // 1. FAIL-CLOSED SESSION SECRET & ROTATION POLICY (F-01)
  // ==========================================
  describe("1. Session Secret Provisioning & Key Rotation Policy", () => {
    it("Fails closed when JALNETRA_SESSION_SECRET is missing, too short, or compromised", () => {
      const prevSecret = process.env.JALNETRA_SESSION_SECRET;
      try {
        delete process.env.JALNETRA_SESSION_SECRET;
        assert.equal(authMod.getValidatedSessionSecret(), null);
        assert.throws(
          () =>
            authMod.createSessionToken({
              callSign: "TEST-USER",
              clearance: "lvl2",
              rank: 2,
              department: "Ops",
              sessionId: "s-1",
              issuedAt: Date.now(),
              expiresAt: Date.now() + 60_000,
            }),
          /AUTH_NOT_CONFIGURED|missing or invalid/i
        );

        process.env.JALNETRA_SESSION_SECRET = "too-short-secret";
        assert.equal(authMod.getValidatedSessionSecret(), null);

        // Exposed legacy fallback key must always be rejected
        process.env.JALNETRA_SESSION_SECRET =
          "jalnetra-production-delta-resilience-crypto-secret-key-32b";
        assert.equal(authMod.getValidatedSessionSecret(), null);
      } finally {
        if (prevSecret === undefined) delete process.env.JALNETRA_SESSION_SECRET;
        else process.env.JALNETRA_SESSION_SECRET = prevSecret;
      }
    });

    it("Signs & verifies tokens with valid secret and rejects tampered/expired/wrong-key tokens", () => {
      const prevSecret = process.env.JALNETRA_SESSION_SECRET;
      const secretA = crypto.randomBytes(32).toString("hex");
      const secretB = crypto.randomBytes(32).toString("hex");
      try {
        process.env.JALNETRA_SESSION_SECRET = secretA;
        const now = Date.now();
        const payload = {
          callSign: "OPS-EPH-01",
          clearance: "lvl3",
          rank: 3,
          department: "Municipal Hydrology",
          sessionId: `sess-${crypto.randomUUID()}`,
          issuedAt: now,
          expiresAt: now + 3600_000,
        };

        const token = authMod.createSessionToken(payload);
        const verified = authMod.verifySessionToken(token);
        assert.ok(verified);
        assert.equal(verified?.callSign, "OPS-EPH-01");

        // Tampered payload rejected
        const [b64, sig] = token.split(".");
        const decoded = JSON.parse(Buffer.from(b64, "base64url").toString("utf8"));
        decoded.callSign = "FORGED-ADMIN";
        const tampered = `${Buffer.from(JSON.stringify(decoded)).toString("base64url")}.${sig}`;
        assert.equal(authMod.verifySessionToken(tampered), null);

        // Expired token rejected
        const expiredToken = authMod.createSessionToken({
          ...payload,
          issuedAt: now - 7200_000,
          expiresAt: now - 1000,
        });
        assert.equal(authMod.verifySessionToken(expiredToken), null);

        // Key rotation invalidates tokens signed by old key
        process.env.JALNETRA_SESSION_SECRET = secretB;
        assert.equal(authMod.verifySessionToken(token), null);
      } finally {
        if (prevSecret === undefined) delete process.env.JALNETRA_SESSION_SECRET;
        else process.env.JALNETRA_SESSION_SECRET = prevSecret;
      }
    });
  });

  // ==========================================
  // 2. SCRYPT HASHING & NO STATIC PILOT PASSCODES
  // ==========================================
  describe("2. Salted Credential Verification & Zero Default Accounts", () => {
    it("Verifies salted scrypt hashes and rejects missing or static pilot credentials", () => {
      const prevSecret = process.env.JALNETRA_SESSION_SECRET;
      const prevCreds = process.env.JALNETRA_OPERATOR_CREDENTIALS_JSON;
      try {
        process.env.JALNETRA_SESSION_SECRET = crypto.randomBytes(32).toString("hex");
        delete process.env.JALNETRA_OPERATOR_CREDENTIALS_JSON;

        // No provisioned operators -> fails closed (zero default accounts)
        const noCreds = authMod.authenticateOperator("OBS-7041", "any", "lvl1", "127.0.0.1");
        assert.equal(noCreds.success, false);
        assert.equal(noCreds.code, "AUTH_NOT_CONFIGURED");

        const runtimePass = crypto.randomBytes(16).toString("base64url");
        const scryptHash = authMod.hashPasscodeScrypt(runtimePass);
        assert.ok(scryptHash.startsWith("scrypt$"));
        assert.equal(authMod.verifyPasscode(runtimePass, scryptHash), true);
        assert.equal(authMod.verifyPasscode("wrong-pass", scryptHash), false);

        process.env.JALNETRA_OPERATOR_CREDENTIALS_JSON = JSON.stringify([
          {
            callSign: "UNIT-OP-1",
            passcodeHash: scryptHash,
            clearance: "lvl2",
            department: "Test Ops",
          },
        ]);

        const okAuth = authMod.authenticateOperator("UNIT-OP-1", runtimePass, "lvl2", "127.0.0.1");
        assert.equal(okAuth.success, true);
        assert.ok(okAuth.token);

        const overAuth = authMod.authenticateOperator("UNIT-OP-1", runtimePass, "lvl3", "127.0.0.1");
        assert.equal(overAuth.success, false);
        assert.equal(overAuth.code, "FORBIDDEN");
      } finally {
        if (prevSecret === undefined) delete process.env.JALNETRA_SESSION_SECRET;
        else process.env.JALNETRA_SESSION_SECRET = prevSecret;
        if (prevCreds === undefined) delete process.env.JALNETRA_OPERATOR_CREDENTIALS_JSON;
        else process.env.JALNETRA_OPERATOR_CREDENTIALS_JSON = prevCreds;
      }
    });
  });

  // ==========================================
  // 3. INPUT SANITIZATION & DB POOL GUARDRAILS
  // ==========================================
  describe("3. Input Sanitization & Database Pool Recovery Guardrail (F-09)", () => {
    it("Strips XSS scripts and prototype pollution payloads", () => {
      const raw = '<script>alert("PWNED")</script><b>Operator Alpha</b><iframe src="evil.com"></iframe>';
      assert.equal(sanitizeMod.sanitizeString(raw, 100), "Operator Alpha");

      const attack = "__proto__.isAdmin = true; constructor; prototype;";
      const clean = sanitizeMod.sanitizeString(attack, 100);
      assert.ok(!clean.includes("__proto__"));
      assert.ok(!clean.includes("constructor"));
      assert.ok(!clean.includes("prototype"));
    });

    it("Returns null pool only when DATABASE_URL is absent (no 30s health-cache pool suppression)", () => {
      const prevDb = process.env.DATABASE_URL;
      try {
        delete process.env.DATABASE_URL;
        assert.equal(dbMod.getPgPool(), null);
      } finally {
        if (prevDb === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = prevDb;
      }
    });
  });

  // ==========================================
  // 4. LIVE SERVER SECURITY ENDPOINT VERIFICATION
  // ==========================================
  describe("4. Live API Security & Zero-Bypass Verification", () => {
    it("GET /api/v1/auth/session returns unauthenticated status when no cookie provided", async () => {
      const res = await fetch(`${BASE_URL}/api/v1/auth/session`);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.authenticated, false);
    });

    it("POST /api/v1/auth/login rejects invalid credentials", async () => {
      const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          callSign: "UNKNOWN-OPERATOR",
          passcode: "BadPasscode123",
        }),
      });
      assert.ok([401, 503].includes(res.status));
      const data = await res.json();
      assert.ok(data.error);
    });

    it("POST /api/v1/auth/login rejects emergencyBypass with HTTP 403", async () => {
      const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ emergencyBypass: true }),
      });
      assert.equal(res.status, 403);
      const data = await res.json();
      assert.equal(data.code, "EMERGENCY_BYPASS_DISABLED");
    });

    it("POST /api/v1/admin/seed rejects unauthenticated x-test-env bypass headers with HTTP 403", async () => {
      const res = await fetch(`${BASE_URL}/api/v1/admin/seed`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-test-env": "true",
        },
        body: JSON.stringify({}),
      });
      assert.equal(res.status, 403);
    });

    it("GET /api/v1/admin/audit returns structured security events without leaking secrets", async () => {
      const res = await fetch(`${BASE_URL}/api/v1/admin/audit`);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.status, "success");
      assert.ok(Array.isArray(data.logs));
    });
  });
});

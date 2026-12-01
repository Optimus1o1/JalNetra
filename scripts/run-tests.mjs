import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";

const ROOT = process.cwd();

const SUITES = [
  "tests/checkpoint1_building_domain_tests.mjs",
  "tests/checkpoint1_building_api_tests.mjs",
  "tests/checkpoint2_society_domain_tests.mjs",
  "tests/checkpoint2_society_api_tests.mjs",
  "tests/checkpoint3_water_domain_tests.mjs",
  "tests/checkpoint3_water_api_tests.mjs",
  "tests/checkpoint4_storage_optimization_tests.mjs",
  "tests/checkpoint5_maintenance_tests.mjs",
  "tests/checkpoint6_rating_tests.mjs",
  "tests/municipal_prisma_persistence_tests.mjs",
  "tests/security_tests.mjs",
  "tests/milestone_d_identity_security_tests.mjs",
  "tests/milestone_e_readiness_tests.mjs",
  "tests/final_security_closure_tests.mjs",
  "tests/rainwater_scientific_tests.mjs",
  "tests/backend_service_tests.mjs",
  "tests/hardening_phase12_tests.mjs",
  "tests/database_phase13_tests.mjs",
  "tests/domain_persistence_phase14_tests.mjs",
  "tests/flagship_decision_workflow_phase15_tests.mjs",
  "tests/scientific_trust_phase16_tests.mjs",
  "tests/surrogate_model_phase17_tests.mjs",
  "tests/surrogate_rollout_phase18_tests.mjs",
  "tests/judge_demo_e2e_phase15_tests.mjs",
  "tests/e2e_twin_tests.mjs",
];

function verifyAllTestFilesRegistered() {
  const testsDir = path.join(ROOT, "tests");
  const diskSuites = fs
    .readdirSync(testsDir)
    .filter((f) => f.endsWith("_tests.mjs"))
    .map((f) => `tests/${f}`)
    .sort();
  const registered = new Set(SUITES);
  const missing = diskSuites.filter((f) => !registered.has(f));
  if (missing.length > 0) {
    throw new Error(
      `Unregistered test suites in tests/ directory: ${missing.join(", ")}. Add them to scripts/run-tests.mjs.`
    );
  }
}

function buildEphemeralEnv() {
  const sessionSecret = crypto.randomBytes(32).toString("hex");
  const rateLimitKey = crypto.randomBytes(32).toString("hex");
  const auditHashKey = crypto.randomBytes(32).toString("hex");
  const telemetryKey = crypto.randomBytes(24).toString("hex");
  const adminApiKey = crypto.randomBytes(24).toString("hex");
  const operatorCallSign = "TEST-HYDRO-OPS";
  const operatorPasscode = crypto.randomBytes(18).toString("base64url");
  const saltHex = crypto.randomBytes(16).toString("hex");
  const hashHex = crypto.scryptSync(operatorPasscode, saltHex, 64).toString("hex");
  const credsJson = JSON.stringify([
    {
      callSign: operatorCallSign,
      passcodeHash: `scrypt$${saltHex}$${hashHex}`,
      clearance: "lvl3",
      department: "Automated Test Suite Runner",
    },
  ]);

  return {
    ...process.env,
    JALNETRA_SESSION_SECRET: process.env.JALNETRA_SESSION_SECRET || sessionSecret,
    JALNETRA_RATE_LIMIT_KEY: process.env.JALNETRA_RATE_LIMIT_KEY || rateLimitKey,
    JALNETRA_AUDIT_HASH_KEY: process.env.JALNETRA_AUDIT_HASH_KEY || auditHashKey,
    JALNETRA_OPERATOR_CREDENTIALS_JSON:
      process.env.JALNETRA_OPERATOR_CREDENTIALS_JSON || credsJson,
    TELEMETRY_INGESTION_KEY: process.env.TELEMETRY_INGESTION_KEY || telemetryKey,
    ADMIN_API_KEY: process.env.ADMIN_API_KEY || adminApiKey,
    JALNETRA_TEST_RATE_LIMIT_BYPASS: "true",
    TEST_OPERATOR_CALLSIGN: process.env.TEST_OPERATOR_CALLSIGN || operatorCallSign,
    TEST_OPERATOR_PASSCODE: process.env.TEST_OPERATOR_PASSCODE || operatorPasscode,
    TEST_OPERATOR_CLEARANCE: process.env.TEST_OPERATOR_CLEARANCE || "lvl3",
  };
}

async function waitForServer(baseUrl, timeoutMs = 30_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/v1/auth/session`);
      if (res.ok) return;
    } catch {
      // keep polling until server listens
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for Next.js server at ${baseUrl}`);
}

function runSuite(suitePath, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [suitePath], {
      cwd: ROOT,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      const text = d.toString();
      stdout += text;
      process.stdout.write(text);
    });
    child.stderr.on("data", (d) => {
      const text = d.toString();
      stderr += text;
      process.stderr.write(text);
    });

    child.on("close", (code) => {
      const combined = `${stdout}\n${stderr}`;
      const matchNum = (label) => {
        const matches = [...combined.matchAll(new RegExp(`^ℹ ${label} (\\d+)`, "gm"))];
        return matches.length > 0 ? Number(matches[matches.length - 1][1]) : 0;
      };
      resolve({
        suite: suitePath,
        exitCode: code ?? 1,
        tests: matchNum("tests"),
        pass: matchNum("pass"),
        fail: matchNum("fail"),
        skipped: matchNum("skipped"),
      });
    });
  });
}

async function main() {
  verifyAllTestFilesRegistered();

  const port = process.env.TEST_PORT || "3000";
  const externalBase = process.env.TEST_BASE_URL || process.env.TEST_APP_URL;
  const baseUrl = externalBase || `http://localhost:${port}`;
  const env = {
    ...buildEphemeralEnv(),
    TEST_BASE_URL: baseUrl,
    TEST_APP_URL: baseUrl,
  };

  let serverProc = null;
  if (!externalBase) {
    const nextBin = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");
    serverProc = spawn(process.execPath, [nextBin, "start", "-p", port], {
      cwd: ROOT,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    serverProc.stderr.on("data", (d) => process.stderr.write(d));
    await waitForServer(baseUrl);
  }

  const results = [];
  try {
    for (const suite of SUITES) {
      console.log(`\n=== SUITE: ${suite} ===`);
      const res = await runSuite(suite, env);
      results.push(res);
    }
  } finally {
    if (serverProc && !serverProc.killed) {
      serverProc.kill("SIGTERM");
    }
  }

  let totalTests = 0;
  let totalPass = 0;
  let totalFail = 0;
  let totalSkip = 0;
  let anyNonZero = false;

  console.log("\n=== JALNETRA UNIFIED TEST SUMMARY ===");
  for (const r of results) {
    totalTests += r.tests;
    totalPass += r.pass;
    totalFail += r.fail;
    totalSkip += r.skipped;
    if (r.exitCode !== 0 || r.fail > 0) anyNonZero = true;
    console.log(
      `${r.exitCode === 0 ? "PASS" : "FAIL"} | ${r.suite} | tests=${r.tests} pass=${r.pass} fail=${r.fail} skipped=${r.skipped}`
    );
  }
  console.log(
    `TOTAL: suites=${results.length}, tests=${totalTests}, pass=${totalPass}, fail=${totalFail}, skipped=${totalSkip}`
  );
  if (totalSkip > 0) {
    console.log(
      `NOTE: ${totalSkip} test(s) were skipped because live PostgreSQL/PostGIS is offline in this environment (F-02 open gate).`
    );
  }

  if (anyNonZero) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Unified test runner failed:", err);
  process.exit(1);
});

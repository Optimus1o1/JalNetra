#!/usr/bin/env node
/**
 * JALNETRA Production Launch Smoke Verification Script
 *
 * Performs safe, non-destructive verification checks against an authorized target URL:
 *   1. Strict health & configuration readiness probe (GET /api/v1/health?strict=true)
 *   2. Production security headers & CSP localhost exclusion
 *   3. Public registration kill-switch enforcement (optional / default enabled check)
 *   4. Unauthenticated access denial (401) across protected tenant and legacy routes
 *   5. Pre-parse nesting depth guard & distributed rate-limit backend header checks
 *   6. Optional authenticated operator session & revocation round-trip via env credentials
 *
 * Usage:
 *   node scripts/production-smoke-check.mjs --url https://your-app-origin
 *   node scripts/production-smoke-check.mjs --url http://127.0.0.1:3140 --allow-local-http
 */

import assert from "node:assert/strict";

function parseArgs(argv) {
  const opts = {
    url: process.env.SMOKE_BASE_URL?.trim() || "",
    expectRegistrationDisabled: true,
    expectStrictSsl: true,
    allowLocalHttp: false,
  };

  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--url" && argv[i + 1]) {
      opts.url = argv[++i].trim();
    } else if (arg === "--expect-registration-disabled" && argv[i + 1]) {
      opts.expectRegistrationDisabled = argv[++i].trim().toLowerCase() !== "false";
    } else if (arg === "--expect-strict-ssl" && argv[i + 1]) {
      opts.expectStrictSsl = argv[++i].trim().toLowerCase() !== "false";
    } else if (arg === "--allow-local-http") {
      opts.allowLocalHttp = true;
    }
  }
  return opts;
}

function extractCookie(res, name = "jalnetra_session") {
  const setCookie = res.headers.get("set-cookie") || "";
  const match = setCookie.match(new RegExp(`${name}=([^;]+)`));
  return match ? `${name}=${match[1]}` : "";
}

async function main() {
  const opts = parseArgs(process.argv);
  if (!opts.url) {
    console.error("Missing required --url <origin> (or SMOKE_BASE_URL env variable).");
    process.exit(2);
  }

  const targetUrl = opts.url.replace(/\/+$/, "");
  const parsedOrigin = new URL(targetUrl);
  const isLoopback =
    parsedOrigin.hostname === "127.0.0.1" || parsedOrigin.hostname === "localhost";
  if (parsedOrigin.protocol !== "https:" && !(opts.allowLocalHttp && isLoopback)) {
    console.error(
      `Refusing non-HTTPS smoke target '${targetUrl}'. Pass --allow-local-http strictly for local loopback staging.`
    );
    process.exit(2);
  }

  console.log(`[SMOKE] Target: ${targetUrl}`);

  // 1. Strict health & configuration readiness
  const healthPath = opts.expectStrictSsl ? "/api/v1/health?strict=true" : "/api/v1/health";
  const healthRes = await fetch(`${targetUrl}${healthPath}`);
  assert.equal(healthRes.status, 200, `Expected HTTP 200 from ${healthPath}, got ${healthRes.status}`);
  const health = await healthRes.json();
  if (opts.expectStrictSsl) {
    assert.equal(health.ready, true, "health.ready must be true");
  }
  assert.equal(health.database?.connected, true, "health.database.connected must be true");
  assert.equal(health.operationalMode, "DATABASE_MODE", "operationalMode must be DATABASE_MODE");
  assert.equal(health.rateLimit?.tableReady, true, "health.rateLimit.tableReady must be true");
  assert.equal(health.readiness?.sessionSecretConfigured, true, "sessionSecretConfigured must be true");
  assert.equal(health.readiness?.rateLimitKeyConfigured, true, "rateLimitKeyConfigured must be true");
  assert.equal(health.readiness?.auditHashKeyConfigured, true, "auditHashKeyConfigured must be true");
  if (opts.expectStrictSsl) {
    assert.equal(health.readiness?.dbSslStrictVerification, true, "dbSslStrictVerification must be true");
  } else {
    assert.equal(health.readiness?.dbSslStrictVerification, false, "dbSslStrictVerification expected false for non-prod demo override");
  }
  if (opts.expectRegistrationDisabled) {
    assert.equal(health.readiness?.publicRegistrationEnabled, false, "publicRegistrationEnabled must remain false");
  }
  console.log("[SMOKE] PASS 1/5: Strict health & security readiness flags verified.");

  // 2. Security headers & CSP production hygiene
  assert.equal(healthRes.headers.get("x-frame-options"), "DENY");
  assert.equal(healthRes.headers.get("x-content-type-options"), "nosniff");
  assert.ok(healthRes.headers.get("strict-transport-security"), "HSTS header required");
  const csp = healthRes.headers.get("content-security-policy") || "";
  assert.equal(csp.includes("http://localhost"), false, "Production CSP must not allow http://localhost");
  assert.equal(csp.includes("ws://localhost"), false, "Production CSP must not allow ws://localhost");
  assert.equal(csp.includes("wss://localhost"), false, "Production CSP must not allow wss://localhost");
  assert.equal(healthRes.headers.get("x-ratelimit-backend"), "postgres", "Expected Postgres rate limiter header");
  console.log("[SMOKE] PASS 2/5: Security headers, CSP & distributed rate-limit headers verified.");

  // 3. Registration kill-switch check (non-mutating when disabled)
  if (opts.expectRegistrationDisabled) {
    const regRes = await fetch(`${targetUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "smoke-check@example.invalid",
        fullName: "Smoke Probe",
        password: "NotUsedPassword!123",
      }),
    });
    assert.equal(regRes.status, 403, "Disabled registration must fail closed with HTTP 403");
    const regJson = await regRes.json();
    assert.equal(regJson.code, "REGISTRATION_DISABLED");
    console.log("[SMOKE] PASS 3/5: Public registration kill-switch (403 REGISTRATION_DISABLED) verified.");
  } else {
    console.log("[SMOKE] PASS 3/5: Registration kill-switch check skipped (--expect-registration-disabled false).");
  }

  // 4. Unauthenticated fail-closed boundary & depth guard
  const unauthChecks = [
    { path: "/api/v1/buildings", method: "GET" },
    { path: "/api/v1/organizations", method: "GET" },
    { path: "/api/v1/alerts", method: "POST", body: { alertId: "JAL-CRIT-W66" } },
    { path: "/api/v1/models/custom", method: "POST", body: { action: "infer" } },
  ];
  for (const check of unauthChecks) {
    const res = await fetch(`${targetUrl}${check.path}`, {
      method: check.method,
      headers: check.body ? { "Content-Type": "application/json" } : undefined,
      body: check.body ? JSON.stringify(check.body) : undefined,
    });
    assert.equal(res.status, 401, `${check.method} ${check.path} unauthenticated must return 401`);
  }

  let deepPayload = '{"x":1}';
  for (let d = 0; d < 20; d += 1) deepPayload = `{"a":${deepPayload}}`;
  const deepRes = await fetch(`${targetUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: deepPayload,
  });
  assert.equal(deepRes.status, 400, "Deeply nested JSON must fail with HTTP 400");
  const deepJson = await deepRes.json();
  assert.equal(deepJson.code, "PAYLOAD_DEPTH_EXCEEDED");
  console.log("[SMOKE] PASS 4/5: Unauthenticated 401 gates and JSON nesting-depth cap verified.");

  // 5. Optional authenticated operator login + session + revocation check
  const opCallSign = process.env.SMOKE_OPERATOR_CALLSIGN?.trim();
  const opPasscode = process.env.SMOKE_OPERATOR_PASSCODE?.trim();
  const opClearance = process.env.SMOKE_OPERATOR_CLEARANCE?.trim() || "lvl2";

  if (opCallSign && opPasscode) {
    const loginRes = await fetch(`${targetUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ callSign: opCallSign, passcode: opPasscode, clearance: opClearance }),
    });
    assert.equal(loginRes.status, 200, "Authenticated operator smoke login failed");
    const cookie = extractCookie(loginRes);
    assert.ok(cookie, "Expected jalnetra_session cookie on login");

    const sessRes = await fetch(`${targetUrl}/api/v1/auth/session`, {
      headers: { Cookie: cookie },
    });
    assert.equal(sessRes.status, 200);
    const sessJson = await sessRes.json();
    assert.equal(sessJson.authenticated, true);

    const logoutRes = await fetch(`${targetUrl}/api/v1/auth/logout`, {
      method: "POST",
      headers: { Cookie: cookie },
    });
    assert.equal(logoutRes.status, 200);

    const postLogoutRes = await fetch(`${targetUrl}/api/v1/auth/session`, {
      headers: { Cookie: cookie },
    });
    assert.equal(postLogoutRes.status, 200);
    const postLogoutJson = await postLogoutRes.json();
    assert.equal(postLogoutJson.authenticated, false, "Logged-out session must no longer authenticate");
    console.log("[SMOKE] PASS 5/5: Operator login, active session & logout revocation verified.");
  } else {
    console.log("[SMOKE] PASS 5/5: Auth session/revocation round-trip skipped (set SMOKE_OPERATOR_CALLSIGN & SMOKE_OPERATOR_PASSCODE to enable).");
  }

  console.log("PRODUCTION_SMOKE_CHECK_RESULT=PASS");
}

main().catch((err) => {
  console.error("[SMOKE] FAILED:", err);
  process.exit(1);
});

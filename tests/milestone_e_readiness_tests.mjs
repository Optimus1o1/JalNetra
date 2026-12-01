import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn, execSync } from "node:child_process";
import pg from "pg";

const PROJECT_ROOT = process.cwd();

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

async function waitForServer(url, timeoutMs = 45_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/v1/health`);
      if (res.status === 200 || res.status === 503) return;
    } catch {
      // keep waiting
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
    // ignore
  }
}

function extractCookieValue(res, name) {
  const setCookie = res.headers.get("set-cookie") || "";
  const match = setCookie.match(new RegExp(`${name}=([^;]+)`));
  return match ? `${name}=${match[1]}` : "";
}

describe("JALNETRA Milestone E — Production Readiness Controls & Release Verification", () => {
  const runTag = `MEDEMO${Date.now()}`;
  const sessionSecret = crypto.randomBytes(32).toString("hex");
  const emailSecret = crypto.randomBytes(24).toString("hex");
  const capturedEmails = [];
  let webhookServer = null;
  let webhookUrl = "";
  let databaseUrl = null;
  let pool = null;

  const createdUserEmails = [];
  const createdOrgIds = [];

  before(async () => {
    databaseUrl = resolveDatabaseUrl();
    if (databaseUrl) {
      const isLocal = databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1");
      pool = new pg.Pool({
        connectionString: databaseUrl,
        ssl: isLocal ? false : { rejectUnauthorized: false },
      });
    }

    webhookServer = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        const sig = req.headers["x-jalnetra-email-sig"];
        const expected = crypto.createHmac("sha256", emailSecret).update(raw).digest("hex");
        if (sig !== expected) {
          res.statusCode = 401;
          res.end();
          return;
        }
        capturedEmails.push(JSON.parse(raw));
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ id: `me-${capturedEmails.length}` }));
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
    if (webhookServer) {
      await new Promise((resolve) => webhookServer.close(resolve));
    }
    if (pool) {
      try {
        if (createdOrgIds.length > 0) {
          const bRes = await pool.query(
            `SELECT id FROM buildings WHERE organization_id = ANY($1::uuid[])`,
            [createdOrgIds]
          );
          const bids = bRes.rows.map((r) => r.id);
          await pool.query(
            `DELETE FROM performance_ratings WHERE organization_id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])`,
            [createdOrgIds, bids]
          );
          await pool.query(
            `DELETE FROM maintenance_work_orders WHERE organization_id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])`,
            [createdOrgIds, bids]
          );
          await pool.query(
            `DELETE FROM maintenance_schedules WHERE organization_id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])`,
            [createdOrgIds, bids]
          );
          await pool.query(
            `DELETE FROM asset_inspections WHERE organization_id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])`,
            [createdOrgIds, bids]
          );
          await pool.query(
            `DELETE FROM storage_optimization_scenarios WHERE organization_id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])`,
            [createdOrgIds, bids]
          );
          await pool.query(
            `DELETE FROM water_ledger_entries WHERE (organization_id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])) AND corrects_entry_id IS NOT NULL`,
            [createdOrgIds, bids]
          );
          await pool.query(
            `DELETE FROM water_ledger_entries WHERE organization_id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])`,
            [createdOrgIds, bids]
          );
          await pool.query(
            `DELETE FROM water_assets WHERE organization_id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])`,
            [createdOrgIds, bids]
          );
          await pool.query(
            `DELETE FROM building_assessments WHERE organization_id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])`,
            [createdOrgIds, bids]
          );
          await pool.query(
            `DELETE FROM buildings WHERE organization_id = ANY($1::uuid[])`,
            [createdOrgIds]
          );
          await pool.query(
            `DELETE FROM organization_invitations WHERE organization_id = ANY($1::uuid[])`,
            [createdOrgIds]
          );
          await pool.query(
            `DELETE FROM organization_memberships WHERE organization_id = ANY($1::uuid[])`,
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
        await pool.query(`DELETE FROM security_audit_logs WHERE details LIKE $1`, [`%${runTag}%`]);
        await pool.query(`DELETE FROM rate_limit_buckets`);
      } finally {
        await pool.end();
      }
    }
  });

  it("1. Enforces public registration kill-switch (403 REGISTRATION_DISABLED), strict /api/v1/health readiness & production CSP headers", async (t) => {
    if (!pool) {
      t.skip("PostgreSQL unavailable for Milestone E readiness check.");
      return;
    }

    const nextBin = path.join(PROJECT_ROOT, "node_modules", "next", "dist", "bin", "next");
    const port = 3121;
    const baseUrl = `http://127.0.0.1:${port}`;
    const env = {
      ...process.env,
      DATABASE_URL: databaseUrl,
      NODE_ENV: "production",
      PORT: String(port),
      JALNETRA_SESSION_SECRET: sessionSecret,
      JALNETRA_RATE_LIMIT_KEY: crypto.randomBytes(16).toString("hex"),
      JALNETRA_AUDIT_HASH_KEY: crypto.randomBytes(16).toString("hex"),
      JALNETRA_EMAIL_WEBHOOK_URL: webhookUrl,
      JALNETRA_EMAIL_WEBHOOK_SECRET: emailSecret,
      JALNETRA_PUBLIC_REGISTRATION_ENABLED: "false",
      JALNETRA_OPERATOR_CREDENTIALS_JSON: "[]",
    };

    const proc = spawn(process.execPath, [nextBin, "start", "-p", String(port), "-H", "127.0.0.1"], {
      cwd: PROJECT_ROOT,
      env,
      stdio: "pipe",
    });

    try {
      await waitForServer(baseUrl);

      // A. Health probe returns non-secret readiness booleans and Postgres/PostGIS status
      const healthRes = await fetch(`${baseUrl}/api/v1/health?strict=true`);
      assert.equal(healthRes.status, 200);
      const healthBody = await healthRes.json();
      assert.equal(healthBody.status, "ok");
      assert.equal(healthBody.ready, true);
      assert.equal(healthBody.database.connected, true);
      assert.equal(healthBody.rateLimit.tableReady, true);
      assert.equal(healthBody.readiness.sessionSecretConfigured, true);
      assert.equal(healthBody.readiness.rateLimitKeyConfigured, true);
      assert.equal(healthBody.readiness.auditHashKeyConfigured, true);
      assert.equal(typeof healthBody.readiness.dbSslStrictVerification, "boolean");
      assert.equal(healthBody.readiness.emailProviderConfigured, true);
      assert.equal(healthBody.readiness.publicRegistrationEnabled, false);
      const rawHealthText = JSON.stringify(healthBody);
      assert.equal(rawHealthText.includes(sessionSecret), false);
      assert.equal(rawHealthText.includes(databaseUrl), false);

      // B. Production CSP headers exclude localhost development sockets
      const csp = healthRes.headers.get("content-security-policy") || "";
      assert.equal(csp.includes("http://localhost"), false);
      assert.equal(csp.includes("ws://localhost"), false);
      assert.equal(healthRes.headers.get("x-frame-options"), "DENY");
      assert.equal(healthRes.headers.get("x-content-type-options"), "nosniff");
      assert.ok(healthRes.headers.get("strict-transport-security"));

      // C. Public registration rejected fail-closed with 403 REGISTRATION_DISABLED
      const blockedRegRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: `blocked-${runTag.toLowerCase()}@jalnetra.test`,
          fullName: "DEMO Blocked User",
          password: "StrongPassword!123",
        }),
      });
      assert.equal(blockedRegRes.status, 403);
      const blockedJson = await blockedRegRes.json();
      assert.equal(blockedJson.code, "REGISTRATION_DISABLED");
    } finally {
      stopChildServer(proc);
    }
  });

  it("2. Executes end-to-end production-like release journey across server restart and retrieves rating history", async (t) => {
    if (!pool) {
      t.skip("PostgreSQL unavailable for Milestone E release E2E test.");
      return;
    }

    const nextBin = path.join(PROJECT_ROOT, "node_modules", "next", "dist", "bin", "next");
    const port = 3122;
    const baseUrl = `http://127.0.0.1:${port}`;
    const env = {
      ...process.env,
      DATABASE_URL: databaseUrl,
      NODE_ENV: "production",
      PORT: String(port),
      JALNETRA_SESSION_SECRET: sessionSecret,
      JALNETRA_RATE_LIMIT_KEY: crypto.randomBytes(16).toString("hex"),
      JALNETRA_AUDIT_HASH_KEY: crypto.randomBytes(16).toString("hex"),
      JALNETRA_EMAIL_WEBHOOK_URL: webhookUrl,
      JALNETRA_EMAIL_WEBHOOK_SECRET: emailSecret,
      JALNETRA_PUBLIC_REGISTRATION_ENABLED: "true",
      JALNETRA_OPERATOR_CREDENTIALS_JSON: "[]",
    };

    const email = `demo-rel-${runTag.toLowerCase()}@jalnetra.test`;
    const password = "ReleaseVerify!2026";
    createdUserEmails.push(email);

    let proc = spawn(process.execPath, [nextBin, "start", "-p", String(port), "-H", "127.0.0.1"], {
      cwd: PROJECT_ROOT,
      env,
      stdio: "pipe",
    });

    try {
      await waitForServer(baseUrl);

      // 1. Register -> Verify -> Login
      const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, fullName: `${runTag} DEMO Coordinator`, password }),
      });
      assert.equal(regRes.status, 202);
      const mail = capturedEmails.find((m) => m.to === email && m.purpose === "EMAIL_VERIFY");
      assert.ok(mail);
      const verifyTok = new URL(mail.actionUrl).searchParams.get("token");
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/auth/verify-email`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: verifyTok }),
          })
        ).status,
        200
      );

      const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "customer", email, password }),
      });
      assert.equal(loginRes.status, 200);
      const cookie = extractCookieValue(loginRes, "jalnetra_session");
      const sess = await (
        await fetch(`${baseUrl}/api/v1/auth/session`, { headers: { Cookie: cookie } })
      ).json();

      // 2. Society + Building + Assessment + Shared Asset
      const orgRes = await fetch(`${baseUrl}/api/v1/organizations`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          name: `${runTag} DEMO Release Society`,
          orgType: "HOUSING_SOCIETY",
          address: "DEMO Plot 42, Kolkata",
          city: "Kolkata",
          state: "West Bengal",
          postalCode: "700091",
          primaryAdminActor: sess.session.callSign,
        }),
      });
      assert.equal(orgRes.status, 201);
      const orgId = (await orgRes.json()).organization.id;
      createdOrgIds.push(orgId);

      const bRes = await fetch(`${baseUrl}/api/v1/organizations/${orgId}/buildings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          name: `${runTag} DEMO Tower`,
          category: "RESIDENTIAL_HIGH_RISE",
          locationAddress: "DEMO Block 1",
          roofAreaSqM: 1600,
          roofMaterial: "RCC_CONCRETE",
          runoffCoefficient: 0.85,
          collectionEfficiency: 0.9,
          hasExistingRwh: true,
          existingStorageCapacityL: 60000,
          dailyNonPotableDemandL: 12000,
        }),
      });
      assert.equal(bRes.status, 201);
      const buildingId = (await bRes.json()).building.id;

      const assessRes = await fetch(`${baseUrl}/api/v1/buildings/${buildingId}/assessments`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ rainfallEventMm: 65, persist: true }),
      });
      assert.equal(assessRes.status, 201);

      const assetRes = await fetch(`${baseUrl}/api/v1/organizations/${orgId}/assets`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          organizationId: orgId,
          buildingId: null,
          ownershipScope: "ORGANIZATION_SHARED",
          name: `${runTag} DEMO Shared Sump`,
          assetType: "STORAGE_TANK",
          capacityL: 140000,
          currentLevelL: 45000,
          status: "OPERATIONAL",
        }),
      });
      assert.equal(assetRes.status, 201);
      const assetId = (await assetRes.json()).asset.id;

      // 3. Water Ledger (MEASURED capture, consumption, reuse) + Storage Scenario
      const todayIso = new Date().toISOString();
      const postLedger = async (payload) => {
        const r = await fetch(`${baseUrl}/api/v1/water-ledger`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookie },
          body: JSON.stringify({
            organizationId: orgId,
            buildingId,
            volumeUnit: "KL",
            costInr: 0,
            paymentStatus: "NOT_APPLICABLE",
            measurementMethod: "FLOW_METER",
            provenanceClass: "MEASURED",
            entryDate: todayIso,
            ...payload,
          }),
        });
        assert.equal(r.status, 201);
      };

      await postLedger({
        category: "RAINWATER_CAPTURE",
        transactionType: "INFLOW",
        usageCategory: "UNSPECIFIED",
        volume: 55,
        sourceLabel: `${runTag} DEMO Rain Meter`,
        idempotencyKey: `${runTag}-cap`,
      });
      await postLedger({
        category: "MUNICIPAL",
        transactionType: "CONSUMPTION",
        usageCategory: "FLUSHING",
        volume: 40,
        sourceLabel: `${runTag} DEMO Demand Meter`,
        idempotencyKey: `${runTag}-cons`,
      });
      await postLedger({
        category: "RAINWATER_REUSE",
        transactionType: "REUSE",
        usageCategory: "FLUSHING",
        volume: 24,
        sourceLabel: `${runTag} DEMO Reuse Meter`,
        idempotencyKey: `${runTag}-reuse`,
      });

      const scenRes = await fetch(`${baseUrl}/api/v1/organizations/${orgId}/storage-scenarios`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ rainfallMm: 100, persist: true }),
      });
      assert.equal(scenRes.status, 201);

      // 4. Maintenance Inspection + Schedule
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/assets/${assetId}/inspections`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: cookie },
            body: JSON.stringify({
              inspectionDate: todayIso,
              inspectionCategory: "ROUTINE",
              observedCondition: "GOOD",
              operationalStatus: "OPERATIONAL",
              severity: "LOW",
              provenanceClass: "USER_PROVIDED",
            }),
          })
        ).status,
        201
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/assets/${assetId}/maintenance-schedules`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: cookie },
            body: JSON.stringify({
              title: `${runTag} DEMO Quarterly Sump Flush`,
              recurrenceKind: "QUARTERLY",
              nextDueDate: new Date(Date.now() + 20 * 86400000).toISOString(),
              active: true,
            }),
          })
        ).status,
        201
      );

      // 5. Complete 5-Dimension RATED Snapshot
      const periodStart = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10) + "T00:00:00.000Z";
      const periodEnd = new Date().toISOString().slice(0, 10) + "T23:59:59.000Z";
      const evalRes = await fetch(`${baseUrl}/api/v1/organizations/${orgId}/performance-rating/evaluate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          reportingPeriodStart: periodStart,
          reportingPeriodEnd: periodEnd,
          periodRainfallMm: 120,
          periodRainfallProvenance: "MEASURED",
          periodRainfallSource: "DEMO Calibration Gauge",
          persist: true,
        }),
      });
      assert.equal(evalRes.status, 201);
      const evalJson = await evalRes.json();
      assert.equal(evalJson.rating.ratingStatus, "RATED");
      assert.ok(evalJson.snapshot?.id);

      // 6. Restart Next.js server & verify persisted Rating History + Health across restart
      stopChildServer(proc);
      proc = spawn(process.execPath, [nextBin, "start", "-p", String(port), "-H", "127.0.0.1"], {
        cwd: PROJECT_ROOT,
        env,
        stdio: "pipe",
      });
      await waitForServer(baseUrl);

      const histRes = await fetch(`${baseUrl}/api/v1/organizations/${orgId}/performance-rating`, {
        headers: { Cookie: cookie },
      });
      assert.equal(histRes.status, 200);
      const histJson = await histRes.json();
      assert.equal(histJson.ratingState, "PERSISTED_SNAPSHOT");
      assert.equal(histJson.latestSnapshot.resultSnapshot.ratingStatus, "RATED");
      assert.ok(histJson.history.length >= 1);
    } finally {
      stopChildServer(proc);
    }
  });
});

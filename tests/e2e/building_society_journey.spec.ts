import { test, expect } from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, execSync, type ChildProcess } from "node:child_process";
import pg from "pg";

const ROOT = process.cwd();
const PORT = 3097;
const BASE_URL = `http://127.0.0.1:${PORT}`;

function resolveStagingDatabaseUrl(): string {
  if (process.env.DATABASE_URL?.trim()) {
    return process.env.DATABASE_URL.trim();
  }
  const urlFile = path.join(ROOT, "scratch", ".staging_db_url");
  if (fs.existsSync(urlFile)) {
    const raw = fs.readFileSync(urlFile, "utf8").trim();
    if (raw) return raw;
  }
  throw new Error(
    "No staging DATABASE_URL found. Start isolated staging DB with scripts/staging-db.ps1 -Action all before running Playwright E2E."
  );
}

function hashScrypt(passcode: string): string {
  const saltHex = crypto.randomBytes(16).toString("hex");
  const hashHex = crypto.scryptSync(passcode, saltHex, 64).toString("hex");
  return `scrypt$${saltHex}$${hashHex}`;
}

async function waitForServer(url: string, timeoutMs = 45_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${url}/login`);
      if (res.status === 200) return;
    } catch {
      // Wait for Next.js listener
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for Next.js server at ${url}`);
}

function stopChildServer(proc: ChildProcess | null): void {
  if (!proc || proc.pid == null) return;
  try {
    if (process.platform === "win32") {
      execSync(`taskkill /PID ${proc.pid} /T /F`, { stdio: "ignore" });
    } else {
      proc.kill("SIGTERM");
    }
  } catch {
    // Process may have already exited
  }
}

function startAppServer(env: Record<string, string>, port: number = PORT): ChildProcess {
  const nextBin = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");
  return spawn(process.execPath, [nextBin, "start", "-p", String(port), "-H", "127.0.0.1"], {
    cwd: ROOT,
    env: {
      ...process.env,
      ...env,
      PORT: String(port),
      NODE_ENV: "production",
    },
    stdio: "pipe",
  });
}

async function cleanupTestEntities(
  databaseUrl: string,
  orgIds: string[],
  buildingIds: string[],
  customerEmails: string[] = [],
  runTag?: string
): Promise<void> {
  if (
    orgIds.length === 0 &&
    buildingIds.length === 0 &&
    customerEmails.length === 0 &&
    !runTag
  ) {
    return;
  }
  const isLocal = databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1");
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    ssl: isLocal ? false : { rejectUnauthorized: false },
  });
  try {
    const res =
      orgIds.length > 0 || buildingIds.length > 0
        ? await pool.query<{ id: string }>(
            `SELECT id FROM buildings WHERE organization_id = ANY($1::uuid[]) OR id = ANY($2::uuid[])`,
            [orgIds, buildingIds]
          )
        : { rows: [] };
    const allBuildingIds = Array.from(new Set([...buildingIds, ...res.rows.map((r) => r.id)]));

    if (orgIds.length > 0 || allBuildingIds.length > 0) {
      await pool.query(
        `DELETE FROM performance_ratings WHERE organization_id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])`,
        [orgIds, allBuildingIds]
      );
      await pool.query(
        `DELETE FROM maintenance_work_orders WHERE organization_id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])`,
        [orgIds, allBuildingIds]
      );
      await pool.query(
        `DELETE FROM maintenance_schedules WHERE organization_id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])`,
        [orgIds, allBuildingIds]
      );
      await pool.query(
        `DELETE FROM asset_inspections WHERE organization_id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])`,
        [orgIds, allBuildingIds]
      );
      await pool.query(
        `DELETE FROM maintenance_tasks WHERE organization_id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])`,
        [orgIds, allBuildingIds]
      );
      await pool.query(
        `DELETE FROM storage_optimization_scenarios WHERE organization_id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])`,
        [orgIds, allBuildingIds]
      );
      await pool.query(
        `DELETE FROM water_ledger_entries WHERE (organization_id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])) AND corrects_entry_id IS NOT NULL`,
        [orgIds, allBuildingIds]
      );
      await pool.query(
        `DELETE FROM water_ledger_entries WHERE organization_id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])`,
        [orgIds, allBuildingIds]
      );
      await pool.query(
        `DELETE FROM water_assets WHERE organization_id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])`,
        [orgIds, allBuildingIds]
      );
      await pool.query(
        `DELETE FROM building_assessments WHERE organization_id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])`,
        [orgIds, allBuildingIds]
      );
      await pool.query(
        `DELETE FROM buildings WHERE organization_id = ANY($1::uuid[]) OR id = ANY($2::uuid[])`,
        [orgIds, allBuildingIds]
      );
      await pool.query(
        `DELETE FROM organization_invitations WHERE organization_id = ANY($1::uuid[])`,
        [orgIds]
      );
      await pool.query(
        `DELETE FROM organization_memberships WHERE organization_id = ANY($1::uuid[])`,
        [orgIds]
      );
      await pool.query(`DELETE FROM organizations WHERE id = ANY($1::uuid[])`, [orgIds]);
    }

    if (customerEmails.length > 0) {
      const uRes = await pool.query<{ id: string }>(
        `SELECT id FROM customer_users WHERE email = ANY($1::text[])`,
        [customerEmails.map((e) => e.toLowerCase())]
      );
      const uids = uRes.rows.map((r) => r.id);
      if (uids.length > 0) {
        await pool.query(`DELETE FROM account_recovery_tokens WHERE user_id = ANY($1::uuid[])`, [uids]);
        await pool.query(`DELETE FROM user_sessions WHERE user_id = ANY($1::uuid[])`, [uids]);
        await pool.query(`DELETE FROM security_audit_logs WHERE user_id = ANY($1::uuid[])`, [uids]);
        await pool.query(`DELETE FROM customer_users WHERE id = ANY($1::uuid[])`, [uids]);
      }
    }

    if (runTag) {
      await pool.query(`DELETE FROM security_audit_logs WHERE details LIKE $1`, [`%${runTag}%`]);
    }
    await pool.query(`DELETE FROM rate_limit_buckets`);
  } finally {
    await pool.end();
  }
}

test.describe("JALNETRA Building & Society Real-Browser E2E Journey (Journeys A-I)", () => {
  test("Completes Auth, Society, Assessment, Water Ledger, Optimization, Maintenance, Rating, Tenant Isolation & Restart Persistence", async ({
    browser,
    request,
  }) => {
    test.setTimeout(180_000);
    const databaseUrl = resolveStagingDatabaseUrl();
    const runTag = `E2E${Date.now()}`;
    const orgAName = `${runTag} Green Society`;
    const standaloneName = `${runTag} Standalone Annex`;

    const sessionSecret = crypto.randomBytes(32).toString("hex");
    const actorA = `E2E-TENANT-A-${runTag}`;
    const passA = crypto.randomBytes(16).toString("base64url");
    const actorB = `E2E-TENANT-B-${runTag}`;
    const passB = crypto.randomBytes(16).toString("base64url");

    const serverEnv: Record<string, string> = {
      DATABASE_URL: databaseUrl,
      JALNETRA_SESSION_SECRET: sessionSecret,
      JALNETRA_RATE_LIMIT_KEY: crypto.randomBytes(24).toString("hex"),
      JALNETRA_AUDIT_HASH_KEY: crypto.randomBytes(24).toString("hex"),
      JALNETRA_TEST_RATE_LIMIT_BYPASS: "true",
      JALNETRA_OPERATOR_CREDENTIALS_JSON: JSON.stringify([
        {
          callSign: actorA,
          passcodeHash: hashScrypt(passA),
          clearance: "lvl3",
          department: "Playwright E2E Tenant A",
        },
        {
          callSign: actorB,
          passcodeHash: hashScrypt(passB),
          clearance: "lvl3",
          department: "Playwright E2E Tenant B",
        },
      ]),
    };

    const createdOrgIds: string[] = [];
    const createdBuildingIds: string[] = [];
    let serverProc: ChildProcess | null = null;

    try {
      serverProc = startAppServer(serverEnv);
      await waitForServer(BASE_URL);

      // -------------------------------------------------------------------
      // Journey A: Authentication & Session Gate
      // -------------------------------------------------------------------
      const unauthBuildings = await request.get(`${BASE_URL}/api/v1/buildings`);
      expect(unauthBuildings.status()).toBe(401);
      const unauthOrgs = await request.get(`${BASE_URL}/api/v1/organizations`);
      expect(unauthOrgs.status()).toBe(401);

      const contextA = await browser.newContext();
      const pageA = await contextA.newPage();

      await pageA.goto(`${BASE_URL}/login`);
      await pageA.getByRole("button", { name: /LVL 3 COMMAND/i }).click();
      await pageA.locator('form input[type="text"]').first().fill(actorA);
      await pageA.locator('form input[type="password"]').first().fill(passA);
      await pageA.getByRole("button", { name: /AUTHENTICATE & ACCESS MISSION TERMINAL/i }).click();

      await pageA.waitForURL(`${BASE_URL}/`, { timeout: 20_000 });
      await pageA.getByRole("button", { name: "Buildings" }).first().click();
      await expect(pageA.getByRole("button", { name: "Society Dashboard", exact: true })).toBeVisible();

      // -------------------------------------------------------------------
      // Journey B: Society / Organization & Multi-Building Deduplication
      // -------------------------------------------------------------------
      await pageA.getByRole("button", { name: "Society Dashboard", exact: true }).click();
      await pageA.getByPlaceholder("e.g. Green Residency").fill(orgAName);
      await pageA.getByPlaceholder("e.g. Plot 14, EM Bypass Corridor").fill("Plot 14, EM Bypass E2E");
      await pageA.getByPlaceholder("e.g. Kolkata").fill("Kolkata");
      await pageA.getByPlaceholder("West Bengal").fill("West Bengal");
      await pageA.getByPlaceholder("700091").fill("700091");
      await pageA.getByRole("button", { name: /Create Organization & Assign OWNER_ADMIN/i }).click();

      await expect(pageA.getByRole("heading", { name: orgAName })).toBeVisible();

      const orgListJson = (await pageA.evaluate(async () => {
        const r = await fetch("/api/v1/organizations");
        return r.json();
      })) as { organizations: Array<{ id: string; name: string }> };
      const orgA = orgListJson.organizations.find((o) => o.name === orgAName);
      expect(orgA).toBeTruthy();
      const orgAId = orgA!.id;
      createdOrgIds.push(orgAId);

      // Add Building 1: Tower Alpha (100,000 L tank)
      await pageA.getByRole("button", { name: /Add Building to Society/i }).click();
      await pageA.getByPlaceholder("Building Name (e.g. Tower B)").fill(`${runTag} Tower Alpha`);
      await pageA.getByPlaceholder("Block / Address").fill("Block A");
      await pageA.getByPlaceholder("Roof Area (m²)").fill("1850");
      await pageA.getByPlaceholder("Tank Cap (L)").fill("100000");
      await pageA.getByPlaceholder("Demand (L/d)").fill("18500");
      await pageA.getByRole("button", { name: "Save", exact: true }).click();
      await expect(pageA.getByText(`${runTag} Tower Alpha`).first()).toBeVisible();

      // Add Building 2: Tower Beta (60,000 L tank)
      await pageA.getByRole("button", { name: /Add Building to Society/i }).click();
      await pageA.getByPlaceholder("Building Name (e.g. Tower B)").fill(`${runTag} Tower Beta`);
      await pageA.getByPlaceholder("Block / Address").fill("Block B");
      await pageA.getByPlaceholder("Roof Area (m²)").fill("1200");
      await pageA.getByPlaceholder("Tank Cap (L)").fill("60000");
      await pageA.getByPlaceholder("Demand (L/d)").fill("12000");
      await pageA.getByRole("button", { name: "Save", exact: true }).click();
      await expect(pageA.getByText(`${runTag} Tower Beta`).first()).toBeVisible();

      // Register 1 Shared Asset (150,000 L sump)
      await pageA.getByRole("button", { name: /Add Shared Asset/i }).click();
      await pageA.getByPlaceholder("Asset Name (e.g. Common Sump 100 kL)").fill(`${runTag} Common Sump`);
      await pageA.getByPlaceholder("Capacity (L, optional for meters)").fill("150000");
      await pageA.getByPlaceholder("Current Level (L, optional)").fill("45000");
      await pageA.getByRole("button", { name: /Save Shared Asset/i }).click();

      // Deduplicated Total Unique Society Storage = 100,000 + 60,000 + 150,000 = 310,000 L
      await expect(pageA.getByText("310,000 L")).toBeVisible();

      // -------------------------------------------------------------------
      // Journey C: Building Assessment & Report Export
      // -------------------------------------------------------------------
      await pageA.getByRole("button", { name: "Building Assessment", exact: true }).click();
      await pageA.getByPlaceholder("e.g. Tower A — Green Residency", { exact: true }).fill(standaloneName);
      await pageA.getByPlaceholder("e.g. EM Bypass, Kolkata Ward 108", { exact: true }).fill("Salt Lake Sector V, Kolkata");
      await pageA.getByPlaceholder("e.g. 1850", { exact: true }).fill("1500");
      await pageA.getByPlaceholder("e.g. 100000", { exact: true }).fill("80000");
      await pageA.getByPlaceholder("e.g. 18500", { exact: true }).fill("10000");
      await pageA.getByRole("button", { name: /Register & Save Assessment/i }).click();

      await expect(pageA.getByText("SAVED TO POSTGRESQL").first()).toBeVisible();
      await expect(pageA.getByText(/Potential Harvest/i).first()).toBeVisible();
      await expect(pageA.getByText(/Estimated Capture/i).first()).toBeVisible();

      const bListJson = (await pageA.evaluate(async () => {
        const r = await fetch("/api/v1/buildings");
        return r.json();
      })) as { buildings: Array<{ id: string; name: string }> };
      const standaloneBuilding = bListJson.buildings.find((b) => b.name === standaloneName);
      expect(standaloneBuilding).toBeTruthy();
      createdBuildingIds.push(standaloneBuilding!.id);

      const downloadPromise = pageA.waitForEvent("download");
      await pageA.getByRole("button", { name: /JSON Snapshot/i }).click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toMatch(/\.json$/);

      // -------------------------------------------------------------------
      // Journey D: Water Management & Tanker Tracker + Negative Correction
      // -------------------------------------------------------------------
      await pageA.getByRole("button", { name: /^Water Management/ }).click();
      await expect(pageA.getByText("Record Water Ledger Transaction")).toBeVisible();

      // Municipal entry (15 kL)
      await pageA.getByRole("button", { name: "Municipal Supply" }).click();
      await pageA.locator('form input[type="number"][step="0.001"]').first().fill("15");
      await pageA.getByRole("button", { name: /Post Ledger Entry/i }).click();
      await expect(pageA.getByText("15,000 L").first()).toBeVisible();

      // Tanker entry (12 kL, ₹1,800)
      await pageA.getByRole("button", { name: "Tanker Purchase" }).click();
      await pageA.locator('form input[type="number"][step="0.001"]').first().fill("12");
      await pageA.getByPlaceholder("e.g. 1560.00").fill("1800");
      await pageA.getByRole("button", { name: /Post Ledger Entry/i }).click();
      await expect(pageA.getByText("12,000 L").first()).toBeVisible();

      // Rainwater Reuse entry (6 kL)
      await pageA.getByRole("button", { name: "Rainwater Reuse" }).click();
      await pageA.locator('form input[type="number"][step="0.001"]').first().fill("6");
      await pageA.getByRole("button", { name: /Post Ledger Entry/i }).click();
      await expect(pageA.getByText("6,000 L").first()).toBeVisible();

      // Negative Correction on Tanker row (scope to ledger table row containing Correct button)
      const tankerRow = pageA
        .locator("tbody tr")
        .filter({ hasText: "Private Potable Water Tanker" })
        .filter({ has: pageA.getByRole("button", { name: "Correct", exact: true }) })
        .first();
      await tankerRow.getByRole("button", { name: "Correct", exact: true }).click();
      await pageA.getByLabel("Volume Delta (L)").fill("-2000");
      await pageA
        .getByPlaceholder("Reason for adjustment (min 5 chars)", { exact: true })
        .fill("E2E calibrated tanker dipstick correction");
      await pageA.getByRole("button", { name: /Append Correction/i }).click();
      await expect(pageA.getByText("-2,000 L").first()).toBeVisible();

      // -------------------------------------------------------------------
      // Journey E: Storage & Demand Optimization
      // -------------------------------------------------------------------
      await pageA.getByRole("button", { name: /^Storage & Optimization/ }).click();
      await pageA.getByRole("button", { name: /Run Optimization Scenarios/i }).click();
      await expect(pageA.getByText("Roof Catchment Area").first()).toBeVisible();
      await expect(pageA.getByText("Harvestable Potential").first()).toBeVisible();

      // -------------------------------------------------------------------
      // Journey F: Maintenance & Infrastructure Health
      // -------------------------------------------------------------------
      await pageA.getByRole("button", { name: /^Maintenance & Health/ }).click();
      await pageA.getByRole("button", { name: /New Work Order/i }).click();
      await pageA
        .getByPlaceholder("e.g. Replace filter cartridge", { exact: true })
        .fill(`${runTag} Flush First-Flush Diverter`);
      await pageA.getByRole("button", { name: "Create Work Order", exact: true }).click();

      const woRow = pageA.locator("tbody tr", {
        hasText: `${runTag} Flush First-Flush Diverter`,
      });
      await expect(woRow).toBeVisible();
      await woRow.getByRole("button", { name: "Start", exact: true }).click();
      await expect(woRow.getByText("IN_PROGRESS")).toBeVisible();
      await woRow.getByRole("button", { name: "Complete", exact: true }).click();
      await expect(woRow.getByText("COMPLETED")).toBeVisible();

      // -------------------------------------------------------------------
      // Journey G: Performance Rating (Evidence-Gated)
      // -------------------------------------------------------------------
      await pageA.getByRole("button", { name: /^Performance Rating/ }).click();
      await pageA.getByRole("button", { name: /Evaluate & Save Snapshot/i }).click();
      await expect(pageA.getByText(/Evaluated & saved immutable rating snapshot/i)).toBeVisible();
      await expect(pageA.getByText(/NOT_RATED|UNDER_REVIEW/i).first()).toBeVisible();

      // -------------------------------------------------------------------
      // Journey H: Multi-Tenant Isolation (Tenant B)
      // -------------------------------------------------------------------
      const contextB = await browser.newContext();
      const pageB = await contextB.newPage();

      await pageB.goto(`${BASE_URL}/login`);
      await pageB.getByRole("button", { name: /LVL 3 COMMAND/i }).click();
      await pageB.locator('form input[type="text"]').first().fill(actorB);
      await pageB.locator('form input[type="password"]').first().fill(passB);
      await pageB.getByRole("button", { name: /AUTHENTICATE & ACCESS MISSION TERMINAL/i }).click();

      await pageB.waitForURL(`${BASE_URL}/`, { timeout: 20_000 });
      await pageB.getByRole("button", { name: "Buildings" }).first().click();
      await pageB.getByRole("button", { name: "Society Dashboard", exact: true }).click();
      await expect(pageB.getByText(orgAName)).toHaveCount(0);

      const tenantBCrossOrgRes = await pageB.request.get(
        `${BASE_URL}/api/v1/organizations/${orgAId}/dashboard`
      );
      expect(tenantBCrossOrgRes.status()).toBe(403);
      await contextB.close();

      // -------------------------------------------------------------------
      // Journey I: Database Persistence Across Next.js Server Restart
      // -------------------------------------------------------------------
      stopChildServer(serverProc);
      serverProc = null;
      await new Promise((r) => setTimeout(r, 800));

      serverProc = startAppServer(serverEnv);
      await waitForServer(BASE_URL);

      await pageA.reload();
      await pageA.getByRole("button", { name: "Buildings" }).first().click();

      await pageA.getByRole("button", { name: "Society Dashboard", exact: true }).click();
      await expect(pageA.getByRole("heading", { name: orgAName })).toBeVisible();
      await expect(pageA.getByText("310,000 L")).toBeVisible();
      await expect(pageA.getByText(`${runTag} Tower Alpha`).first()).toBeVisible();

      await pageA.getByRole("button", { name: /^Water Management/ }).click();
      await expect(pageA.getByText("-2,000 L").first()).toBeVisible();

      await pageA.getByRole("button", { name: /^Maintenance & Health/ }).click();
      const woRowAfterRestart = pageA.locator("tbody tr", {
        hasText: `${runTag} Flush First-Flush Diverter`,
      });
      await expect(woRowAfterRestart.getByText("COMPLETED")).toBeVisible();

      await contextA.close();
    } finally {
      stopChildServer(serverProc);
      await cleanupTestEntities(databaseUrl, createdOrgIds, createdBuildingIds);
    }
  });

  test("Milestone D Customer Lifecycle, Email Verification, Recovery, Invitations, Role UX, Revocation, Rate Limit 429 & Full RATED Journey", async ({
    browser,
  }) => {
    test.setTimeout(210_000);
    const databaseUrl = resolveStagingDatabaseUrl();
    const portD = 3098;
    const baseUrlD = `http://127.0.0.1:${portD}`;
    const runTag = `E2ED${Date.now()}`;

    const ownerEmail = `owner-${runTag.toLowerCase()}@jalnetra.test`;
    const viewerEmail = `viewer-${runTag.toLowerCase()}@jalnetra.test`;
    const outsiderEmail = `outsider-${runTag.toLowerCase()}@jalnetra.test`;
    const pass1 = "MilestoneD!Strong1";
    const pass2 = "MilestoneD!Rotated2";
    const emailSecret = crypto.randomBytes(24).toString("hex");
    const capturedEmails: Array<{ to: string; purpose: string; actionUrl: string }> = [];

    const webhookServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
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
        res.end(JSON.stringify({ id: `e2e-msg-${capturedEmails.length}` }));
      });
    });

    await new Promise<void>((resolve) => {
      webhookServer.listen(0, "127.0.0.1", () => resolve());
    });
    const hookAddr = webhookServer.address() as { port: number };
    const webhookUrl = `http://127.0.0.1:${hookAddr.port}/webhook`;

    const serverEnv: Record<string, string> = {
      DATABASE_URL: databaseUrl,
      JALNETRA_SESSION_SECRET: crypto.randomBytes(32).toString("hex"),
      JALNETRA_RATE_LIMIT_KEY: crypto.randomBytes(24).toString("hex"),
      JALNETRA_AUDIT_HASH_KEY: crypto.randomBytes(24).toString("hex"),
      JALNETRA_PUBLIC_REGISTRATION_ENABLED: "true",
      JALNETRA_EMAIL_WEBHOOK_URL: webhookUrl,
      JALNETRA_EMAIL_WEBHOOK_SECRET: emailSecret,
      JALNETRA_OPERATOR_CREDENTIALS_JSON: "[]",
    };

    const createdOrgIds: string[] = [];
    let serverProc: ChildProcess | null = null;

    const latestTokenFor = (email: string, purpose: string): string => {
      const found = [...capturedEmails]
        .reverse()
        .find((m) => m.to.toLowerCase() === email.toLowerCase() && m.purpose === purpose);
      if (!found) {
        throw new Error(`Missing captured email for ${email} (${purpose})`);
      }
      return new URL(found.actionUrl).searchParams.get("token") || "";
    };

    try {
      serverProc = startAppServer(serverEnv, portD);
      await waitForServer(baseUrlD);

      const contextOwner = await browser.newContext();
      const pageOwner = await contextOwner.newPage();

      // 1. Register Owner via UI -> Verify Token via UI -> Invalid Login Rejected -> Valid Login
      await pageOwner.goto(`${baseUrlD}/login`);
      await pageOwner.getByRole("button", { name: "Register", exact: true }).click();
      await pageOwner.getByPlaceholder("Society Coordinator Name").fill("Ananya Customer");
      await pageOwner.getByPlaceholder("coordinator@society.example").fill(ownerEmail);
      await pageOwner.locator('form input[type="password"]').first().fill(pass1);
      await pageOwner.getByRole("button", { name: /REGISTER CUSTOMER ACCOUNT/i }).click();
      await expect(pageOwner.getByText(/verification instructions/i)).toBeVisible();

      const verifyOwnerToken = latestTokenFor(ownerEmail, "EMAIL_VERIFY");
      await pageOwner.getByRole("button", { name: "Verify", exact: true }).click();
      await pageOwner.getByPlaceholder("Paste verification token from email").fill(verifyOwnerToken);
      await pageOwner.getByRole("button", { name: /VERIFY EMAIL TOKEN/i }).click();
      await expect(pageOwner.getByText(/verified/i).first()).toBeVisible();

      // Invalid password rejected
      await pageOwner.getByRole("button", { name: "Customer", exact: true }).click();
      await pageOwner.getByPlaceholder("resident@society.example").fill(ownerEmail);
      await pageOwner.locator('form input[type="password"]').first().fill("WrongPassword!99");
      await pageOwner.getByRole("button", { name: /SIGN IN AS CUSTOMER/i }).click();
      await expect(pageOwner.getByText(/AUTHENTICATION REJECTED/i)).toBeVisible();

      // Valid customer login
      await pageOwner.locator('form input[type="password"]').first().fill(pass1);
      await pageOwner.getByRole("button", { name: /SIGN IN AS CUSTOMER/i }).click();
      await pageOwner.waitForURL(`${baseUrlD}/`, { timeout: 20_000 });
      await expect(pageOwner.getByText(/CUSTOMER ACCOUNT/i).first()).toBeVisible();

      // Capture an independent session cookie BEFORE password reset to verify revocation after recovery
      const preResetCtx = await browser.newContext();
      const preResetLogin = await preResetCtx.request.post(`${baseUrlD}/api/v1/auth/login`, {
        data: { mode: "customer", email: ownerEmail, password: pass1 },
      });
      expect(preResetLogin.status()).toBe(200);
      expect((await preResetCtx.request.get(`${baseUrlD}/api/v1/buildings`)).status()).toBe(200);

      // 2. Password recovery flow invalidates prior session immediately
      const recoveryPage = await preResetCtx.newPage();
      await recoveryPage.goto(`${baseUrlD}/login`);
      await recoveryPage.getByRole("button", { name: "Reset PW", exact: true }).click();
      await recoveryPage.getByPlaceholder("account@society.example").fill(ownerEmail);
      await recoveryPage.getByRole("button", { name: /SEND RECOVERY TOKEN/i }).click();
      await expect(recoveryPage.getByText(/recovery instructions/i)).toBeVisible();

      const resetToken = latestTokenFor(ownerEmail, "PASSWORD_RESET");
      await recoveryPage.getByPlaceholder("Recovery token").fill(resetToken);
      await recoveryPage.getByPlaceholder("New strong password (min 12 chars)").fill(pass2);
      await recoveryPage.getByRole("button", { name: /CONFIRM PASSWORD RESET/i }).click();
      await expect(recoveryPage.getByText(/revoked/i)).toBeVisible();

      // Old cookie from pre-reset login must now return 401!
      const revokedPreReset = await preResetCtx.request.get(`${baseUrlD}/api/v1/buildings`);
      expect(revokedPreReset.status()).toBe(401);
      await preResetCtx.close();

      // Sign in again cleanly on contextOwner with rotated password
      await pageOwner.goto(`${baseUrlD}/login`);
      await pageOwner.getByRole("button", { name: "Customer", exact: true }).click();
      await pageOwner.getByPlaceholder("resident@society.example").fill(ownerEmail);
      await pageOwner.locator('form input[type="password"]').first().fill(pass2);
      await pageOwner.getByRole("button", { name: /SIGN IN AS CUSTOMER/i }).click();
      await pageOwner.waitForURL(`${baseUrlD}/`, { timeout: 20_000 });

      // 3. Complete 5-Dimension RATED Society Workflow in Browser
      await pageOwner.getByRole("button", { name: "Buildings" }).first().click();
      await pageOwner.getByRole("button", { name: "Society Dashboard", exact: true }).click();

      const orgName = `${runTag} Rated Society`;
      await pageOwner.getByPlaceholder("e.g. Green Residency").fill(orgName);
      await pageOwner.getByPlaceholder("e.g. Plot 14, EM Bypass Corridor").fill("Plot 99, New Town");
      await pageOwner.getByPlaceholder("e.g. Kolkata").fill("Kolkata");
      await pageOwner.getByPlaceholder("West Bengal").fill("West Bengal");
      await pageOwner.getByPlaceholder("700091").fill("700156");
      await pageOwner.getByRole("button", { name: /Create Organization & Assign OWNER_ADMIN/i }).click();
      await expect(pageOwner.getByRole("heading", { name: orgName })).toBeVisible();

      const orgListRes = await pageOwner.request.get(`${baseUrlD}/api/v1/organizations`);
      const orgList = (await orgListRes.json()) as { organizations: Array<{ id: string; name: string }> };
      const orgId = orgList.organizations.find((o) => o.name === orgName)!.id;
      createdOrgIds.push(orgId);

      // Add Building + Shared Sump (balanced 25% utilization)
      await pageOwner.getByRole("button", { name: /Add Building to Society/i }).click();
      await pageOwner.getByPlaceholder("Building Name (e.g. Tower B)").fill(`${runTag} Tower R`);
      await pageOwner.getByPlaceholder("Block / Address").fill("Block R");
      await pageOwner.getByPlaceholder("Roof Area (m²)").fill("1500");
      await pageOwner.getByPlaceholder("Tank Cap (L)").fill("80000");
      await pageOwner.getByPlaceholder("Demand (L/d)").fill("12000");
      await pageOwner.getByRole("button", { name: "Save", exact: true }).click();
      await expect(pageOwner.getByText(`${runTag} Tower R`).first()).toBeVisible();

      await pageOwner.getByRole("button", { name: /Add Shared Asset/i }).click();
      await pageOwner.getByPlaceholder("Asset Name (e.g. Common Sump 100 kL)").fill(`${runTag} Main Sump`);
      await pageOwner.getByPlaceholder("Capacity (L, optional for meters)").fill("120000");
      await pageOwner.getByPlaceholder("Current Level (L, optional)").fill("50000");
      await pageOwner.getByRole("button", { name: /Save Shared Asset/i }).click();
      await expect(pageOwner.getByText("200,000 L")).toBeVisible();

      // Water Management: record MEASURED Capture + Consumption + Reuse entries (today)
      await pageOwner.getByRole("button", { name: /^Water Management/ }).click();
      await pageOwner.getByRole("button", { name: "Rainwater Capture" }).click();
      await pageOwner.locator('form input[type="number"][step="0.001"]').first().fill("60");
      await pageOwner.getByRole("button", { name: /Post Ledger Entry/i }).click();
      await expect(pageOwner.getByText("60,000 L").first()).toBeVisible();

      await pageOwner.getByRole("button", { name: "Metered Consumption" }).click();
      await pageOwner.locator('form input[type="number"][step="0.001"]').first().fill("40");
      await pageOwner.getByRole("button", { name: /Post Ledger Entry/i }).click();
      await expect(pageOwner.getByText("40,000 L").first()).toBeVisible();

      await pageOwner.getByRole("button", { name: "Rainwater Reuse" }).click();
      await pageOwner.locator('form input[type="number"][step="0.001"]').first().fill("25");
      await pageOwner.getByRole("button", { name: /Post Ledger Entry/i }).click();
      await expect(pageOwner.getByText("25,000 L").first()).toBeVisible();

      // Maintenance & Health: record Inspection (Dimension 4) & Preventive Schedule (Dimension 5)
      await pageOwner.getByRole("button", { name: /^Maintenance & Health/ }).click();
      await pageOwner.getByRole("button", { name: /Record Inspection/i }).click();
      await pageOwner.getByRole("button", { name: /Save Inspection/i }).click();
      await expect(pageOwner.getByText("GOOD").first()).toBeVisible();

      await pageOwner.getByRole("button", { name: /Add Schedule/i }).click();
      await pageOwner.getByPlaceholder("e.g. Pre-monsoon gutter cleaning").fill("Quarterly Sump Inspection");
      await pageOwner.getByRole("button", { name: /Save Schedule/i }).click();
      await expect(pageOwner.getByText("Quarterly Sump Inspection").first()).toBeVisible();

      // Performance Rating: set period covering today + supply observed rainfall -> verify RATED badge!
      const todayIso = new Date().toISOString().slice(0, 10);
      const startIso = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10);
      await pageOwner.getByRole("button", { name: /^Performance Rating/ }).click();
      const dateInputs = pageOwner.locator('input[type="date"]');
      await dateInputs.nth(0).fill(startIso);
      await dateInputs.nth(1).fill(todayIso);
      await pageOwner.getByPlaceholder("MISSING DATA if blank").fill("120");
      await pageOwner.getByRole("button", { name: /Evaluate & Save Snapshot/i }).click();
      await expect(pageOwner.getByText(/Evaluated & saved immutable rating snapshot/i)).toBeVisible();
      await expect(pageOwner.getByText("RATED", { exact: true }).first()).toBeVisible();

      // 4. Organization Invitation -> Customer 2 Acceptance -> Role UX -> Cross-Tenant -> Revocation
      const contextViewer = await browser.newContext();
      await contextViewer.request.post(`${baseUrlD}/api/v1/auth/register`, {
        data: { email: viewerEmail, fullName: "Vikram Viewer", password: pass1 },
      });
      await contextViewer.request.post(`${baseUrlD}/api/v1/auth/verify-email`, {
        data: { token: latestTokenFor(viewerEmail, "EMAIL_VERIFY") },
      });
      const pageViewer = await contextViewer.newPage();
      await pageViewer.goto(`${baseUrlD}/login`);
      await pageViewer.getByRole("button", { name: "Customer", exact: true }).click();
      await pageViewer.getByPlaceholder("resident@society.example").fill(viewerEmail);
      await pageViewer.locator('form input[type="password"]').first().fill(pass1);
      await pageViewer.getByRole("button", { name: /SIGN IN AS CUSTOMER/i }).click();
      await pageViewer.waitForURL(`${baseUrlD}/`, { timeout: 20_000 });

      // Owner invites Viewer as VIEWER from Society Dashboard UI
      await pageOwner.getByRole("button", { name: "Society Dashboard", exact: true }).click();
      await pageOwner.getByPlaceholder("member@society.example").fill(viewerEmail);
      await pageOwner.getByLabel("Invitation Role").selectOption("VIEWER");
      await pageOwner.getByRole("button", { name: /Send Invitation/i }).click();
      await expect(pageOwner.getByText(/Invitation queued for/i)).toBeVisible();

      const inviteToken = latestTokenFor(viewerEmail, "ORG_INVITE");

      // Viewer accepts invite from Society Dashboard UI
      await pageViewer.getByRole("button", { name: "Buildings" }).first().click();
      await pageViewer.getByRole("button", { name: "Society Dashboard", exact: true }).click();
      await pageViewer.getByPlaceholder("Paste invitation token").fill(inviteToken);
      await pageViewer.getByRole("button", { name: /Accept Invitation/i }).click();
      await expect(pageViewer.getByText(/Accepted organization invitation as VIEWER/i)).toBeVisible();
      await expect(pageViewer.getByRole("heading", { name: orgName })).toBeVisible();

      // Role UX check: VIEWER must NOT see Organization Members & Invitations admin panel, and POST write fails 403
      await expect(pageViewer.getByText(/Invite Customer Member via Email/i)).toHaveCount(0);
      const viewerWriteRes = await contextViewer.request.post(
        `${baseUrlD}/api/v1/organizations/${orgId}/buildings`,
        {
          data: {
            name: "Unauthorized Tower",
            category: "RESIDENTIAL_HIGH_RISE",
            locationAddress: "Unauthorized Block",
            roofAreaSqM: 500,
            roofMaterial: "RCC_CONCRETE",
            runoffCoefficient: 0.85,
            collectionEfficiency: 0.9,
            hasExistingRwh: true,
            existingStorageCapacityL: 10000,
            dailyNonPotableDemandL: 1000,
          },
        }
      );
      expect(viewerWriteRes.status()).toBe(403);

      // Cross-tenant outsider check: Outsider sees 403 on orgA dashboard
      const contextOutsider = await browser.newContext();
      await contextOutsider.request.post(`${baseUrlD}/api/v1/auth/register`, {
        data: { email: outsiderEmail, fullName: "Outsider User", password: pass1 },
      });
      await contextOutsider.request.post(`${baseUrlD}/api/v1/auth/verify-email`, {
        data: { token: latestTokenFor(outsiderEmail, "EMAIL_VERIFY") },
      });
      await contextOutsider.request.post(`${baseUrlD}/api/v1/auth/login`, {
        data: { mode: "customer", email: outsiderEmail, password: pass1 },
      });
      const outsiderRes = await contextOutsider.request.get(
        `${baseUrlD}/api/v1/organizations/${orgId}/dashboard`
      );
      expect(outsiderRes.status()).toBe(403);
      await contextOutsider.close();

      // Owner reloads Society Dashboard to see Vikram Viewer in member list and revokes membership
      await pageOwner.reload();
      await pageOwner.getByRole("button", { name: "Buildings" }).first().click();
      await pageOwner.getByRole("button", { name: "Society Dashboard", exact: true }).click();
      await expect(pageOwner.getByText("Vikram Viewer").first()).toBeVisible();
      const vikramRow = pageOwner
        .locator("div")
        .filter({ hasText: "Vikram Viewer" })
        .filter({ has: pageOwner.getByText("VIEWER", { exact: true }) })
        .filter({ has: pageOwner.getByRole("button", { name: "Revoke", exact: true }) })
        .last();
      await vikramRow.getByRole("button", { name: "Revoke", exact: true }).click();
      await expect(pageOwner.getByText("Vikram Viewer")).toHaveCount(0);

      // Revoked Viewer immediately loses access (403)
      const revokedViewerRes = await contextViewer.request.get(
        `${baseUrlD}/api/v1/organizations/${orgId}/dashboard`
      );
      expect(revokedViewerRes.status()).toBe(403);
      await contextViewer.close();

      // Logout revocation for Owner
      const logoutRes = await contextOwner.request.post(`${baseUrlD}/api/v1/auth/logout`);
      expect(logoutRes.status()).toBe(200);
      expect((await contextOwner.request.get(`${baseUrlD}/api/v1/buildings`)).status()).toBe(401);
      await contextOwner.close();

      // 5. Trigger real HTTP 429 distributed rate-limit response against live server
      const rlCtx = await browser.newContext();
      let got429 = false;
      for (let i = 0; i < 14; i++) {
        const res = await rlCtx.request.post(`${baseUrlD}/api/v1/auth/login`, {
          data: { mode: "customer", email: ownerEmail, password: `BadAttempt!${i}` },
        });
        if (res.status() === 429) {
          got429 = true;
          expect(Number(res.headers()["retry-after"])).toBeGreaterThanOrEqual(1);
          break;
        }
      }
      expect(got429).toBe(true);
      await rlCtx.close();
    } finally {
      stopChildServer(serverProc);
      await new Promise((resolve) => webhookServer.close(resolve));
      await cleanupTestEntities(
        databaseUrl,
        createdOrgIds,
        [],
        [ownerEmail, viewerEmail, outsiderEmail],
        runTag
      );
    }
  });
});

import { describe, it } from "node:test";
import assert from "node:assert/strict";

const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3000";

const COMMON_HEADERS = {
  "Content-Type": "application/json",
  "x-test-env": "true",
};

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
  assert.equal(res.status, 200, "Operator login must succeed for Checkpoint 3 API tests");
  const setCookie = res.headers.get("set-cookie");
  assert.ok(setCookie && setCookie.includes("jalnetra_session="), "Session cookie must be issued");
  return setCookie.split(";")[0];
}

describe("JALNETRA Checkpoint 3 — Water Ledger & Analytics API Tests", () => {
  it("Rejects unauthenticated requests across all 7 Checkpoint 3 water routes with HTTP 401", async () => {
    const endpoints = [
      { url: `${BASE_URL}/api/v1/water-ledger?organizationId=org-1`, method: "GET" },
      { url: `${BASE_URL}/api/v1/water-ledger`, method: "POST", body: {} },
      { url: `${BASE_URL}/api/v1/water-ledger/entry-1`, method: "GET" },
      { url: `${BASE_URL}/api/v1/water-ledger/entry-1/corrections`, method: "POST", body: {} },
      { url: `${BASE_URL}/api/v1/organizations/org-1/water-summary`, method: "GET" },
      { url: `${BASE_URL}/api/v1/organizations/org-1/water-trends`, method: "GET" },
      { url: `${BASE_URL}/api/v1/buildings/bldg-1/water-summary`, method: "GET" },
      { url: `${BASE_URL}/api/v1/buildings/bldg-1/water-ledger`, method: "GET" },
    ];

    for (const ep of endpoints) {
      const res = await fetch(ep.url, {
        method: ep.method,
        headers: COMMON_HEADERS,
        body: ep.body ? JSON.stringify(ep.body) : undefined,
      });
      assert.equal(res.status, 401, `${ep.method} ${ep.url} must enforce HTTP 401`);
    }
  });

  it("Rejects invalid water ledger JSON and malformed payloads cleanly with HTTP 400", async () => {
    const cookie = await authenticateOperatorCookie();

    const badPayloadRes = await fetch(`${BASE_URL}/api/v1/water-ledger`, {
      method: "POST",
      headers: { ...COMMON_HEADERS, Cookie: cookie },
      body: JSON.stringify({
        organizationId: "org-1",
        entryDate: "2026-10-10T10:00:00.000Z",
        category: "TANKER",
        volume: -100,
        sourceLabel: "X",
      }),
    });
    assert.equal(badPayloadRes.status, 400);
    const badBody = await badPayloadRes.json();
    assert.equal(badBody.code, "VALIDATION_ERROR");

    const badJsonRes = await fetch(`${BASE_URL}/api/v1/water-ledger`, {
      method: "POST",
      headers: { ...COMMON_HEADERS, Cookie: cookie },
      body: "{malformed-json",
    });
    assert.equal(badJsonRes.status, 400);
    const jsonErr = await badJsonRes.json();
    assert.equal(jsonErr.code, "BAD_JSON");
  });

  it("Executes PostgreSQL ledger write, idempotency & summary flow or fails explicitly with HTTP 503 when DB is offline", async (t) => {
    const cookie = await authenticateOperatorCookie();

    const orgRes = await fetch(`${BASE_URL}/api/v1/organizations`, {
      method: "POST",
      headers: { ...COMMON_HEADERS, Cookie: cookie },
      body: JSON.stringify({
        name: `Water Ledger Test Society ${Date.now()}`,
        orgType: "HOUSING_SOCIETY",
        address: "Plot 22, New Town Action Area I",
        city: "Kolkata",
        state: "West Bengal",
        postalCode: "700156",
      }),
    });

    if (orgRes.status === 503) {
      const body = await orgRes.json();
      assert.equal(body.code, "PERSISTENCE_UNAVAILABLE");
      // Also confirm /api/v1/water-ledger refuses fake in-memory fallback with 503
      const ledgerOffline = await fetch(`${BASE_URL}/api/v1/water-ledger`, {
        method: "POST",
        headers: { ...COMMON_HEADERS, Cookie: cookie },
        body: JSON.stringify({
          organizationId: "00000000-0000-0000-0000-000000000001",
          entryDate: "2026-10-10T10:00:00.000Z",
          category: "MUNICIPAL",
          transactionType: "INFLOW",
          volume: 10,
          volumeUnit: "KL",
          sourceLabel: "Offline Check",
        }),
      });
      assert.equal(ledgerOffline.status, 503);
      t.skip("PostgreSQL is offline in this environment; verified explicit 503 PERSISTENCE_UNAVAILABLE without fallback.");
      return;
    }

    assert.equal(orgRes.status, 201);
    const { organization } = await orgRes.json();

    const idemKey = `cp3-test-${Date.now()}`;
    const postEntry = await fetch(`${BASE_URL}/api/v1/water-ledger`, {
      method: "POST",
      headers: { ...COMMON_HEADERS, Cookie: cookie },
      body: JSON.stringify({
        organizationId: organization.id,
        entryDate: "2026-10-12T10:00:00.000Z",
        category: "TANKER",
        transactionType: "INFLOW",
        volume: 12,
        volumeUnit: "KL",
        tankerCapacityL: 12000,
        sourceLabel: "Live Integration Tanker",
        costInr: 1560,
        idempotencyKey: idemKey,
      }),
    });
    assert.equal(postEntry.status, 201);
    const first = await postEntry.json();
    assert.equal(first.entry.volumeL, 12000);
    assert.equal(first.entry.costPaisa, 156000);

    // Idempotent replay
    const replayEntry = await fetch(`${BASE_URL}/api/v1/water-ledger`, {
      method: "POST",
      headers: { ...COMMON_HEADERS, Cookie: cookie },
      body: JSON.stringify({
        organizationId: organization.id,
        entryDate: "2026-10-12T10:00:00.000Z",
        category: "TANKER",
        transactionType: "INFLOW",
        volume: 12,
        volumeUnit: "KL",
        tankerCapacityL: 12000,
        sourceLabel: "Live Integration Tanker",
        costInr: 1560,
        idempotencyKey: idemKey,
      }),
    });
    assert.equal(replayEntry.status, 200);
    const replay = await replayEntry.json();
    assert.equal(replay.idempotentReplay, true);
    assert.equal(replay.entry.id, first.entry.id);

    const summaryRes = await fetch(`${BASE_URL}/api/v1/organizations/${organization.id}/water-summary`, {
      method: "GET",
      headers: { ...COMMON_HEADERS, Cookie: cookie },
    });
    assert.equal(summaryRes.status, 200);
    const summaryData = await summaryRes.json();
    assert.equal(summaryData.summary.tankerDependency.tankerDependencyPct, 100);
  });
});

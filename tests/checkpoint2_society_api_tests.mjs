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
  assert.equal(res.status, 200, "Operator login must succeed for Checkpoint 2 API tests");
  const setCookie = res.headers.get("set-cookie");
  assert.ok(setCookie && setCookie.includes("jalnetra_session="), "Session cookie must be issued");
  return setCookie.split(";")[0];
}

describe("JALNETRA Checkpoint 2 — Organization & Society Dashboard API Tests", () => {
  it("Rejects unauthenticated access across all Organization & Society endpoints with HTTP 401", async () => {
    const endpoints = [
      { url: `${BASE_URL}/api/v1/organizations`, method: "GET" },
      { url: `${BASE_URL}/api/v1/organizations`, method: "POST", body: {} },
      { url: `${BASE_URL}/api/v1/organizations/org-test`, method: "GET" },
      { url: `${BASE_URL}/api/v1/organizations/org-test`, method: "PATCH", body: {} },
      { url: `${BASE_URL}/api/v1/organizations/org-test/buildings`, method: "GET" },
      { url: `${BASE_URL}/api/v1/organizations/org-test/buildings`, method: "POST", body: {} },
      { url: `${BASE_URL}/api/v1/organizations/org-test/dashboard`, method: "GET" },
      { url: `${BASE_URL}/api/v1/organizations/org-test/members`, method: "GET" },
      { url: `${BASE_URL}/api/v1/organizations/org-test/members`, method: "POST", body: {} },
      { url: `${BASE_URL}/api/v1/organizations/org-test/assets`, method: "GET" },
      { url: `${BASE_URL}/api/v1/organizations/org-test/assets`, method: "POST", body: {} },
    ];

    for (const ep of endpoints) {
      const res = await fetch(ep.url, {
        method: ep.method,
        headers: COMMON_HEADERS,
        body: ep.body ? JSON.stringify(ep.body) : undefined,
      });
      assert.equal(res.status, 401, `${ep.method} ${ep.url} must enforce 401 when unauthenticated`);
    }
  });

  it("Validates invalid organization payloads and malformed JSON with HTTP 400", async () => {
    const cookie = await authenticateOperatorCookie();

    const invalidRes = await fetch(`${BASE_URL}/api/v1/organizations`, {
      method: "POST",
      headers: { ...COMMON_HEADERS, Cookie: cookie },
      body: JSON.stringify({
        name: "A",
        orgType: "BAD_TYPE",
        address: "x",
        city: "",
        state: "",
        postalCode: "",
      }),
    });
    assert.equal(invalidRes.status, 400);
    const invalidBody = await invalidRes.json();
    assert.equal(invalidBody.code, "VALIDATION_ERROR");

    const badJsonRes = await fetch(`${BASE_URL}/api/v1/organizations`, {
      method: "POST",
      headers: { ...COMMON_HEADERS, Cookie: cookie },
      body: "{bad-json",
    });
    assert.equal(badJsonRes.status, 400);
    const badJsonBody = await badJsonRes.json();
    assert.equal(badJsonBody.code, "BAD_JSON");
  });

  it("Creates organization atomically + dashboard when DB is online, or returns explicit 503 when offline", async (t) => {
    const cookie = await authenticateOperatorCookie();

    const createRes = await fetch(`${BASE_URL}/api/v1/organizations`, {
      method: "POST",
      headers: { ...COMMON_HEADERS, Cookie: cookie },
      body: JSON.stringify({
        name: `Green Residency Test ${Date.now()}`,
        orgType: "HOUSING_SOCIETY",
        address: "Plot 14, EM Bypass Sector V",
        city: "Kolkata",
        state: "West Bengal",
        postalCode: "700091",
        expectedBuildingCount: 5,
        totalUnits: 348,
      }),
    });

    if (createRes.status === 503) {
      const errBody = await createRes.json();
      assert.equal(errBody.code, "PERSISTENCE_UNAVAILABLE");
      assert.equal(errBody.persisted, false);
      t.skip("PostgreSQL is offline in current environment; verified explicit 503 no-fallback contract.");
      return;
    }

    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.persisted, true);
    const orgId = created.organization.id;

    // Register shared tank & verify dashboard
    const assetRes = await fetch(`${BASE_URL}/api/v1/organizations/${orgId}/assets`, {
      method: "POST",
      headers: { ...COMMON_HEADERS, Cookie: cookie },
      body: JSON.stringify({
        ownershipScope: "ORGANIZATION_SHARED",
        name: "Common Tank 100kL",
        assetType: "STORAGE_TANK",
        capacityL: 100000,
      }),
    });
    assert.equal(assetRes.status, 201);

    const dashRes = await fetch(`${BASE_URL}/api/v1/organizations/${orgId}/dashboard`, {
      headers: { ...COMMON_HEADERS, Cookie: cookie },
    });
    assert.equal(dashRes.status, 200);
    const dashData = await dashRes.json();
    assert.equal(dashData.dashboard.storageBreakdown.totalUniqueStorageCapacityL, 100000);
  });
});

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
  const clearance = process.env.TEST_OPERATOR_CLEARANCE || "lvl2";
  assert.ok(
    callSign && passcode,
    "TEST_OPERATOR_CALLSIGN and TEST_OPERATOR_PASSCODE must be provisioned in test environment (run via npm test)"
  );
  const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
    method: "POST",
    headers: COMMON_HEADERS,
    body: JSON.stringify({ callSign, passcode, clearance }),
  });
  assert.equal(res.status, 200, "Operator login must succeed for API integration tests");
  const setCookie = res.headers.get("set-cookie");
  assert.ok(setCookie && setCookie.includes("jalnetra_session="), "Session cookie must be issued");
  const cookiePair = setCookie.split(";")[0];
  return cookiePair;
}

describe("JALNETRA Checkpoint 1 — Building & Assessment API Integration Tests", () => {
  it("Rejects unauthenticated requests across all Building & Assessment routes with HTTP 401", async () => {
    const endpoints = [
      { url: `${BASE_URL}/api/v1/buildings`, method: "GET" },
      { url: `${BASE_URL}/api/v1/buildings`, method: "POST", body: {} },
      { url: `${BASE_URL}/api/v1/buildings/demo-id`, method: "GET" },
      { url: `${BASE_URL}/api/v1/buildings/demo-id`, method: "PATCH", body: {} },
      { url: `${BASE_URL}/api/v1/buildings/demo-id/assessments`, method: "GET" },
      { url: `${BASE_URL}/api/v1/buildings/demo-id/assessments`, method: "POST", body: {} },
    ];

    for (const ep of endpoints) {
      const res = await fetch(ep.url, {
        method: ep.method,
        headers: COMMON_HEADERS,
        body: ep.body ? JSON.stringify(ep.body) : undefined,
      });
      assert.equal(res.status, 401, `${ep.method} ${ep.url} must return 401 when unauthenticated`);
    }
  });

  it("Validates malformed and physically invalid building registration payloads with HTTP 400", async () => {
    const cookie = await authenticateOperatorCookie();

    // Negative rooftop area + current storage > tank capacity must fail validation with 400
    const badRes = await fetch(`${BASE_URL}/api/v1/buildings`, {
      method: "POST",
      headers: { ...COMMON_HEADERS, Cookie: cookie },
      body: JSON.stringify({
        name: "Invalid Building",
        category: "HOUSING_SOCIETY",
        locationAddress: "Salt Lake Sector V",
        roofAreaSqM: -200,
        roofMaterial: "RCC_CONCRETE",
        runoffCoefficient: 0.85,
        collectionEfficiency: 0.82,
        hasExistingRwh: true,
        existingStorageCapacityL: 50000,
        currentStorageLevelL: 75000,
        dailyNonPotableDemandL: 12000,
      }),
    });
    assert.equal(badRes.status, 400);
    const badBody = await badRes.json();
    assert.equal(badBody.code, "VALIDATION_ERROR");

    // Malformed JSON
    const jsonRes = await fetch(`${BASE_URL}/api/v1/buildings`, {
      method: "POST",
      headers: { ...COMMON_HEADERS, Cookie: cookie },
      body: "{bad-json",
    });
    assert.equal(jsonRes.status, 400);
    const jsonBody = await jsonRes.json();
    assert.equal(jsonBody.code, "BAD_JSON");
  });

  it("Persists building & assessment when DB is online, or returns explicit 503 PERSISTENCE_UNAVAILABLE when offline", async (t) => {
    const cookie = await authenticateOperatorCookie();

    const createRes = await fetch(`${BASE_URL}/api/v1/buildings`, {
      method: "POST",
      headers: { ...COMMON_HEADERS, Cookie: cookie },
      body: JSON.stringify({
        name: "Tower A — Checkpoint 1 Test",
        category: "RESIDENTIAL_HIGH_RISE",
        locationAddress: "EM Bypass Kolkata Ward 108",
        wardNumber: 108,
        roofAreaSqM: 1850,
        openGroundAreaSqM: 420,
        roofMaterial: "RCC_CONCRETE",
        runoffCoefficient: 0.85,
        collectionEfficiency: 0.82,
        hasExistingRwh: true,
        hasFirstFlush: true,
        hasGuttersDownpipes: true,
        existingStorageCapacityL: 100000,
        currentStorageLevelL: 24000,
        dailyNonPotableDemandL: 18500,
      }),
    });

    if (createRes.status === 503) {
      const errData = await createRes.json();
      assert.equal(errData.code, "PERSISTENCE_UNAVAILABLE");
      assert.equal(errData.persisted, false);
      t.skip("PostgreSQL is offline in current environment; verified explicit 503 no-fallback contract.");
      return;
    }

    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.persisted, true);
    const buildingId = created.building.id;

    // Retrieve building
    const getRes = await fetch(`${BASE_URL}/api/v1/buildings/${buildingId}`, {
      headers: { ...COMMON_HEADERS, Cookie: cookie },
    });
    assert.equal(getRes.status, 200);

    // Run and persist assessment
    const assessRes = await fetch(`${BASE_URL}/api/v1/buildings/${buildingId}/assessments`, {
      method: "POST",
      headers: { ...COMMON_HEADERS, Cookie: cookie },
      body: JSON.stringify({ rainfallEventMm: 65 }),
    });
    assert.equal(assessRes.status, 201);
    const assessData = await assessRes.json();
    assert.equal(assessData.persisted, true);
    assert.ok(assessData.assessment.scenarioHash);

    // Retrieve assessment history
    const histRes = await fetch(`${BASE_URL}/api/v1/buildings/${buildingId}/assessments`, {
      headers: { ...COMMON_HEADERS, Cookie: cookie },
    });
    assert.equal(histRes.status, 200);
    const histData = await histRes.json();
    assert.ok(histData.assessments.length >= 1);
  });
});

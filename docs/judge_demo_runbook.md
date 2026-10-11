# JALNETRA — Turnkey Judge Demo & Evaluation Runbook
## Step-by-Step Operator Guide for Technical Evaluators

**Agency:** CIPHER — *Decode. Build. Evolve.*  
**Author:** Lead Full-Stack Developer & Systems Architect ([ANIKET NANDI], Kolkata, IST)  
**Date:** October 9, 2026  
**Demonstration Scope:** Kolkata Metropolitan Basin (KMC 144 Wards, 24 High-Resolution Pilot Sites)  

---

## 1. Prerequisites & Environment Setup

### 1.1 System Requirements
- **Runtime:** Node.js v20.x or v24.x LTS
- **Package Manager:** npm v10.x+
- **Database:** PostgreSQL 15+ with PostGIS 3.x extension enabled (or utilize preconfigured Supabase connection string)

### 1.2 Environment Configuration
Ensure `.env` in the project root contains:
```env
# Production PostgreSQL + PostGIS (Supabase)
DATABASE_URL="postgresql://jalnetra_app:JalNetra2026PostgresSecure%21@db.mmnwbougzgmcootdggqv.supabase.co:5432/postgres"

# Telemetry Ingestion Secret
TELEMETRY_INGESTION_KEY="jn_telemetry_edge_secure_2026"

# Optional Policy Controls
SURROGATE_ROUTING_POLICY="SURROGATE_OPT_IN"
DISABLE_SURROGATE="false"
```

---

## 2. Startup & Health Verification

### 2.1 Start Development Server
```powershell
npm run dev
```
The application will launch on **`http://localhost:3000`**.

### 2.2 System Health Check
Verify core services via terminal:
```powershell
curl http://localhost:3000/api/v1/sensors
curl http://localhost:3000/api/v1/models/status
curl http://localhost:3000/api/v1/models/surrogate
```
All endpoints must return HTTP 200 with status `"success"`.

---

## 3. Step-by-Step Judge Demonstration Script

### Walkthrough Step 1: Basin Digital Twin Command Center
1. Open browser to **`http://localhost:3000`**.
2. Observe the cybernetic dark-mode dashboard with MapLibre 2D/3D hydrological mesh.
3. Observe live sensor fleet summary: Monitored RWH tanks, current basin storage, aggregate headroom percentage, and anomaly detection counters.

### Walkthrough Step 2: Intervention Planner & Site Selection
1. Click **Intervention Planner** in the navigation header (or scroll to the simulator section).
2. Under **Step 1: Catchment Site Selection**, select **Ward 71**.
3. Choose authoritative site: **SSKM Hospital Campus** (`site-w071-sskm`).
4. Note the displayed authoritative PostGIS metadata:
   - Roof Footprint: $32,500\text{ m}^2$ (Main campus building terraces)
   - Existing Cistern Storage: $35\text{ kL} / 120\text{ kL}$
   - Daily Non-Potable Demand: $85\text{ kL/day}$
   - Recharge Suitability: **MEDIUM** (Borewell-assisted recharge shaft with dual silt trap).

### Walkthrough Step 3: Run Baseline vs Intervention Simulation
1. Adjust the simulation levers:
   - **Monsoon Event Rainfall:** `65 mm`
   - **New Rainwater Cistern Capacity:** `80 kL`
   - **Permeable Surface Retrofit:** `25%`
   - **Artificial Recharge Shafts:** Checked
   - **First-Flush Filtration Boost:** Checked
2. Click **Re-Calculate Scenario & Persist**.
3. Observe the sub-100ms response time and the generated **VERIFIED INTERVENTION RECEIPT**:
   - Runoff Reduction: $\sim 24.4\%$ Avoided
   - Avoided Runoff Volume: $>0.26\text{ ML}$
   - Artificial Recharge Increase: $+0.25\text{ ML}$
   - Canal Drainage Load Relief: $\sim -0.01\text{ m}^3\text{/s}$
   - Database Persistence Status: `SAVED_TO_POSTGRESQL`.

### Walkthrough Step 4: Scenario Hash & Cryptographic Vault Retrieval
1. In the receipt card, click **Copy Hash** (e.g. `scen-4f8a...`).
2. Click the **Saved Scenarios (Vault)** button.
3. Paste the copied SHA-256 hash into the **Scenario Hash Verification** input and click **Verify & Load**.
4. Observe that the exact scenario parameters, mathematical deltas, and sensitivity analysis reload identically with reproducibility verification badge `REPRODUCIBILITY: VERIFIED`.

### Walkthrough Step 5: Storm Mode Pre-Storm Reservoir Drawdown
1. Trigger Storm Mode analysis:
   ```powershell
   curl http://localhost:3000/api/v1/storm?ward=71
   ```
2. Observe the 3-hour severe storm forecast ($64\text{ mm}$, $88\%$ probability of precipitation).
3. Observe the calculated pre-storm action recommendation:
   - `CRITICAL_DRAWDOWN_RECOMMENDED` with recommended pre-storm withdrawal volume in Litres, clearing cistern headroom to capture maximum incoming runoff.

### Walkthrough Step 6: AI Surrogate Acceleration vs Deterministic Solver
1. In the Intervention Planner lever panel, toggle **AI Surrogate Acceleration (Opt-In)**.
2. Click **Re-Calculate Scenario & Persist**.
3. Observe the badge switches to:
   - **`SURROGATE ESTIMATE`** (`mod-surrogate-rw-01`)
   - Latency drops to $<0.1\text{ ms}$ evaluation time.
4. Set rainfall to extreme deluge storm (`350 mm`, exceeding certified $250\text{ mm}$ domain).
5. Click **Re-Calculate Scenario & Persist**.
6. Observe the badge automatically updates to:
   - **`FALLBACK RESULT`** (`DOMAIN_RESTRICTION`)
   - The system safely falls back to the deterministic Rational Method without user disruption.

---

## 4. Automated Verification Commands

Run the complete test suite at any point during or after evaluation:
```powershell
# Run judge demo end-to-end suite
npm run test:judge-demo

# Run full 11-suite regression battery
npm run test:all

# Run production build validation
npm run build
```

---

## 5. Troubleshooting & Recovery

| Issue | Cause | Recovery Procedure |
|---|---|---|
| Database mode shows `FALLBACK_MODE` | Remote network latency or missing `DATABASE_URL` | Application continues seamlessly using calibrated in-memory digital twin models. Verify network and `DATABASE_URL`. |
| Database recovery verification | Database reconnects after network blip | Check `curl http://localhost:3000/api/v1/admin/seed`. When `operationalMode` reports `DATABASE_MODE` with `dataSource: POSTGRESQL_POSTGIS`, persistence to PostgreSQL is active. |
| Port 3000 in use | Another process running on port 3000 | Run `npx kill-port 3000` or specify alternative port: `npm run dev -- -p 3001`. |
| Surrogate fails to evaluate | Artifact modified or extreme parameters | Check `curl http://localhost:3000/api/v1/models/surrogate?telemetry=true` to inspect active policy and fallback reasons. |
| Failed deployment on host / cloud | Cloud build failure or container suspension | Inspect `npm run build` logs. On Render, check dashboard URL or resume service if suspended. Restart container with `npm run start`. |
| Rollback to previous known-good release | Unforeseen regression in production | Roll back commit: `git checkout 3b7de02` (or revert latest release commit) and redeploy: `npm run build && npm run start`. |

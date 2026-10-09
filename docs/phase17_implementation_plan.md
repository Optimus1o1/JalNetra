# Implementation Plan — JALNETRA Phase 17

## Physics-to-Surrogate Intelligence & Model Certification

**Agency:** CIPHER — *Decode. Build. Evolve.*  
**Lead Developer & Designer:** Aniket Nandi (Kolkata, IST)  
**Phase:** 17  
**Mission:** Establish a trustworthy physics-to-AI pipeline that enables fast interactive rainwater and runoff scenario evaluation without sacrificing scientific integrity, manufacturing certainty, or violating physical mass-balance invariants.

---

## 1. Existing Source Models and Their Actual Capabilities

Based on a forensic audit of the codebase (`lib/domain/`, `lib/simulationEngine.ts`, `app/api/v1/models/`, `colab/`):

| Model Component | Source Location | True Physical Purpose | Supported Inputs | Actual Calculated Outputs | Execution Time & Memory | Scientific Status & Limitations |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Deterministic Rainwater & Runoff Engine** | `lib/domain/rainwaterEngine.ts`, `lib/domain/storageBalance.ts` | Rational Method rooftop & catchment harvesting, storage level-pool balance | Catchment area ($A$, $\text{m}^2$), Runoff coeff ($C \in [0.1, 0.95]$), Collection eff ($\eta \in [0.5, 0.95]$), Rainfall depth ($P \in [1, 250\text{ mm}]$), Tank capacity ($S_{max}$), Initial storage ($S_0$) | Harvestable volume ($V_{harv}$, L), storage volume ($S$, L), overflow/spill ($V_{spill}$, L), supply deficit ($D_{def}$, L) | $<0.1\text{ ms}$, $<10\text{ KB}$ RAM | **VERIFIED REFERENCE.** Mass balance closed: $\Delta S = \text{Inflow} - \text{Outflow}$. Does not compute 2D momentum or spatial flood waves. |
| **Intervention Decision Planner** | `lib/domain/interventionPlanner.ts` | Multi-site circular water strategy evaluation (Baseline vs Intervention) | Ward number, site portfolio, added cistern storage ($S_{add}$, L), permeable paving ($\alpha_{perm} \in [0, 60\%]$), recharge well toggle, capture boost ($\Delta\eta$) | Baseline & intervention runoff ($Q$, ML), avoided runoff ($\Delta Q$, ML), captured volume ($V_{cap}$, ML), canal drainage load ($q$, cumec), avoided loss (INR) | $\approx 0.5 - 2\text{ ms}$ for 24 sites | **VERIFIED REFERENCE.** Calibrated to KMC standards. Evaluates combined cistern, permeable surface, and aquifer recharge. |
| **Pilot Grid Inundation Simulator** | `lib/simulationEngine.ts` | 24-ward raster hazard approximation under tidal, rainfall, and drainage conditions | Rainfall multiplier, storm duration ($h$), drainage efficiency (%), tidal surge ($m$), desilting factor, emergency pumping cusec | Ward inundation hazard score ($[0, 1]$), critical ward count, inundated area ($\text{km}^2$), spared population | $\approx 25 - 50\text{ ms}$ | **PARAMETRIC 2D PROXY.** Useful grid proxy; NOT a live 2D Navier-Stokes or shallow-water PDE solver. |
| **Legacy Custom Model Endpoint** | `app/api/v1/models/custom/route.ts` | Heuristic linear inference on `jalnetra_custom_model.json` | `rainfall_rate_mmh`, `elevation_m`, `tidal_stage_m`, `canal_silt_pct`, `active_turbines` | Inundation depth ($\text{cm}$), risk category | $<1\text{ ms}$ | **UNVALIDATED PROXY.** Hardcoded heuristic linear weights; not trained on verified Kolkata physics or catchment hydrology. |
| **Colab Training Pipeline** | `colab/train_model.py` | Standalone script from previous prototype phases | Internet download (Kaggle S4E5 synthetic dataset / Kerala monthly rainfall) | Generic flood index | N/A (Offline) | **DISQUALIFIED AS GROUND TRUTH.** Downloads external/synthetic internet CSVs with no physical relationship to Kolkata catchments. Cannot be used for Phase 17. |

---

## 2. Available Trustworthy Training Data

- **Current Repository Status:** There is **NO pre-existing, verified ground-truth training dataset** for Kolkata rainwater harvesting and runoff interventions stored in the repo.
- **Disqualified Data:**
  - Kaggle S4E5 synthetic dataset downloaded in `colab/train_model.py` is disconnected from Kolkata catchment hydrology.
  - Hardcoded weights in `jalnetra_custom_model.json` are heuristic.
- **Trustworthy Basis for Data Generation:**
  - The deterministic engines (`lib/domain/rainwaterEngine.ts`, `lib/domain/storageBalance.ts`, `lib/domain/interventionPlanner.ts`) are rigorously verified by 150 regression tests.
  - The 24 focal pilot sites and wards (`PILOT_GRID_CELLS`, `data/sitesData.ts`) possess verified physical areas, drainage characteristics, and hydrogeology.
  - **Conclusion:** We have verified physical **source models**, but must generate reproducible training data offline from these physics engines across their verified parameter domains.

---

## 3. Missing Scientific Outputs or Validation Evidence

1. **Surrogate Target Scope:** High-dimensional 2D hydrodynamic flow fields (Saint-Venant equations) are NOT present as executable production solvers in the repo (consistent with performance invariant: "Never run full hydrodynamic PDE solvers synchronously").
2. **Valid Target Identification:** What can be rigorously, non-fabricatingly approximated?
   - The multi-site, multi-parameter intervention response space: Mapping precipitation events ($P$), storage additions ($S_{add}$), permeable surface retrofits ($\alpha_{perm}$), catchment area ($A$), baseline runoff coefficients ($C$), and collection efficiencies ($\eta$) to **Avoided Runoff Volume ($\Delta Q$)** and **Captured Cistern Volume ($V_{cap}$)**.
3. **Validation Requirements:**
   - Mass balance closure: $\Delta Q \le Q_{baseline}$.
   - Non-negativity: $\Delta Q \ge 0$, $V_{cap} \ge 0$.
   - Capacity constraint: $V_{cap} \le \text{Storage Capacity} + \text{Withdrawal}$.

---

## 4. Candidate Surrogate Inputs and Targets

### Input Features ($X \in \mathbb{R}^8$):
1. `rainfallDepthMm`: Precipitation event depth ($P \in [1.0, 250.0\text{ mm}]$).
2. `catchmentAreaSqM`: Rooftop / catchment footprint ($A \in [500, 150,000\text{ m}^2]$).
3. `runoffCoefficient`: Surface runoff factor ($C \in [0.35, 0.95]$).
4. `collectionEfficiency`: First-flush / gutter capture efficiency ($\eta \in [0.60, 0.95]$).
5. `addedStorageCapacityL`: Sized storage expansion ($S_{add} \in [0, 500,000\text{ L}]$).
6. `initialStorageRatio`: Antecedent water level ($S_0 / S_{cap} \in [0.0, 1.0]$).
7. `permeablePavementFractionPct`: Impervious surface retrofitted ($\alpha_{perm} \in [0, 60\%]$).
8. `dailyNonPotableDemandL`: Facility non-potable withdrawal rate ($D \in [1,000, 200,000\text{ L/day}]$).

### Target Variables ($Y \in \mathbb{R}^2$):
1. `runoffAvoidedML`: Avoided uncontrolled urban runoff (Million Litres, ML).
2. `capturedVolumeML`: Usable harvested rainwater volume stored/utilized (Million Litres, ML).

Both targets have unambiguous, canonical physical definitions mapped directly in `lib/domain/scientificDictionary.ts`.

---

## 5. Proposed Dataset-Generation Method

An offline generator (`ml/training/generate_surrogate_dataset.ts` / script):
1. **Sampling Strategy:** Stratified Sobol / Latin-Hypercube quasi-random sampling combined with corner-case boundary testing across the 8-dimensional operational domain.
2. **Domain Boundary Sampling:**
   - Low rainfall: $1.0 - 15.0\text{ mm}$ (depression storage limits).
   - Moderate monsoon storm: $15.0 - 75.0\text{ mm}$.
   - Severe deluge: $75.0 - 250.0\text{ mm}$ (extreme storm boundary).
   - Storage levels: Empty ($0\%$), half ($50\%$), saturated ($100\%$).
   - Permeable retrofit: $0\%$ to $60\%$.
3. **Execution & Validation Filter:**
   - Execute deterministic reference physics engine (`simulateInterventionScenario` / `computeStorageMassBalance`).
   - Validate physical conservation: reject/quarantine any record where $\Delta Q < 0$, $V_{cap} < 0$, or $\text{NaN}/\text{Infinity}$.
   - Output normalized dataset records along with cryptographic provenance manifest (`ml/data/manifests/surrogate_dataset_v1.json`).

---

## 6. Training and Held-Out Evaluation Methodology

1. **Data Splitting & Leakage Controls:**
   - $70\%$ Training set, $30\%$ Held-out Evaluation set.
   - **Site/Catchment Grouped Splitting:** The held-out evaluation set includes unseen catchment geometries and unseen storm profiles, preventing cross-row scenario contamination.
2. **Baseline Model:**
   - Simple Linear Regression / Ordinary Least Squares (OLS) with mean-imputation baseline.
   - Measures raw linear approximation capability.
3. **Candidate Surrogate Model:**
   - Calibrated Polynomial / Ridge Regression with physical constraint wrapping ($0 \le \Delta Q \le Q_{base}$, $0 \le V_{cap} \le S_{cap} + D$).
   - In-process TypeScript / Node.js portable inference (zero Python runtime required in production request loop, strictly obeying the Next.js runtime constraint).
4. **Metrics:**
   - Mean Absolute Error (MAE) in ML.
   - Root Mean Squared Error (RMSE) in ML.
   - Mean Bias Error (MBE).
   - Coefficient of Determination ($R^2$).
   - Physical Constraint Violation Rate ($0.0\%$ required).

---

## 7. Resource Requirements

- **Dataset Generation:** Offline script, $\approx 2,000 - 5,000$ scenarios. Runtime: $<2\text{ seconds}$. Peak RAM: $<100\text{ MB}$.
- **Training:** Offline execution, $<1\text{ second}$.
- **Artifact Size:** $<50\text{ KB}$ JSON artifact containing trained feature weights, scalers, domain bounds, and checksum.
- **Inference Runtime:** $<0.5\text{ ms}$ per scenario (in-memory singleton in Node.js runtime).
- **GPU Required:** **No.** CPU evaluation is fully sufficient and strictly avoids introducing heavy ML infrastructure.

---

## 8. Production Integration Constraints

1. **Non-Negotiables:**
   - Never train inside an API request.
   - Never run synchronous PDE simulations during ordinary interactive slider requests.
   - Never fabricate real-world sensor accuracy claims.
2. **Conditional Invocation Flow:**
   - Request passes through `lib/domain/surrogateInference.ts`.
   - **Domain Check:** Verifies inputs fall strictly within $[P_{min}, P_{max}]$, $[A_{min}, A_{max}]$, etc.
   - If within domain: Executes surrogate, tags response with `engine: "SURROGATE"`, `modelVersion: "1.0.0"`.
   - If out-of-domain: Falls back to deterministic solver, tags response with `engine: "DETERMINISTIC"`.
3. **Zero Breaking Changes:**
   - Public API contracts (`/api/v1/scenarios`) remain strictly backwards-compatible.

---

## 9. Model Acceptance Criteria (Certification Gates)

A candidate model is **CERTIFIED** only if:
1. **Physical Non-Negativity:** $0.0\%$ violations ($\Delta Q \ge 0$, $V_{cap} \ge 0$).
2. **Mass-Balance Upper Bound:** $0.0\%$ violations ($\Delta Q \le Q_{baseline}$).
3. **Accuracy Gate:** Held-out $R^2 \ge 0.98$ for both $\Delta Q$ and $V_{cap}$.
4. **Error Gate:** Held-out $\text{MAE} \le 0.05\text{ ML}$ (within typical sensor measurement uncertainty).
5. **Latency Gate:** Inference latency $\le 2\text{ ms}$ (at least $10\times$ faster than multi-site solver loops).
6. **Domain Safety Gate:** Explicit detection and graceful fallback for out-of-domain inputs.

---

## 10. Phase 0 Scientific Readiness Decision

```text
================================================================================
PHASE 0 READINESS DECISION: READY AFTER DATA GENERATION
================================================================================
```

### Rationale:
1. **Verified Reference Physics Exists:** JALNETRA has a complete, mathematically closed, test-covered deterministic rainwater and intervention engine (`lib/domain/rainwaterEngine.ts`, `storageBalance.ts`, `interventionPlanner.ts`).
2. **No Fake Training Data in Repo:** Previous Kaggle/Colab scripts used ungrounded internet data. To maintain scientific integrity, training data must be generated directly from the verified deterministic physics engine across calibrated Kolkata catchment domains.
3. **Clear Path to Production:** Generating a reproducible, versioned offline dataset from the verified physical solvers allows training an ultra-fast, zero-dependency surrogate that strictly satisfies the Next.js runtime invariants.

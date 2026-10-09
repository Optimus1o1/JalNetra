# Implementation Plan — JALNETRA Phase 18

## Surrogate Production Hardening, Shadow Evaluation & Intelligent Rollout

**Agency:** CIPHER — *Decode. Build. Evolve.*  
**Lead Developer & Designer:** Aniket Nandi (Kolkata, IST)  
**Phase:** 18  
**Mission:** Establish a reliable, observable, reversible production integration for JALNETRA's certified surrogate (`mod-surrogate-rw-01`) without compromising scientific integrity, the existing deterministic engine, or the flagship rainwater decision workflow.

---

## 1. Current Inference Architecture Audit

Based on a forensic audit of the repository (`lib/domain/surrogateInference.ts`, `lib/domain/surrogateContract.ts`, `app/api/v1/scenarios/route.ts`, `app/api/v1/models/surrogate/route.ts`):

```text
INCOMING REQUEST
       │
       ▼
INPUT VALIDATION (validateScientificInputs)
       │
       ▼
CANONICALIZATION & HASHING (canonicalizeScenarioInputs)
       │
       ▼
CHECK IN-MEMORY L1 CACHE
       │
       ├── Cache Hit ────► Attach engine label & return cached scenario
       │
       └── Cache Miss ───► DETERMINISTIC SOLVER (simulateInterventionScenario)
                                 │
                                 ▼
                           Check body.useSurrogate === true
                                 │
                                 ├── YES ──► runSurrogateInference(surrogateInput)
                                 │                 │
                                 │                 ├── In Domain ────► engine: "SURROGATE", attach surrogatePrediction
                                 │                 └── Out of Domain ─► engine: "DETERMINISTIC", fallback notice
                                 │
                                 └── NO ───► engine: "DETERMINISTIC"
```

### Key Architectural Findings:
1. **In-Process Inference Engine:** `lib/domain/surrogateInference.ts` uses serialized decision trees evaluated directly in Node.js (<0.22ms), requiring zero external Python or GPU runtime.
2. **Current Model Selection:** Purely **OPT-IN**. The surrogate only runs if `body.useSurrogate === true` or `body.computeEngine === "SURROGATE"` is explicitly passed in the request body. Normal requests use the deterministic engine exclusively.
3. **Primary vs. Shadow Execution:** In both cache hits and fresh evaluations, the deterministic result (`simulateInterventionScenario`) always generates the primary scenario breakdown (`baseline`, `intervention`, `deltas`). The surrogate calculation is attached as an auxiliary property `surrogatePrediction`.

---

## 2. Model Selection Policy & Governance

Currently, there is no centralized policy manager. The selection is hard-coded to check `body.useSurrogate`.

### Proposed Unified Policy Manager (`lib/domain/inferencePolicy.ts`):
Define four explicit, mutually exclusive production operating modes:
1. **`DETERMINISTIC_ONLY`**:
   - The conservative default. All scenario requests execute pure deterministic Rational Method + level pool mass balance.
   - Surrogate inference is never triggered.
2. **`SHADOW`**:
   - The primary result returned to the user is 100% deterministic reference.
   - For eligible in-domain scenarios, the surrogate runs in parallel as a shadow execution.
   - Output disagreement ($|\Delta Q_{det} - \Delta Q_{surr}|$) is computed, validated, and logged to a bounded in-memory diagnostic buffer.
   - Any shadow failure is silently swallowed without impacting the primary user response.
3. **`SURROGATE_OPT_IN`**:
   - Surrogate is selected as primary ONLY when explicitly requested (`useSurrogate: true` / `computeEngine: "SURROGATE"`).
   - If inputs are out-of-domain or artifact fails, falls back gracefully to deterministic solver.
4. **`SURROGATE_PRIMARY`**:
   - Active only for certified in-domain scenario requests when the rollout gate is passed.
   - Deterministic engine remains the active fallback if domain restrictions or failures occur.

**Configuration:** Controllable via `SURROGATE_ROUTING_POLICY` environment variable, defaulting conservatively to `SURROGATE_OPT_IN`.

---

## 3. Existing Fallback & Validation Mechanisms

| Scenario Condition | Current Behavior | Hardening Requirement (Phase 18) |
| :--- | :--- | :--- |
| **Out-of-Domain Input** ($P > 250\text{ mm}$, $A > 150\text{ k m}^2$) | Returns `engine: "DETERMINISTIC"`, `withinDomain: false` with violation message. | Formalize explicit reason code: `DOMAIN_RESTRICTION`. |
| **Missing Model Artifact** | `getSurrogateModelArtifact()` returns `null`, falls back to deterministic. | Formalize explicit reason code: `ARTIFACT_UNAVAILABLE`. |
| **Artifact Checksum Corruption** | **GAP DETECTED:** Checks `status === "CERTIFIED"`, but does NOT verify SHA-256 at load time! | Add cryptographic SHA-256 verification against certified hash (`2e076b3d0174ea...`). Fail safe if mismatched (`ARTIFACT_CHECKSUM_MISMATCH`). |
| **Output Physical Violation** | Clamps $\Delta Q \ge 0$ and $V_{cap} \ge 0$. | Flag and reject if unconstrained model prediction violates bounds before clamping (`OUTPUT_VALIDATION_FAILURE`). |
| **Global Emergency Rollback** | Requires code edit. | Support `DISABLE_SURROGATE=true` or policy override for zero-redeploy instant rollback (`POLICY_DISABLED`). |

---

## 4. Provenance & Telemetry Gaps

1. **Disagreement Telemetry:** No running measurement of real-time divergence between deterministic reference and surrogate predictions across interactive requests.
2. **Shadow Evaluation Buffer:** No bounded in-memory diagnostic ring buffer to inspect recent comparisons, mean bias, P90 residuals, or fallback frequencies.
3. **Load-Time Checksum Audit:** Need load-time cryptographic validation that guarantees the loaded artifact is bit-for-bit identical to the certified Phase 17 artifact.
4. **Frontend Provenance Badges:** Frontend `InterventionPlannerSection.tsx` stores `operationalMode` but does not render the calculation engine (`DETERMINISTIC RESULT` vs. `SURROGATE ESTIMATE` vs. `FALLBACK RESULT`).

---

## 5. Proposed Shadow-Evaluation Method

```text
SCENARIO REQUEST (Normalized Inputs)
             │
             ▼
     INFERENCE POLICY MANAGER
             │
     ┌───────┴───────┐
     ▼               ▼
[PRIMARY PATH]  [SHADOW PATH]
Deterministic    Surrogate
   Solver        Inference
     │               │
     └───────┬───────┘
             ▼
    DISAGREEMENT EVALUATION
    - Absolute Error: |Q_det - Q_surr|
    - Relative Error: |Q_det - Q_surr| / max(0.01, Q_det)
    - Bias: Q_surr - Q_det
    - Physical Violation Check: Q_surr >= 0, V_cap >= 0
             │
             ▼
  BOUNDED TELEMETRY BUFFER (Max 100 entries, FIFO ring buffer)
  - Updates running MAE, P90 error, sample count, fallback count
             │
             ▼
  RETURN PRIMARY RESULT (Deterministic) with Diagnostic Receipts
```

---

## 6. Rollout and Rollback Strategy

### Staged Promotion Stages:
- **Stage A — Artifact Verification:** Cryptographic SHA-256 verification and tree structure integrity tests.
- **Stage B — Deterministic Baseline:** Verify zero regressions on normal deterministic traffic (`DETERMINISTIC_ONLY`).
- **Stage C — Shadow Evaluation:** Run shadow comparisons on eligible requests, recording disagreement without altering user responses.
- **Stage D — Opt-In Hardening:** Support explicit `useSurrogate: true` with strict physical guardrails and fallback telemetry.
- **Stage E — Rollback Certification:** Test disabling surrogate via `DISABLE_SURROGATE=true` and verify instantaneous fallback.

### Rollback Guarantees:
- Setting `DISABLE_SURROGATE=true` or `SURROGATE_ROUTING_POLICY=DETERMINISTIC_ONLY` immediately routes 100% of traffic to the deterministic engine without restarting or rebuilding the database.
- Historical scenario records stored in PostgreSQL are never altered or deleted.

---

## 7. Measurable Acceptance Criteria

1. **Artifact Integrity:** Dynamic SHA-256 check matches certified hash `2e076b3d0174ea303d838a26ccd9259aa4eda939691dbe55014d7a7315574ec7`.
2. **Shadow Disagreement Tolerance:** In shadow evaluation, mean absolute difference between surrogate and deterministic engine must be $\le 0.05\text{ ML}$ ($50\text{ kL}$) across all supported in-domain requests.
3. **Zero Shadow Interference:** If surrogate inference throws an exception or fails in shadow mode, the primary deterministic response must succeed 100% of the time with HTTP 200.
4. **Out-of-Domain Safety:** 100% of out-of-domain requests must fall back to deterministic solvers with explicit reason codes (`DOMAIN_RESTRICTION`).
5. **Rollback Verification:** With `DISABLE_SURROGATE=true`, all requests return `engine: "DETERMINISTIC"` regardless of request flags.
6. **Telemetry & Observability:** Bounded memory telemetry buffer tracks total requests, successes, fallbacks, shadow comparisons, and error distributions.
7. **Regression Guarantee:** All 177 existing regression tests continue to pass 100%.

---

## 8. Testing Plan

Add `tests/surrogate_rollout_phase18_tests.mjs` covering:
1. **Artifact Integrity & Corruption Detection:**
   - Valid artifact load & checksum match.
   - Corrupted checksum detection & rejection (`ARTIFACT_CHECKSUM_MISMATCH`).
   - Missing artifact handling (`ARTIFACT_UNAVAILABLE`).
2. **Policy Configuration Tests:**
   - `DETERMINISTIC_ONLY`, `SHADOW`, `SURROGATE_OPT_IN`, `SURROGATE_PRIMARY`.
   - Environment variable overrides & default safety.
3. **Shadow Evaluation & Disagreement Metrics:**
   - Parallel shadow execution on identical normalized features.
   - Disagreement metric calculation ($|\Delta Q_{det} - \Delta Q_{surr}|$).
   - Shadow exception isolation (primary response unaffected by surrogate crash).
4. **Fallback Hardening:**
   - Explicit fallback reason codes (`DOMAIN_RESTRICTION`, `ARTIFACT_UNAVAILABLE`, `POLICY_DISABLED`).
   - Physical bounds validation before clamping.
5. **Rollback Verification:**
   - Instant rollback via `DISABLE_SURROGATE=true`.
   - Fallback provenance verification (`SIMULATED`, `DETERMINISTIC`).
6. **Telemetry Buffer Invariants:**
   - Memory boundedness (FIFO pruning at 100 entries).
   - Running statistics accuracy (MAE, bias, counts).
7. **Full System Regression:**
   - Run `npm run test:all` (all 10 suites green).
   - Run `npm run build` (0 errors).

---

## 9. Resource Constraints

- **Shadow Execution Overhead:** Target added latency $\le 0.5\text{ ms}$ (measured in-process evaluation is $<0.22\text{ ms}$).
- **RAM Protection:** Telemetry ring buffer capped at 100 items ($\le 50\text{ KB}$ RAM). No unbounded in-memory leak.
- **Zero Heavy Infrastructure:** No Kafka, Redis, or Celery. Pure in-process Node.js telemetry and atomic PostgreSQL persistence.

---

## 10. Risks and Stop Conditions

### Stop Conditions:
1. If shadow evaluation divergence exceeds $0.10\text{ ML}$ ($100\text{ kL}$) on more than $5\%$ of supported scenarios $\to$ Stop rollout, keep surrogate in `SHADOW` mode only.
2. If artifact checksum cannot be verified dynamically $\to$ Refuse activation, fall back to deterministic.
3. If shadow evaluation increases API latency by $> 5\text{ ms}$ $\to$ Disable shadow execution or reduce sample rate.
4. If existing Phase 15/16 decision tests fail $\to$ Roll back immediately.

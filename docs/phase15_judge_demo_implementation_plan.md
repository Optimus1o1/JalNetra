# JALNETRA Phase 15 — Implementation Plan
## Full End-to-End Real-World & Judge Demo Validation

**Agency:** CIPHER — *Decode. Build. Evolve.*  
**Author:** Lead Full-Stack Developer & Systems Architect ([ANIKET NANDI], Kolkata, IST)  
**Date:** October 9, 2026  
**Status:** Approved & Under Execution  

---

## 1. Mission & Scope

Act as principal full-stack engineer and scientific software verification engineer to prepare and certify JALNETRA for **independent judge demonstrations and rigorous technical evaluation**. 

This plan establishes end-to-end operational verification across all 9 core workflows (A through I), proves scientific mass-balance closure, exercises live PostgreSQL/PostGIS integration, validates security and error boundaries, and provides a turnkey judge demo runbook.

---

## 2. Precondition Audit Summary

| Component | Verified Status | Evidence |
|---|---|---|
| **Phase 13 (PostgreSQL + PostGIS)** | **VERIFIED** | Live connection to Supabase PostgreSQL with PostGIS 3.x; GiST indices on `wards` and `catchment_sites`. |
| **Phase 14 (Persistence Cutover)** | **VERIFIED** | Repository layer active with automatic fallback; 20/20 tests passing in `tests/domain_persistence_phase14_tests.mjs`. |
| **Scientific Solvers** | **VERIFIED** | Rational Method ($Q = C \cdot I \cdot A$) + Level-Pool mass balance; 13/13 tests passing in `tests/rainwater_scientific_tests.mjs`. |
| **Phase 17/18 Surrogate Integration** | **VERIFIED** | Certified GBDT surrogate (`mod-surrogate-rw-01`) with SHA-256 integrity check and shadow evaluator. |
| **Existing Regression Battery** | **VERIFIED** | 10 test suites, 202/202 tests currently passing cleanly. |

---

## 3. End-to-End Workflow Validation Plan

### Workflow A: Application Startup & Initial State
- Verify Next.js dev server and production build render landing page (`/`) without runtime errors.
- Confirm database health check returns `status: "HEALTHY"`, `operationalMode: "DATABASE_MODE"`.
- Validate graceful degradation to `FALLBACK_MODE` if database connection string is absent.

### Workflow B: Hydrological Scenario Execution
- Trace end-to-end execution: UI selection → API route → Domain simulation → Sensitivity analysis → Persistence.
- Verify SHA-256 canonical scenario hashing and identical retrieval across sessions.

### Workflow C: Water Balance & Physical Invariants
- Hand-calculate reference benchmarks:
  $$\text{Volume (L)} = \text{Rainfall (mm)} \times \text{Catchment Area } (\text{m}^2) \times C \times \eta$$
- Verify zero negative storage, zero negative runoff, and exact conservation closure:
  $$\text{Inflow} - \text{Outflow} - \Delta\text{Storage} = 0$$

### Workflow D: Rainwater Opportunity Engine
- Exercise `GET /api/v1/opportunities` with site-specific and ward-aggregate parameters.
- Verify conservative standard assumptions: $C = 0.85$, $\eta = 0.85$, 1.0 mm initial abstraction.

### Workflow E: Intervention Planning
- Exercise baseline vs intervention comparative simulations (`POST /api/v1/scenarios`).
- Verify delta impacts: avoided runoff (ML), canal drainage load relief (cumecs), and economic avoided loss (Crores INR).

### Workflow F: Storm Mode
- Exercise `GET /api/v1/storm` across all 12 pilot wards.
- Validate pre-storm tank headroom detection and recommended drawdown calculations.
- Distinguish forecast data (`PREDICTED`) from physical telemetry (`MEASURED`).

### Workflow G: IoT & Sensor Fleet Ingestion
- Exercise `GET /api/v1/sensors` for basin-wide telemetry fleet monitoring.
- Exercise `POST /api/v1/sensors/observations` with Bearer authentication.
- Test rejection of unauthorized (401), invalid (400), and unphysical out-of-bounds (422) telemetry.

### Workflow H: PostgreSQL/PostGIS Persistence
- Query spatial tables directly via node `pg` client.
- Verify GiST index usage on spatial queries (`ST_Contains`, `ST_DWithin`, bounding box envelopes).
- Verify scenario persistence and conflict-free idempotency.

### Workflow I: Security & API Boundaries
- Test Zod validation rejection on malformed JSON, out-of-range rainfall, and negative area.
- Verify absence of private credentials or stack traces in public responses.

---

## 4. Deliverables Checklist

- [x] Precondition audit completed
- [x] `docs/phase15_judge_demo_implementation_plan.md` created
- [ ] Automated end-to-end test suite `tests/judge_demo_e2e_phase15_tests.mjs` implemented
- [ ] `docs/judge_demo_workflow_matrix.md` created
- [ ] `docs/judge_demo_runbook.md` created
- [ ] `docs/scientific_validation_report.md` created
- [ ] `docs/phase15_judge_demo_certification.md` created
- [ ] Full regression battery executed and verified passing
- [ ] Next.js production build verified

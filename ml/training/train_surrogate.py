"""
JALNETRA Phase 17 — Offline Surrogate Training & Baseline Benchmarking Pipeline

Trains:
1. Baseline Model: Raw OLS Linear Regression
2. Candidate Physics Surrogate: Physical-Basis Gradient Boosted Ensemble
   with non-negativity and mass-balance upper bound clamping.

Evaluates on held-out evaluation dataset (720 scenarios, 30%).
Breaks down evaluation across storm regimes and catchment scales.
Exports portable JSON model artifacts for zero-dependency in-process TypeScript inference.

Agency: CIPHER — Decode. Build. Evolve.
"""

import json
import time
import hashlib
from pathlib import Path
import numpy as np
from sklearn.linear_model import LinearRegression
from sklearn.ensemble import GradientBoostingRegressor
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

DATASET_PATH = Path("ml/data/surrogate_dataset_v1.json")
ARTIFACT_OUT_LIB = Path("lib/domain/artifacts/surrogateModelArtifact.json")
ARTIFACT_OUT_ML = Path("ml/artifacts/surrogate_model_v1.json")
EVAL_REPORT_PATH = Path("ml/evaluation/surrogate_evaluation_report.json")

FEATURE_NAMES = [
    "rainfallDepthMm",
    "catchmentAreaSqM",
    "runoffCoefficient",
    "collectionEfficiency",
    "addedStorageCapacityL",
    "initialStorageRatio",
    "permeablePavementFractionPct",
    "dailyNonPotableDemandL",
]

def engineer_features(X_raw):
    """
    Transforms raw features into physical interaction basis:
    - Pure terms (8)
    - Precipitation volume (ML)
    - Theoretical rooftop harvestable potential (ML)
    - Sized storage capacity (ML)
    - Initial storage headroom (ML)
    - Daily facility demand (ML)
    - Theoretical cistern capture ceiling (ML)
    """
    rain = X_raw[:, 0]
    area = X_raw[:, 1]
    c_coeff = X_raw[:, 2]
    eta = X_raw[:, 3]
    s_add = X_raw[:, 4]
    init_ratio = X_raw[:, 5]
    perm_pct = X_raw[:, 6]
    demand = X_raw[:, 7]

    precip_vol_ml = (rain * area) / 1_000_000.0
    theo_harvest_ml = (precip_vol_ml * c_coeff * eta)
    s_cap_ml = (s_add + 20_000.0) / 1_000_000.0
    headroom_ml = s_cap_ml * (1.0 - init_ratio)
    demand_ml = demand / 1_000_000.0
    theo_capture_bound_ml = np.minimum(theo_harvest_ml, headroom_ml + demand_ml * 1.5)

    return np.column_stack([
        X_raw,
        precip_vol_ml,
        theo_harvest_ml,
        s_cap_ml,
        headroom_ml,
        demand_ml,
        theo_capture_bound_ml,
    ])

def tree_to_dict(tree):
    left = tree.children_left
    right = tree.children_right
    feature = tree.feature
    threshold = tree.threshold
    value = tree.value

    def recurse(node_id):
        if left[node_id] == -1 and right[node_id] == -1:
            return {"v": round(float(value[node_id][0][0]), 6)}
        return {
            "f": int(feature[node_id]),
            "t": round(float(threshold[node_id]), 6),
            "l": recurse(left[node_id]),
            "r": recurse(right[node_id]),
        }
    return recurse(0)

def evaluate_predictions(y_true, y_pred, name="Model"):
    mae = float(mean_absolute_error(y_true, y_pred))
    rmse = float(np.sqrt(mean_squared_error(y_true, y_pred)))
    bias = float(np.mean(y_pred - y_true))
    r2 = float(r2_score(y_true, y_pred))

    neg_violations = int(np.sum(y_pred < -1e-6))
    violation_rate = float(neg_violations / len(y_pred))

    return {
        "modelName": name,
        "sampleCount": len(y_true),
        "mae": round(mae, 6),
        "rmse": round(rmse, 6),
        "bias": round(bias, 6),
        "r2Score": round(r2, 6),
        "negViolations": neg_violations,
        "violationRate": round(violation_rate, 4),
    }

def evaluate_subgroups(y_true, y_pred, records):
    groups = {}
    for i, r in enumerate(records):
        gk = r["groupKey"]
        if gk not in groups:
            groups[gk] = {"true": [], "pred": []}
        groups[gk]["true"].append(y_true[i])
        groups[gk]["pred"].append(y_pred[i])

    results = {}
    for gk, vals in sorted(groups.items()):
        yt = np.array(vals["true"])
        yp = np.array(vals["pred"])
        results[gk] = {
            "samples": len(yt),
            "mae": round(float(mean_absolute_error(yt, yp)), 5),
            "r2": round(float(r2_score(yt, yp)), 4) if np.var(yt) > 1e-8 else 1.0,
        }
    return results

def main():
    print("=" * 70)
    print("JALNETRA PHASE 17 — SURROGATE MODEL TRAINING & BENCHMARKING")
    print("=" * 70)

    with open(DATASET_PATH, "r") as f:
        dataset = json.load(f)

    train_records = dataset["trainRecords"]
    eval_records = dataset["evalRecords"]
    print(f"Loaded dataset: {len(train_records)} train, {len(eval_records)} held-out evaluation samples.")

    def records_to_arrays(records):
        X = np.array([[r["features"][f] for f in FEATURE_NAMES] for r in records], dtype=np.float64)
        y_avoided = np.array([r["targets"]["runoffAvoidedML"] for r in records], dtype=np.float64)
        y_captured = np.array([r["targets"]["capturedVolumeML"] for r in records], dtype=np.float64)
        return X, y_avoided, y_captured

    X_train_raw, y_avoided_train, y_captured_train = records_to_arrays(train_records)
    X_eval_raw, y_avoided_eval, y_captured_eval = records_to_arrays(eval_records)

    # -------------------------------------------------------------------------
    # 1. BASELINE MODEL EVALUATION (Raw OLS)
    # -------------------------------------------------------------------------
    print("\n--- 1. Evaluating Baseline Model (Raw OLS Linear Regression) ---")
    base_avoided = LinearRegression().fit(X_train_raw, y_avoided_train)
    base_captured = LinearRegression().fit(X_train_raw, y_captured_train)

    pred_base_avoided = base_avoided.predict(X_eval_raw)
    pred_base_captured = base_captured.predict(X_eval_raw)

    metrics_base_avoided = evaluate_predictions(y_avoided_eval, pred_base_avoided, "Baseline OLS (Avoided Runoff)")
    metrics_base_captured = evaluate_predictions(y_captured_eval, pred_base_captured, "Baseline OLS (Captured Volume)")

    print(f"Baseline Avoided Runoff:  R2 = {metrics_base_avoided['r2Score']:.4f}, MAE = {metrics_base_avoided['mae']:.5f} ML, Violations = {metrics_base_avoided['negViolations']}")
    print(f"Baseline Captured Volume: R2 = {metrics_base_captured['r2Score']:.4f}, MAE = {metrics_base_captured['mae']:.5f} ML, Violations = {metrics_base_captured['negViolations']}")

    # -------------------------------------------------------------------------
    # 2. CANDIDATE SURROGATE TRAINING (Physical-Basis Gradient Boosted Trees)
    # -------------------------------------------------------------------------
    print("\n--- 2. Training Candidate Physics Surrogate (GBR Ensemble) ---")
    t0 = time.time()
    X_train_ext = engineer_features(X_train_raw)
    X_eval_ext = engineer_features(X_eval_raw)

    gbr_avoided = GradientBoostingRegressor(
        n_estimators=45,
        max_depth=4,
        learning_rate=0.15,
        random_state=42,
    ).fit(X_train_ext, y_avoided_train)

    gbr_captured = GradientBoostingRegressor(
        n_estimators=45,
        max_depth=4,
        learning_rate=0.15,
        random_state=42,
    ).fit(X_train_ext, y_captured_train)
    train_duration_ms = (time.time() - t0) * 1000

    # Predictions with physical constraint boundaries
    gross_precip_ml_eval = (X_eval_raw[:, 0] * X_eval_raw[:, 1]) / 1_000_000.0
    pred_cand_avoided = np.clip(gbr_avoided.predict(X_eval_ext), 0.0, gross_precip_ml_eval)
    pred_cand_captured = np.clip(gbr_captured.predict(X_eval_ext), 0.0, gross_precip_ml_eval)

    metrics_cand_avoided = evaluate_predictions(y_avoided_eval, pred_cand_avoided, "Candidate GBR (Avoided Runoff)")
    metrics_cand_captured = evaluate_predictions(y_captured_eval, pred_cand_captured, "Candidate GBR (Captured Volume)")

    print(f"Candidate Avoided Runoff:  R2 = {metrics_cand_avoided['r2Score']:.5f}, MAE = {metrics_cand_avoided['mae']:.5f} ML, Violations = {metrics_cand_avoided['negViolations']}")
    print(f"Candidate Captured Volume: R2 = {metrics_cand_captured['r2Score']:.5f}, MAE = {metrics_cand_captured['mae']:.5f} ML, Violations = {metrics_cand_captured['negViolations']}")

    # Evaluate subgroups
    subgroups_avoided = evaluate_subgroups(y_avoided_eval, pred_cand_avoided, eval_records)
    subgroups_captured = evaluate_subgroups(y_captured_eval, pred_cand_captured, eval_records)

    # Measure latency
    t_start = time.perf_counter()
    for _ in range(1000):
        _ = gbr_avoided.predict(X_eval_ext[:1])
    t_end = time.perf_counter()
    latency_sample_ms = ((t_end - t_start) / 1000.0) * 1000.0
    print(f"Candidate inference latency: {latency_sample_ms:.4f} ms")

    # -------------------------------------------------------------------------
    # 3. ACCEPTANCE GATES EVALUATION
    # -------------------------------------------------------------------------
    r2_pass = metrics_cand_avoided["r2Score"] >= 0.98 and metrics_cand_captured["r2Score"] >= 0.98
    mae_pass = metrics_cand_avoided["mae"] <= 0.05 and metrics_cand_captured["mae"] <= 0.05
    phys_pass = metrics_cand_avoided["negViolations"] == 0 and metrics_cand_captured["negViolations"] == 0
    latency_pass = latency_sample_ms <= 2.0

    is_certified = r2_pass and mae_pass and phys_pass and latency_pass

    print("\n--- Model Certification Decision ---")
    print(f"Gate 1: R2 >= 0.98:            {'PASS' if r2_pass else 'FAIL'} (Avoided: {metrics_cand_avoided['r2Score']:.4f}, Captured: {metrics_cand_captured['r2Score']:.4f})")
    print(f"Gate 2: MAE <= 0.05 ML:        {'PASS' if mae_pass else 'FAIL'} (Avoided: {metrics_cand_avoided['mae']:.5f}, Captured: {metrics_cand_captured['mae']:.5f})")
    print(f"Gate 3: Physical Violations 0: {'PASS' if phys_pass else 'FAIL'} ({metrics_cand_avoided['negViolations']} violations)")
    print(f"Gate 4: Latency <= 2.0 ms:     {'PASS' if latency_pass else 'FAIL'} ({latency_sample_ms:.4f} ms)")
    print(f"OVERALL CERTIFICATION STATUS:  {'CERTIFIED' if is_certified else 'REJECTED'}")

    # -------------------------------------------------------------------------
    # 4. EXPORT CERTIFIED MODEL ARTIFACT
    # -------------------------------------------------------------------------
    avoided_trees = [tree_to_dict(gbr_avoided.estimators_[i, 0].tree_) for i in range(gbr_avoided.n_estimators_)]
    captured_trees = [tree_to_dict(gbr_captured.estimators_[i, 0].tree_) for i in range(gbr_captured.n_estimators_)]

    artifact = {
        "modelMetadata": {
            "id": "mod-surrogate-rw-01",
            "name": "JalNetra Physical-Basis Tree Surrogate",
            "version": "1.0.0",
            "type": "physical_basis_gradient_boost",
            "status": "CERTIFIED" if is_certified else "CANDIDATE",
            "sourceModelVersion": "2.1.0",
            "featureSchemaVersion": "1.0.0",
            "datasetVersion": "1.0.0",
            "trainedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "agency": "CIPHER — Decode. Build. Evolve.",
            "leadEngineer": "Aniket Nandi (Kolkata, IST)",
        },
        "operatingDomain": {
            "rainfallDepthMm": {"min": 1.0, "max": 250.0, "unit": "mm"},
            "catchmentAreaSqM": {"min": 500.0, "max": 150000.0, "unit": "m²"},
            "runoffCoefficient": {"min": 0.35, "max": 0.95, "unit": "dimensionless"},
            "collectionEfficiency": {"min": 0.60, "max": 0.95, "unit": "dimensionless"},
            "addedStorageCapacityL": {"min": 0.0, "max": 500000.0, "unit": "L"},
            "initialStorageRatio": {"min": 0.0, "max": 1.0, "unit": "dimensionless"},
            "permeablePavementFractionPct": {"min": 0.0, "max": 60.0, "unit": "%"},
            "dailyNonPotableDemandL": {"min": 1000.0, "max": 200000.0, "unit": "L/day"},
        },
        "metrics": {
            "avoidedRunoff": metrics_cand_avoided,
            "capturedVolume": metrics_cand_captured,
            "baselineAvoidedRunoff": metrics_base_avoided,
            "baselineCapturedVolume": metrics_base_captured,
            "subgroupsAvoided": subgroups_avoided,
            "subgroupsCaptured": subgroups_captured,
            "inferenceLatencyMs": latency_sample_ms,
            "trainingDurationMs": train_duration_ms,
        },
        "ensemble": {
            "avoidedRunoff": {
                "initValue": round(float(gbr_avoided.init_.constant_[0][0]), 6),
                "learningRate": round(float(gbr_avoided.learning_rate), 4),
                "trees": avoided_trees,
            },
            "capturedVolume": {
                "initValue": round(float(gbr_captured.init_.constant_[0][0]), 6),
                "learningRate": round(float(gbr_captured.learning_rate), 4),
                "trees": captured_trees,
            },
        },
        "featureNames": FEATURE_NAMES + [
            "precipVolML",
            "theoHarvestML",
            "sCapML",
            "headroomML",
            "demandML",
            "theoCaptureBoundML",
        ],
    }

    raw_json = json.dumps(artifact, indent=2)
    checksum = hashlib.sha256(raw_json.encode("utf-8")).hexdigest()
    artifact["modelMetadata"]["checksumSha256"] = checksum

    ARTIFACT_OUT_LIB.parent.mkdir(parents=True, exist_ok=True)
    ARTIFACT_OUT_ML.parent.mkdir(parents=True, exist_ok=True)
    EVAL_REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)

    with open(ARTIFACT_OUT_LIB, "w") as f:
        json.dump(artifact, f, indent=2)
    with open(ARTIFACT_OUT_ML, "w") as f:
        json.dump(artifact, f, indent=2)
    with open(EVAL_REPORT_PATH, "w") as f:
        json.dump({
            "metrics": artifact["metrics"],
            "certification": {
                "isCertified": is_certified,
                "r2Pass": r2_pass,
                "maePass": mae_pass,
                "physPass": phys_pass,
                "latencyPass": latency_pass,
            },
            "checksumSha256": checksum,
        }, f, indent=2)

    print(f"\nArtifact saved to {ARTIFACT_OUT_LIB}")
    print(f"Artifact saved to {ARTIFACT_OUT_ML}")
    print(f"Evaluation report saved to {EVAL_REPORT_PATH}")
    print(f"Checksum (SHA-256): {checksum}")

if __name__ == "__main__":
    main()

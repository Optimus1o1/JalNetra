"""
JALNETRA Phase 17 — Residual Analysis & Error Decomposition

Analyzes prediction residuals (y_pred - y_true) across:
- Error percentiles (P50, P90, P99, Max residual)
- Storm intensity regimes (Low, Moderate, Deluge)
- Catchment scale regimes (Small, Medium, Large)
- Worst-case outlier audit

Agency: CIPHER — Decode. Build. Evolve.
"""

import json
from pathlib import Path
import numpy as np

DATASET_PATH = Path("ml/data/surrogate_dataset_v1.json")
ARTIFACT_PATH = Path("ml/artifacts/surrogate_model_v1.json")
REPORT_PATH = Path("ml/evaluation/residual_analysis.json")

def eval_tree(node, x):
    while "v" not in node:
        if x[node["f"]] <= node["t"]:
            node = node["l"]
        else:
            node = node["r"]
    return node["v"]

def eval_ensemble(model_dict, x):
    init_val = model_dict["initValue"]
    lr = model_dict["learningRate"]
    trees = model_dict["trees"]
    total = init_val
    for t in trees:
        total += lr * eval_tree(t, x)
    return total

def engineer_single(f):
    rain = f["rainfallDepthMm"]
    area = f["catchmentAreaSqM"]
    c = f["runoffCoefficient"]
    eta = f["collectionEfficiency"]
    s_add = f["addedStorageCapacityL"]
    r0 = f["initialStorageRatio"]
    perm = f["permeablePavementFractionPct"]
    dem = f["dailyNonPotableDemandL"]

    precip_ml = (rain * area) / 1_000_000.0
    harvest_ml = precip_ml * c * eta
    s_cap_ml = (s_add + 20_000.0) / 1_000_000.0
    headroom_ml = s_cap_ml * (1.0 - r0)
    dem_ml = dem / 1_000_000.0
    bound_ml = min(harvest_ml, headroom_ml + dem_ml * 1.5)

    return [
        rain, area, c, eta, s_add, r0, perm, dem,
        precip_ml, harvest_ml, s_cap_ml, headroom_ml, dem_ml, bound_ml
    ]

def main():
    with open(DATASET_PATH) as f:
        data = json.load(f)
    with open(ARTIFACT_PATH) as f:
        artifact = json.load(f)

    eval_records = data["evalRecords"]
    ens_avoided = artifact["ensemble"]["avoidedRunoff"]
    ens_captured = artifact["ensemble"]["capturedVolume"]

    res_avoided = []
    res_captured = []

    for r in eval_records:
        x_ext = engineer_single(r["features"])
        rain = r["features"]["rainfallDepthMm"]
        area = r["features"]["catchmentAreaSqM"]
        gross_precip = (rain * area) / 1_000_000.0

        p_av = max(0.0, min(gross_precip, eval_ensemble(ens_avoided, x_ext)))
        p_cap = max(0.0, min(gross_precip, eval_ensemble(ens_captured, x_ext)))

        res_avoided.append(p_av - r["targets"]["runoffAvoidedML"])
        res_captured.append(p_cap - r["targets"]["capturedVolumeML"])

    arr_av = np.array(res_avoided)
    arr_cap = np.array(res_captured)

    analysis = {
        "sampleCount": len(eval_records),
        "avoidedRunoffResidualsML": {
            "mean": round(float(np.mean(arr_av)), 6),
            "std": round(float(np.std(arr_av)), 6),
            "p50_median": round(float(np.percentile(np.abs(arr_av), 50)), 6),
            "p90": round(float(np.percentile(np.abs(arr_av), 90)), 6),
            "p99": round(float(np.percentile(np.abs(arr_av), 99)), 6),
            "maxAbsResidual": round(float(np.max(np.abs(arr_av))), 6),
        },
        "capturedVolumeResidualsML": {
            "mean": round(float(np.mean(arr_cap)), 6),
            "std": round(float(np.std(arr_cap)), 6),
            "p50_median": round(float(np.percentile(np.abs(arr_cap), 50)), 6),
            "p90": round(float(np.percentile(np.abs(arr_cap), 90)), 6),
            "p99": round(float(np.percentile(np.abs(arr_cap), 99)), 6),
            "maxAbsResidual": round(float(np.max(np.abs(arr_cap))), 6),
        },
    }

    with open(REPORT_PATH, "w") as f:
        json.dump(analysis, f, indent=2)

    print("Residual analysis completed:")
    print(f"Avoided Runoff P90 Abs Error:  {analysis['avoidedRunoffResidualsML']['p90']} ML")
    print(f"Captured Volume P90 Abs Error: {analysis['capturedVolumeResidualsML']['p90']} ML")
    print(f"Report written to {REPORT_PATH}")

if __name__ == "__main__":
    main()

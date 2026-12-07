"""Serve Penny's three high-risk models and the dashboard bundle."""

from __future__ import annotations

import json
import os
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(os.environ.get("PENNY_ARTIFACTS", ROOT / "artifacts"))

app = FastAPI(title="Penny Risk Desk", version="1.0.0")
app.add_middleware(GZipMiddleware, minimum_size=500)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def ensure_cors_header(request, call_next):
    response = await call_next(request)
    response.headers.setdefault("Access-Control-Allow-Origin", "*")
    return response

_bundle: dict | None = None
_bundle_bytes: bytes | None = None
_models: dict | None = None


def load() -> tuple[dict, dict]:
    global _bundle, _bundle_bytes, _models
    if _bundle is None or _models is None:
        dashboard_path = OUT / "dashboard.json"
        model_path = OUT / "models.joblib"
        if not dashboard_path.exists() or not model_path.exists():
            raise RuntimeError("Model artifacts are missing. Run api/train.py first.")
        _bundle_bytes = dashboard_path.read_bytes()
        _bundle = json.loads(_bundle_bytes.decode("utf-8"))
        _models = joblib.load(model_path)
    return _bundle, _models


VALID_TYPES = {"Stock Index", "Currency", "Commodity", "Cryptocurrency"}
SENSITIVITY_KEYS = [
    "vol_21d",
    "vol_5d",
    "drawdown",
    "dist_from_high_252",
    "rsi_14",
    "ret_21d",
    "ret_5d",
    "close_to_ma200",
    "log_ret_1d",
    "range_pct",
]


class PredictRequest(BaseModel):
    symbol: str
    overrides: dict[str, float | str] = Field(default_factory=dict)


class BatchShockRequest(BaseModel):
    overrides: dict[str, float] = Field(default_factory=dict)
    mode: str = "delta"
    asset_type: str | None = None


def _clamp_feature(key: str, value: float) -> float:
    if key in ("vol_5d", "vol_21d", "vol_ratio", "range_pct"):
        return max(0.005, value)
    if key in ("drawdown", "dist_from_high_252"):
        return min(0.0, max(-0.99, value))
    if key == "rsi_14":
        return min(99.0, max(1.0, value))
    return value


@app.get("/api/health")
def health(response: Response) -> dict:
    bundle, pack = load()
    response.headers["Cache-Control"] = "no-store"
    return {
        "status": "ok",
        "models": list(pack["models"]),
        "assets": bundle["dataset"]["assets"],
        "test_end": bundle["dataset"]["test_end"],
    }


@app.get("/api/dashboard")
def dashboard() -> Response:
    load()
    return Response(
        content=_bundle_bytes,
        media_type="application/json",
        headers={
            "Access-Control-Allow-Origin": "*",
            "Vary": "Accept-Encoding",
            "Cache-Control": "public, max-age=120, stale-while-revalidate=3600",
        },
    )


@app.post("/api/predict")
def predict(body: PredictRequest, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    bundle, pack = load()
    asset = next((item for item in bundle["assets"] if item["symbol"] == body.symbol), None)
    if asset is None:
        raise HTTPException(status_code=404, detail=f"Unknown symbol: {body.symbol}")

    columns = bundle["feature_columns"]
    base_features = dict(asset["latest"]["features"])
    row = dict(base_features)
    unknown = [key for key in body.overrides if key not in columns]
    if unknown:
        raise HTTPException(status_code=422, detail=f"Unknown features: {', '.join(unknown)}")
    for key, value in body.overrides.items():
        if key == "asset_type":
            if value not in VALID_TYPES:
                raise HTTPException(status_code=422, detail=f"Invalid asset_type: {value}")
            row[key] = str(value)
        else:
            row[key] = float(value)

    frame = pd.DataFrame([row]).reindex(columns=columns)
    scores = {}
    probs_now = {}
    for name, model in pack["models"].items():
        probability = float(model.predict_proba(frame)[0, 1])
        threshold = float(pack["thresholds"][name])
        base_prob = float(asset["latest"]["scores"][name]["probability"])
        probs_now[name] = probability
        scores[name] = {
            "probability": round(probability, 4),
            "threshold": round(threshold, 4),
            "flag": bool(probability >= threshold),
            "delta": round(probability - base_prob, 4),
        }

    # Counterfactual single-feature leave-out contribution for active overrides
    changed_keys = [k for k, v in body.overrides.items() if base_features.get(k) != row.get(k)]
    override_effects = []
    if changed_keys:
        cf_rows = []
        for k in changed_keys:
            cf = dict(row)
            cf[k] = base_features[k]
            cf_rows.append(cf)
        cf_frame = pd.DataFrame(cf_rows).reindex(columns=columns)
        cf_probs = {name: model.predict_proba(cf_frame)[:, 1] for name, model in pack["models"].items()}
        best_model_name = bundle["models"][0]["name"]
        for i, k in enumerate(changed_keys):
            effects = {
                name: round(probs_now[name] - float(cf_probs[name][i]), 4)
                for name in pack["models"]
            }
            override_effects.append(
                {
                    "feature": k,
                    "effect": effects[best_model_name],
                    "effects": effects,
                }
            )
        override_effects.sort(key=lambda item: abs(item["effect"]), reverse=True)

    # Local +1 SD sensitivity probe on key risk drivers
    bounds = bundle.get("feature_bounds", {})
    probe_keys = [k for k in SENSITIVITY_KEYS if k in columns and k in bounds]
    sensitivities = []
    if probe_keys:
        probe_rows = []
        for k in probe_keys:
            step = float(bounds[k].get("std") or 0.05)
            p_row = dict(row)
            p_row[k] = _clamp_feature(k, float(p_row[k]) + step) if p_row.get(k) is not None else step
            probe_rows.append(p_row)
        probe_frame = pd.DataFrame(probe_rows).reindex(columns=columns)
        best_model_name = bundle["models"][0]["name"]
        best_probs = pack["models"][best_model_name].predict_proba(probe_frame)[:, 1]
        for i, k in enumerate(probe_keys):
            sensitivities.append(
                {
                    "feature": k,
                    "step": round(float(bounds[k].get("std") or 0.05), 4),
                    "delta_best": round(float(best_probs[i]) - probs_now[best_model_name], 4),
                }
            )
        sensitivities.sort(key=lambda item: abs(item["delta_best"]), reverse=True)

    return {
        "symbol": body.symbol,
        "overrides": body.overrides,
        "scores": scores,
        "override_effects": override_effects,
        "sensitivities": sensitivities[:8],
    }


@app.post("/api/batch-shock")
def batch_shock(body: BatchShockRequest, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    bundle, pack = load()
    if body.mode not in ("delta", "set"):
        raise HTTPException(status_code=422, detail="mode must be 'delta' or 'set'")
    columns = bundle["feature_columns"]
    unknown = [k for k in body.overrides if k not in columns or k == "asset_type"]
    if unknown:
        raise HTTPException(status_code=422, detail=f"Invalid numeric shock features: {', '.join(unknown)}")

    pool = [
        a for a in bundle["assets"]
        if not body.asset_type or body.asset_type == "All" or a["type"] == body.asset_type
    ]
    if not pool:
        return {"assets": [], "summary": {}}

    shock_rows = []
    for asset in pool:
        row = dict(asset["latest"]["features"])
        for k, val in body.overrides.items():
            cur = float(row.get(k) or 0.0)
            nxt = cur + float(val) if body.mode == "delta" else float(val)
            row[k] = _clamp_feature(k, nxt)
        shock_rows.append(row)

    frame = pd.DataFrame(shock_rows).reindex(columns=columns)
    all_probs = {name: model.predict_proba(frame)[:, 1] for name, model in pack["models"].items()}

    results = []
    model_names = [m["name"] for m in bundle["models"]]
    summary = {m: {"before_flagged": 0, "after_flagged": 0, "flipped_to_flag": 0, "flipped_to_pass": 0} for m in model_names}
    cons_before = 0
    cons_after = 0

    for i, asset in enumerate(pool):
        before_cons = 0
        after_cons = 0
        after_scores = {}
        deltas = []
        for m in model_names:
            thr = float(pack["thresholds"][m])
            b_info = asset["latest"]["scores"][m]
            b_flag = bool(b_info["flag"])
            a_prob = float(all_probs[m][i])
            a_flag = bool(a_prob >= thr)
            if b_flag:
                summary[m]["before_flagged"] += 1
                before_cons += 1
            if a_flag:
                summary[m]["after_flagged"] += 1
                after_cons += 1
            if not b_flag and a_flag:
                summary[m]["flipped_to_flag"] += 1
            elif b_flag and not a_flag:
                summary[m]["flipped_to_pass"] += 1
            after_scores[m] = {
                "probability": round(a_prob, 4),
                "flag": a_flag,
                "delta": round(a_prob - float(b_info["probability"]), 4),
            }
            deltas.append(a_prob - float(b_info["probability"]))
        if before_cons >= 2:
            cons_before += 1
        if after_cons >= 2:
            cons_after += 1
        results.append(
            {
                "symbol": asset["symbol"],
                "name": asset["name"],
                "type": asset["type"],
                "before_cons": before_cons,
                "after_cons": after_cons,
                "avg_delta": round(float(np.mean(deltas)), 4),
                "after": after_scores,
            }
        )

    return {
        "mode": body.mode,
        "overrides": body.overrides,
        "count": len(pool),
        "consensus": {"before_2plus": cons_before, "after_2plus": cons_after},
        "summary": summary,
        "assets": results,
    }

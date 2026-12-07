"""Serve Penny's three high-risk models and the dashboard bundle."""

from __future__ import annotations

import json
import os
from pathlib import Path

import joblib
import pandas as pd
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(os.environ.get("PENNY_ARTIFACTS", ROOT / "artifacts"))

app = FastAPI(title="Penny Risk Desk", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

_bundle: dict | None = None
_models: dict | None = None


def load() -> tuple[dict, dict]:
    global _bundle, _models
    if _bundle is None or _models is None:
        dashboard_path = OUT / "dashboard.json"
        model_path = OUT / "models.joblib"
        if not dashboard_path.exists() or not model_path.exists():
            raise RuntimeError("Model artifacts are missing. Run api/train.py first.")
        _bundle = json.loads(dashboard_path.read_text(encoding="utf-8"))
        _models = joblib.load(model_path)
    return _bundle, _models


class PredictRequest(BaseModel):
    symbol: str
    overrides: dict[str, float] = Field(default_factory=dict)


@app.get("/api/health")
def health() -> dict:
    bundle, pack = load()
    return {
        "status": "ok",
        "models": list(pack["models"]),
        "assets": bundle["dataset"]["assets"],
        "test_end": bundle["dataset"]["test_end"],
    }


@app.get("/api/dashboard")
def dashboard() -> dict:
    bundle, _pack = load()
    return bundle


@app.post("/api/predict")
def predict(body: PredictRequest) -> dict:
    bundle, pack = load()
    asset = next((item for item in bundle["assets"] if item["symbol"] == body.symbol), None)
    if asset is None:
        raise HTTPException(status_code=404, detail=f"Unknown symbol: {body.symbol}")

    columns = bundle["feature_columns"]
    row = dict(asset["latest"]["features"])
    unknown = [key for key in body.overrides if key not in columns]
    if unknown:
        raise HTTPException(status_code=422, detail=f"Unknown features: {', '.join(unknown)}")
    for key, value in body.overrides.items():
        if key == "asset_type":
            continue
        row[key] = value

    frame = pd.DataFrame([row]).reindex(columns=columns)
    scores = {}
    for name, model in pack["models"].items():
        probability = float(model.predict_proba(frame)[0, 1])
        threshold = float(pack["thresholds"][name])
        scores[name] = {
            "probability": round(probability, 4),
            "threshold": round(threshold, 4),
            "flag": bool(probability >= threshold),
        }
    return {"symbol": body.symbol, "overrides": body.overrides, "scores": scores}

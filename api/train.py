"""Fit the three Penny high-risk classifiers and write a dashboard bundle.

Hyperparameters are the winners of the time-series random search in
notebooks/high_risk_models.ipynb. Thresholds are chosen again here, on the
last 20% of training dates, by F1 of the positive class — never on the test set.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.base import clone
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    precision_recall_curve,
    precision_score,
    recall_score,
    roc_auc_score,
    roc_curve,
)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from xgboost import XGBClassifier

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get("PENNY_DATA", ROOT / "data"))
OUT = Path(os.environ.get("PENNY_ARTIFACTS", ROOT / "artifacts"))
ASSETS_PATH = Path(__file__).resolve().parent / "assets.json"

TARGET = "target_high_risk"
DROP_COLS = [
    "date",
    "symbol",
    "asset_name",
    "target_up_next",
    "target_up_21d",
    "target_high_risk",
    "is_stock",
    "is_currency",
    "is_commodity",
    "is_cryptocurrency",
]
N_CV_FOLDS = 3
CV_GAP_DAYS = 5
VALID_FRACTION = 0.20
RANDOM_STATE = 42
STEP = 5
N_JOBS = int(os.environ.get("PENNY_N_JOBS", "2"))

# Published notebook run (notebooks/high_risk_models.ipynb & high_risk_results.csv).
REPORTED = [
    {
        "name": "Random Forest",
        "cv_roc_auc": 0.7696,
        "threshold": 0.4422,
        "train_roc_auc": 0.9096,
        "accuracy": 0.8462,
        "roc_auc": 0.8459,
        "f1": 0.5392,
        "precision": 0.4705,
        "recall": 0.6313,
    },
    {
        "name": "XGBoost",
        "cv_roc_auc": 0.7679,
        "threshold": 0.5363,
        "train_roc_auc": 0.8724,
        "accuracy": 0.8596,
        "roc_auc": 0.8373,
        "f1": 0.5296,
        "precision": 0.5067,
        "recall": 0.5546,
    },
    {
        "name": "Logistic Regression",
        "cv_roc_auc": 0.7501,
        "threshold": 0.4513,
        "train_roc_auc": 0.7844,
        "accuracy": 0.8131,
        "roc_auc": 0.8016,
        "f1": 0.4521,
        "precision": 0.3882,
        "recall": 0.5410,
    },
]

MODEL_PARAMS = {
    "Logistic Regression": {"C": 10, "class_weight": "balanced", "max_iter": 1000},
    "Random Forest": {
        "n_estimators": 200,
        "max_depth": 12,
        "min_samples_leaf": 10,
        "max_features": "log2",
        "max_samples": 0.5,
        "class_weight": "balanced_subsample",
    },
    "XGBoost": {
        "n_estimators": 200,
        "max_depth": 4,
        "learning_rate": 0.05,
        "subsample": 0.8,
        "colsample_bytree": 0.8,
        "min_child_weight": 5,
    },
}


def log(message: str) -> None:
    print(message, flush=True)


def num(value) -> float | None:
    if value is None or isinstance(value, str):
        return None
    try:
        if pd.isna(value):
            return None
    except TypeError:
        pass
    return round(float(value), 6)


def json_value(value):
    if isinstance(value, str):
        return value
    return num(value)


def load_frame(path: Path) -> pd.DataFrame:
    frame = pd.read_csv(path, parse_dates=["date"])
    frame = frame.dropna(subset=[TARGET]).reset_index(drop=True)
    return frame


def make_xy(frame: pd.DataFrame) -> tuple[pd.DataFrame, pd.Series]:
    features = frame.drop(columns=DROP_COLS).replace([np.inf, -np.inf], np.nan)
    target = frame[TARGET].astype(int)
    return features, target


def build_pipeline(model, numeric_features: list[str], categorical_features: list[str]) -> Pipeline:
    numeric = Pipeline(
        [
            ("imputer", SimpleImputer(strategy="median")),
            ("scaler", StandardScaler()),
        ]
    )
    categorical = Pipeline(
        [
            ("imputer", SimpleImputer(strategy="most_frequent")),
            ("encoder", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
        ]
    )
    preprocessor = ColumnTransformer(
        [
            ("num", numeric, numeric_features),
            ("cat", categorical, categorical_features),
        ]
    )
    return Pipeline([("preprocessor", preprocessor), ("model", model)])


def time_splits(dates: pd.Series, n_folds: int = N_CV_FOLDS, gap_days: int = CV_GAP_DAYS):
    """Expanding-window splits by calendar date with a 5-day gap matching the notebook."""
    unique_dates = np.sort(dates.unique())
    chunks = np.array_split(unique_dates, n_folds + 1)
    splits = []
    meta = []
    for i in range(1, len(chunks)):
        val_dates = chunks[i]
        train_dates = unique_dates[unique_dates < val_dates[0]][:-gap_days]
        tr_idx = np.flatnonzero(dates.isin(train_dates).to_numpy())
        va_idx = np.flatnonzero(dates.isin(val_dates).to_numpy())
        splits.append((tr_idx, va_idx))
        meta.append(
            {
                "fold": i,
                "train_rows": int(len(tr_idx)),
                "val_rows": int(len(va_idx)),
                "val_start": pd.Timestamp(val_dates[0]).date().isoformat(),
                "val_end": pd.Timestamp(val_dates[-1]).date().isoformat(),
            }
        )
    return splits, meta


def best_f1_threshold(y_true: pd.Series, proba: np.ndarray) -> float:
    precision, recall, thresholds = precision_recall_curve(y_true, proba)
    if len(thresholds) == 0:
        return 0.5
    f1 = 2 * precision[:-1] * recall[:-1] / (precision[:-1] + recall[:-1] + 1e-12)
    return float(thresholds[int(np.argmax(f1))])


def evaluate(y_true, proba, threshold: float) -> dict:
    pred = (proba >= threshold).astype(int)
    tn, fp, fn, tp = confusion_matrix(y_true, pred, labels=[0, 1]).ravel()
    auc = round(float(roc_auc_score(y_true, proba)), 4) if len(np.unique(y_true)) > 1 else None
    return {
        "accuracy": round(float(accuracy_score(y_true, pred)), 4),
        "roc_auc": auc,
        "f1": round(float(f1_score(y_true, pred, zero_division=0)), 4),
        "precision": round(float(precision_score(y_true, pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, pred, zero_division=0)), 4),
        "confusion": {"tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp)},
    }


def sample_curve(x: np.ndarray, y: np.ndarray, points: int = 44) -> list[list[float]]:
    if len(x) <= points:
        idx = np.arange(len(x))
    else:
        idx = np.unique(np.round(np.linspace(0, len(x) - 1, points)).astype(int))
    return [[round(float(x[i]), 4), round(float(y[i]), 4)] for i in idx]


def curve_points(y_true: pd.Series, proba: np.ndarray) -> dict:
    fpr, tpr, _ = roc_curve(y_true, proba)
    prec, rec, _ = precision_recall_curve(y_true, proba)
    return {
        "roc": sample_curve(fpr, tpr),
        "pr": sample_curve(rec[::-1], prec[::-1]),
    }


def importance_rows(pipe: Pipeline) -> list[dict]:
    names = pipe.named_steps["preprocessor"].get_feature_names_out()
    estimator = pipe.named_steps["model"]
    if hasattr(estimator, "feature_importances_"):
        values = estimator.feature_importances_
    elif hasattr(estimator, "coef_"):
        values = np.abs(estimator.coef_[0])
    else:
        return []
    series = pd.Series(values, index=[name.split("__", 1)[-1] for name in names])
    series = series.groupby(level=0).sum().sort_values(ascending=False)
    total = float(series.sum()) or 1.0
    top = series.head(15)
    return [
        {"feature": feature, "value": round(float(value), 4), "share": round(float(value) / total, 4)}
        for feature, value in top.items()
    ]


def downsample(frame: pd.DataFrame) -> pd.DataFrame:
    picked = frame.iloc[::STEP]
    if picked.index[-1] != frame.index[-1]:
        picked = pd.concat([picked, frame.iloc[[-1]]])
    return picked


def main() -> None:
    meta = json.loads(ASSETS_PATH.read_text(encoding="utf-8"))
    train = load_frame(DATA / "train.csv")
    test = load_frame(DATA / "test.csv")
    last_rows = train.groupby("symbol")["date"].idxmax()
    train = train.drop(index=last_rows).reset_index(drop=True)

    log(
        f"Train {train.shape[0]:,} rows {train['date'].min().date()} -> {train['date'].max().date()} | "
        f"Test {test.shape[0]:,} rows {test['date'].min().date()} -> {test['date'].max().date()}"
    )

    x_train, y_train = make_xy(train)
    x_test, y_test = make_xy(test)
    numeric_features = x_train.select_dtypes(include="number").columns.tolist()
    categorical_features = x_train.select_dtypes(exclude="number").columns.tolist()
    log(f"Features: {len(numeric_features)} numeric, {len(categorical_features)} categorical")

    pos_weight = float((y_train == 0).sum() / (y_train == 1).sum())
    specs = {
        "Logistic Regression": LogisticRegression(
            C=10, max_iter=1000, class_weight="balanced", random_state=RANDOM_STATE
        ),
        "Random Forest": RandomForestClassifier(
            n_estimators=200,
            max_depth=12,
            min_samples_leaf=10,
            max_features="log2",
            max_samples=0.5,
            class_weight="balanced_subsample",
            random_state=RANDOM_STATE,
            n_jobs=N_JOBS,
        ),
        "XGBoost": XGBClassifier(
            n_estimators=200,
            max_depth=4,
            learning_rate=0.05,
            subsample=0.8,
            colsample_bytree=0.8,
            min_child_weight=5,
            scale_pos_weight=pos_weight,
            eval_metric="logloss",
            random_state=RANDOM_STATE,
            n_jobs=N_JOBS,
        ),
    }

    cv_splits, cv_meta = time_splits(train["date"])
    unique_dates = np.sort(train["date"].unique())
    cut_date = unique_dates[int(len(unique_dates) * (1 - VALID_FRACTION))]
    fit_idx = train["date"] < cut_date
    val_idx = train["date"] >= cut_date
    log(f"Threshold slice starts {pd.Timestamp(cut_date).date()} ({int(val_idx.sum()):,} rows)")

    models: dict = {}
    cards = []
    test_proba: dict[str, np.ndarray] = {}

    for name, estimator in specs.items():
        log(f"Evaluating 3-fold expanding CV for {name}...")
        fold_aucs = []
        for tr_idx, va_idx in cv_splits:
            fold_pipe = build_pipeline(clone(estimator), numeric_features, categorical_features)
            fold_pipe.fit(x_train.iloc[tr_idx], y_train.iloc[tr_idx])
            fold_prob = fold_pipe.predict_proba(x_train.iloc[va_idx])[:, 1]
            fold_aucs.append(float(roc_auc_score(y_train.iloc[va_idx], fold_prob)))
        cv_roc_auc = round(float(np.mean(fold_aucs)), 4)

        log(f"Fitting {name} for threshold selection...")
        scout = build_pipeline(clone(estimator), numeric_features, categorical_features)
        scout.fit(x_train.loc[fit_idx], y_train.loc[fit_idx])
        threshold = best_f1_threshold(y_train.loc[val_idx], scout.predict_proba(x_train.loc[val_idx])[:, 1])

        log(f"Refitting {name} on the full train set...")
        model = build_pipeline(clone(estimator), numeric_features, categorical_features)
        model.fit(x_train, y_train)
        p_train = model.predict_proba(x_train)[:, 1]
        p_test = model.predict_proba(x_test)[:, 1]
        train_metrics = evaluate(y_train, p_train, threshold)
        test_metrics = evaluate(y_test, p_test, threshold)
        models[name] = model
        test_proba[name] = p_test
        cards.append(
            {
                "name": name,
                "cv_roc_auc": cv_roc_auc,
                "cv_folds": [round(score, 4) for score in fold_aucs],
                "threshold": round(threshold, 4),
                "train_roc_auc": train_metrics["roc_auc"],
                **test_metrics,
                "params": MODEL_PARAMS[name],
                "curves": curve_points(y_test, p_test),
                "importance": importance_rows(model),
            }
        )
        log(
            f"{name}: CV ROC-AUC {cv_roc_auc:.4f} | threshold {threshold:.4f} | "
            f"test ROC-AUC {test_metrics['roc_auc']:.4f} | F1 {test_metrics['f1']:.4f}"
        )

    cards.sort(key=lambda card: card["roc_auc"], reverse=True)
    scored = test.copy()
    for name, proba in test_proba.items():
        scored[name] = proba

    assets = []
    for symbol, group in scored.groupby("symbol", sort=False):
        group = group.sort_values("date")
        info = meta.get(symbol, {})
        latest = group.iloc[-1]
        sample = downsample(group)
        feature_row = make_xy(group)[0].iloc[-1]
        scores = {}
        test_stats = {}
        for card in cards:
            probability = float(latest[card["name"]])
            scores[card["name"]] = {
                "probability": round(probability, 4),
                "flag": bool(probability >= card["threshold"]),
            }
            m = evaluate(group[TARGET].astype(int), group[card["name"]].to_numpy(), card["threshold"])
            test_stats[card["name"]] = {
                "roc_auc": m["roc_auc"],
                "f1": m["f1"],
                "accuracy": m["accuracy"],
            }
        assets.append(
            {
                "symbol": symbol,
                "name": info.get("name", str(latest["asset_name"])),
                "type": info.get("type", str(latest["asset_type"])),
                "country": info.get("country", "Global"),
                "region": info.get("region", "Global"),
                "unit": info.get("unit", ""),
                "test_stats": {
                    "rows": int(len(group)),
                    "positive_rate": round(float(group[TARGET].mean()), 4),
                    "models": test_stats,
                },
                "latest": {
                    "date": pd.Timestamp(latest["date"]).date().isoformat(),
                    "close": num(latest["close"]),
                    "label": int(latest[TARGET]),
                    "drawdown": num(latest["drawdown"]),
                    "vol_21d": num(latest["vol_21d"]),
                    "rsi_14": num(latest["rsi_14"]),
                    "ret_21d": num(latest["ret_21d"]),
                    "features": {key: json_value(value) for key, value in feature_row.items()},
                    "scores": scores,
                },
                "series": {
                    "date": [pd.Timestamp(value).date().isoformat() for value in sample["date"]],
                    "close": [num(value) for value in sample["close"]],
                    "drawdown": [num(value) for value in sample["drawdown"]],
                    "vol_21d": [num(value) for value in sample["vol_21d"]],
                    "label": [int(value) for value in sample[TARGET]],
                    "proba": {
                        card["name"]: [round(float(value), 4) for value in sample[card["name"]]]
                        for card in cards
                    },
                },
            }
        )

    best = cards[0]["name"]
    assets.sort(key=lambda asset: asset["latest"]["scores"][best]["probability"], reverse=True)

    by_type = []
    for asset_type, group in scored.groupby("asset_type"):
        type_models = {}
        for card in cards:
            m = evaluate(group[TARGET].astype(int), group[card["name"]].to_numpy(), card["threshold"])
            type_models[card["name"]] = {
                "roc_auc": m["roc_auc"],
                "f1": m["f1"],
                "accuracy": m["accuracy"],
            }
        by_type.append(
            {
                "type": str(asset_type),
                "assets": int(group["symbol"].nunique()),
                "rows": int(len(group)),
                "positive_rate": round(float(group[TARGET].mean()), 4),
                "models": type_models,
            }
        )

    dashboard = {
        "dataset": {
            "name": "Penny",
            "target": TARGET,
            "assets": int(scored["symbol"].nunique()),
            "train_rows": int(len(train)),
            "test_rows": int(len(test)),
            "valid_rows": int(val_idx.sum()),
            "valid_start": pd.Timestamp(cut_date).date().isoformat(),
            "cv_folds": cv_meta,
            "train_start": train["date"].min().date().isoformat(),
            "train_end": train["date"].max().date().isoformat(),
            "test_start": test["date"].min().date().isoformat(),
            "test_end": test["date"].max().date().isoformat(),
            "positive_rate_train": round(float(y_train.mean()), 4),
            "positive_rate_test": round(float(y_test.mean()), 4),
            "baseline_accuracy": round(float(1 - y_test.mean()), 4),
            "by_type": by_type,
        },
        "models": cards,
        "reported": REPORTED,
        "feature_columns": numeric_features + categorical_features,
        "assets": assets,
    }

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "dashboard.json").write_text(json.dumps(dashboard), encoding="utf-8")
    joblib.dump(
        {"models": models, "thresholds": {card["name"]: card["threshold"] for card in cards}},
        OUT / "models.joblib",
    )
    log(f"Wrote {OUT / 'dashboard.json'} and {OUT / 'models.joblib'}")


if __name__ == "__main__":
    main()

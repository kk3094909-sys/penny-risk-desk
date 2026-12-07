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


def rnum(value, digits: int = 4) -> float | None:
    if value is None or isinstance(value, str):
        return None
    try:
        if pd.isna(value) or np.isinf(value):
            return None
    except TypeError:
        pass
    return round(float(value), digits)


def threshold_curve(y_true, proba: np.ndarray, default_thr: float) -> list[dict]:
    stops = sorted({round(v, 2) for v in np.arange(0.10, 0.91, 0.05)} | {round(float(default_thr), 4)})
    rows = []
    y_arr = np.asarray(y_true, dtype=int)
    for thr in stops:
        pred = (proba >= thr).astype(int)
        tn, fp, fn, tp = confusion_matrix(y_arr, pred, labels=[0, 1]).ravel()
        rows.append(
            {
                "t": round(float(thr), 4),
                "acc": round(float(accuracy_score(y_arr, pred)), 4),
                "f1": round(float(f1_score(y_arr, pred, zero_division=0)), 4),
                "prec": round(float(precision_score(y_arr, pred, zero_division=0)), 4),
                "rec": round(float(recall_score(y_arr, pred, zero_division=0)), 4),
                "tn": int(tn),
                "fp": int(fp),
                "fn": int(fn),
                "tp": int(tp),
            }
        )
    return rows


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
        signs = None
    elif hasattr(estimator, "coef_"):
        raw = estimator.coef_[0]
        values = np.abs(raw)
        signs = raw
    else:
        return []
    clean_names = [name.split("__", 1)[-1] for name in names]
    series = pd.Series(values, index=clean_names).groupby(level=0).sum().sort_values(ascending=False)
    sign_map = (
        pd.Series(signs, index=clean_names).groupby(level=0).mean().to_dict()
        if signs is not None
        else {}
    )
    total = float(series.sum()) or 1.0
    top = series.head(15)
    rows = []
    for feature, value in top.items():
        row = {"feature": feature, "value": round(float(value), 4), "share": round(float(value) / total, 4)}
        if feature in sign_map:
            row["coef"] = round(float(sign_map[feature]), 4)
        rows.append(row)
    return rows


def feature_bounds(x_train: pd.DataFrame, numeric_features: list[str]) -> dict:
    bounds = {}
    for col in numeric_features:
        s = x_train[col].dropna()
        if len(s) == 0:
            continue
        std = float(s.std())
        bounds[col] = {
            "min": rnum(s.quantile(0.01), 4),
            "p05": rnum(s.quantile(0.05), 4),
            "median": rnum(s.median(), 4),
            "p95": rnum(s.quantile(0.95), 4),
            "max": rnum(s.quantile(0.99), 4),
            "std": rnum(std if std > 1e-8 else 0.01, 4),
        }
    return bounds


def compute_eda(
    train: pd.DataFrame,
    test: pd.DataFrame,
    meta: dict,
    assets_by_sym: dict,
) -> dict:
    full = pd.concat([train, test], ignore_index=True).sort_values(["symbol", "date"]).reset_index(drop=True)
    as_of = test["date"].max().date().isoformat()
    train_counts = train.groupby("symbol").size().to_dict()
    test_counts = test.groupby("symbol").size().to_dict()

    # 1. Per-asset scoreboard matching eda/03_analysis_and_figures.py formulas
    sb_rows = []
    for sym, grp in full.groupby("symbol", sort=False):
        grp = grp.sort_values("date")
        last_dt = grp["date"].max()
        last_close = float(grp.iloc[-1]["close"])

        def ret_over(days: int) -> float | None:
            sub = grp[grp["date"] >= last_dt - pd.Timedelta(days=days)]
            if len(sub) < 2 or float(sub.iloc[0]["close"]) <= 0:
                return None
            return float(sub.iloc[-1]["close"] / sub.iloc[0]["close"] - 1.0)

        y1 = grp[grp["date"] >= last_dt - pd.Timedelta(days=365)]
        lr = y1["log_ret_1d"].dropna() if "log_ret_1d" in y1 else pd.Series(dtype=float)
        vol_1y = float(lr.std() * np.sqrt(252)) if len(lr) > 2 else None
        sharpe_1y = float(lr.mean() / lr.std() * np.sqrt(252)) if len(lr) > 2 and lr.std() > 0 else 0.0
        maxdd_1y = float((y1["close"] / y1["close"].cummax() - 1.0).min()) if len(y1) > 0 else None
        rsi = float(grp.iloc[-1]["rsi_14"]) if pd.notna(grp.iloc[-1]["rsi_14"]) else None
        vs_ma200 = float(grp.iloc[-1]["close_to_ma200"]) if pd.notna(grp.iloc[-1]["close_to_ma200"]) else None

        info = meta.get(sym, {})
        asset_obj = assets_by_sym.get(sym, {})
        scores = asset_obj.get("latest", {}).get("scores", {})
        best_prob = max((v.get("probability", 0.0) for v in scores.values()), default=0.0)
        consensus = sum(1 for v in scores.values() if v.get("flag"))
        sb_rows.append(
            {
                "symbol": sym,
                "name": info.get("name", str(grp.iloc[-1]["asset_name"])),
                "type": info.get("type", str(grp.iloc[-1]["asset_type"])),
                "ret_1m": rnum(ret_over(30), 4),
                "ret_3m": rnum(ret_over(91), 4),
                "ret_12m": rnum(ret_over(365), 4),
                "vol_1y": rnum(vol_1y, 4),
                "sharpe_1y": rnum(sharpe_1y, 3),
                "maxdd_1y": rnum(maxdd_1y, 4),
                "rsi": rnum(rsi, 2),
                "vs_ma200": rnum(vs_ma200, 4),
                "coverage_start": grp["date"].min().date().isoformat(),
                "coverage_end": grp["date"].max().date().isoformat(),
                "train_rows": int(train_counts.get(sym, 0)),
                "test_rows": int(test_counts.get(sym, 0)),
                "total_rows": int(len(grp)),
                "volume_pct": info.get("volume_pct"),
                "best_prob": rnum(best_prob, 4),
                "consensus": consensus,
                "close": rnum(last_close, 4),
            }
        )

    sb_df = pd.DataFrame(sb_rows)
    sb_df["risk_level"] = pd.cut(
        sb_df["vol_1y"].fillna(0.0),
        bins=[-1.0, 0.15, 0.40, 99.0],
        labels=["Low", "Medium", "High"],
    ).astype(str)
    score_series = (
        sb_df["ret_3m"].rank(pct=True)
        + sb_df["sharpe_1y"].rank(pct=True)
        + sb_df["vs_ma200"].rank(pct=True)
    ) / 3.0 * 100.0
    sb_df["score"] = score_series.round(1)

    signals = []
    for _, row in sb_df.iterrows():
        if (
            pd.notna(row["score"])
            and row["score"] >= 66
            and pd.notna(row["ret_3m"])
            and row["ret_3m"] > 0
            and pd.notna(row["vs_ma200"])
            and row["vs_ma200"] > 0
            and (row["rsi"] is None or row["rsi"] < 75)
        ):
            signals.append("Strong trend")
        elif pd.notna(row["ret_3m"]) and row["ret_3m"] < 0 and pd.notna(row["vs_ma200"]) and row["vs_ma200"] < 0:
            signals.append("Weak trend")
        else:
            signals.append("Neutral")
    sb_df["signal"] = signals
    sb_df = sb_df.sort_values("score", ascending=False).reset_index(drop=True)
    scoreboard = [{k: (None if pd.isna(v) else v) for k, v in rec.items()} for rec in sb_df.to_dict(orient="records")]

    # 2. Asset daily log-return correlation matrix (2016 onward, grouped by asset class)
    type_order = {"Stock Index": 0, "Currency": 1, "Commodity": 2, "Cryptocurrency": 3}
    ordered_assets = sorted(
        scoreboard,
        key=lambda r: (type_order.get(r["type"], 9), r["symbol"]),
    )
    ordered_syms = [r["symbol"] for r in ordered_assets]
    ret_sub = full[full["date"] >= "2016-01-01"].pivot_table(
        index="date", columns="symbol", values="log_ret_1d", aggfunc="last"
    )
    ret_sub = ret_sub.reindex(columns=ordered_syms)
    acorr = ret_sub.corr()
    asset_corr = {
        "symbols": ordered_syms,
        "names": [r["name"] for r in ordered_assets],
        "types": [r["type"] for r in ordered_assets],
        "matrix": [
            [rnum(acorr.loc[r_sym, c_sym], 2) or 0.0 for c_sym in ordered_syms]
            for r_sym in ordered_syms
        ],
    }

    # 3. Engineered feature + target correlation matrix on training rows (figure 08)
    feat_cols = [
        "log_ret_1d", "ret_1d_lag1", "ret_5d", "ret_21d", "ret_63d",
        "close_to_ma20", "close_to_ma50", "close_to_ma200", "ma20_vs_ma50", "rsi_14",
        "vol_5d", "vol_21d", "vol_ratio", "drawdown", "dist_from_high_252",
        "range_pct", "body_pct", "gap_pct", "dayofweek", "month",
        "is_stock", "is_currency", "is_commodity", "is_cryptocurrency",
        "ret_1d_winsor", "extreme_return", TARGET,
    ]
    available_feats = [col for col in feat_cols if col in train.columns]
    fcorr = train[available_feats].corr()
    feature_corr = {
        "features": available_feats,
        "target_corr": {
            col: rnum(fcorr.loc[col, TARGET], 3) or 0.0
            for col in available_feats
            if col != TARGET
        },
        "matrix": [
            [rnum(fcorr.loc[r_col, c_col], 2) or 0.0 for c_col in available_feats]
            for r_col in available_feats
        ],
    }

    # 4. Daily return distributions by asset class (figure 05)
    class_distributions = []
    for asset_type, grp in full.groupby("asset_type"):
        lr = grp["log_ret_1d"].dropna()
        sb_cls = sb_df[sb_df["type"] == str(asset_type)]
        class_distributions.append(
            {
                "type": str(asset_type),
                "assets": int(grp["symbol"].nunique()),
                "rows": int(len(grp)),
                "p01": rnum(lr.quantile(0.01), 4),
                "p05": rnum(lr.quantile(0.05), 4),
                "p25": rnum(lr.quantile(0.25), 4),
                "median": rnum(lr.median(), 4),
                "p75": rnum(lr.quantile(0.75), 4),
                "p95": rnum(lr.quantile(0.95), 4),
                "p99": rnum(lr.quantile(0.99), 4),
                "mean_daily": rnum(lr.mean(), 5),
                "ann_vol": rnum(lr.std() * np.sqrt(252), 4),
                "pos_risk_rate": rnum(grp[TARGET].mean(), 4),
                "avg_vol_1y": rnum(sb_cls["vol_1y"].mean(), 4),
                "avg_ret_12m": rnum(sb_cls["ret_12m"].mean(), 4),
            }
        )
    class_distributions.sort(key=lambda r: r["ann_vol"] or 0.0, reverse=True)

    # 5. Monthly close history from 2018-01 onward for interactive normalised comparison (figure 03)
    perf_sub = full[full["date"] >= "2018-01-01"].copy()
    perf_sub["ym"] = perf_sub["date"].dt.to_period("M").astype(str)
    monthly = perf_sub.groupby(["ym", "symbol"], sort=True)["close"].last().unstack("symbol").sort_index()
    norm_perf = {
        "dates": [str(idx) for idx in monthly.index],
        "prices": {
            sym: [rnum(v, 4) for v in monthly[sym].tolist()]
            for sym in monthly.columns
        },
    }

    return {
        "as_of": as_of,
        "cleaning_summary": {
            "raw_rows": 192026,
            "model_rows": int(len(full)),
            "ohlc_repaired": 3533,
            "flat_bars": 8798,
            "fx_zero_volume_rows": 48589,
            "other_zero_volume_rows": 5288,
            "extreme_returns_z6": 251,
            "max_calendar_gap_days": 216,
            "calendar_gaps_gt10d": 22,
        },
        "scoreboard": scoreboard,
        "asset_corr": asset_corr,
        "feature_corr": feature_corr,
        "class_distributions": class_distributions,
        "norm_perf": norm_perf,
    }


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
                "threshold_curve": threshold_curve(y_test, p_test, threshold),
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
                    "rsi_14": [num(value) for value in sample["rsi_14"]],
                    "ret_21d": [num(value) for value in sample["ret_21d"]],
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
    assets_by_sym = {asset["symbol"]: asset for asset in assets}
    bounds = feature_bounds(x_train, numeric_features)
    log("Computing EDA analytics bundle...")
    eda = compute_eda(train, test, meta, assets_by_sym)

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
        "feature_bounds": bounds,
        "eda": eda,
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

# Penny · Global Asset High-Risk Terminal

Interactive risk analytics terminal and containerized ML deployment for the Penny `target_high_risk` classification models (`notebooks/high_risk_models.ipynb`).

Penny covers **34 global assets** across four classes (**Stock Index**, **Currency**, **Commodity**, and **Cryptocurrency**). Data splits strictly by time (`2000-12-19` → `2023-12-30` train, `155,002` rows after dropping each asset's final training row to prevent lookahead leakage; `2024-01-01` → `2026-10-25` test, `26,354` rows).

## Models (`api/train.py`)

Using the winning hyperparameters from `notebooks/high_risk_models.ipynb`, the API container runs 3-fold expanding-window time-series cross-validation (5-day gap), selects each classifier's max-F1 decision threshold on the last 20% of training dates (`2020-03-19` onward, `35,568` rows — never touching the test set), and refits on the full training split during image build:

- **Random Forest** (`n_estimators=200`, `max_depth=12`, `min_samples_leaf=10`, `max_features="log2"`, `max_samples=0.5`, `class_weight="balanced_subsample"`)
- **XGBoost** (`n_estimators=200`, `max_depth=4`, `learning_rate=0.05`, `subsample=0.8`, `colsample_bytree=0.8`, `min_child_weight=5`, balanced `scale_pos_weight`)
- **Logistic Regression** (`C=10`, `max_iter=1000`, `class_weight="balanced"`)

## Dashboard Features (`web/`)

- **Light & Dark theme toggle** (keyboard shortcut `T`)
- **Desk**: Filterable/sortable 34-asset watchlist, synchronized dual-chart hover crosshairs, `3M / 6M / 1Y / ALL` window zoom, indexed benchmark comparison (`vs`), `All 3` model overlay, 6-driver **Scenario Stress Simulator** (`POST /api/predict`), and grouped 23-feature telemetry
- **Model Lab**: 4-step pipeline summary, Container Refit vs. `high_risk_results.csv` benchmark table, interactive ROC & Precision-Recall curves, test confusion matrices, Top 15 feature importances, 3-fold CV breakdown, and asset-class ROC-AUC
- **Screener**: Searchable, sortable 34-asset matrix with model consensus counts and CSV export

## Docker Containers

| Service | Image | Port | Role |
| --- | --- | --- | --- |
| `api` | `penny-api` | `8000` | Fits all 3 models during image build (`api/train.py`) and serves `/api/health`, `/api/dashboard`, and `/api/predict` |
| `dashboard` | `penny-dashboard` | `8080` | Nginx static frontend (`web/`) with runtime `PENNY_API` / `PENNY_UPSTREAM` config and static `dashboard.json` fallback |

### Run Locally with Docker Compose

Place `train.csv` and `test.csv` in `data/`, then run:

```bash
docker compose up --build
```

Open `http://localhost:8080` (API health check at `http://localhost:8000/api/health`).

## Cloud Deployment

- **Railway** (recommended full-Docker host): Deploy `api/Dockerfile` (`penny-api`, `PORT=8000`) and `web/Dockerfile` (`penny-dashboard`, `PORT=80`, `PENNY_API=https://<your-penny-api-domain>`, `PENNY_UPSTREAM=""`). Include `data/*.csv` during upload (`railway up --no-gitignore`).
- **Render**: Use `render.yaml` to deploy both Docker services and set `PENNY_API` on `penny-dashboard` to the `penny-api` service URL.
- **Netlify**: `netlify.toml` publishes `web/` with a `dashboard.json` snapshot fallback; set `window.PENNY_API` in `web/config.js` to a hosted `penny-api` URL for live `/api/predict` rescoring.

## Prediction API

`POST /api/predict`

```json
{ "symbol": "^GSPC", "overrides": { "rsi_14": 78, "vol_21d": 0.45 } }
```

Overrides replace features on that asset's latest test-window row and return updated probabilities and threshold flags across all three models.

const API = (window.PENNY_API || "").replace(/\/$/, "");
const TYPES = [
  { key: "All", label: "All" },
  { key: "Stock Index", label: "Indices" },
  { key: "Currency", label: "FX" },
  { key: "Commodity", label: "Commod" },
  { key: "Cryptocurrency", label: "Crypto" },
];
const MODEL_COLORS = {
  "Random Forest": "#047857",
  "XGBoost": "#1d4ed8",
  "Logistic Regression": "#b45309",
};
const MODEL_COLORS_DARK = {
  "Random Forest": "#34d399",
  "XGBoost": "#60a5fa",
  "Logistic Regression": "#fbbf24",
};
const SLIDERS = [
  { key: "rsi_14", label: "RSI 14", min: 5, max: 95, step: 1, format: (v) => Number(v).toFixed(0) },
  { key: "vol_21d", label: "21d Volatility", min: 0.02, max: 1.4, step: 0.01, format: (v) => pct(v) },
  { key: "drawdown", label: "Drawdown", min: -0.9, max: 0, step: 0.01, format: (v) => pct(v) },
  { key: "ret_21d", label: "21d Return", min: -0.5, max: 0.5, step: 0.01, format: (v) => pct(v) },
  { key: "vol_5d", label: "5d Volatility", min: 0.02, max: 1.6, step: 0.01, format: (v) => pct(v) },
  { key: "log_ret_1d", label: "1d Log Return", min: -0.25, max: 0.25, step: 0.005, format: (v) => pct(v) },
];
const PCT = new Set([
  "log_ret_1d", "ret_1d_lag1", "ret_5d", "ret_21d", "ret_63d", "close_to_ma20", "close_to_ma50",
  "close_to_ma200", "ma20_vs_ma50", "vol_5d", "vol_21d", "drawdown", "dist_from_high_252",
  "range_pct", "body_pct", "gap_pct", "ret_1d_winsor",
]);
const LABELS = {
  log_ret_1d: "Log return (1d)",
  ret_1d_lag1: "Prior return (1d)",
  ret_5d: "Return (5d)",
  ret_21d: "Return (21d)",
  ret_63d: "Return (63d)",
  close_to_ma20: "Close vs MA20",
  close_to_ma50: "Close vs MA50",
  close_to_ma200: "Close vs MA200",
  ma20_vs_ma50: "MA20 vs MA50",
  rsi_14: "RSI 14",
  vol_5d: "Volatility (5d)",
  vol_21d: "Volatility (21d)",
  vol_ratio: "Vol ratio (5d/21d)",
  drawdown: "Drawdown",
  dist_from_high_252: "Dist vs 252d high",
  range_pct: "Intraday range",
  body_pct: "Candle body",
  gap_pct: "Overnight gap",
  dayofweek: "Weekday (0=Mon)",
  month: "Month",
  ret_1d_winsor: "Winsorized 1d ret",
  extreme_return: "Extreme return flag",
  asset_type: "Asset type",
};
const FEATURE_GROUPS = [
  { title: "Returns", keys: ["log_ret_1d", "ret_1d_lag1", "ret_5d", "ret_21d", "ret_63d", "ret_1d_winsor"] },
  { title: "Trend & Momentum", keys: ["close_to_ma20", "close_to_ma50", "close_to_ma200", "ma20_vs_ma50", "rsi_14"] },
  { title: "Volatility & Drawdown", keys: ["vol_5d", "vol_21d", "vol_ratio", "drawdown", "dist_from_high_252"] },
  { title: "Candle & Calendar", keys: ["range_pct", "body_pct", "gap_pct", "extreme_return", "dayofweek", "month"] },
];

const ALL_TYPE_OPTIONS = ["Stock Index", "Currency", "Commodity", "Cryptocurrency"];
const EXTRA_FEATURE_KEYS = FEATURE_GROUPS
  .flatMap((g) => g.keys)
  .filter((k) => !SLIDERS.some((s) => s.key === k));

const state = {
  data: null,
  liveApi: true,
  view: "desk",
  symbol: null,
  compareSymbol: "",
  type: "All",
  query: "",
  sortBy: "prob_desc",
  range: "ALL",
  priceMode: "close",
  chartModel: "ALL",
  labModel: null,
  labThr: null,
  screenerQuery: "",
  screenerType: "All",
  screenerSort: { key: "rf", dir: -1 },
  scenario: null,
  extraOverrides: {},
  allFeaturesOpen: false,
  replayDate: null,
  baselineExplain: null,
  timer: 0,
  syncHooks: [],
  modelsRendered: false,
  screenerRendered: false,
  edaRendered: false,
  edaColorBy: "type",
  edaType: "All",
  edaSignal: "All",
  edaBarMetric: "ret_12m",
  edaDistTab: "boxplot",
  edaPerfSyms: ["^GSPC", "^IXIC", "GC=F", "CL=F", "EURUSD=X", "BTC-USD"],
  edaPerfStart: "2018-01",
  edaPerfLog: true,
  edaCorrPin: "BTC-USD",
  edaFeatPin: "vol_21d",
  edaSort: { key: "score", dir: -1 },
  batchShock: null,
  batchShockInputs: { vol_21d: 0.25, drawdown: -0.10, ret_21d: -0.15 },
};

const $ = (id) => document.getElementById(id);

function currentTheme() {
  return document.documentElement.getAttribute("data-theme") || "light";
}

function modelColor(name) {
  const palette = currentTheme() === "dark" ? MODEL_COLORS_DARK : MODEL_COLORS;
  return palette[name] || (currentTheme() === "dark" ? "#60a5fa" : "#1d4ed8");
}

function setTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  try { localStorage.setItem("penny_theme", theme); } catch (_) {}
  $("theme-label").textContent = theme === "dark" ? "Light" : "Dark";
  if (state.data) {
    renderCharts();
    if (state.modelsRendered) renderModelLab();
    if (state.edaRendered) renderEda();
  }
}

function api(path) {
  return `${API}${path}`;
}

function esc(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

function pct(value, digits = 1) {
  if (value == null || Number.isNaN(Number(value))) return "—";
  return `${(Number(value) * 100).toFixed(digits)}%`;
}

function money(value) {
  if (value == null || Number.isNaN(Number(value))) return "—";
  const n = Number(value);
  const digits = Math.abs(n) >= 100 ? 2 : 4;
  return n.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits > 2 ? 2 : 0 });
}

function featureText(key, value) {
  if (value == null) return "—";
  if (PCT.has(key)) return pct(value);
  if (key === "extreme_return" || key === "dayofweek" || key === "month") return String(Math.round(Number(value)));
  if (typeof value === "number") return Math.abs(value) >= 100 ? value.toFixed(1) : value.toFixed(2);
  return String(value);
}

function labelOf(key) {
  return LABELS[key] || key.replaceAll("_", " ");
}

function bestModel() {
  return state.data.models[0];
}

function modelByName(name) {
  return state.data.models.find((m) => m.name === name) || bestModel();
}

function selected() {
  return state.data.assets.find((a) => a.symbol === state.symbol) || state.data.assets[0];
}

function consensusCount(asset) {
  return state.data.models.filter((m) => asset.latest.scores[m.name]?.flag).length;
}

async function loadDashboardData() {
  try {
    const response = await fetch(api("/api/dashboard?v=7"));
    if (response.ok) {
      state.liveApi = true;
      const json = await response.json();
      try { sessionStorage.setItem("penny_dash_cache_v7", JSON.stringify(json)); } catch (_) {}
      return json;
    }
  } catch (_) {}
  const fallback = await fetch("dashboard.json?v=7");
  if (!fallback.ok) throw new Error(`Bundle unavailable (${fallback.status})`);
  state.liveApi = false;
  return await fallback.json();
}

function hydrateData(data) {
  state.data = data;
  if (!state.symbol) state.symbol = state.data.assets[0].symbol;
  state.labModel = bestModel().name;
  $("status").hidden = true;
  $("app").hidden = false;
  updateTopBadges();
  populateCompareDropdown();
  renderKpis();
  renderTypes();
  renderList();
  renderDesk();
  if (state.view === "models") renderModelLab();
  if (state.view === "screener") renderScreener();
  if (state.view === "eda") renderEda();
}

async function boot() {
  setTheme(currentTheme());
  const apiLink = $("footer-api-link");
  if (apiLink) apiLink.href = api("/api/health");

  let bound = false;
  try {
    const cached = sessionStorage.getItem("penny_dash_cache_v7");
    if (cached) {
      state.liveApi = true;
      hydrateData(JSON.parse(cached));
      bind();
      bound = true;
    }
  } catch (_) {}

  try {
    const fresh = await loadDashboardData();
    hydrateData(fresh);
    if (!bound) bind();
  } catch (error) {
    if (!bound) {
      $("status").className = "status-banner error";
      $("status").textContent = `Could not load dashboard data. (${error.message})`;
    }
  }
}

function updateTopBadges() {
  const ds = state.data.dataset;
  $("window-badge").textContent = `TRAIN ${ds.train_start.slice(0, 4)}–${ds.train_end.slice(0, 4)} · TEST ${ds.test_start.slice(0, 4)}–${ds.test_end.slice(0, 4)}`;
  const badge = $("api-badge");
  if (state.liveApi) {
    badge.className = "tb-status live";
    badge.textContent = "DOCKER API · LIVE";
  } else {
    badge.className = "tb-status snapshot";
    badge.textContent = "STATIC SNAPSHOT";
  }
}

function populateCompareDropdown() {
  const opts = [`<option value="">None</option>`]
    .concat(state.data.assets.map((a) => `<option value="${esc(a.symbol)}">${esc(a.name)} (${esc(a.symbol)})</option>`));
  $("compare-asset").innerHTML = opts.join("");
  $("compare-asset").value = state.compareSymbol;
}

const KPI_ICONS = [
  `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>`,
  `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/></svg>`,
  `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>`,
  `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>`,
  `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/></svg>`,
];

function renderKpis() {
  const ds = state.data.dataset;
  const best = bestModel();
  const topF1 = [...state.data.models].sort((a, b) => b.f1 - a.f1)[0];
  const flagged = state.data.assets.filter((a) => a.latest.scores[best.name].flag).length;
  const unanimous = state.data.assets.filter((a) => consensusCount(a) === state.data.models.length).length;
  const items = [
    ["Flagged Latest Day", `${flagged} / ${ds.assets}`, `${unanimous} unanimous (3/3 models)`],
    ["Best Test ROC-AUC", best.roc_auc.toFixed(4), `${best.name} · CV ${(best.cv_roc_auc ?? 0).toFixed(4)}`],
    ["Best Positive F1", topF1.f1.toFixed(4), `Prec ${pct(topF1.precision)} · Rec ${pct(topF1.recall)}`],
    ["Test Positive Rate", pct(ds.positive_rate_test), `Majority baseline ${pct(ds.baseline_accuracy)}`],
    ["Dataset Rows", `${(ds.train_rows + ds.test_rows).toLocaleString()}`, `${ds.train_rows.toLocaleString()} train · ${ds.test_rows.toLocaleString()} test`],
  ];
  $("kpis").innerHTML = items.map(([k, v, s], idx) =>
    `<div class="kpi-cell">
      <div class="kpi-head"><span class="kpi-k">${esc(k)}</span>${KPI_ICONS[idx]}</div>
      <strong class="kpi-v">${esc(v)}</strong>
      <span class="kpi-s">${esc(s)}</span>
    </div>`
  ).join("");
}

function renderTypes() {
  $("types").innerHTML = TYPES.map((t) =>
    `<button type="button" class="${t.key === state.type ? "active" : ""}" data-type="${esc(t.key)}">${esc(t.label)}</button>`
  ).join("");
}

function visibleAssets() {
  const q = state.query.trim().toLowerCase();
  const best = bestModel().name;
  const filtered = state.data.assets.filter((a) => {
    const typeOk = state.type === "All" || a.type === state.type;
    const text = `${a.name} ${a.symbol} ${a.country} ${a.type}`.toLowerCase();
    return typeOk && (!q || text.includes(q));
  });
  filtered.sort((a, b) => {
    if (state.sortBy === "cons_desc") {
      const diff = consensusCount(b) - consensusCount(a);
      if (diff !== 0) return diff;
    }
    if (state.sortBy === "vol_desc") return (b.latest.vol_21d ?? -1) - (a.latest.vol_21d ?? -1);
    if (state.sortBy === "dd_asc") return (a.latest.drawdown ?? 0) - (b.latest.drawdown ?? 0);
    if (state.sortBy === "name_asc") return a.name.localeCompare(b.name);
    return (b.latest.scores[best]?.probability ?? 0) - (a.latest.scores[best]?.probability ?? 0);
  });
  return filtered;
}

function renderList() {
  const best = bestModel().name;
  const list = visibleAssets();
  $("wl-count").textContent = `${list.length} ASSET${list.length === 1 ? "" : "S"}`;
  $("list").innerHTML = list.map((asset) => {
    const score = asset.latest.scores[best];
    const cons = consensusCount(asset);
    return `<button type="button" class="wl-item ${asset.symbol === state.symbol ? "active" : ""}" data-symbol="${esc(asset.symbol)}">
      <div class="wl-top">
        <strong>${esc(asset.name)}</strong>
        <span class="tag ${score.flag ? "hot" : "calm"}">${(score.probability * 100).toFixed(1)}%</span>
      </div>
      <div class="wl-sub">
        <span class="mono">${esc(asset.symbol)}</span>
        <span class="mono">${cons}/3 · ${esc(asset.country)}</span>
      </div>
      <div class="wl-meter"><i class="${score.flag ? "hot" : ""}" style="width:${Math.min(score.probability * 100, 100)}%"></i></div>
    </button>`;
  }).join("") || `<div class="sim-note">No assets match filter.</div>`;
}

function slicedIndices(dates) {
  if (!dates.length || state.range === "ALL") return { start: 0, end: dates.length };
  const days = state.range === "3M" ? 92 : state.range === "6M" ? 183 : 365;
  const endTs = Date.parse(dates.at(-1));
  const cutoff = endTs - days * 86400 * 1000;
  let start = dates.findIndex((d) => Date.parse(d) >= cutoff);
  if (start < 0) start = 0;
  return { start, end: dates.length };
}

function renderDesk() {
  const asset = selected();
  const latest = asset.latest;
  const testAuc = asset.test_stats?.models?.[bestModel().name]?.roc_auc;
  const posRate = asset.test_stats?.positive_rate;

  $("hero").innerHTML = `
    <div class="hero-top">
      <div>
        <div class="hero-crumb">
          <span>${esc(asset.type)}</span>
          <span>/</span>
          <span>${esc(asset.region)}</span>
          <span class="tag ${latest.label ? "hot" : "calm"}">${latest.label ? "HIGH RISK (1)" : "NORMAL (0)"}</span>
        </div>
        <div class="hero-name-row">
          <h2>${esc(asset.name)}</h2>
          <span class="hero-sym">${esc(asset.symbol)}</span>
        </div>
        <div class="hero-stats">
          <span>${esc(asset.country)} · ${esc(asset.unit || "price")}</span>
          <span class="mono">21d Vol ${pct(latest.vol_21d)}</span>
          <span class="mono">Drawdown ${pct(latest.drawdown)}</span>
          <span class="mono">RSI-14 ${latest.rsi_14 != null ? Number(latest.rsi_14).toFixed(1) : "—"}</span>
          <span class="mono">Test Pos ${posRate != null ? pct(posRate) : "—"}</span>
          <span class="mono">Asset AUC ${testAuc != null ? testAuc.toFixed(3) : "—"}</span>
        </div>
      </div>
      <div class="hero-quote">
        <span>Last Close</span>
        <strong>${money(latest.close)}</strong>
        <em>${esc(latest.date)}</em>
      </div>
    </div>
    <div class="model-strip">
      ${state.data.models.map((m) => modelSlotHtml(m, latest.scores[m.name].probability)).join("")}
    </div>`;

  $("range-group").querySelectorAll("[data-range]").forEach((b) => {
    b.classList.toggle("active", b.dataset.range === state.range);
  });
  $("price-mode").querySelectorAll("[data-pmode]").forEach((b) => {
    b.classList.toggle("active", b.dataset.pmode === state.priceMode);
  });

  const modelButtons = [`<button type="button" class="seg ${state.chartModel === "ALL" ? "active" : ""}" data-chart="ALL">All 3</button>`]
    .concat(state.data.models.map((m) =>
      `<button type="button" class="seg ${m.name === state.chartModel ? "active" : ""}" data-chart="${esc(m.name)}">${esc(m.name === "Logistic Regression" ? "LogReg" : m.name)}</button>`
    ));
  $("model-toggle").innerHTML = modelButtons.join("");

  renderCharts();
  renderSliders();
  renderExtraSliders();
  renderFeatures();
  renderReplayBadge();
  renderScenario();
  if (state.liveApi && !state.scenario) fetchBaselineExplain(asset.symbol);
}

function modelSlotHtml(model, probability) {
  const hot = probability >= model.threshold;
  const delta = (probability - model.threshold) * 100;
  const sign = delta >= 0 ? "+" : "";
  return `<div class="model-slot">
    <div class="slot-head">
      <strong>${esc(model.name)}</strong>
      <span class="tag ${hot ? "hot" : "calm"}">${(probability * 100).toFixed(1)}%</span>
    </div>
    <div class="slot-track">
      <div class="slot-fill ${hot ? "hot" : ""}" style="width:${Math.min(probability * 100, 100)}%"></div>
      <i class="slot-thr" style="left:${model.threshold * 100}%"></i>
    </div>
    <div class="slot-foot mono">
      <span>Thr ${model.threshold.toFixed(4)}</span>
      <span>${sign}${delta.toFixed(1)}pp · ${hot ? "FLAG" : "PASS"}</span>
    </div>
  </div>`;
}

function renderCharts() {
  const asset = selected();
  const { start, end } = slicedIndices(asset.series.date);
  const dates = asset.series.date.slice(start, end);
  const labels = asset.series.label.slice(start, end);
  $("chart-dates").textContent = `${dates[0]} → ${dates.at(-1)} (${dates.length} pts)`;
  state.syncHooks = [];

  // Left chart: price / drawdown / vol_21d + optional indexed benchmark comparison
  const primaryVals = (asset.series[state.priceMode] || asset.series.close).slice(start, end);
  const compareAsset = state.compareSymbol && state.compareSymbol !== asset.symbol
    ? state.data.assets.find((a) => a.symbol === state.compareSymbol)
    : null;

  let leftSeries = [];
  let leftFormat = state.priceMode === "close" ? money : (v) => pct(v);

  if (compareAsset && state.priceMode === "close") {
    const p0 = primaryVals.find((v) => v != null && v > 0) || 1;
    const compMap = new Map(compareAsset.series.date.map((d, i) => [d, compareAsset.series.close[i]]));
    const compAligned = dates.map((d) => compMap.get(d) ?? null);
    const c0 = compAligned.find((v) => v != null && v > 0) || 1;
    leftSeries = [
      { name: asset.symbol, color: currentTheme() === "dark" ? "#60a5fa" : "#1d4ed8", values: primaryVals.map((v) => (v == null ? null : (v / p0) * 100)), area: true },
      { name: compareAsset.symbol, color: currentTheme() === "dark" ? "#94a3b8" : "#64748b", values: compAligned.map((v) => (v == null ? null : (v / c0) * 100)), dashed: true },
    ];
    leftFormat = (v) => v.toFixed(1);
  } else {
    const col = state.priceMode === "drawdown"
      ? (currentTheme() === "dark" ? "#f87171" : "#b91c1c")
      : state.priceMode === "vol_21d"
        ? (currentTheme() === "dark" ? "#fbbf24" : "#b45309")
        : (currentTheme() === "dark" ? "#60a5fa" : "#1d4ed8");
    leftSeries = [{ name: state.priceMode, color: col, values: primaryVals, area: true }];
  }

  renderSyncChart("price-chart", {
    dates,
    labels,
    series: leftSeries,
    formatVal: leftFormat,
    zeroFloor: state.priceMode === "vol_21d",
    asset,
    startIdx: start,
  });

  // Right chart: Single model OR All 3 models overlay
  let rightSeries = [];
  let threshold = null;
  if (state.chartModel === "ALL") {
    $("prob-sub").textContent = "RF / XGB / LogReg · red base ticks = actual target_high_risk=1";
    rightSeries = state.data.models.map((m) => ({
      name: m.name,
      color: modelColor(m.name),
      values: asset.series.proba[m.name].slice(start, end),
      area: false,
    }));
  } else {
    const m = modelByName(state.chartModel);
    threshold = m.threshold;
    $("prob-sub").textContent = `Thr ${m.threshold.toFixed(4)} · red base ticks = actual target_high_risk=1`;
    rightSeries = [{
      name: m.name,
      color: modelColor(m.name),
      values: asset.series.proba[m.name].slice(start, end),
      area: true,
    }];
  }

  renderSyncChart("prob-chart", {
    dates,
    labels,
    series: rightSeries,
    formatVal: (v) => pct(v),
    minFixed: 0,
    maxFixed: 1,
    threshold,
    asset,
    startIdx: start,
  });

  updateHoverReadout(dates.length - 1, dates, asset, start);
}

function updateHoverReadout(idx, dates, asset, startIdx) {
  const realIdx = startIdx + idx;
  const d = dates[idx];
  const cl = asset.series.close[realIdx];
  const dd = asset.series.drawdown[realIdx];
  const vol = asset.series.vol_21d[realIdx];
  const lbl = asset.series.label[realIdx];
  const rf = asset.series.proba["Random Forest"]?.[realIdx];
  const xgb = asset.series.proba["XGBoost"]?.[realIdx];
  const lr = asset.series.proba["Logistic Regression"]?.[realIdx];
  $("hover-readout").innerHTML =
    `${esc(d)} · Close <strong>${money(cl)}</strong> · DD ${pct(dd)} · Vol ${pct(vol)} · RF ${pct(rf)} · XGB ${pct(xgb)} · LR ${pct(lr)} · y=<strong>${lbl}</strong>`;
}

function smoothSvgPath(pts) {
  if (!pts.length) return "";
  if (pts.length === 1) return `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(i - 1, 0)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(i + 2, pts.length - 1)];
    const cp1x = p1[0] + (p2[0] - p0[0]) / 6;
    const cp1y = p1[1] + (p2[1] - p0[1]) / 6;
    const cp2x = p2[0] - (p3[0] - p1[0]) / 6;
    const cp2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

function renderSyncChart(containerId, opts) {
  const host = $(containerId);
  const w = 620;
  const h = 224;
  const padL = 48;
  const padR = 14;
  const padT = 12;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const allNums = opts.series.flatMap((s) => s.values).filter((v) => v != null && !Number.isNaN(Number(v))).map(Number);
  if (!allNums.length) {
    host.innerHTML = `<div class="sim-note">No points in selected range.</div>`;
    return;
  }

  let min = opts.minFixed != null ? opts.minFixed : (opts.zeroFloor ? 0 : Math.min(...allNums));
  let max = opts.maxFixed != null ? opts.maxFixed : Math.max(...allNums);
  if (max === min) { max += 1; min -= 1; }
  const span = max - min || 1;
  const n = opts.dates.length;
  const xAt = (i) => padL + (i / Math.max(n - 1, 1)) * plotW;
  const yAt = (v) => padT + (1 - (v - min) / span) * plotH;

  const grid = [min, min + span * 0.5, max].map((v) => {
    const y = yAt(v).toFixed(1);
    return `<line class="chart-grid" x1="${padL}" x2="${w - padR}" y1="${y}" y2="${y}" />
      <text class="chart-axis" x="${padL - 6}" y="${Number(y) + 3}" text-anchor="end">${esc(opts.formatVal(v))}</text>`;
  }).join("");

  const riskEvents = (opts.labels || []).map((flag, i) => {
    if (!flag) return "";
    const x = xAt(i).toFixed(1);
    return `<line x1="${x}" x2="${x}" y1="${padT + plotH - 5}" y2="${padT + plotH}" stroke="var(--red)" stroke-width="1.8" opacity="0.75" />`;
  }).join("");

  const grads = opts.series.map((s, idx) => s.area ? `
    <linearGradient id="${containerId}-grad-${idx}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${s.color}" stop-opacity="0.28" />
      <stop offset="100%" stop-color="${s.color}" stop-opacity="0.01" />
    </linearGradient>` : "").join("");

  const paths = opts.series.map((s, idx) => {
    const pts = [];
    s.values.forEach((v, i) => {
      if (v == null || Number.isNaN(Number(v))) return;
      pts.push([xAt(i), yAt(Number(v))]);
    });
    if (!pts.length) return "";
    const d = smoothSvgPath(pts);
    const fill = s.area
      ? `<path d="${d} L${pts.at(-1)[0].toFixed(1)},${(padT + plotH).toFixed(1)} L${pts[0][0].toFixed(1)},${(padT + plotH).toFixed(1)} Z" fill="url(#${containerId}-grad-${idx})"></path>`
      : "";
    const dash = s.dashed ? ` stroke-dasharray="5 4"` : "";
    return `${fill}<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"${dash}></path>`;
  }).join("");

  const thr = opts.threshold == null ? "" : (() => {
    const ty = yAt(opts.threshold).toFixed(1);
    return `<line x1="${padL}" x2="${w - padR}" y1="${ty}" y2="${ty}" stroke="var(--red)" stroke-dasharray="4 4" stroke-width="1.2" />`;
  })();

  const mid = Math.floor(n / 2);
  host.innerHTML = `
    <div id="${containerId}-pop" class="chart-popover"></div>
    <svg class="chart-svg" viewBox="0 0 ${w} ${h}" role="img">
      <defs>${grads}</defs>
      ${grid}
      ${paths}
      ${thr}
      ${riskEvents}
      <text class="chart-axis" x="${padL}" y="${h - 6}">${esc(opts.dates[0])}</text>
      <text class="chart-axis" x="${(padL + plotW / 2).toFixed(1)}" y="${h - 6}" text-anchor="middle">${esc(opts.dates[mid])}</text>
      <text class="chart-axis" x="${w - padR}" y="${h - 6}" text-anchor="end">${esc(opts.dates.at(-1))}</text>
      <line id="${containerId}-cross" x1="0" x2="0" y1="${padT}" y2="${padT + plotH}" stroke="var(--crosshair)" stroke-dasharray="3 3" stroke-width="1" visibility="hidden" />
      <circle id="${containerId}-dot" cx="0" cy="0" r="4" fill="${opts.series[0].color}" stroke="var(--card)" stroke-width="2" visibility="hidden" />
      <rect id="${containerId}-hit" x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="transparent" style="cursor:crosshair" />
    </svg>`;

  const cross = $(`${containerId}-cross`);
  const dot = $(`${containerId}-dot`);
  const hit = $(`${containerId}-hit`);
  const pop = $(`${containerId}-pop`);
  const svg = host.querySelector("svg");

  const setCursor = (idx) => {
    if (idx == null) {
      cross.setAttribute("visibility", "hidden");
      dot.setAttribute("visibility", "hidden");
      pop.style.display = "none";
      return;
    }
    const v = opts.series[0].values[idx];
    const x = xAt(idx);
    cross.setAttribute("x1", x.toFixed(1));
    cross.setAttribute("x2", x.toFixed(1));
    cross.setAttribute("visibility", "visible");
    if (v != null && !Number.isNaN(Number(v))) {
      dot.setAttribute("cx", x.toFixed(1));
      dot.setAttribute("cy", yAt(Number(v)).toFixed(1));
      dot.setAttribute("visibility", "visible");
    } else {
      dot.setAttribute("visibility", "hidden");
    }

    const rowsHtml = opts.series.map((s) => {
      const sv = s.values[idx];
      const lbl = s.name === "Logistic Regression" ? "LogReg" : s.name;
      return `<div class="pop-row"><span class="pop-lbl"><i class="pop-dot" style="background:${s.color}"></i>${esc(lbl)}</span><span class="pop-val">${sv != null ? esc(opts.formatVal(Number(sv))) : "—"}</span></div>`;
    }).join("");
    const riskFlag = opts.labels?.[idx] ? `<div class="pop-row"><span class="pop-lbl">target</span><span class="tag hot">HIGH (1)</span></div>` : "";
    pop.innerHTML = `<div class="pop-date">${esc(opts.dates[idx])}</div>${rowsHtml}${riskFlag}`;
    pop.style.display = "block";
    const pctX = (x / w) * 100;
    if (pctX > 62) {
      pop.style.left = "auto";
      pop.style.right = `${Math.max(4, 100 - pctX + 3)}%`;
    } else {
      pop.style.right = "auto";
      pop.style.left = `${Math.min(62, pctX + 3)}%`;
    }
  };

  state.syncHooks.push(setCursor);

  hit.addEventListener("mousemove", (ev) => {
    const rect = svg.getBoundingClientRect();
    const mx = (ev.clientX - rect.left) * (w / rect.width);
    const ratio = Math.max(0, Math.min(1, (mx - padL) / plotW));
    const idx = Math.round(ratio * Math.max(n - 1, 1));
    state.syncHooks.forEach((fn) => fn(idx));
    updateHoverReadout(idx, opts.dates, opts.asset, opts.startIdx);
  });

  hit.addEventListener("mouseleave", () => {
    state.syncHooks.forEach((fn) => fn(null));
    updateHoverReadout(n - 1, opts.dates, opts.asset, opts.startIdx);
  });

  hit.addEventListener("click", (ev) => {
    const rect = svg.getBoundingClientRect();
    const mx = (ev.clientX - rect.left) * (w / rect.width);
    const ratio = Math.max(0, Math.min(1, (mx - padL) / plotW));
    const idx = Math.round(ratio * Math.max(n - 1, 1));
    replayHistoricalIndex(opts.asset, opts.startIdx + idx);
  });
}

function replayHistoricalIndex(asset, absIdx) {
  const sr = asset.series;
  if (!sr || absIdx < 0 || absIdx >= sr.date.length) return;
  const dt = sr.date[absIdx];
  const updates = {};
  if (sr.rsi_14 && sr.rsi_14[absIdx] != null) updates.rsi_14 = Number(sr.rsi_14[absIdx].toFixed(1));
  if (sr.vol_21d && sr.vol_21d[absIdx] != null) updates.vol_21d = Number(sr.vol_21d[absIdx].toFixed(3));
  if (sr.drawdown && sr.drawdown[absIdx] != null) updates.drawdown = Number(sr.drawdown[absIdx].toFixed(3));
  if (sr.ret_21d && sr.ret_21d[absIdx] != null) updates.ret_21d = Number(sr.ret_21d[absIdx].toFixed(3));
  for (const [k, v] of Object.entries(updates)) {
    const input = $(`ov-${k}`);
    const slider = SLIDERS.find((s) => s.key === k);
    if (input && slider) {
      input.min = Math.min(Number(input.min), v);
      input.max = Math.max(Number(input.max), v);
      input.value = v;
      $(`ovl-${k}`).textContent = slider.format(v);
    }
  }
  state.replayDate = dt;
  renderReplayBadge();
  if (state.liveApi) {
    rescore().catch(() => {});
  } else {
    $("scenario").innerHTML = `<div class="sim-note">Replayed ${esc(dt)} state in sliders. Connect <code>penny-api</code> for live model rescoring.</div>`;
  }
}

function renderReplayBadge() {
  const badge = $("replay-badge");
  if (!badge) return;
  if (state.replayDate) {
    badge.hidden = false;
    badge.textContent = `Replaying ${state.replayDate}`;
  } else {
    badge.hidden = true;
    badge.textContent = "";
  }
}

function renderExtraSliders() {
  const host = $("extra-sliders");
  if (!host) return;
  host.hidden = !state.allFeaturesOpen;
  if (!state.allFeaturesOpen) return;
  const asset = selected();
  const base = asset.latest.features;
  const bounds = state.data.feature_bounds || {};
  const activeType = state.extraOverrides.asset_type ?? base.asset_type ?? asset.type;
  const typeSelect = `
    <div class="sim-num-field">
      <label for="ex-asset_type"><span>asset_type</span><span class="mono">class</span></label>
      <select id="ex-asset_type" data-ex="asset_type">
        ${ALL_TYPE_OPTIONS.map((t) => `<option value="${esc(t)}" ${t === activeType ? "selected" : ""}>${esc(t)}</option>`).join("")}
      </select>
    </div>`;
  const numInputs = EXTRA_FEATURE_KEYS.filter((k) => k in base).map((k) => {
    const raw = state.extraOverrides[k] ?? Number(base[k] ?? 0);
    const b = bounds[k] || {};
    const step = (k === "dayofweek" || k === "month" || k === "extreme_return") ? 1 : 0.005;
    return `<div class="sim-num-field">
      <label for="ex-${k}"><span>${esc(labelOf(k))}</span><span class="mono">${b.p05 != null ? `${b.p05}..${b.p95}` : ""}</span></label>
      <input id="ex-${k}" data-ex="${k}" type="number" step="${step}" value="${Number(raw).toFixed(step === 1 ? 0 : 4)}" />
    </div>`;
  }).join("");
  host.innerHTML = typeSelect + numInputs;
}

function renderSliders() {
  const features = selected().latest.features;
  $("sliders").innerHTML = SLIDERS.map((s) => {
    const val = Number(features[s.key] ?? 0);
    const min = Math.min(s.min, val);
    const max = Math.max(s.max, val);
    return `<div class="sim-row">
      <div class="sim-row-head">
        <span>${esc(s.label)}</span>
        <strong id="ovl-${s.key}">${s.format(val)}</strong>
      </div>
      <input id="ov-${s.key}" data-key="${s.key}" type="range" min="${min}" max="${max}" step="${s.step}" value="${val}" />
    </div>`;
  }).join("");
}

function renderFeatures() {
  const features = selected().latest.features;
  const tCorr = state.data.eda?.feature_corr?.target_corr || {};
  $("feature-meta").textContent = `${selected().latest.date} · asset_type=${features.asset_type ?? selected().type} · click any feature to edit`;
  $("features").innerHTML = FEATURE_GROUPS.map((group) => `
    <div class="feat-group">
      <h4>${esc(group.title)}</h4>
      ${group.keys.filter((k) => k in features).map((k) => {
        const r = tCorr[k];
        const rTag = r != null ? `<em class="feat-r" title="Pearson correlation with target_high_risk in train set">r=${r >= 0 ? "+" : ""}${r.toFixed(2)}</em>` : "";
        return `<div class="feat-item" data-focus-feat="${k}"><span>${esc(labelOf(k))}${rTag}</span><strong>${esc(featureText(k, features[k]))}</strong></div>`;
      }).join("")}
    </div>`).join("");
}

function renderScenario() {
  const explainHost = $("scenario-explain");
  if (!state.scenario) {
    const msg = state.liveApi
      ? "Baseline recorded session active. Drag sliders, click chart points to replay a date, or open All 23 Features."
      : "Static snapshot active. Configure window.PENNY_API in config.js for live slider rescoring.";
    $("scenario").innerHTML = `<div class="sim-note">${esc(msg)}</div>`;
    renderExplainPanel(explainHost, null, state.baselineExplain);
    return;
  }
  const latestScores = selected().latest.scores;
  const scores = state.scenario.scores || state.scenario;
  $("scenario").innerHTML = state.data.models.map((m) => {
    const sc = scores[m.name];
    const base = latestScores[m.name].probability;
    const diff = (sc.probability - base) * 100;
    const sign = diff >= 0 ? "+" : "";
    return `<div class="sim-cell">
      <span>${esc(m.name)}</span>
      <strong>${(sc.probability * 100).toFixed(1)}%</strong>
      <small>${sign}${diff.toFixed(1)}pp · <span class="tag ${sc.flag ? "hot" : "calm"}">${sc.flag ? "FLAG" : "PASS"}</span></small>
    </div>`;
  }).join("");
  renderExplainPanel(explainHost, state.scenario.override_effects, state.scenario.sensitivities);
}

function renderExplainPanel(host, effects, sensitivities) {
  if (!host) return;
  if ((!effects || !effects.length) && (!sensitivities || !sensitivities.length)) {
    host.innerHTML = "";
    return;
  }
  const maxEff = Math.max(...(effects || []).map((e) => Math.abs(e.effect)), 0.01);
  const effHtml = effects && effects.length ? `
    <div>
      <div class="explain-head"><span>Active Override Attribution (${esc(bestModel().name)})</span><span class="muted-sm">Leave-one-out exact Δ prob</span></div>
      <div class="attr-list" style="margin-top:6px;">
        ${effects.slice(0, 6).map((e) => {
          const pp = e.effect * 100;
          const up = pp >= 0;
          return `<div class="attr-row">
            <span>${esc(labelOf(e.feature))}</span>
            <div class="attr-bar-bg"><i class="${up ? "up" : "down"}" style="width:${Math.min(100, (Math.abs(e.effect) / maxEff) * 100)}%"></i></div>
            <span class="mono" style="text-align:right;color:var(${up ? "--red" : "--green"})">${up ? "+" : ""}${pp.toFixed(1)}pp</span>
          </div>`;
        }).join("")}
      </div>
    </div>` : "";

  const sensHtml = sensitivities && sensitivities.length ? `
    <div>
      <div class="explain-head"><span>+1σ Local Sensitivity Probe</span><span class="muted-sm">Click any driver to apply +1σ shock live</span></div>
      <div class="sens-strip" style="margin-top:6px;">
        ${sensitivities.slice(0, 6).map((s) => {
          const pp = s.delta_best * 100;
          const up = pp >= 0;
          return `<button type="button" class="sens-chip" data-nudge="${esc(s.feature)}" data-step="${s.step}" title="Apply +${s.step} to ${esc(s.feature)}">
            <span>${esc(labelOf(s.feature))}</span>
            <span class="${up ? "sens-up" : "sens-dn"}">${up ? "+" : ""}${pp.toFixed(1)}pp</span>
          </button>`;
        }).join("")}
      </div>
    </div>` : "";

  host.innerHTML = `<div class="explain-panel">${effHtml}${sensHtml}</div>`;
}

function overrides() {
  const base = selected().latest.features;
  const changed = { ...state.extraOverrides };
  for (const s of SLIDERS) {
    const input = $(`ov-${s.key}`);
    if (!input) continue;
    const val = Number(input.value);
    if (Math.abs(val - Number(base[s.key] ?? 0)) > s.step / 2) changed[s.key] = val;
  }
  return changed;
}

async function fetchBaselineExplain(sym) {
  try {
    const response = await fetch(api("/api/predict"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ symbol: sym, overrides: {} }),
    });
    if (!response.ok || sym !== state.symbol || state.scenario) return;
    const payload = await response.json();
    state.baselineExplain = payload.sensitivities || null;
    if (!state.scenario) renderExplainPanel($("scenario-explain"), null, state.baselineExplain);
  } catch (_) {}
}

async function rescore() {
  const changed = overrides();
  if (!Object.keys(changed).length) {
    state.scenario = null;
    state.replayDate = null;
    renderReplayBadge();
    renderScenario();
    return;
  }
  const response = await fetch(api("/api/predict"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ symbol: state.symbol, overrides: changed }),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  state.scenario = await response.json();
  renderScenario();
}

function renderModelLab() {
  const ds = state.data.dataset;
  const reportedByName = Object.fromEntries((state.data.reported || []).map((r) => [r.name, r]));

  const pipeHtml = `
    <div class="pipe-grid">
      <div class="pipe-cell">
        <span>01 · TEMPORAL SPLIT</span>
        <strong>${ds.train_start} → ${ds.train_end}</strong>
        <p>${ds.train_rows.toLocaleString()} train rows (last symbol row dropped); ${ds.test_rows.toLocaleString()} out-of-sample test rows (${ds.test_start} → ${ds.test_end}).</p>
      </div>
      <div class="pipe-cell">
        <span>02 · EXPANDING CV</span>
        <strong>3 Folds · 5-Day Gap</strong>
        <p>Time-ordered CV folds in training only; scoring metric ROC-AUC with zero lookahead leakage.</p>
      </div>
      <div class="pipe-cell">
        <span>03 · THRESHOLD TUNING</span>
        <strong>Max F1 on Validation</strong>
        <p>Last 20% of train dates (${ds.valid_start || "2020-03-19"} onward, ${(ds.valid_rows || 35568).toLocaleString()} rows) sets decision cutoff.</p>
      </div>
      <div class="pipe-cell">
        <span>04 · TEST EVALUATION</span>
        <strong>Baseline ${pct(ds.baseline_accuracy)}</strong>
        <p>Test positive rate ${pct(ds.positive_rate_test)} across ${ds.assets} global assets; evaluated on ROC-AUC and positive-class F1.</p>
      </div>
    </div>`;

  const benchRows = state.data.models.map((m) => {
    const rep = reportedByName[m.name] || {};
    const params = Object.entries(m.params || {}).map(([k, v]) => `<span class="param-chip">${esc(k)}=${esc(v)}</span>`).join("");
    return `<tr>
      <td><strong>${esc(m.name)}</strong><div class="param-list">${params}</div></td>
      <td class="num">${(m.cv_roc_auc ?? rep.cv_roc_auc ?? 0).toFixed(4)}<br><span class="muted-sm">nb ${rep.cv_roc_auc?.toFixed(4) ?? "—"}</span></td>
      <td class="num">${m.threshold.toFixed(4)}<br><span class="muted-sm">nb ${rep.threshold?.toFixed(4) ?? "—"}</span></td>
      <td class="num">${m.train_roc_auc.toFixed(4)}<br><span class="muted-sm">nb ${rep.train_roc_auc?.toFixed(4) ?? "—"}</span></td>
      <td class="num"><strong>${m.roc_auc.toFixed(4)}</strong><br><span class="muted-sm">nb ${rep.roc_auc?.toFixed(4) ?? "—"}</span></td>
      <td class="num">${m.accuracy.toFixed(4)}<br><span class="muted-sm">nb ${rep.accuracy?.toFixed(4) ?? "—"}</span></td>
      <td class="num"><strong>${m.f1.toFixed(4)}</strong><br><span class="muted-sm">nb ${rep.f1?.toFixed(4) ?? "—"}</span></td>
      <td class="num">${m.precision.toFixed(4)}<br><span class="muted-sm">nb ${rep.precision?.toFixed(4) ?? "—"}</span></td>
      <td class="num">${m.recall.toFixed(4)}<br><span class="muted-sm">nb ${rep.recall?.toFixed(4) ?? "—"}</span></td>
    </tr>`;
  }).join("");

  const cvFoldRows = (ds.cv_folds || []).map((f, idx) => {
    const scores = state.data.models.map((m) => `<td class="num">${m.cv_folds?.[idx] != null ? m.cv_folds[idx].toFixed(4) : "—"}</td>`).join("");
    return `<tr>
      <td class="mono">Fold ${f.fold}</td>
      <td class="mono">${esc(f.val_start)} → ${esc(f.val_end)}</td>
      <td class="num">${f.train_rows.toLocaleString()}</td>
      <td class="num">${f.val_rows.toLocaleString()}</td>
      ${scores}
    </tr>`;
  }).join("");

  const cmCards = state.data.models.map((m) => {
    const cm = m.confusion || { tn: 0, fp: 0, fn: 0, tp: 0 };
    return `<section class="block pad-block">
      <div class="block-head">
        <div><h3>${esc(m.name)}</h3><span class="mono muted-sm">Test confusion matrix · thr ${m.threshold.toFixed(4)}</span></div>
        <span class="tag neutral">AUC ${m.roc_auc.toFixed(4)}</span>
      </div>
      <div class="cm-matrix">
        <div class="cm-box"><span>True Negative</span><strong>${cm.tn.toLocaleString()}</strong></div>
        <div class="cm-box fp"><span>False Positive</span><strong>${cm.fp.toLocaleString()}</strong></div>
        <div class="cm-box fn"><span>False Negative</span><strong>${cm.fn.toLocaleString()}</strong></div>
        <div class="cm-box tp"><span>True Positive</span><strong>${cm.tp.toLocaleString()}</strong></div>
      </div>
    </section>`;
  }).join("");

  const labModel = modelByName(state.labModel);
  if (state.labThr == null) state.labThr = labModel.threshold;
  const curve = labModel.threshold_curve || [];
  const nearestPoint = curve.length
    ? curve.reduce((best, p) => (Math.abs(p.t - state.labThr) < Math.abs(best.t - state.labThr) ? p : best), curve[0])
    : { t: labModel.threshold, acc: labModel.accuracy, f1: labModel.f1, prec: labModel.precision, rec: labModel.recall, ...(labModel.confusion || { tn: 0, fp: 0, fn: 0, tp: 0 }) };
  const flaggedAtThr = state.data.assets
    .filter((a) => (a.latest.scores[labModel.name]?.probability ?? 0) >= nearestPoint.t);

  const maxShare = Math.max(...(labModel.importance || []).map((r) => r.share), 0.01);
  const impBars = (labModel.importance || []).map((r) => {
    const dirTag = r.coef != null
      ? `<span class="muted-sm" style="margin-left:4px;color:var(${r.coef >= 0 ? "--red" : "--green"})">${r.coef >= 0 ? "↑risk" : "↓risk"}</span>`
      : "";
    return `
    <div class="imp-item">
      <span>${esc(labelOf(r.feature))}${dirTag}</span>
      <div class="imp-track"><i style="width:${(r.share / maxShare) * 100}%;background:${modelColor(labModel.name)}"></i></div>
      <span class="mono" style="text-align:right">${(r.share * 100).toFixed(1)}%</span>
    </div>`;
  }).join("");

  const typeRows = ds.by_type.map((row) => {
    const rf = row.models?.["Random Forest"]?.roc_auc;
    const xgb = row.models?.["XGBoost"]?.roc_auc;
    const lr = row.models?.["Logistic Regression"]?.roc_auc;
    return `<tr>
      <td><strong>${esc(row.type)}</strong></td>
      <td class="num">${row.assets ?? "—"}</td>
      <td class="num">${row.rows.toLocaleString()}</td>
      <td class="num">${pct(row.positive_rate)}</td>
      <td class="num">${rf != null ? rf.toFixed(4) : "—"}</td>
      <td class="num">${xgb != null ? xgb.toFixed(4) : "—"}</td>
      <td class="num">${lr != null ? lr.toFixed(4) : "—"}</td>
    </tr>`;
  }).join("");

  $("view-models").innerHTML = `
    ${pipeHtml}

    <section class="block pad-block">
      <div class="block-head">
        <div>
          <h3>Classifier Metrics Comparison</h3>
          <span class="muted-sm">Grouped test-window and CV evaluation across all three classifiers</span>
        </div>
        <div class="legend-strip">${legendHtml()}</div>
      </div>
      <div id="model-bar-chart"></div>
    </section>

    <section class="block pad-block">
      <div class="block-head">
        <div>
          <h3>Container Refit vs Notebook Benchmark (high_risk_models.ipynb / high_risk_results.csv)</h3>
          <span class="muted-sm">Primary row: container refit · <code>nb</code>: notebook output from high_risk_results.csv</span>
        </div>
      </div>
      <div class="table-scroll">
        <table class="tbl">
          <thead>
            <tr>
              <th>Model &amp; Hyperparameters</th>
              <th class="num">CV AUC</th>
              <th class="num">Threshold</th>
              <th class="num">Train AUC</th>
              <th class="num">Test AUC</th>
              <th class="num">Accuracy</th>
              <th class="num">F1 (+)</th>
              <th class="num">Precision</th>
              <th class="num">Recall</th>
            </tr>
          </thead>
          <tbody>${benchRows}</tbody>
        </table>
      </div>
    </section>

    <div class="grid-2">
      <section class="block pad-block">
        <div class="block-head">
          <div><h3>ROC Curve (Test Window)</h3><span id="roc-hover" class="mono muted-sm">Hover curve to inspect FPR / TPR</span></div>
          <div class="legend-strip">${legendHtml()}</div>
        </div>
        <div id="roc-curve"></div>
      </section>
      <section class="block pad-block">
        <div class="block-head">
          <div><h3>Precision-Recall Curve (Test Window)</h3><span id="pr-hover" class="mono muted-sm">Baseline positive prevalence: ${pct(ds.positive_rate_test)}</span></div>
          <div class="legend-strip">${legendHtml()}</div>
        </div>
        <div id="pr-curve"></div>
      </section>
    </div>

    <div class="grid-3">${cmCards}</div>

    <section class="block pad-block">
      <div class="block-head">
        <div>
          <h3>Interactive Decision Threshold Explorer · ${esc(labModel.name)}</h3>
          <span class="muted-sm">Adjust classification cutoff across test window (${ds.test_rows.toLocaleString()} rows) and inspect live asset flags</span>
        </div>
        <div class="btn-row">
          <div id="thr-model-toggle" class="seg-bar">
            ${state.data.models.map((m) => `<button type="button" class="seg ${m.name === labModel.name ? "active" : ""}" data-thrm="${esc(m.name)}">${esc(m.name === "Logistic Regression" ? "LogReg" : m.name)}</button>`).join("")}
          </div>
          <button id="thr-reset" type="button" class="btn-outline">Reset Optimal F1 (${labModel.threshold.toFixed(4)})</button>
        </div>
      </div>
      <div class="thr-grid">
        <div>
          <div class="thr-slider-row">
            <span class="muted-sm mono">CUTOFF</span>
            <input id="thr-slider" class="shadcn-range" type="range" min="0" max="${Math.max(0, curve.length - 1)}" step="1" value="${Math.max(0, curve.findIndex((p) => p.t === nearestPoint.t))}" />
            <strong id="thr-val">${nearestPoint.t.toFixed(4)}</strong>
          </div>
          <div class="thr-stat-strip">
            <div class="thr-stat"><span>F1 (+)</span><strong>${nearestPoint.f1.toFixed(4)}</strong></div>
            <div class="thr-stat"><span>Precision</span><strong>${pct(nearestPoint.prec)}</strong></div>
            <div class="thr-stat"><span>Recall</span><strong>${pct(nearestPoint.rec)}</strong></div>
            <div class="thr-stat"><span>Accuracy</span><strong>${pct(nearestPoint.acc)}</strong></div>
          </div>
          <div class="cm-matrix">
            <div class="cm-box"><span>True Negative</span><strong>${nearestPoint.tn.toLocaleString()}</strong></div>
            <div class="cm-box fp"><span>False Positive</span><strong>${nearestPoint.fp.toLocaleString()}</strong></div>
            <div class="cm-box fn"><span>False Negative</span><strong>${nearestPoint.fn.toLocaleString()}</strong></div>
            <div class="cm-box tp"><span>True Positive</span><strong>${nearestPoint.tp.toLocaleString()}</strong></div>
          </div>
        </div>
        <div>
          <div class="explain-head">
            <span>Latest Assets Flagged at Thr ${nearestPoint.t.toFixed(4)}</span>
            <span class="tag ${flaggedAtThr.length ? "hot" : "calm"}">${flaggedAtThr.length} / ${state.data.assets.length}</span>
          </div>
          <p class="muted-sm" style="margin:6px 0 4px;">Click any flagged asset below to inspect its telemetry in Desk.</p>
          <div class="flag-pills">
            ${flaggedAtThr.length
              ? flaggedAtThr.map((a) => `<button type="button" class="flag-pill hot" data-thrjump="${esc(a.symbol)}">${esc(a.name)} · ${pct(a.latest.scores[labModel.name]?.probability)}</button>`).join("")
              : `<span class="muted-sm">No assets exceed threshold ${nearestPoint.t.toFixed(4)} on latest session.</span>`}
          </div>
        </div>
      </div>
    </section>

    <div class="grid-2">
      <section class="block pad-block">
        <div class="block-head">
          <div><h3>Top 15 Features · ${esc(labModel.name)}</h3><span class="muted-sm">Relative importance share on full training fit</span></div>
          <div id="lab-model-toggle" class="seg-bar">
            ${state.data.models.map((m) => `<button type="button" class="seg ${m.name === state.labModel ? "active" : ""}" data-labm="${esc(m.name)}">${esc(m.name === "Logistic Regression" ? "LogReg" : m.name)}</button>`).join("")}
          </div>
        </div>
        <div class="imp-bars">${impBars}</div>
      </section>

      <div style="display:flex;flex-direction:column;gap:12px;">
        <section class="block pad-block">
          <div class="block-head">
            <div><h3>Expanding-Window Time-Series CV Folds</h3><span class="muted-sm">ROC-AUC across the 3 gap-separated training folds</span></div>
          </div>
          <div class="table-scroll">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Fold</th>
                  <th>Validation Window</th>
                  <th class="num">Train</th>
                  <th class="num">Val</th>
                  ${state.data.models.map((m) => `<th class="num">${esc(m.name === "Logistic Regression" ? "LogReg" : m.name)}</th>`).join("")}
                </tr>
              </thead>
              <tbody>${cvFoldRows}</tbody>
            </table>
          </div>
        </section>

        <section class="block pad-block">
          <div class="block-head">
            <div><h3>Performance by Asset Class</h3><span class="muted-sm">Out-of-sample ROC-AUC by market category</span></div>
          </div>
          <div class="table-scroll">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Asset Class</th>
                  <th class="num">Assets</th>
                  <th class="num">Rows</th>
                  <th class="num">Pos Rate</th>
                  <th class="num">RF AUC</th>
                  <th class="num">XGB AUC</th>
                  <th class="num">LR AUC</th>
                </tr>
              </thead>
              <tbody>${typeRows}</tbody>
            </table>
          </div>
        </section>
      </div>
    </div>`;

  drawModelBarChart();
  drawMultiCurve("roc-curve", "roc-hover", "roc", { diag: true, xName: "FPR", yName: "TPR" });
  drawMultiCurve("pr-curve", "pr-hover", "pr", { baseline: ds.positive_rate_test, xName: "Recall", yName: "Precision" });

  $("lab-model-toggle").addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-labm]");
    if (!btn) return;
    state.labModel = btn.dataset.labm;
    state.labThr = modelByName(state.labModel).threshold;
    renderModelLab();
  });

  $("thr-model-toggle")?.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-thrm]");
    if (!btn) return;
    state.labModel = btn.dataset.thrm;
    state.labThr = modelByName(state.labModel).threshold;
    renderModelLab();
  });

  $("thr-slider")?.addEventListener("input", (ev) => {
    const m = modelByName(state.labModel);
    const pt = (m.threshold_curve || [])[Number(ev.target.value)];
    if (!pt) return;
    state.labThr = pt.t;
    renderModelLab();
  });

  $("thr-reset")?.addEventListener("click", () => {
    state.labThr = modelByName(state.labModel).threshold;
    renderModelLab();
  });

  $("view-models").querySelectorAll("[data-thrjump]").forEach((btn) => {
    btn.addEventListener("click", () => {
      jumpToAsset(btn.dataset.thrjump);
    });
  });
}

function drawModelBarChart() {
  const host = $("model-bar-chart");
  if (!host) return;
  const metrics = [
    { key: "roc_auc", label: "Test ROC-AUC" },
    { key: "cv_roc_auc", label: "3-Fold CV AUC" },
    { key: "accuracy", label: "Accuracy" },
    { key: "f1", label: "F1 (+)" },
    { key: "precision", label: "Precision" },
    { key: "recall", label: "Recall" },
  ];
  const w = 1040;
  const h = 210;
  const padL = 44;
  const padR = 16;
  const padT = 18;
  const padB = 30;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const groupW = plotW / metrics.length;
  const barW = Math.min(28, (groupW - 28) / state.data.models.length);

  const grid = [0, 0.25, 0.5, 0.75, 1].map((v) => {
    const y = (padT + (1 - v) * plotH).toFixed(1);
    return `<line class="chart-grid" x1="${padL}" x2="${w - padR}" y1="${y}" y2="${y}" />
      <text class="chart-axis" x="${padL - 8}" y="${Number(y) + 3}" text-anchor="end">${(v * 100).toFixed(0)}%</text>`;
  }).join("");

  const bars = metrics.map((metric, gi) => {
    const gx = padL + gi * groupW + groupW / 2;
    const totalBarsW = state.data.models.length * barW + (state.data.models.length - 1) * 5;
    const startX = gx - totalBarsW / 2;
    const rects = state.data.models.map((m, mi) => {
      const val = Number(m[metric.key] ?? 0);
      const bh = Math.max(2, val * plotH);
      const x = startX + mi * (barW + 5);
      const y = padT + plotH - bh;
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW}" height="${bh.toFixed(1)}" rx="4" fill="${modelColor(m.name)}" opacity="0.92"></rect>
        <text class="chart-axis" x="${(x + barW / 2).toFixed(1)}" y="${(y - 4).toFixed(1)}" text-anchor="middle">${(val * 100).toFixed(1)}</text>`;
    }).join("");
    return `${rects}<text class="chart-axis" x="${gx.toFixed(1)}" y="${h - 8}" text-anchor="middle">${esc(metric.label)}</text>`;
  }).join("");

  host.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${w} ${h}" role="img">${grid}${bars}</svg>`;
}

function legendHtml() {
  return state.data.models.map((m) =>
    `<span class="legend-entry"><i class="legend-line" style="background:${modelColor(m.name)}"></i>${esc(m.name === "Logistic Regression" ? "LogReg" : m.name)}</span>`
  ).join("");
}

function drawMultiCurve(containerId, hoverId, key, opts) {
  const host = $(containerId);
  const w = 560;
  const h = 225;
  const padL = 42;
  const padR = 14;
  const padT = 12;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const xAt = (v) => padL + v * plotW;
  const yAt = (v) => padT + (1 - v) * plotH;

  const grid = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const y = yAt(t).toFixed(1);
    const x = xAt(t).toFixed(1);
    return `<line class="chart-grid" x1="${padL}" x2="${w - padR}" y1="${y}" y2="${y}" />
      <text class="chart-axis" x="${padL - 6}" y="${Number(y) + 3}" text-anchor="end">${t.toFixed(2)}</text>
      <text class="chart-axis" x="${x}" y="${h - 8}" text-anchor="middle">${t.toFixed(2)}</text>`;
  }).join("");

  const ref = opts.diag
    ? `<line x1="${xAt(0)}" y1="${yAt(0)}" x2="${xAt(1)}" y2="${yAt(1)}" stroke="var(--border-strong)" stroke-dasharray="4 4" stroke-width="1" />`
    : `<line x1="${xAt(0)}" y1="${yAt(opts.baseline)}" x2="${xAt(1)}" y2="${yAt(opts.baseline)}" stroke="var(--border-strong)" stroke-dasharray="4 4" stroke-width="1" />`;

  const paths = state.data.models.map((m) => {
    const pts = m.curves?.[key] || [];
    if (!pts.length) return "";
    const d = pts.map(([x, y], idx) => `${idx ? "L" : "M"}${xAt(x).toFixed(1)},${yAt(y).toFixed(1)}`).join(" ");
    return `<path d="${d}" fill="none" stroke="${modelColor(m.name)}" stroke-width="2" />`;
  }).join("");

  host.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${w} ${h}" role="img">
    ${grid}${ref}${paths}
    <line id="${containerId}-v" x1="0" x2="0" y1="${padT}" y2="${padT + plotH}" stroke="var(--crosshair)" stroke-dasharray="3 3" stroke-width="1" visibility="hidden" />
    <rect id="${containerId}-hit" x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="transparent" style="cursor:crosshair" />
  </svg>`;

  const svg = host.querySelector("svg");
  const vline = $(`${containerId}-v`);
  const hit = $(`${containerId}-hit`);
  const defaultTxt = $(hoverId).textContent;

  hit.addEventListener("mousemove", (ev) => {
    const rect = svg.getBoundingClientRect();
    const mx = (ev.clientX - rect.left) * (w / rect.width);
    const xNorm = Math.max(0, Math.min(1, (mx - padL) / plotW));
    const px = xAt(xNorm).toFixed(1);
    vline.setAttribute("x1", px);
    vline.setAttribute("x2", px);
    vline.setAttribute("visibility", "visible");

    const vals = state.data.models.map((m) => {
      const pts = m.curves?.[key] || [];
      let bestPt = pts[0];
      let minDist = Infinity;
      for (const p of pts) {
        const dist = Math.abs(p[0] - xNorm);
        if (dist < minDist) { minDist = dist; bestPt = p; }
      }
      const short = m.name === "Logistic Regression" ? "LR" : m.name === "Random Forest" ? "RF" : "XGB";
      return bestPt ? `${short} ${bestPt[1].toFixed(3)}` : `${short} —`;
    }).join(" · ");
    $(hoverId).textContent = `${opts.xName} ${xNorm.toFixed(2)} → ${opts.yName}: ${vals}`;
  });

  hit.addEventListener("mouseleave", () => {
    vline.setAttribute("visibility", "hidden");
    $(hoverId).textContent = defaultTxt;
  });
}

function jumpToAsset(sym) {
  state.symbol = sym;
  state.scenario = null;
  state.replayDate = null;
  state.extraOverrides = {};
  state.baselineExplain = null;
  switchView("desk");
  renderList();
  renderDesk();
}

function screenerRows() {
  const q = state.screenerQuery.trim().toLowerCase();
  const shockMap = state.batchShock
    ? Object.fromEntries((state.batchShock.assets || []).map((x) => [x.symbol, x]))
    : {};
  return state.data.assets
    .filter((a) => {
      const typeOk = state.screenerType === "All" || a.type === state.screenerType;
      const text = `${a.name} ${a.symbol} ${a.country} ${a.type}`.toLowerCase();
      return typeOk && (!q || text.includes(q));
    })
    .map((a) => {
      const sh = shockMap[a.symbol];
      const rfScore = sh?.after?.["Random Forest"] || a.latest.scores["Random Forest"];
      const xgbScore = sh?.after?.["XGBoost"] || a.latest.scores["XGBoost"];
      const lrScore = sh?.after?.["Logistic Regression"] || a.latest.scores["Logistic Regression"];
      const cons = sh ? sh.after_cons : consensusCount(a);
      return {
        asset: a,
        shocked: sh || null,
        symbol: a.symbol,
        name: a.name,
        type: a.type,
        close: a.latest.close ?? 0,
        vol: a.latest.vol_21d ?? 0,
        dd: a.latest.drawdown ?? 0,
        rsi: a.latest.rsi_14 ?? 0,
        rf: rfScore?.probability ?? 0,
        rfFlag: Boolean(rfScore?.flag),
        rfDelta: sh ? (rfScore?.delta ?? 0) : null,
        xgb: xgbScore?.probability ?? 0,
        xgbFlag: Boolean(xgbScore?.flag),
        xgbDelta: sh ? (xgbScore?.delta ?? 0) : null,
        lr: lrScore?.probability ?? 0,
        lrFlag: Boolean(lrScore?.flag),
        lrDelta: sh ? (lrScore?.delta ?? 0) : null,
        cons,
        flipped: Boolean(sh && sh.before_cons < 2 && sh.after_cons >= 2),
        auc: a.test_stats?.models?.[bestModel().name]?.roc_auc ?? 0,
        label: a.latest.label,
      };
    });
}

async function runBatchShock(overridesObj) {
  if (!state.liveApi) return;
  const resp = await fetch(api("/api/batch-shock"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ overrides: overridesObj, mode: "delta" }),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  state.batchShock = await resp.json();
  renderScreener();
}

function renderScreener() {
  const { key, dir } = state.screenerSort;
  const rows = screenerRows();
  rows.sort((a, b) => {
    const av = a[key];
    const bv = b[key];
    if (typeof av === "string") return av.localeCompare(bv) * dir;
    return (av - bv) * dir;
  });

  const th = (k, label, isNum = true) => {
    const mark = key === k ? (dir === -1 ? " ↓" : " ↑") : "";
    return `<th class="sortable ${isNum ? "num" : ""}" data-sk="${k}">${esc(label)}${mark}</th>`;
  };

  const sh = state.batchShock;
  const shSummary = sh
    ? `<span class="tag hot">SHOCK ACTIVE · 2+/3 Consensus: ${sh.consensus.before_2plus} → ${sh.consensus.after_2plus} flagged</span>`
    : `<span class="muted-sm">Batch-score all 34 assets simultaneously via live <code>POST /api/batch-shock</code></span>`;

  const deltaHtml = (d) => {
    if (d == null || Math.abs(d) < 0.002) return "";
    const pp = d * 100;
    return `<span class="delta-pill ${pp >= 0 ? "up" : "down"}">${pp >= 0 ? "+" : ""}${pp.toFixed(1)}</span>`;
  };

  $("view-screener").innerHTML = `
    <section class="block pad-block">
      <div class="block-head">
        <div>
          <h3>Global Asset Risk Screener (${rows.length}/${state.data.assets.length})</h3>
          <span class="muted-sm">Click column headers to sort · click any row to inspect in Desk</span>
        </div>
        <div class="screener-tools">
          <input id="scr-search" class="search-input" type="search" placeholder="Filter table…" value="${esc(state.screenerQuery)}" />
          <div id="scr-types" class="seg-bar">
            ${TYPES.map((t) => `<button type="button" class="seg ${t.key === state.screenerType ? "active" : ""}" data-stype="${esc(t.key)}">${esc(t.label)}</button>`).join("")}
          </div>
          <button id="export-csv" type="button" class="btn-outline">Export CSV</button>
        </div>
      </div>

      <div class="shock-bar">
        <div class="shock-row">
          <div>
            <strong>Market-Wide Stress Simulator</strong>
            <div style="margin-top:2px;">${shSummary}</div>
          </div>
          <div class="btn-row">
            <button type="button" class="btn-outline" data-bshock="vol_surge">Vol Surge (+25pp)</button>
            <button type="button" class="btn-outline" data-bshock="global_crash">Global Crash</button>
            <button type="button" class="btn-outline" data-bshock="vol_crush">Vol Crush (-15pp)</button>
            <button id="bshock-reset" type="button" class="btn-outline">Reset Baseline</button>
          </div>
        </div>
        <div class="shock-row">
          <div class="shock-inputs">
            <label class="shock-input"><span>Δ 21d Vol</span><input id="bs-vol" type="number" step="0.05" value="${state.batchShockInputs.vol_21d}" /></label>
            <label class="shock-input"><span>Δ Drawdown</span><input id="bs-dd" type="number" step="0.05" value="${state.batchShockInputs.drawdown}" /></label>
            <label class="shock-input"><span>Δ 21d Return</span><input id="bs-ret" type="number" step="0.05" value="${state.batchShockInputs.ret_21d}" /></label>
            <button id="bshock-run" type="button" class="btn-outline active">Apply Delta Shock (34 Assets)</button>
          </div>
          <span class="muted-sm mono">${state.liveApi ? "FastAPI batch inference ready" : "Requires live Docker API"}</span>
        </div>
      </div>

      <div class="table-scroll">
        <table class="tbl">
          <thead>
            <tr>
              ${th("symbol", "Symbol", false)}
              ${th("name", "Asset", false)}
              ${th("type", "Class", false)}
              ${th("close", "Close")}
              ${th("vol", "21d Vol")}
              ${th("dd", "Drawdown")}
              ${th("rsi", "RSI-14")}
              ${th("rf", "RF Prob")}
              ${th("xgb", "XGB Prob")}
              ${th("lr", "LR Prob")}
              ${th("cons", "Flags")}
              ${th("auc", "Asset AUC")}
              ${th("label", "Recorded")}
            </tr>
          </thead>
          <tbody>
            ${rows.map((r) => `
              <tr class="clickable ${r.flipped ? "row-flipped" : ""}" data-jump="${esc(r.symbol)}">
                <td class="mono">${esc(r.symbol)}${r.flipped ? ` <span class="tag hot">FLIP</span>` : ""}</td>
                <td><strong>${esc(r.name)}</strong></td>
                <td>${esc(r.type)}</td>
                <td class="num">${money(r.close)}</td>
                <td class="num">${pct(r.vol)}</td>
                <td class="num">${pct(r.dd)}</td>
                <td class="num">${r.rsi.toFixed(1)}</td>
                <td class="num"><span class="tag ${r.rfFlag ? "hot" : "calm"}">${pct(r.rf)}</span>${deltaHtml(r.rfDelta)}</td>
                <td class="num"><span class="tag ${r.xgbFlag ? "hot" : "calm"}">${pct(r.xgb)}</span>${deltaHtml(r.xgbDelta)}</td>
                <td class="num"><span class="tag ${r.lrFlag ? "hot" : "calm"}">${pct(r.lr)}</span>${deltaHtml(r.lrDelta)}</td>
                <td class="num">${r.cons}/3</td>
                <td class="num">${r.auc ? r.auc.toFixed(3) : "—"}</td>
                <td class="num"><span class="tag ${r.label ? "hot" : "calm"}">${r.label ? "HIGH" : "NORM"}</span></td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>
    </section>`;

  $("scr-search").addEventListener("input", (ev) => {
    state.screenerQuery = ev.target.value;
    renderScreener();
    const el = $("scr-search");
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  });

  $("scr-types").addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-stype]");
    if (!btn) return;
    state.screenerType = btn.dataset.stype;
    renderScreener();
  });

  $("bshock-run")?.addEventListener("click", () => {
    state.batchShockInputs = {
      vol_21d: Number($("bs-vol").value || 0),
      drawdown: Number($("bs-dd").value || 0),
      ret_21d: Number($("bs-ret").value || 0),
    };
    runBatchShock(state.batchShockInputs).catch(() => {});
  });

  $("bshock-reset")?.addEventListener("click", () => {
    state.batchShock = null;
    renderScreener();
  });

  $("view-screener").querySelectorAll("[data-bshock]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = btn.dataset.bshock;
      const shock = p === "vol_surge"
        ? { vol_21d: 0.25, vol_5d: 0.35 }
        : p === "global_crash"
          ? { vol_21d: 0.20, vol_5d: 0.30, drawdown: -0.15, ret_21d: -0.15 }
          : { vol_21d: -0.15, vol_5d: -0.20 };
      runBatchShock(shock).catch(() => {});
    });
  });

  $("export-csv").addEventListener("click", () => {
    const header = ["symbol", "name", "type", "date", "close", "vol_21d", "drawdown", "rsi_14", "rf_prob", "xgb_prob", "lr_prob", "consensus", "asset_auc", "recorded_label"];
    const lines = [header.join(",")].concat(rows.map((r) => [
      r.symbol, `"${r.name}"`, `"${r.type}"`, r.asset.latest.date, r.close, r.vol, r.dd, r.rsi, r.rf, r.xgb, r.lr, r.cons, r.auc, r.label,
    ].join(",")));
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "penny_risk_screener.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  });

  $("view-screener").querySelectorAll("[data-sk]").forEach((el) => {
    el.addEventListener("click", () => {
      const next = el.dataset.sk;
      state.screenerSort = {
        key: next,
        dir: state.screenerSort.key === next ? -state.screenerSort.dir : -1,
      };
      renderScreener();
    });
  });

  $("view-screener").querySelectorAll("[data-jump]").forEach((tr) => {
    tr.addEventListener("click", () => {
      jumpToAsset(tr.dataset.jump);
    });
  });
}

/* ==================== EDA & CORRELATIONS VIEW ==================== */

const CLASS_COLORS_LIGHT = {
  "Stock Index": "#2563eb",
  "Currency": "#059669",
  "Commodity": "#d97706",
  "Cryptocurrency": "#7c3aed",
};
const CLASS_COLORS_DARK = {
  "Stock Index": "#60a5fa",
  "Currency": "#34d399",
  "Commodity": "#fbbf24",
  "Cryptocurrency": "#a78bfa",
};
const PERF_PALETTE = ["#2563eb", "#059669", "#d97706", "#7c3aed", "#dc2626", "#0891b2", "#db2777", "#65a30d"];

function typeColor(type) {
  const map = currentTheme() === "dark" ? CLASS_COLORS_DARK : CLASS_COLORS_LIGHT;
  return map[type] || (currentTheme() === "dark" ? "#94a3b8" : "#64748b");
}

function corrColor(r) {
  const dark = currentTheme() === "dark";
  const clamped = Math.max(-1, Math.min(1, r || 0));
  if (clamped >= 0) {
    const a = (0.06 + clamped * (dark ? 0.78 : 0.72)).toFixed(2);
    return `rgba(${dark ? "248,113,113" : "220,38,38"}, ${a})`;
  }
  const a = (0.06 + Math.abs(clamped) * (dark ? 0.78 : 0.72)).toFixed(2);
  return `rgba(${dark ? "96,165,250" : "37,99,235"}, ${a})`;
}

function renderEda() {
  const eda = state.data.eda;
  if (!eda) {
    $("view-eda").innerHTML = `<section class="block pad-block"><h3>EDA Analytics Unavailable</h3><p class="muted-sm">Retrain the API bundle to populate exploratory data diagnostics.</p></section>`;
    return;
  }

  const cs = eda.cleaning_summary || {};
  const cleanHtml = `
    <div class="clean-strip">
      <div class="clean-card">
        <span>Cleaned Corpus Rows</span>
        <strong>${(cs.raw_rows || 192026).toLocaleString()}</strong>
        <small>${(cs.model_rows || 181356).toLocaleString()} model-ready rows through ${esc(eda.as_of)}</small>
      </div>
      <div class="clean-card">
        <span>OHLC &amp; Bar Integrity</span>
        <strong>${(cs.ohlc_repaired || 3533).toLocaleString()}</strong>
        <small>repaired bounds · ${(cs.flat_bars || 8798).toLocaleString()} flat bars documented</small>
      </div>
      <div class="clean-card">
        <span>Volume Exclusions</span>
        <strong>${((cs.fx_zero_volume_rows || 48589) + (cs.other_zero_volume_rows || 5288)).toLocaleString()}</strong>
        <small>0% FX volume (${(cs.fx_zero_volume_rows || 48589).toLocaleString()} rows) → volume excluded from features</small>
      </div>
      <div class="clean-card">
        <span>Tail Shock Flags (|z|&gt;6)</span>
        <strong>${(cs.extreme_returns_z6 || 251).toLocaleString()}</strong>
        <small>real crashes preserved · Winsorized 1d return paired</small>
      </div>
    </div>`;

  const sbAll = eda.scoreboard || [];
  const sbFiltered = sbAll.filter((r) => state.edaType === "All" || r.type === state.edaType);
  const { key: sk, dir: sd } = state.edaSort;
  const sbTableRows = sbAll
    .filter((r) => (state.edaType === "All" || r.type === state.edaType) && (state.edaSignal === "All" || r.signal === state.edaSignal))
    .slice()
    .sort((a, b) => {
      const av = a[sk] ?? -999;
      const bv = b[sk] ?? -999;
      if (typeof av === "string") return av.localeCompare(bv) * sd;
      return (av - bv) * sd;
    });

  const sbTh = (k, label, isNum = true) => {
    const mark = sk === k ? (sd === -1 ? " ↓" : " ↑") : "";
    return `<th class="sortable ${isNum ? "num" : ""}" data-edask="${k}">${esc(label)}${mark}</th>`;
  };

  $("view-eda").innerHTML = `
    ${cleanHtml}

    <div class="grid-2">
      <section class="block pad-block">
        <div class="block-head">
          <div>
            <h3>Risk vs. 12M Return (EDA 07)</h3>
            <span class="muted-sm">Hover dots to inspect metrics · click any asset to open Desk</span>
          </div>
          <div class="btn-row">
            <div id="eda-type-filter" class="seg-bar">
              ${TYPES.map((t) => `<button type="button" class="seg ${t.key === state.edaType ? "active" : ""}" data-edatype="${esc(t.key)}">${esc(t.label)}</button>`).join("")}
            </div>
            <div id="eda-color-toggle" class="seg-bar">
              <button type="button" class="seg ${state.edaColorBy === "type" ? "active" : ""}" data-edacolor="type">By Class</button>
              <button type="button" class="seg ${state.edaColorBy === "risk" ? "active" : ""}" data-edacolor="risk">By AI Consensus</button>
            </div>
          </div>
        </div>
        <div class="chart-rel">
          <div id="eda-scatter-pop" class="chart-popover"></div>
          <div id="eda-scatter"></div>
        </div>
      </section>

      <section class="block pad-block">
        <div class="block-head">
          <div>
            <h3>Cross-Asset Ranking (EDA 06)</h3>
            <span class="muted-sm">Trailing window ending ${esc(eda.as_of)} · click row to open Desk</span>
          </div>
          <div id="eda-bar-metric" class="seg-bar">
            <button type="button" class="seg ${state.edaBarMetric === "ret_12m" ? "active" : ""}" data-edabm="ret_12m">12M Ret</button>
            <button type="button" class="seg ${state.edaBarMetric === "score" ? "active" : ""}" data-edabm="score">Score</button>
            <button type="button" class="seg ${state.edaBarMetric === "sharpe_1y" ? "active" : ""}" data-edabm="sharpe_1y">Sharpe 1Y</button>
            <button type="button" class="seg ${state.edaBarMetric === "maxdd_1y" ? "active" : ""}" data-edabm="maxdd_1y">Max DD 1Y</button>
          </div>
        </div>
        <div id="eda-rank-bars" class="div-bar-list"></div>
      </section>
    </div>

    <div class="grid-2">
      <section class="block pad-block">
        <div class="block-head">
          <div>
            <h3>Normalised Performance · Base 100 (EDA 03)</h3>
            <span id="eda-perf-readout" class="mono muted-sm">Select assets below to compare indexed growth</span>
          </div>
          <div class="btn-row">
            <div id="eda-perf-start" class="seg-bar">
              ${["2018-01", "2020-01", "2022-01", "2024-01"].map((st) => `<button type="button" class="seg ${state.edaPerfStart === st ? "active" : ""}" data-pstart="${st}">${st.slice(0, 4)}+</button>`).join("")}
            </div>
            <button id="eda-perf-log" type="button" class="btn-outline ${state.edaPerfLog ? "active" : ""}">${state.edaPerfLog ? "Log Scale" : "Linear"}</button>
          </div>
        </div>
        <div id="eda-perf-chips" class="chip-picker"></div>
        <div class="chart-rel">
          <div id="eda-perf-pop" class="chart-popover"></div>
          <div id="eda-perf-chart"></div>
        </div>
      </section>

      <section class="block pad-block">
        <div class="block-head">
          <div>
            <h3>Class Volatility &amp; Data Coverage (EDA 01 · 02 · 05)</h3>
            <span id="eda-dist-sub" class="muted-sm">Interactive breakdown across all 34 assets</span>
          </div>
          <div id="eda-dist-tabs" class="seg-bar">
            <button type="button" class="seg ${state.edaDistTab === "boxplot" ? "active" : ""}" data-disttab="boxplot">Return Boxplot</button>
            <button type="button" class="seg ${state.edaDistTab === "volume" ? "active" : ""}" data-disttab="volume">Volume %</button>
            <button type="button" class="seg ${state.edaDistTab === "coverage" ? "active" : ""}" data-disttab="coverage">Timeline</button>
          </div>
        </div>
        <div id="eda-dist-box"></div>
      </section>
    </div>

    <div class="grid-2">
      <section class="block pad-block">
        <div class="block-head">
          <div>
            <h3>Daily Log-Return Correlation Matrix (EDA 04)</h3>
            <span id="eda-acorr-hover" class="mono muted-sm">Hover cell for Pearson r · click asset to pin pairs</span>
          </div>
          <span class="tag neutral">Pinned: ${esc(state.edaCorrPin)}</span>
        </div>
        <div class="hm-layout">
          <div id="eda-acorr-map" class="hm-box"></div>
          <div id="eda-acorr-side" class="hm-side"></div>
        </div>
      </section>

      <section class="block pad-block">
        <div class="block-head">
          <div>
            <h3>Engineered Features &amp; target_high_risk (EDA 08)</h3>
            <span id="eda-fcorr-hover" class="mono muted-sm">Hover matrix cell · click row to inspect feature ties</span>
          </div>
          <span class="tag info">Pinned: ${esc(state.edaFeatPin)}</span>
        </div>
        <div class="hm-layout">
          <div id="eda-fcorr-map" class="hm-box"></div>
          <div id="eda-fcorr-side" class="hm-side"></div>
        </div>
      </section>
    </div>

    <section class="block pad-block">
      <div class="block-head">
        <div>
          <h3>EDA Asset Scoreboard (${sbTableRows.length}/${sbAll.length})</h3>
          <span class="muted-sm">Composite momentum score = mean percentile rank of 3M return, 1Y Sharpe &amp; vs MA200 (03_analysis_and_figures.py)</span>
        </div>
        <div id="eda-sig-filter" class="seg-bar">
          ${["All", "Strong trend", "Neutral", "Weak trend"].map((sig) => `<button type="button" class="seg ${state.edaSignal === sig ? "active" : ""}" data-edasig="${esc(sig)}">${esc(sig)}</button>`).join("")}
        </div>
      </div>
      <div class="table-scroll">
        <table class="tbl">
          <thead>
            <tr>
              ${sbTh("name", "Asset", false)}
              ${sbTh("type", "Class", false)}
              ${sbTh("score", "Score")}
              ${sbTh("signal", "Signal", false)}
              ${sbTh("risk_level", "Vol Tier", false)}
              ${sbTh("ret_1m", "1M Ret")}
              ${sbTh("ret_3m", "3M Ret")}
              ${sbTh("ret_12m", "12M Ret")}
              ${sbTh("vol_1y", "1Y Vol")}
              ${sbTh("sharpe_1y", "Sharpe")}
              ${sbTh("maxdd_1y", "Max DD 1Y")}
              ${sbTh("vs_ma200", "vs MA200")}
              ${sbTh("volume_pct", "Vol Data")}
            </tr>
          </thead>
          <tbody>
            ${sbTableRows.map((r) => {
              const sigCls = r.signal === "Strong trend" ? "calm" : r.signal === "Weak trend" ? "hot" : "neutral";
              return `<tr class="clickable" data-edajump="${esc(r.symbol)}">
                <td><strong>${esc(r.name)}</strong> <span class="muted-sm mono">${esc(r.symbol)}</span></td>
                <td>${esc(r.type)}</td>
                <td class="num"><strong>${r.score != null ? r.score.toFixed(1) : "—"}</strong></td>
                <td><span class="tag ${sigCls}">${esc(r.signal)}</span></td>
                <td>${esc(r.risk_level)}</td>
                <td class="num">${pct(r.ret_1m)}</td>
                <td class="num">${pct(r.ret_3m)}</td>
                <td class="num" style="color:var(${(r.ret_12m ?? 0) >= 0 ? "--green" : "--red"})"><strong>${pct(r.ret_12m)}</strong></td>
                <td class="num">${pct(r.vol_1y)}</td>
                <td class="num">${r.sharpe_1y != null ? r.sharpe_1y.toFixed(2) : "—"}</td>
                <td class="num">${pct(r.maxdd_1y)}</td>
                <td class="num">${pct(r.vs_ma200)}</td>
                <td class="num">${r.volume_pct != null ? `${r.volume_pct.toFixed(0)}%` : "—"}</td>
              </tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>
    </section>`;

  drawEdaScatter(sbFiltered);
  drawEdaRankBars(sbFiltered);
  drawEdaNormPerf(eda);
  drawEdaDistributions(eda);
  drawEdaAssetCorr(eda);
  drawEdaFeatureCorr(eda);

  $("eda-type-filter")?.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-edatype]");
    if (!btn) return;
    state.edaType = btn.dataset.edatype;
    renderEda();
  });
  $("eda-color-toggle")?.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-edacolor]");
    if (!btn) return;
    state.edaColorBy = btn.dataset.edacolor;
    renderEda();
  });
  $("eda-bar-metric")?.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-edabm]");
    if (!btn) return;
    state.edaBarMetric = btn.dataset.edabm;
    renderEda();
  });
  $("eda-perf-start")?.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-pstart]");
    if (!btn) return;
    state.edaPerfStart = btn.dataset.pstart;
    renderEda();
  });
  $("eda-perf-log")?.addEventListener("click", () => {
    state.edaPerfLog = !state.edaPerfLog;
    renderEda();
  });
  $("eda-dist-tabs")?.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-disttab]");
    if (!btn) return;
    state.edaDistTab = btn.dataset.disttab;
    renderEda();
  });
  $("eda-sig-filter")?.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-edasig]");
    if (!btn) return;
    state.edaSignal = btn.dataset.edasig;
    renderEda();
  });
  $("view-eda").querySelectorAll("[data-edask]").forEach((el) => {
    el.addEventListener("click", () => {
      const next = el.dataset.edask;
      state.edaSort = { key: next, dir: state.edaSort.key === next ? -state.edaSort.dir : -1 };
      renderEda();
    });
  });
  $("view-eda").querySelectorAll("[data-edajump]").forEach((tr) => {
    tr.addEventListener("click", () => jumpToAsset(tr.dataset.edajump));
  });
}

function drawEdaScatter(rows) {
  const host = $("eda-scatter");
  const pop = $("eda-scatter-pop");
  if (!host || !rows.length) return;
  const w = 540, h = 292, padL = 48, padR = 36, padT = 20, padB = 34;
  const plotW = w - padL - padR, plotH = h - padT - padB;
  const maxVol = Math.max(0.25, ...rows.map((r) => r.vol_1y || 0)) * 1.08;
  const rets = rows.map((r) => r.ret_12m || 0);
  const minR = Math.min(-0.15, ...rets) * 1.1;
  const maxR = Math.max(0.15, ...rets) * 1.1;
  const spanR = maxR - minR || 0.2;
  const xAt = (v) => padL + (v / maxVol) * plotW;
  const yAt = (r) => padT + (1 - (r - minR) / spanR) * plotH;

  const zeroY = yAt(0);
  const grid = [0.25, 0.5, 0.75].map((q) => {
    const gx = padL + q * plotW;
    const gy = padT + q * plotH;
    return `<line x1="${padL}" x2="${w - padR}" y1="${gy.toFixed(1)}" y2="${gy.toFixed(1)}" stroke="var(--grid-line)" stroke-dasharray="3 3" />
      <line x1="${gx.toFixed(1)}" x2="${gx.toFixed(1)}" y1="${padT}" y2="${h - padB}" stroke="var(--grid-line)" stroke-dasharray="3 3" />`;
  }).join("");

  const zeroLine = zeroY >= padT && zeroY <= h - padB
    ? `<line x1="${padL}" x2="${w - padR}" y1="${zeroY.toFixed(1)}" y2="${zeroY.toFixed(1)}" stroke="var(--border-strong)" stroke-width="1.2" />`
    : "";

  const riskColor = (c) => c >= 3 ? "var(--red)" : c === 2 ? "var(--amber)" : c === 1 ? "var(--cobalt)" : "var(--green)";
  const placedLabels = [];
  const labelFits = (lx, ly, lw) => {
    for (const [bx, by, bw] of placedLabels) {
      if (Math.abs(ly - by) < 11 && lx < bx + bw + 3 && lx + lw + 3 > bx) return false;
    }
    return true;
  };
  const prioritized = rows.slice().sort((a, b) => (Math.abs(b.ret_12m || 0) + (b.vol_1y || 0)) - (Math.abs(a.ret_12m || 0) + (a.vol_1y || 0)));
  const labeledSyms = new Set();
  for (const r of prioritized) {
    const x = xAt(r.vol_1y || 0);
    const y = yAt(r.ret_12m || 0);
    const shortSym = r.symbol.replace("=X", "").replace("-USD", "").replace("=F", "");
    const lw = shortSym.length * 5.2 + 4;
    const flipLeft = x > w - 88;
    const lx = flipLeft ? x - 8 - lw : x + 7;
    if (labelFits(lx, y, lw)) {
      placedLabels.push([lx, y, lw]);
      labeledSyms.add(r.symbol);
    }
  }
  const dots = rows.map((r) => {
    const x = xAt(r.vol_1y || 0);
    const y = yAt(r.ret_12m || 0);
    const fill = state.edaColorBy === "risk" ? riskColor(r.consensus || 0) : typeColor(r.type);
    const shortSym = r.symbol.replace("=X", "").replace("-USD", "").replace("=F", "");
    const flipLeft = x > w - 88;
    const tx = flipLeft ? x - 8 : x + 7;
    const anchor = flipLeft ? "end" : "start";
    const lbl = labeledSyms.has(r.symbol)
      ? `<text x="${tx.toFixed(1)}" y="${(y + 3).toFixed(1)}" text-anchor="${anchor}" class="chart-axis" style="font-size:8.5px">${esc(shortSym)}</text>`
      : "";
    return `<g class="sc-dot" data-scsym="${esc(r.symbol)}" style="cursor:pointer">
      <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5.5" fill="${fill}" fill-opacity="0.86" stroke="var(--card)" stroke-width="1.4" />
      ${lbl}
    </g>`;
  }).join("");

  host.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${w} ${h}">
    ${grid}${zeroLine}
    <text class="chart-axis" x="${padL - 5}" y="${padT + 8}" text-anchor="end">${pct(maxR, 0)}</text>
    <text class="chart-axis" x="${padL - 5}" y="${(zeroY + 3).toFixed(1)}" text-anchor="end">0%</text>
    <text class="chart-axis" x="${padL - 5}" y="${h - padB}" text-anchor="end">${pct(minR, 0)}</text>
    <text class="chart-axis" x="${w / 2}" y="${h - 6}" text-anchor="middle">1Y Annualized Volatility → (left = lower risk)</text>
    ${dots}
  </svg>`;

  const bySym = Object.fromEntries(rows.map((r) => [r.symbol, r]));
  host.querySelectorAll(".sc-dot").forEach((g) => {
    g.addEventListener("mouseenter", () => {
      const r = bySym[g.dataset.scsym];
      if (!r) return;
      pop.innerHTML = `<div class="pop-date">${esc(r.name)} (${esc(r.symbol)})</div>
        <div class="pop-row"><span class="pop-lbl">12M Return</span><span class="pop-val">${pct(r.ret_12m)}</span></div>
        <div class="pop-row"><span class="pop-lbl">1Y Volatility</span><span class="pop-val">${pct(r.vol_1y)}</span></div>
        <div class="pop-row"><span class="pop-lbl">Sharpe / Score</span><span class="pop-val">${(r.sharpe_1y ?? 0).toFixed(2)} / ${r.score}</span></div>
        <div class="pop-row"><span class="pop-lbl">AI Risk Flags</span><span class="tag ${r.consensus >= 2 ? "hot" : "calm"}">${r.consensus}/3 · ${pct(r.best_prob)}</span></div>`;
      pop.style.display = "block";
      pop.style.right = "14px";
      pop.style.left = "auto";
    });
    g.addEventListener("mouseleave", () => { pop.style.display = "none"; });
    g.addEventListener("click", () => jumpToAsset(g.dataset.scsym));
  });
}

function drawEdaRankBars(rows) {
  const host = $("eda-rank-bars");
  if (!host || !rows.length) return;
  const key = state.edaBarMetric;
  const sorted = rows.slice().sort((a, b) => (b[key] ?? -999) - (a[key] ?? -999));
  const vals = sorted.map((r) => Number(r[key] ?? 0));
  const minV = Math.min(0, ...vals);
  const maxV = Math.max(0.01, ...vals);
  const span = maxV - minV || 1;
  const zeroPct = ((0 - minV) / span) * 100;

  host.innerHTML = sorted.map((r) => {
    const v = Number(r[key] ?? 0);
    const fmt = (key === "score") ? v.toFixed(1) : key === "sharpe_1y" ? v.toFixed(2) : pct(v);
    const p = ((v - minV) / span) * 100;
    const left = Math.min(zeroPct, p);
    const width = Math.max(1.5, Math.abs(p - zeroPct));
    const col = v >= 0 ? typeColor(r.type) : "var(--red)";
    return `<div class="div-row" data-rbjump="${esc(r.symbol)}">
      <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"><strong>${esc(r.name)}</strong></span>
      <div class="div-track">
        <div class="div-zero" style="left:${zeroPct.toFixed(1)}%"></div>
        <div class="div-fill" style="left:${left.toFixed(1)}%;width:${width.toFixed(1)}%;background:${col}"></div>
      </div>
      <span class="mono" style="text-align:right;color:var(${v >= 0 ? "--ink" : "--red"})">${fmt}</span>
    </div>`;
  }).join("");

  host.querySelectorAll("[data-rbjump]").forEach((el) => {
    el.addEventListener("click", () => jumpToAsset(el.dataset.rbjump));
  });
}

function drawEdaNormPerf(eda) {
  const np = eda.norm_perf;
  const chipHost = $("eda-perf-chips");
  const chartHost = $("eda-perf-chart");
  const pop = $("eda-perf-pop");
  if (!np || !chipHost || !chartHost) return;

  const metaBySym = Object.fromEntries((eda.scoreboard || []).map((r) => [r.symbol, r]));
  const availableSyms = (eda.scoreboard || []).map((r) => r.symbol).filter((s) => np.prices[s]);
  chipHost.innerHTML = availableSyms.map((s) => {
    const active = state.edaPerfSyms.includes(s);
    const idx = state.edaPerfSyms.indexOf(s);
    const dotCol = active ? PERF_PALETTE[idx % PERF_PALETTE.length] : typeColor(metaBySym[s]?.type);
    return `<button type="button" class="asset-chip ${active ? "active" : ""}" data-pchip="${esc(s)}">
      <i style="background:${dotCol}"></i>${esc(metaBySym[s]?.name || s)}
    </button>`;
  }).join("");

  chipHost.querySelectorAll("[data-pchip]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sym = btn.dataset.pchip;
      if (state.edaPerfSyms.includes(sym)) {
        if (state.edaPerfSyms.length > 1) state.edaPerfSyms = state.edaPerfSyms.filter((s) => s !== sym);
      } else {
        state.edaPerfSyms = state.edaPerfSyms.concat(sym).slice(-8);
      }
      renderEda();
    });
  });

  const startIdx = Math.max(0, np.dates.findIndex((d) => d >= state.edaPerfStart));
  const dates = np.dates.slice(startIdx);
  const series = state.edaPerfSyms.map((sym, i) => {
    const slice = (np.prices[sym] || []).slice(startIdx);
    const firstValid = slice.find((v) => v != null && v > 0);
    const norm = slice.map((v) => (v != null && firstValid ? (v / firstValid) * 100 : null));
    const vals = state.edaPerfLog ? norm.map((v) => (v != null && v > 0 ? Math.log10(v) : null)) : norm;
    return { symbol: sym, name: metaBySym[sym]?.name || sym, color: PERF_PALETTE[i % PERF_PALETTE.length], norm, vals };
  });

  const allY = series.flatMap((s) => s.vals).filter((v) => v != null);
  const minY = allY.length ? Math.min(...allY) : 1;
  const maxY = allY.length ? Math.max(...allY) : 2;
  const spanY = maxY - minY || 1;
  const w = 540, h = 230, padL = 44, padR = 14, padT = 14, padB = 26;
  const plotW = w - padL - padR, plotH = h - padT - padB;
  const n = dates.length;
  const xAt = (i) => padL + (i / Math.max(n - 1, 1)) * plotW;
  const yAt = (v) => padT + (1 - (v - minY) / spanY) * plotH;

  const base100 = state.edaPerfLog ? Math.log10(100) : 100;
  const baseLine = base100 >= minY && base100 <= maxY
    ? `<line x1="${padL}" x2="${w - padR}" y1="${yAt(base100).toFixed(1)}" y2="${yAt(base100).toFixed(1)}" stroke="var(--border-strong)" stroke-dasharray="4 3" />`
    : "";

  const paths = series.map((s) => {
    const pts = [];
    s.vals.forEach((v, i) => { if (v != null) pts.push([xAt(i), yAt(v)]); });
    if (pts.length < 2) return "";
    return `<path d="${smoothSvgPath(pts)}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linecap="round" />`;
  }).join("");

  const dispVal = (y) => state.edaPerfLog ? (10 ** y).toFixed(0) : y.toFixed(0);
  chartHost.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${w} ${h}">
    ${[0.25, 0.5, 0.75].map((q) => `<line x1="${padL}" x2="${w - padR}" y1="${(padT + q * plotH).toFixed(1)}" y2="${(padT + q * plotH).toFixed(1)}" stroke="var(--grid-line)" stroke-dasharray="3 3" />`).join("")}
    ${baseLine}
    ${paths}
    <text class="chart-axis" x="${padL - 5}" y="${padT + 8}" text-anchor="end">${dispVal(maxY)}</text>
    <text class="chart-axis" x="${padL - 5}" y="${padT + plotH}" text-anchor="end">${dispVal(minY)}</text>
    <text class="chart-axis" x="${padL}" y="${h - 6}">${esc(dates[0] || "")}</text>
    <text class="chart-axis" x="${w - padR}" y="${h - 6}" text-anchor="end">${esc(dates.at(-1) || "")}</text>
    <line id="perf-cross" x1="0" x2="0" y1="${padT}" y2="${padT + plotH}" stroke="var(--crosshair)" stroke-dasharray="3 3" visibility="hidden" />
    <rect id="perf-hit" x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="transparent" style="cursor:crosshair" />
  </svg>`;

  const cross = $("perf-cross");
  const hit = $("perf-hit");
  const svg = chartHost.querySelector("svg");
  hit?.addEventListener("mousemove", (ev) => {
    const rect = svg.getBoundingClientRect();
    const mx = (ev.clientX - rect.left) * (w / rect.width);
    const idx = Math.round(Math.max(0, Math.min(1, (mx - padL) / plotW)) * Math.max(n - 1, 1));
    const x = xAt(idx);
    cross.setAttribute("x1", x.toFixed(1));
    cross.setAttribute("x2", x.toFixed(1));
    cross.setAttribute("visibility", "visible");
    pop.innerHTML = `<div class="pop-date">${esc(dates[idx])} (Base 100)</div>` + series.map((s) =>
      `<div class="pop-row"><span class="pop-lbl"><i class="pop-dot" style="background:${s.color}"></i>${esc(s.name)}</span><span class="pop-val">${s.norm[idx] != null ? s.norm[idx].toFixed(1) : "—"}</span></div>`
    ).join("");
    pop.style.display = "block";
    const pctX = (x / w) * 100;
    pop.style.left = pctX > 60 ? "auto" : `${pctX + 3}%`;
    pop.style.right = pctX > 60 ? `${Math.max(4, 100 - pctX + 3)}%` : "auto";
  });
  hit?.addEventListener("mouseleave", () => {
    cross?.setAttribute("visibility", "hidden");
    pop.style.display = "none";
  });
}

function drawEdaDistributions(eda) {
  const host = $("eda-dist-box");
  if (!host) return;
  if (state.edaDistTab === "boxplot") {
    const cls = eda.class_distributions || [];
    const w = 540, h = 295, padL = 110, padR = 24, padT = 16, padB = 34;
    const plotW = w - padL - padR, plotH = h - padT - padB;
    const minX = -0.06, maxX = 0.06, span = maxX - minX;
    const xAt = (v) => padL + (Math.max(minX, Math.min(maxX, v)) - minX) / span * plotW;
    const rowH = plotH / Math.max(cls.length, 1);
    const zeroX = xAt(0);
    const items = cls.map((c, i) => {
      const cy = padT + (i + 0.5) * rowH;
      const col = typeColor(c.type);
      const x05 = xAt(c.p05), x25 = xAt(c.p25), x50 = xAt(c.median), x75 = xAt(c.p75), x95 = xAt(c.p95);
      return `<g>
        <text class="chart-axis" x="${padL - 8}" y="${(cy - 2).toFixed(1)}" text-anchor="end" style="font-weight:600;fill:var(--ink)">${esc(c.type)}</text>
        <text class="chart-axis" x="${padL - 8}" y="${(cy + 11).toFixed(1)}" text-anchor="end">AnnVol ${pct(c.ann_vol)} · Pos ${pct(c.pos_risk_rate)}</text>
        <line x1="${x05.toFixed(1)}" x2="${x95.toFixed(1)}" y1="${cy.toFixed(1)}" y2="${cy.toFixed(1)}" stroke="${col}" stroke-width="1.5" />
        <line x1="${x05.toFixed(1)}" x2="${x05.toFixed(1)}" y1="${(cy - 8).toFixed(1)}" y2="${(cy + 8).toFixed(1)}" stroke="${col}" stroke-width="1.5" />
        <line x1="${x95.toFixed(1)}" x2="${x95.toFixed(1)}" y1="${(cy - 8).toFixed(1)}" y2="${(cy + 8).toFixed(1)}" stroke="${col}" stroke-width="1.5" />
        <rect x="${x25.toFixed(1)}" y="${(cy - 13).toFixed(1)}" width="${Math.max(2, x75 - x25).toFixed(1)}" height="26" rx="4" fill="${col}" fill-opacity="0.28" stroke="${col}" stroke-width="1.6" />
        <line x1="${x50.toFixed(1)}" x2="${x50.toFixed(1)}" y1="${(cy - 13).toFixed(1)}" y2="${(cy + 13).toFixed(1)}" stroke="var(--ink)" stroke-width="2" />
      </g>`;
    }).join("");
    host.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${w} ${h}">
      <line x1="${zeroX.toFixed(1)}" x2="${zeroX.toFixed(1)}" y1="${padT}" y2="${h - padB}" stroke="var(--border-strong)" stroke-dasharray="3 3" />
      ${items}
      <text class="chart-axis" x="${xAt(-0.05).toFixed(1)}" y="${h - 8}" text-anchor="middle">-5%</text>
      <text class="chart-axis" x="${zeroX.toFixed(1)}" y="${h - 8}" text-anchor="middle">0% Daily Return (p5 · IQR · Median · p95)</text>
      <text class="chart-axis" x="${xAt(0.05).toFixed(1)}" y="${h - 8}" text-anchor="middle">+5%</text>
    </svg>`;
  } else if (state.edaDistTab === "volume") {
    const sb = (eda.scoreboard || []).slice().sort((a, b) => (a.volume_pct ?? 0) - (b.volume_pct ?? 0));
    host.innerHTML = `<div class="div-bar-list">${sb.map((r) => {
      const vp = r.volume_pct ?? 0;
      const col = vp === 0 ? "var(--red)" : vp < 95 ? "var(--amber)" : "var(--green)";
      return `<div class="div-row" data-vjump="${esc(r.symbol)}">
        <span><strong>${esc(r.name)}</strong></span>
        <div class="div-track"><div class="div-fill" style="left:0;width:${vp}%;background:${col}"></div></div>
        <span class="mono" style="text-align:right">${vp.toFixed(1)}%</span>
      </div>`;
    }).join("")}</div>`;
    host.querySelectorAll("[data-vjump]").forEach((el) => el.addEventListener("click", () => jumpToAsset(el.dataset.vjump)));
  } else {
    const sb = (eda.scoreboard || []).slice().sort((a, b) => a.type.localeCompare(b.type) || a.coverage_start.localeCompare(b.coverage_start));
    const minT = Date.parse("2000-01-01"), maxT = Date.parse(eda.as_of || "2026-10-25");
    host.innerHTML = `<div class="div-bar-list">${sb.map((r) => {
      const s = Math.max(0, (Date.parse(r.coverage_start) - minT) / (maxT - minT) * 100);
      const e = Math.min(100, (Date.parse(r.coverage_end) - minT) / (maxT - minT) * 100);
      return `<div class="div-row" data-cjump="${esc(r.symbol)}">
        <span><strong>${esc(r.name)}</strong></span>
        <div class="div-track" title="${r.coverage_start} → ${r.coverage_end} (${r.total_rows.toLocaleString()} rows)">
          <div class="div-fill" style="left:${s.toFixed(1)}%;width:${Math.max(2, e - s).toFixed(1)}%;background:${typeColor(r.type)}"></div>
        </div>
        <span class="mono" style="text-align:right">${r.coverage_start.slice(0, 4)}–${r.coverage_end.slice(2, 4)}</span>
      </div>`;
    }).join("")}</div>`;
    host.querySelectorAll("[data-cjump]").forEach((el) => el.addEventListener("click", () => jumpToAsset(el.dataset.cjump)));
  }
}

function drawEdaAssetCorr(eda) {
  const ac = eda.asset_corr;
  const mapHost = $("eda-acorr-map");
  const sideHost = $("eda-acorr-side");
  const hoverEl = $("eda-acorr-hover");
  if (!ac || !mapHost || !sideHost) return;
  const n = ac.symbols.length;
  const cell = 11, padL = 72, padT = 8, size = padL + n * cell + 6, h = padT + n * cell + 8;
  const cells = [];
  for (let i = 0; i < n; i++) {
    const sy = padT + i * cell;
    const isPin = ac.symbols[i] === state.edaCorrPin;
    cells.push(`<text x="${padL - 4}" y="${sy + 8.5}" text-anchor="end" class="chart-axis" data-pin="${esc(ac.symbols[i])}" style="font-size:7.8px;cursor:pointer;font-weight:${isPin ? "700" : "400"};fill:${isPin ? "var(--ink)" : "var(--ink-2)"}">${esc(ac.symbols[i])}</text>`);
    for (let j = 0; j < n; j++) {
      const r = ac.matrix[i][j];
      cells.push(`<rect x="${padL + j * cell}" y="${sy}" width="${cell - 0.8}" height="${cell - 0.8}" rx="1.2" fill="${corrColor(r)}" data-ci="${i}" data-cj="${j}" style="cursor:pointer" />`);
    }
  }
  mapHost.innerHTML = `<svg viewBox="0 0 ${size} ${h}" style="width:100%;max-width:460px;height:auto;display:block">${cells.join("")}</svg>`;

  const pinIdx = Math.max(0, ac.symbols.indexOf(state.edaCorrPin));
  const pinSym = ac.symbols[pinIdx];
  const pairs = ac.symbols.map((s, j) => ({ sym: s, name: ac.names[j], r: ac.matrix[pinIdx][j] })).filter((p) => p.sym !== pinSym);
  const topPos = pairs.slice().sort((a, b) => b.r - a.r).slice(0, 5);
  const topDiv = pairs.slice().sort((a, b) => a.r - b.r).slice(0, 5);

  const pairBtn = (p) => `<div class="pair-item" data-comp="${esc(p.sym)}">
    <span><strong>${esc(p.name)}</strong> <span class="muted-sm">${esc(p.sym)}</span></span>
    <span class="mono" style="color:var(${p.r >= 0 ? "--red" : "--cobalt"})">${p.r >= 0 ? "+" : ""}${p.r.toFixed(2)}</span>
  </div>`;

  sideHost.innerHTML = `
    <h4>${esc(ac.names[pinIdx])} (${esc(pinSym)})</h4>
    <p class="muted-sm" style="margin-bottom:8px;">Click any pair to open side-by-side comparison in Desk.</p>
    <div style="font-size:11px;font-weight:600;color:var(--ink-2);margin-bottom:4px;">Highest Comovement</div>
    <div class="pair-list">${topPos.map(pairBtn).join("")}</div>
    <div style="font-size:11px;font-weight:600;color:var(--ink-2);margin-bottom:4px;">Lowest / Hedge Pairs</div>
    <div class="pair-list">${topDiv.map(pairBtn).join("")}</div>`;

  mapHost.querySelectorAll("rect[data-ci]").forEach((rect) => {
    rect.addEventListener("mouseenter", () => {
      const i = Number(rect.dataset.ci), j = Number(rect.dataset.cj);
      hoverEl.textContent = `${ac.symbols[i]} × ${ac.symbols[j]} : r = ${ac.matrix[i][j] >= 0 ? "+" : ""}${ac.matrix[i][j].toFixed(2)}`;
    });
    rect.addEventListener("click", () => {
      state.edaCorrPin = ac.symbols[Number(rect.dataset.ci)];
      renderEda();
    });
  });
  mapHost.querySelectorAll("[data-pin]").forEach((t) => t.addEventListener("click", () => {
    state.edaCorrPin = t.dataset.pin;
    renderEda();
  }));
  sideHost.querySelectorAll("[data-comp]").forEach((el) => {
    el.addEventListener("click", () => {
      state.compareSymbol = el.dataset.comp;
      jumpToAsset(pinSym);
    });
  });
}

function drawEdaFeatureCorr(eda) {
  const fc = eda.feature_corr;
  const mapHost = $("eda-fcorr-map");
  const sideHost = $("eda-fcorr-side");
  const hoverEl = $("eda-fcorr-hover");
  if (!fc || !mapHost || !sideHost) return;
  const n = fc.features.length;
  const cell = 12, padL = 94, padT = 8, size = padL + n * cell + 6, h = padT + n * cell + 8;
  const cells = [];
  for (let i = 0; i < n; i++) {
    const sy = padT + i * cell;
    const f = fc.features[i];
    const isPin = f === state.edaFeatPin;
    cells.push(`<text x="${padL - 4}" y="${sy + 9}" text-anchor="end" class="chart-axis" data-fpin="${esc(f)}" style="font-size:7.8px;cursor:pointer;font-weight:${isPin ? "700" : "400"};fill:${isPin ? "var(--ink)" : "var(--ink-2)"}">${esc(f)}</text>`);
    for (let j = 0; j < n; j++) {
      const r = fc.matrix[i][j];
      cells.push(`<rect x="${padL + j * cell}" y="${sy}" width="${cell - 0.8}" height="${cell - 0.8}" rx="1.2" fill="${corrColor(r)}" data-fi="${i}" data-fj="${j}" style="cursor:pointer" />`);
    }
  }
  mapHost.innerHTML = `<svg viewBox="0 0 ${size} ${h}" style="width:100%;max-width:460px;height:auto;display:block">${cells.join("")}</svg>`;

  const targetRanked = Object.entries(fc.target_corr || {})
    .map(([feat, r]) => ({ feat, r }))
    .sort((a, b) => Math.abs(b.r) - Math.abs(a.r))
    .slice(0, 8);
  const fIdx = Math.max(0, fc.features.indexOf(state.edaFeatPin));
  const peers = fc.features.map((f, j) => ({ feat: f, r: fc.matrix[fIdx][j] }))
    .filter((p) => p.feat !== state.edaFeatPin)
    .sort((a, b) => Math.abs(b.r) - Math.abs(a.r))
    .slice(0, 4);

  sideHost.innerHTML = `
    <h4>Top |r| vs target_high_risk</h4>
    <div class="pair-list">
      ${targetRanked.map((p) => `<div class="pair-item" data-fsel="${esc(p.feat)}">
        <span>${esc(labelOf(p.feat))}</span>
        <span class="mono" style="color:var(${p.r >= 0 ? "--red" : "--cobalt"})">${p.r >= 0 ? "+" : ""}${p.r.toFixed(2)}</span>
      </div>`).join("")}
    </div>
    <h4 style="margin-top:8px;">Ties for ${esc(state.edaFeatPin)}</h4>
    <div class="pair-list">
      ${peers.map((p) => `<div class="pair-item" data-fsel="${esc(p.feat)}">
        <span>${esc(p.feat)}</span>
        <span class="mono" style="color:var(${p.r >= 0 ? "--red" : "--cobalt"})">${p.r >= 0 ? "+" : ""}${p.r.toFixed(2)}</span>
      </div>`).join("")}
    </div>`;

  mapHost.querySelectorAll("rect[data-fi]").forEach((rect) => {
    rect.addEventListener("mouseenter", () => {
      const i = Number(rect.dataset.fi), j = Number(rect.dataset.fj);
      hoverEl.textContent = `${fc.features[i]} × ${fc.features[j]} : r = ${fc.matrix[i][j] >= 0 ? "+" : ""}${fc.matrix[i][j].toFixed(2)}`;
    });
    rect.addEventListener("click", () => {
      state.edaFeatPin = fc.features[Number(rect.dataset.fi)];
      renderEda();
    });
  });
  mapHost.querySelectorAll("[data-fpin]").forEach((t) => t.addEventListener("click", () => {
    state.edaFeatPin = t.dataset.fpin;
    renderEda();
  }));
  sideHost.querySelectorAll("[data-fsel]").forEach((el) => el.addEventListener("click", () => {
    state.edaFeatPin = el.dataset.fsel;
    renderEda();
  }));
}

function switchView(view) {
  state.view = view;
  if (view === "models" && !state.modelsRendered && state.data) {
    state.modelsRendered = true;
    renderModelLab();
  }
  if (view === "screener" && !state.screenerRendered && state.data) {
    state.screenerRendered = true;
    renderScreener();
  }
  if (view === "eda" && !state.edaRendered && state.data) {
    state.edaRendered = true;
    renderEda();
  }
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === view);
  });
  $("view-desk").hidden = view !== "desk";
  $("view-models").hidden = view !== "models";
  $("view-screener").hidden = view !== "screener";
  $("view-eda").hidden = view !== "eda";
}

function bind() {
  document.querySelector(".lg")?.addEventListener("click", (ev) => {
    ev.preventDefault();
    switchView("desk");
  });

  $("theme-toggle").addEventListener("click", () => {
    setTheme(currentTheme() === "dark" ? "light" : "dark");
  });

  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  $("types").addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-type]");
    if (!btn) return;
    state.type = btn.dataset.type;
    renderTypes();
    renderList();
  });

  $("search").addEventListener("input", (ev) => {
    state.query = ev.target.value;
    renderList();
  });

  $("asset-sort").addEventListener("change", (ev) => {
    state.sortBy = ev.target.value;
    renderList();
  });

  $("list").addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-symbol]");
    if (!btn) return;
    state.symbol = btn.dataset.symbol;
    state.scenario = null;
    state.replayDate = null;
    state.extraOverrides = {};
    state.baselineExplain = null;
    renderList();
    renderDesk();
  });

  $("range-group").addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-range]");
    if (!btn) return;
    state.range = btn.dataset.range;
    $("range-group").querySelectorAll("[data-range]").forEach((b) => {
      b.classList.toggle("active", b.dataset.range === state.range);
    });
    renderCharts();
  });

  $("price-mode").addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-pmode]");
    if (!btn) return;
    state.priceMode = btn.dataset.pmode;
    $("price-mode").querySelectorAll("[data-pmode]").forEach((b) => {
      b.classList.toggle("active", b.dataset.pmode === state.priceMode);
    });
    renderCharts();
  });

  $("compare-asset").addEventListener("change", (ev) => {
    state.compareSymbol = ev.target.value;
    renderCharts();
  });

  $("model-toggle").addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-chart]");
    if (!btn) return;
    state.chartModel = btn.dataset.chart;
    $("model-toggle").querySelectorAll("[data-chart]").forEach((b) => {
      b.classList.toggle("active", b.dataset.chart === state.chartModel);
    });
    renderCharts();
  });

  $("sliders").addEventListener("input", (ev) => {
    const input = ev.target.closest("input[data-key]");
    if (!input) return;
    const slider = SLIDERS.find((s) => s.key === input.dataset.key);
    $(`ovl-${slider.key}`).textContent = slider.format(input.value);
    if (!state.liveApi) {
      $("scenario").innerHTML = `<div class="sim-note">Static snapshot mode — connect a <code>penny-api</code> Docker backend in <code>config.js</code> for live scoring.</div>`;
      return;
    }
    window.clearTimeout(state.timer);
    state.timer = window.setTimeout(() => {
      rescore().catch(() => {
        $("scenario").innerHTML = `<div class="sim-note">API container did not respond.</div>`;
      });
    }, 150);
  });

  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = btn.dataset.preset;
      const updates = p === "shock"
        ? { rsi_14: 28, vol_21d: 0.72, vol_5d: 0.95, drawdown: -0.28, ret_21d: -0.18, log_ret_1d: -0.06 }
        : p === "selloff"
          ? { rsi_14: 18, vol_21d: 0.65, vol_5d: 0.90, drawdown: -0.45, ret_21d: -0.32, log_ret_1d: -0.11 }
          : { rsi_14: 84, vol_21d: 0.35, vol_5d: 0.48, drawdown: -0.01, ret_21d: 0.24, log_ret_1d: 0.05 };
      for (const [k, v] of Object.entries(updates)) {
        const input = $(`ov-${k}`);
        const slider = SLIDERS.find((s) => s.key === k);
        if (input && slider) {
          input.value = v;
          $(`ovl-${k}`).textContent = slider.format(v);
        }
      }
      if (!state.liveApi) {
        $("scenario").innerHTML = `<div class="sim-note">Static snapshot mode — live rescoring requires a connected <code>penny-api</code> backend.</div>`;
        return;
      }
      rescore().catch(() => {
        $("scenario").innerHTML = `<div class="sim-note">API container did not respond.</div>`;
      });
    });
  });

  $("reset").addEventListener("click", () => {
    state.scenario = null;
    state.replayDate = null;
    state.extraOverrides = {};
    renderSliders();
    renderExtraSliders();
    renderReplayBadge();
    renderScenario();
  });

  $("toggle-all-feats")?.addEventListener("click", () => {
    state.allFeaturesOpen = !state.allFeaturesOpen;
    $("toggle-all-feats").classList.toggle("active", state.allFeaturesOpen);
    renderExtraSliders();
  });

  $("extra-sliders")?.addEventListener("input", (ev) => {
    const el = ev.target.closest("[data-ex]");
    if (!el) return;
    const key = el.dataset.ex;
    const base = selected().latest.features;
    if (key === "asset_type") {
      if (el.value === (base.asset_type ?? selected().type)) delete state.extraOverrides.asset_type;
      else state.extraOverrides.asset_type = el.value;
    } else {
      const val = Number(el.value);
      if (Number.isNaN(val) || Math.abs(val - Number(base[key] ?? 0)) < 1e-6) delete state.extraOverrides[key];
      else state.extraOverrides[key] = val;
    }
    if (!state.liveApi) return;
    window.clearTimeout(state.timer);
    state.timer = window.setTimeout(() => { rescore().catch(() => {}); }, 180);
  });

  $("scenario-explain")?.addEventListener("click", (ev) => {
    const chip = ev.target.closest("[data-nudge]");
    if (!chip) return;
    const key = chip.dataset.nudge;
    const step = Number(chip.dataset.step || 0.05);
    const sliderInput = $(`ov-${key}`);
    const base = selected().latest.features;
    if (sliderInput) {
      const sObj = SLIDERS.find((s) => s.key === key);
      let nextVal = Number(sliderInput.value) + step;
      sliderInput.max = Math.max(Number(sliderInput.max), nextVal);
      sliderInput.value = nextVal;
      if (sObj) $(`ovl-${key}`).textContent = sObj.format(nextVal);
    } else {
      state.allFeaturesOpen = true;
      $("toggle-all-feats")?.classList.add("active");
      const cur = Number(state.extraOverrides[key] ?? base[key] ?? 0);
      state.extraOverrides[key] = cur + step;
      renderExtraSliders();
    }
    if (state.liveApi) rescore().catch(() => {});
  });

  $("features")?.addEventListener("click", (ev) => {
    const row = ev.target.closest("[data-focus-feat]");
    if (!row) return;
    const key = row.dataset.focusFeat;
    const slider = $(`ov-${key}`);
    if (slider) {
      slider.focus();
      slider.scrollIntoView({ block: "nearest", behavior: "smooth" });
      return;
    }
    state.allFeaturesOpen = true;
    $("toggle-all-feats")?.classList.add("active");
    renderExtraSliders();
    const ex = $(`ex-${key}`);
    if (ex) {
      ex.focus();
      ex.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  });

  document.addEventListener("keydown", (ev) => {
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") {
      if (ev.key === "Escape") document.activeElement.blur();
      return;
    }
    if (ev.key === "/") {
      ev.preventDefault();
      if (state.view !== "desk") switchView("desk");
      $("search").focus();
    } else if (ev.key === "1") {
      switchView("desk");
    } else if (ev.key === "2") {
      switchView("models");
    } else if (ev.key === "3") {
      switchView("screener");
    } else if (ev.key === "4") {
      switchView("eda");
    } else if (ev.key.toLowerCase() === "t") {
      setTheme(currentTheme() === "dark" ? "light" : "dark");
    } else if ((ev.key === "ArrowDown" || ev.key === "ArrowUp") && state.view === "desk") {
      const list = visibleAssets();
      const idx = list.findIndex((a) => a.symbol === state.symbol);
      if (idx < 0 || !list.length) return;
      ev.preventDefault();
      const nextIdx = ev.key === "ArrowDown" ? Math.min(list.length - 1, idx + 1) : Math.max(0, idx - 1);
      state.symbol = list[nextIdx].symbol;
      state.scenario = null;
      state.replayDate = null;
      state.extraOverrides = {};
      state.baselineExplain = null;
      renderList();
      renderDesk();
    }
  });
}

boot();

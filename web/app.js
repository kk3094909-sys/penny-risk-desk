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
  screenerQuery: "",
  screenerType: "All",
  screenerSort: { key: "rf", dir: -1 },
  scenario: null,
  timer: 0,
  syncHooks: [],
  modelsRendered: false,
  screenerRendered: false,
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
    const response = await fetch(api("/api/dashboard"));
    if (response.ok) {
      state.liveApi = true;
      const json = await response.json();
      try { sessionStorage.setItem("penny_dash_cache", JSON.stringify(json)); } catch (_) {}
      return json;
    }
  } catch (_) {}
  const fallback = await fetch("dashboard.json");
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
}

async function boot() {
  setTheme(currentTheme());
  const apiLink = $("footer-api-link");
  if (apiLink) apiLink.href = api("/api/health");

  let bound = false;
  try {
    const cached = sessionStorage.getItem("penny_dash_cache");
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
  renderFeatures();
  renderScenario();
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
  $("feature-meta").textContent = `${selected().latest.date} · asset_type=${features.asset_type ?? selected().type}`;
  $("features").innerHTML = FEATURE_GROUPS.map((group) => `
    <div class="feat-group">
      <h4>${esc(group.title)}</h4>
      ${group.keys.filter((k) => k in features).map((k) =>
        `<div class="feat-item"><span>${esc(labelOf(k))}</span><strong>${esc(featureText(k, features[k]))}</strong></div>`
      ).join("")}
    </div>`).join("");
}

function renderScenario() {
  if (!state.scenario) {
    const msg = state.liveApi
      ? "Baseline recorded session active. Adjust parameters or click a shock preset to rescore live via penny-api."
      : "Static snapshot active. Configure window.PENNY_API in config.js for live slider rescoring.";
    $("scenario").innerHTML = `<div class="sim-note">${esc(msg)}</div>`;
    return;
  }
  const latestScores = selected().latest.scores;
  $("scenario").innerHTML = state.data.models.map((m) => {
    const sc = state.scenario[m.name];
    const base = latestScores[m.name].probability;
    const diff = (sc.probability - base) * 100;
    const sign = diff >= 0 ? "+" : "";
    return `<div class="sim-cell">
      <span>${esc(m.name)}</span>
      <strong>${(sc.probability * 100).toFixed(1)}%</strong>
      <small>${sign}${diff.toFixed(1)}pp · <span class="tag ${sc.flag ? "hot" : "calm"}">${sc.flag ? "FLAG" : "PASS"}</span></small>
    </div>`;
  }).join("");
}

function overrides() {
  const base = selected().latest.features;
  const changed = {};
  for (const s of SLIDERS) {
    const input = $(`ov-${s.key}`);
    if (!input) continue;
    const val = Number(input.value);
    if (Math.abs(val - Number(base[s.key] ?? 0)) > s.step / 2) changed[s.key] = val;
  }
  return changed;
}

async function rescore() {
  const changed = overrides();
  if (!Object.keys(changed).length) {
    state.scenario = null;
    renderScenario();
    return;
  }
  const response = await fetch(api("/api/predict"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ symbol: state.symbol, overrides: changed }),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const payload = await response.json();
  state.scenario = payload.scores;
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
  const maxShare = Math.max(...(labModel.importance || []).map((r) => r.share), 0.01);
  const impBars = (labModel.importance || []).map((r) => `
    <div class="imp-item">
      <span>${esc(labelOf(r.feature))}</span>
      <div class="imp-track"><i style="width:${(r.share / maxShare) * 100}%;background:${modelColor(labModel.name)}"></i></div>
      <span class="mono" style="text-align:right">${(r.share * 100).toFixed(1)}%</span>
    </div>`).join("");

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
    renderModelLab();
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

function screenerRows() {
  const q = state.screenerQuery.trim().toLowerCase();
  return state.data.assets
    .filter((a) => {
      const typeOk = state.screenerType === "All" || a.type === state.screenerType;
      const text = `${a.name} ${a.symbol} ${a.country} ${a.type}`.toLowerCase();
      return typeOk && (!q || text.includes(q));
    })
    .map((a) => ({
      asset: a,
      symbol: a.symbol,
      name: a.name,
      type: a.type,
      close: a.latest.close ?? 0,
      vol: a.latest.vol_21d ?? 0,
      dd: a.latest.drawdown ?? 0,
      rsi: a.latest.rsi_14 ?? 0,
      rf: a.latest.scores["Random Forest"]?.probability ?? 0,
      xgb: a.latest.scores["XGBoost"]?.probability ?? 0,
      lr: a.latest.scores["Logistic Regression"]?.probability ?? 0,
      cons: consensusCount(a),
      auc: a.test_stats?.models?.[bestModel().name]?.roc_auc ?? 0,
      label: a.latest.label,
    }));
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
              <tr class="clickable" data-jump="${esc(r.symbol)}">
                <td class="mono">${esc(r.symbol)}</td>
                <td><strong>${esc(r.name)}</strong></td>
                <td>${esc(r.type)}</td>
                <td class="num">${money(r.close)}</td>
                <td class="num">${pct(r.vol)}</td>
                <td class="num">${pct(r.dd)}</td>
                <td class="num">${r.rsi.toFixed(1)}</td>
                <td class="num"><span class="tag ${r.asset.latest.scores["Random Forest"]?.flag ? "hot" : "calm"}">${pct(r.rf)}</span></td>
                <td class="num"><span class="tag ${r.asset.latest.scores["XGBoost"]?.flag ? "hot" : "calm"}">${pct(r.xgb)}</span></td>
                <td class="num"><span class="tag ${r.asset.latest.scores["Logistic Regression"]?.flag ? "hot" : "calm"}">${pct(r.lr)}</span></td>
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
      state.symbol = tr.dataset.jump;
      state.scenario = null;
      switchView("desk");
      renderList();
      renderDesk();
    });
  });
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
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === view);
  });
  $("view-desk").hidden = view !== "desk";
  $("view-models").hidden = view !== "models";
  $("view-screener").hidden = view !== "screener";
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
    renderSliders();
    renderScenario();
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
      renderList();
      renderDesk();
    }
  });
}

boot();

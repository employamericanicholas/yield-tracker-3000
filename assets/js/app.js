/* Yield Tracker 3000
   Two curves, switched in the masthead:
   - Treasury: Treasury's Daily Par Yield Curve CSVs (one file per year), read
     from the copies saved in data/treasury/, which a GitHub Action refreshes
     every weekday evening. Treasury's files can't be read from the browser
     directly: they don't allow cross-origin reads.
   - SOFR: the New York Fed's overnight SOFR with its 30-, 90- and 180-day
     averages. The copy saved in data/sofr/ loads alongside the last 60 days
     read live from the New York Fed's API, which allows cross-origin reads. */
(() => {
  "use strict";

  const COMPARE = {
    "1w": { days: -7 },
    "1m": { months: -1 },
    "1y": { months: -12 },
    "5y": { months: -60 },
  };
  const LIVE_TIMEOUT_MS = 15000;

  const $ = id => document.getElementById(id);
  const el = {
    year: $("year-select"), date: $("date-select"), compare: $("compare-select"),
    prev: $("prev-day"), next: $("next-day"), latest: $("latest-btn"),
    svg: $("chart-svg"), chart: $("chart"), tooltip: $("tooltip"),
    title: $("chart-title"), sub: $("chart-sub"), legend: $("legend"),
    tiles: $("tiles"), table: $("yields-table"), tableTitle: $("table-title"),
    status: $("data-status"), spacingLabel: $("spacing-label"),
    srcPage: $("src-textview"), srcCsv: $("src-csv"), ledeSrc: $("lede-source"),
    srcSofrCsv: $("src-sofr-csv"), srcSofraiCsv: $("src-sofrai-csv"),
  };

  const state = {
    curve: "treasury",        // key into CURVES
    latestYear: new Date().getFullYear(),
    followLatest: true,       // false once the reader picks a date
    main: null,               // { date, points, ... }
    compare: null,
    compareKey: "",
    scale: "even",
    shownYear: null,
    token: 0,
  };

  /* ---------- dates ---------- */
  const asDate = s => new Date(s + "T00:00:00Z");
  const fmt = (s, o) => asDate(s).toLocaleDateString("en-US", { timeZone: "UTC", ...o });
  const fmtLong = s => fmt(s, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  const fmtShort = s => fmt(s, { month: "short", day: "numeric", year: "numeric" });
  const fmtOption = s => fmt(s, { weekday: "short", month: "short", day: "numeric" });
  const fmtSaved = iso => new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  const fmtClock = d => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const yearOf = s => +s.slice(0, 4);
  const localIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  function shiftDate(s, { days = 0, months = 0 }) {
    const d = asDate(s);
    if (months) {
      const day = d.getUTCDate();
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() + months);
      const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      d.setUTCDate(Math.min(day, last));
    }
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }

  /* ---------- numbers ---------- */
  const pct = v => `${v.toFixed(2)}%`;
  const bp = v => {
    const n = Math.round(v * 100);
    return `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)} bp`;
  };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const yieldAt = (row, months) => row && (row.points.find(p => p.t.months === months) || {}).y;
  const spread = (row, a, b) => {
    const x = yieldAt(row, a), y = yieldAt(row, b);
    return x === undefined || y === undefined ? undefined : x - y;
  };

  /* ---------- fetching ---------- */
  async function fetchText(url, timeoutMs) {
    const ctrl = new AbortController();
    const timer = timeoutMs ? setTimeout(() => ctrl.abort(), timeoutMs) : 0;
    try {
      const r = await fetch(url, { signal: ctrl.signal, cache: "no-cache" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } finally {
      clearTimeout(timer);
    }
  }
  const fetchJson = (url, timeoutMs) => fetchText(url, timeoutMs).then(JSON.parse);

  /* ---------- Treasury ---------- */
  const ARCHIVE_FIRST_YEAR = 2024;  // earliest year in Treasury's download archive
  const TREASURY_CSV = y =>
    "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/" +
    `daily-treasury-rate-archives/par-yield-curve-rates-${y}.csv`;
  const TREASURY_PAGE = y =>
    "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView" +
    `?type=daily_treasury_yield_curve&field_tdr_date_value=${y}`;
  const TREASURY_SNAPSHOT = y => `./data/treasury/${y}.csv`;

  // Headers look like "1 Mo", "1.5 Month", "10 Yr"; columns vary by year.
  function parseTenor(h) {
    const m = /^([\d.]+)\s*(mo|month|months|yr|year|years)$/i.exec(h.replace(/"/g, "").trim());
    if (!m) return null;
    const n = parseFloat(m[1]);
    const years = /^y/i.test(m[2]);
    const long = `${n}-${years ? "year" : "month"}`;
    return { months: years ? n * 12 : n, short: `${n}${years ? "Y" : "M"}`, long, title: `${long} Treasury` };
  }

  function parseTreasuryCsv(text, year) {
    const lines = text.replace(/^﻿/, "").trim().split(/\r?\n/);
    const header = lines[0].split(",").map(s => s.replace(/"/g, "").trim());
    if (header[0] !== "Date" || !header.includes("10 Yr")) throw new Error("not a Treasury yield curve CSV");
    const tenors = header.map((h, i) => (i ? parseTenor(h) : null));
    const rows = [];
    for (const line of lines.slice(1)) {
      const cells = line.split(",");
      const [mm, dd, yyyy] = cells[0].split("/");
      if (+yyyy !== year) continue;
      const points = [];
      tenors.forEach((t, i) => {
        if (!t || cells[i] === undefined || cells[i].trim() === "") return;
        const v = parseFloat(cells[i]);
        if (Number.isFinite(v)) points.push({ t, y: v });
      });
      // holiday rows can carry only a stray value or two; they are not a curve
      if (points.length >= 4) {
        points.sort((a, b) => a.t.months - b.t.months);
        rows.push({ date: `${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`, points });
      }
    }
    return rows.sort((a, b) => (a.date < b.date ? -1 : 1));
  }

  const treasury = { savedAt: null, manifest: null };
  function treasuryManifest() {
    if (!treasury.manifest) {
      treasury.manifest = fetchJson("./data/treasury/manifest.json")
        .then(man => {
          treasury.savedAt = man.fetched_at;
          return man.years && man.years.length ? Math.max(...man.years) : new Date().getFullYear();
        })
        .catch(() => new Date().getFullYear());  // fall back to the calendar year
    }
    return treasury.manifest;
  }

  /* ---------- SOFR ---------- */
  const NYFED_API = "https://markets.newyorkfed.org/api/rates/secured";
  const NYFED_SEARCH = (kind, start, end, ext = "json") =>
    `${NYFED_API}/${kind}/search.${ext}?startDate=${start}&endDate=${end}`;
  const SOFR_FIRST_DATE = "2018-04-02";

  const sofrTenor = (days, short, long, title) => ({ months: days * 12 / 365.25, short, long, title });
  const SOFR_TENORS = {
    on: sofrTenor(1, "O/N", "Overnight", "Overnight SOFR"),
    d30: sofrTenor(30, "30D", "30-day average", "30-day SOFR average"),
    d90: sofrTenor(90, "90D", "90-day average", "90-day SOFR average"),
    d180: sofrTenor(180, "180D", "180-day average", "180-day SOFR average"),
  };

  function mergeByDate(saved, live) {
    const m = new Map(saved.map(r => [r.effectiveDate, r]));
    for (const r of live) m.set(r.effectiveDate, r);
    return [...m.values()].sort((a, b) => (a.effectiveDate < b.effectiveDate ? -1 : 1));
  }

  // Pair each day's SOFR with the averages published alongside it: those dated the
  // next business day (the next SOFR date), which compound SOFR through that day.
  function pairSofr(sofr, avgs) {
    const rows = [];
    let j = 0;
    sofr.forEach((s, i) => {
      const d = s.effectiveDate;
      while (j < avgs.length && avgs[j].effectiveDate <= d) j++;
      const a = avgs[j];
      if (!a || !Number.isFinite(s.percentRate)) return;
      const next = sofr[i + 1];
      // the newest day has no next SOFR date yet: allow a long weekend's gap
      if (next ? a.effectiveDate !== next.effectiveDate : asDate(a.effectiveDate) - asDate(d) > 4 * 864e5) return;
      const points = [{ t: SOFR_TENORS.on, y: s.percentRate }];
      if (Number.isFinite(a.average30day)) points.push({ t: SOFR_TENORS.d30, y: a.average30day });
      if (Number.isFinite(a.average90day)) points.push({ t: SOFR_TENORS.d90, y: a.average90day });
      if (Number.isFinite(a.average180day)) points.push({ t: SOFR_TENORS.d180, y: a.average180day });
      if (points.length > 1) rows.push({ date: d, published: a.effectiveDate, volume: s.volumeInBillions, points });
    });
    return rows;
  }

  const sofr = { rows: null, live: null, checkedAt: null, savedAt: null };
  async function loadSofr() {
    const end = localIso(new Date(Date.now() + 864e5));
    const nyfed = (kind, start) => fetchJson(NYFED_SEARCH(kind, start, end), LIVE_TIMEOUT_MS).then(j => j.refRates);
    const recent = shiftDate(end, { days: -60 });
    const [snapS, snapA, man, liveS, liveA] = await Promise.allSettled([
      fetchJson("./data/sofr/sofr.json"), fetchJson("./data/sofr/sofr-averages.json"),
      fetchJson("./data/sofr/manifest.json"), nyfed("sofr", recent), nyfed("sofrai", recent),
    ]);
    if (man.status === "fulfilled") sofr.savedAt = man.value.fetched_at;
    let s, a, live = liveS.status === "fulfilled" && liveA.status === "fulfilled";
    if (snapS.status === "fulfilled" && snapA.status === "fulfilled") {
      [s, a] = [snapS.value, snapA.value];
      if (live) [s, a] = [mergeByDate(s, liveS.value), mergeByDate(a, liveA.value)];
    } else {
      // no saved copy: read the whole history live
      [s, a] = await Promise.all([nyfed("sofr", SOFR_FIRST_DATE), nyfed("sofrai", SOFR_FIRST_DATE)]);
      live = true;
    }
    sofr.live = live ? "ok" : "failed";
    sofr.checkedAt = new Date();
    const rows = pairSofr(mergeByDate([], s), mergeByDate([], a));
    if (!rows.length) throw new Error("no SOFR data");
    return rows;
  }
  function sofrRows() {
    if (!sofr.rows) {
      sofr.rows = loadSofr();
      sofr.rows.catch(() => { sofr.rows = null; });
    }
    return sofr.rows;
  }

  /* ---------- the two curves ---------- */
  const CURVES = {
    treasury: {
      label: "Treasury",
      name: "Treasury par yield curve",
      firstYear: 1990,
      startNote: "Treasury's series starts January 2, 1990.",
      units: "Percent, bond-equivalent basis.",
      spacingLabel: "Maturity spacing",
      tableTitle: "Yields by maturity",
      rowHead: "Maturity",
      yTitle: "Yield (percent)",
      evenTitle: "Maturity (M = months, Y = years)",
      timeTitle: "Years to maturity (drawn to scale)",
      timeMax: 360,
      timeTicks: [0, 5, 10, 15, 20, 25, 30].map(yr => ({ months: yr * 12, label: yr ? `${yr}Y` : "0" })),
      // maturities kept when the even axis is too narrow to label all of them
      keyTenors: new Set([1, 3, 6, 12, 24, 60, 120, 360]),
      latestYear: treasuryManifest,
      loadYear: y => fetchText(TREASURY_SNAPSHOT(y)).then(t => parseTreasuryCsv(t, y)),
      sub: m => `${fmtLong(m.date)}.`,
      tiles: [
        { label: "10-year yield", get: r => yieldAt(r, 120), show: pct, note: "Yield" },
        { label: "10-year minus 2-year", get: r => spread(r, 120, 24), show: bp, note: "Spread, basis points", flag: v => v < 0 },
        { label: "10-year minus 3-month", get: r => spread(r, 120, 3), show: bp, note: "Spread, basis points", flag: v => v < 0 },
      ],
      status() {
        const saved = treasury.savedAt ? ` on ${fmtSaved(treasury.savedAt)}` : "";
        return `Last copied from treasury.gov${saved}; updated each weekday evening after Treasury posts the day's rates.`;
      },
      links(y) {
        el.srcPage.href = TREASURY_PAGE(y);
        el.ledeSrc.href = TREASURY_PAGE(y);
        // Treasury's archive starts in 2024; for earlier years link our saved, unmodified copy
        el.srcCsv.href = y >= ARCHIVE_FIRST_YEAR ? TREASURY_CSV(y) : TREASURY_SNAPSHOT(y);
        el.srcCsv.textContent = `download ${y} as CSV`;
      },
    },
    sofr: {
      label: "SOFR",
      name: "SOFR and SOFR averages",
      firstYear: 2020,
      startNote: "the SOFR averages begin in March 2020.",
      units: "Percent, annualized. The averages are of past rates, not forecasts.",
      spacingLabel: "Period spacing",
      tableTitle: "Rates by averaging period",
      rowHead: "Rate",
      yTitle: "Rate (percent)",
      evenTitle: "Averaging period (O/N = overnight, D = days)",
      timeTitle: "Days averaged (drawn to scale)",
      timeMax: 180 * 12 / 365.25,
      timeTicks: [0, 30, 60, 90, 120, 150, 180].map(d => ({ months: d * 12 / 365.25, label: d ? `${d}D` : "0" })),
      keyTenors: null,
      latestYear: () => sofrRows().then(rows => yearOf(rows[rows.length - 1].date)),
      loadYear: y => sofrRows().then(rows => rows.filter(r => yearOf(r.date) === y)),
      sub: m => `Overnight SOFR for ${fmtLong(m.date)}, with the 30-, 90- and 180-day averages published alongside it on ${fmtLong(m.published)}.`,
      tiles: [
        { label: "Overnight SOFR", get: r => yieldAt(r, SOFR_TENORS.on.months), show: pct, note: "Rate" },
        { label: "180-day average", get: r => yieldAt(r, SOFR_TENORS.d180.months), show: pct, note: "Compounded over the past 180 days" },
        { label: "Trading volume", get: r => r.volume, show: v => `$${Math.round(v).toLocaleString("en-US")} billion`, note: "Repo trades behind the rate" },
      ],
      status() {
        const saved = sofr.savedAt ? `the copy saved on ${fmtSaved(sofr.savedAt)}` : "the saved copy";
        return sofr.live === "ok"
          ? `Read from the New York Fed at ${fmtClock(sofr.checkedAt)}. SOFR for each business day is published about 8 a.m. ET the next business day.`
          : `The New York Fed did not respond, so this is ${saved}.`;
      },
      links(y) {
        const end = `${y}-12-31`;
        el.srcSofrCsv.href = NYFED_SEARCH("sofr", `${y}-01-01`, end, "csv");
        el.srcSofraiCsv.href = NYFED_SEARCH("sofrai", `${y}-01-01`, end, "csv");
      },
    },
  };
  const cur = () => CURVES[state.curve];

  const yearCache = new Map();  // "curve:year" -> Promise<rows>
  function loadYear(y, curve = state.curve) {
    const key = `${curve}:${y}`;
    if (!yearCache.has(key)) {
      const p = CURVES[curve].loadYear(y);
      p.catch(() => yearCache.delete(key));
      yearCache.set(key, p);
    }
    return yearCache.get(key);
  }

  // Latest trading day on or before `date`, looking back into the year before if needed.
  async function findOnOrBefore(date) {
    for (let y = yearOf(date); y >= cur().firstYear && y >= yearOf(date) - 1; y--) {
      let rows;
      try { rows = await loadYear(y); } catch { continue; }
      for (let i = rows.length - 1; i >= 0; i--) if (rows[i].date <= date) return rows[i];
    }
    return null;
  }

  /* ---------- selection ---------- */
  async function selectDate(date, { follow = false } = {}) {
    const token = ++state.token;
    const y = Math.min(Math.max(yearOf(date), cur().firstYear), state.latestYear);
    let rows;
    try {
      rows = await loadYear(y);
    } catch {
      if (token === state.token) el.sub.textContent = `Could not load ${cur().label} data for ${y}. Try again later.`;
      return;
    }
    if (token !== state.token) return;
    let row = null;
    for (const r of rows) if (r.date <= date) row = r;
    row = row || rows[0];
    if (!row) return;

    state.main = row;
    state.followLatest = follow;
    fillDateSelect(y, rows);
    el.date.value = row.date;
    el.year.value = String(y);
    cur().links(y);
    await updateCompare(token);
    if (token !== state.token) return;
    render();
    writeHash();
  }

  async function updateCompare(token = state.token) {
    const spec = COMPARE[state.compareKey];
    state.compare = null;
    if (!spec || !state.main) return;
    const target = shiftDate(state.main.date, spec);
    const row = await findOnOrBefore(target);
    if (token === state.token && row && row.date !== state.main.date) state.compare = row;
  }

  function fillDateSelect(y, rows) {
    if (state.shownYear === y && el.date.options.length === rows.length) return;
    state.shownYear = y;
    el.date.innerHTML = rows.slice().reverse()
      .map(r => `<option value="${r.date}">${fmtOption(r.date)}</option>`).join("");
  }

  function fillYearSelect() {
    let html = "";
    for (let y = state.latestYear; y >= cur().firstYear; y--) html += `<option value="${y}">${y}</option>`;
    el.year.innerHTML = html;
  }

  async function step(dir) {
    if (!state.main) return;
    const y = yearOf(state.main.date);
    const rows = await loadYear(y);
    const i = rows.findIndex(r => r.date === state.main.date);
    if (rows[i + dir]) return selectDate(rows[i + dir].date);
    const ny = y + dir;
    if (ny < cur().firstYear || ny > state.latestYear) return;
    const other = await loadYear(ny);
    if (other.length) selectDate(dir < 0 ? other[other.length - 1].date : other[0].date);
  }

  async function latestDate() {
    for (let y = state.latestYear; y >= state.latestYear - 1; y--) {
      try {
        const rows = await loadYear(y);
        if (rows.length) return rows[rows.length - 1].date;
      } catch { /* try the year before */ }
    }
    return null;
  }

  async function firstDate() {
    try {
      const rows = await loadYear(cur().firstYear);
      return rows.length ? rows[0].date : null;
    } catch { return null; }
  }

  async function updateStepButtons() {
    if (!state.main) return;
    const [first, latest] = await Promise.all([firstDate(), latestDate()]);
    if (!state.main) return;
    el.prev.disabled = state.main.date === first;
    el.next.disabled = state.main.date === latest;
    el.latest.disabled = state.main.date === latest;
  }

  /* ---------- switching curves ---------- */
  async function setCurve(curve, { date = null, follow = !date } = {}) {
    state.curve = CURVES[curve] ? curve : "treasury";
    const token = ++state.token;
    const c = cur();
    state.main = state.compare = null;
    state.shownYear = null;
    document.querySelectorAll("[data-curve]").forEach(b => b.setAttribute("aria-checked", String(b.dataset.curve === state.curve)));
    document.querySelectorAll("[data-curve-block]").forEach(b => { b.hidden = b.dataset.curveBlock !== state.curve; });
    el.spacingLabel.textContent = c.spacingLabel;
    el.tableTitle.textContent = c.tableTitle;
    el.title.textContent = c.name;
    el.sub.textContent = `Loading ${c.label} data…`;
    el.tiles.innerHTML = el.table.innerHTML = el.status.textContent = "";
    el.legend.hidden = true;
    el.svg.innerHTML = "";
    el.tooltip.hidden = true;

    let latestYear;
    try {
      latestYear = await c.latestYear();
    } catch {
      if (token === state.token) el.sub.textContent = `Could not load ${c.label} data. Try again later.`;
      return;
    }
    if (token !== state.token) return;
    state.latestYear = latestYear;
    fillYearSelect();
    if (follow || !date) {
      const d = await latestDate();
      if (token !== state.token) return;
      if (d) await selectDate(d, { follow: true });
      else el.sub.textContent = `Could not load ${c.label} data. Try again later.`;
    } else {
      await selectDate(date);
    }
  }

  /* ---------- URL hash: #curve=sofr&date=2026-10-22&compare=1y&scale=time ---------- */
  function readHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    const date = /^\d{4}-\d{2}-\d{2}$/.test(p.get("date") || "") ? p.get("date") : null;
    return {
      curve: CURVES[p.get("curve")] ? p.get("curve") : "treasury",
      date,
      compare: COMPARE[p.get("compare")] ? p.get("compare") : "",
      scale: p.get("scale") === "time" ? "time" : "even",
    };
  }

  function writeHash() {
    const p = new URLSearchParams();
    if (state.curve !== "treasury") p.set("curve", state.curve);
    if (!state.followLatest && state.main) p.set("date", state.main.date);
    if (state.compareKey) p.set("compare", state.compareKey);
    if (state.scale !== "even") p.set("scale", state.scale);
    const h = p.toString();
    history.replaceState(null, "", h ? `#${h}` : location.pathname + location.search);
  }

  /* ---------- render ---------- */
  function series() {
    const out = [{ key: "main", row: state.main }];
    if (state.compare) out.push({ key: "compare", row: state.compare });
    return out;
  }

  function render() {
    renderHeader();
    renderChart();
    renderTiles();
    renderTable();
    renderStatus();
    updateStepButtons();
  }

  function renderHeader() {
    const m = state.main, c = state.compare, cv = cur();
    el.title.textContent = `${cv.name}, ${fmtShort(m.date)}`;
    el.sub.textContent = c
      ? `${fmtLong(m.date)}, compared with ${fmtLong(c.date)}. ${cv.units}`
      : `${cv.sub(m)} ${cv.units}` +
        (state.compareKey ? ` No earlier curve to compare with: ${cv.startNote}` : "");
    el.legend.hidden = !c;
    if (c) {
      el.legend.innerHTML = series().map(s =>
        `<li><span class="legend__swatch legend__swatch--${s.key}" style="border-color:var(--series-${s.key})"></span>${fmtShort(s.row.date)}</li>`
      ).join("");
    }
  }

  function tenorUnion() {
    const byMonths = new Map();
    for (const s of series()) for (const p of s.row.points) byMonths.set(p.t.months, p.t);
    return [...byMonths.values()].sort((a, b) => a.months - b.months);
  }

  function niceScale(lo, hi) {
    if (hi - lo < 0.4) { const mid = (lo + hi) / 2; lo = mid - 0.2; hi = mid + 0.2; }
    const pad = (hi - lo) * 0.06;
    lo -= pad; hi += pad;
    const raw = (hi - lo) / 5;
    const step = [0.1, 0.2, 0.25, 0.5, 1, 2].find(s => s >= raw) || 2;
    const t0 = Math.floor(lo / step) * step;
    const t1 = Math.ceil(hi / step) * step;
    const ticks = [];
    for (let v = t0; v <= t1 + 1e-9; v += step) ticks.push(Math.round(v * 100) / 100);
    const dec = step >= 1 ? 0 : step === 0.25 ? 2 : 1;
    return { lo: t0, hi: t1, ticks, dec };
  }

  let geom = null;  // what the hover layer needs from the last draw

  function renderChart() {
    const svg = el.svg;
    const W = svg.clientWidth, H = svg.clientHeight;
    if (!W || !state.main) return;
    const cv = cur();
    const narrow = W < 560;
    const ss = series();
    const endLabels = ss.length > 1 && !narrow;
    const m = { top: 14, right: endLabels ? 100 : 18, bottom: 58, left: narrow ? 54 : 66 };
    const pw = W - m.left - m.right, ph = H - m.top - m.bottom;
    const tenors = tenorUnion();
    const inset = 14;

    const xEven = new Map(tenors.map((t, i) => [t.months, i]));
    const x = state.scale === "time"
      ? months => m.left + inset + (months / cv.timeMax) * (pw - 2 * inset)
      : months => m.left + inset + (tenors.length > 1 ? xEven.get(months) / (tenors.length - 1) : 0.5) * (pw - 2 * inset);

    const all = ss.flatMap(s => s.row.points.map(p => p.y));
    const ys = niceScale(Math.min(...all), Math.max(...all));
    const y = v => m.top + ph - ((v - ys.lo) / (ys.hi - ys.lo)) * ph;

    let g = `<desc id="chart-desc">${esc(describe())}</desc>`;

    // horizontal grid + y labels
    for (const t of ys.ticks) {
      g += `<line class="grid-line" x1="${m.left}" x2="${m.left + pw}" y1="${y(t)}" y2="${y(t)}"/>`;
      g += `<text class="tick-label" x="${m.left - 10}" y="${y(t)}" text-anchor="end" dominant-baseline="middle">${t.toFixed(ys.dec)}%</text>`;
    }
    if (ys.lo < 0 && ys.hi > 0) g += `<line class="zero-line" x1="${m.left}" x2="${m.left + pw}" y1="${y(0)}" y2="${y(0)}"/>`;

    // x axis
    const base = m.top + ph;
    g += `<line class="axis-line" x1="${m.left}" x2="${m.left + pw}" y1="${base}" y2="${base}"/>`;
    if (state.scale === "time") {
      for (const tk of cv.timeTicks) {
        const xx = x(tk.months);
        g += `<line class="axis-line" x1="${xx}" x2="${xx}" y1="${base}" y2="${base + 5}"/>`;
        g += `<text class="tick-label" x="${xx}" y="${base + 20}" text-anchor="middle">${tk.label}</text>`;
      }
    } else {
      // when crowded, label only key maturities, skipping any that would touch the last label
      const crowded = pw / Math.max(tenors.length - 1, 1) < 34;
      let lastLabel = -Infinity;
      for (const t of tenors) {
        const xx = x(t.months);
        g += `<line class="axis-line" x1="${xx}" x2="${xx}" y1="${base}" y2="${base + 5}"/>`;
        if (!crowded || ((!cv.keyTenors || cv.keyTenors.has(t.months)) && xx - lastLabel >= 32)) {
          g += `<text class="tick-label" x="${xx}" y="${base + 20}" text-anchor="middle">${t.short}</text>`;
          lastLabel = xx;
        }
      }
    }

    // axis titles
    const xTitle = state.scale === "time" ? cv.timeTitle : cv.evenTitle;
    g += `<text class="axis-title" x="${m.left + pw / 2}" y="${H - 8}" text-anchor="middle">${xTitle}</text>`;
    g += `<text class="axis-title" transform="translate(14 ${m.top + ph / 2}) rotate(-90)" text-anchor="middle">${cv.yTitle}</text>`;

    // curves: compare first so the selected date draws on top
    const order = ss.slice().reverse();
    for (const s of order) {
      const d = s.row.points.map((p, i) => `${i ? "L" : "M"}${x(p.t.months).toFixed(1)},${y(p.y).toFixed(1)}`).join("");
      g += `<path class="curve curve--${s.key}" d="${d}"/>`;
    }
    for (const s of order) {
      for (const p of s.row.points) {
        g += `<circle class="dot dot--${s.key}" cx="${x(p.t.months).toFixed(1)}" cy="${y(p.y).toFixed(1)}" r="4"/>`;
      }
    }

    // direct labels at the long end, nudged apart when they collide
    if (endLabels) {
      const labels = ss.map(s => {
        const p = s.row.points[s.row.points.length - 1];
        return { s, x: x(p.t.months) + 10, y: y(p.y) };
      }).sort((a, b) => a.y - b.y);
      for (let i = 1; i < labels.length; i++) {
        if (labels[i].y - labels[i - 1].y < 15) labels[i].y = labels[i - 1].y + 15;
      }
      for (const l of labels) {
        g += `<text class="end-label" x="${l.x}" y="${l.y}" dominant-baseline="middle">${fmtShort(l.s.row.date)}</text>`;
      }
    }

    // hover layer
    g += `<line class="crosshair" id="crosshair" y1="${m.top}" y2="${base}" visibility="hidden"/>`;
    for (const s of ss) g += `<circle class="hover-dot" id="hover-${s.key}" r="6" fill="var(--series-${s.key})" visibility="hidden"/>`;
    g += `<rect id="hit" x="${m.left}" y="${m.top}" width="${pw}" height="${ph + m.bottom - 24}" fill="transparent"/>`;

    svg.innerHTML = g;
    geom = { x, y, tenors, ss, W };
    bindHover();
  }

  function bindHover() {
    const hit = document.getElementById("hit");
    const cross = document.getElementById("crosshair");
    const show = ev => {
      const box = el.svg.getBoundingClientRect();
      const px = ev.clientX - box.left;
      let best = null, bestD = Infinity;
      for (const t of geom.tenors) {
        const d = Math.abs(geom.x(t.months) - px);
        if (d < bestD) { bestD = d; best = t; }
      }
      if (!best) return;
      const xx = geom.x(best.months);
      cross.setAttribute("x1", xx); cross.setAttribute("x2", xx);
      cross.setAttribute("visibility", "visible");
      const vals = geom.ss.map(s => ({ s, p: s.row.points.find(p => p.t.months === best.months) }));
      let topY = Infinity;
      for (const { s, p } of vals) {
        const dot = document.getElementById(`hover-${s.key}`);
        if (p) {
          dot.setAttribute("cx", xx); dot.setAttribute("cy", geom.y(p.y));
          dot.setAttribute("visibility", "visible");
          topY = Math.min(topY, geom.y(p.y));
        } else {
          dot.setAttribute("visibility", "hidden");
        }
      }
      let html = `<div class="tooltip__title">${esc(best.title)}</div>`;
      for (const { s, p } of vals) {
        html += `<div class="tooltip__row"><span><i class="tooltip__key" style="background:var(--series-${s.key})"></i>${fmtShort(s.row.date)}</span><b>${p ? pct(p.y) : "not published"}</b></div>`;
      }
      if (vals.length > 1 && vals[0].p && vals[1].p) {
        html += `<div class="tooltip__row"><span>Change</span><b>${bp(vals[0].p.y - vals[1].p.y)}</b></div>`;
      }
      const tip = el.tooltip;
      tip.innerHTML = html;
      tip.hidden = false;
      const tw = tip.offsetWidth, th = tip.offsetHeight;
      let left = xx + 14;
      if (left + tw > geom.W) left = xx - tw - 14;
      const top = Math.max(0, (Number.isFinite(topY) ? topY : 40) - th - 12);
      tip.style.transform = `translate(${Math.max(0, left)}px, ${top}px)`;
    };
    const hide = () => {
      el.tooltip.hidden = true;
      cross.setAttribute("visibility", "hidden");
      for (const s of geom.ss) document.getElementById(`hover-${s.key}`).setAttribute("visibility", "hidden");
    };
    hit.addEventListener("pointermove", show);
    hit.addEventListener("pointerdown", show);
    hit.addEventListener("pointerleave", hide);
  }

  function describe() {
    const m = state.main;
    return `${cur().name} on ${fmtLong(m.date)}: ` +
      m.points.map(p => `${p.t.long} ${pct(p.y)}`).join(", ") + ".";
  }

  function renderTiles() {
    const m = state.main, c = state.compare;
    el.tiles.innerHTML = cur().tiles.map(t => {
      const show = v => (v === undefined || v === null ? "—" : t.show(v));
      const v = t.get(m);
      const flag = t.flag && v !== undefined && t.flag(v) ? `<span class="tile__flag">Inverted</span>` : "";
      const note = c ? `${show(t.get(c))} on ${fmtShort(c.date)}` : t.note;
      return `<div class="tile"><div class="tile__label">${t.label}</div><div class="tile__value">${show(v)}${flag}</div><div class="tile__note">${note}</div></div>`;
    }).join("");
  }

  function renderTable() {
    const m = state.main, c = state.compare;
    let html = `<thead><tr><th scope="col">${cur().rowHead}</th><th scope="col">${fmtShort(m.date)}</th>`;
    if (c) html += `<th scope="col">${fmtShort(c.date)}</th><th scope="col">Change</th>`;
    html += "</tr></thead><tbody>";
    for (const t of tenorUnion()) {
      const a = yieldAt(m, t.months);
      html += `<tr><th scope="row">${t.long}</th>`;
      html += a === undefined ? `<td class="na">not published</td>` : `<td>${pct(a)}</td>`;
      if (c) {
        const b = yieldAt(c, t.months);
        html += b === undefined ? `<td class="na">not published</td>` : `<td>${pct(b)}</td>`;
        html += a === undefined || b === undefined ? `<td class="na">—</td>`
          : `<td class="${a - b < 0 ? "neg" : ""}">${bp(a - b)}</td>`;
      }
      html += "</tr>";
    }
    el.table.innerHTML = html + "</tbody>";
  }

  async function renderStatus() {
    const curve = state.curve;
    const [first, latest] = await Promise.all([firstDate(), latestDate()]);
    if (curve !== state.curve) return;
    const parts = [];
    if (first && latest) parts.push(`Data runs from ${fmtLong(first)} through ${fmtLong(latest)}.`);
    parts.push(cur().status());
    el.status.textContent = parts.join(" ");
  }

  /* ---------- wiring ---------- */
  el.year.addEventListener("change", async () => {
    const y = +el.year.value;
    try {
      const rows = await loadYear(y);
      // keep the same calendar day when switching years where possible
      const same = state.main ? `${y}${state.main.date.slice(4)}` : `${y}-12-31`;
      const target = rows.some(r => r.date <= same) ? same : rows[0].date;
      selectDate(target);
    } catch {
      el.sub.textContent = `Could not load ${y}. Try again later.`;
    }
  });
  el.date.addEventListener("change", () => selectDate(el.date.value));
  el.prev.addEventListener("click", () => step(-1));
  el.next.addEventListener("click", () => step(1));
  el.latest.addEventListener("click", async () => {
    const d = await latestDate();
    if (d) selectDate(d, { follow: true });
  });
  el.compare.addEventListener("change", async () => {
    state.compareKey = el.compare.value;
    const token = ++state.token;
    await updateCompare(token);
    if (token !== state.token || !state.main) return;
    render();
    writeHash();
  });
  document.querySelectorAll("[data-scale]").forEach(b => b.addEventListener("click", () => {
    state.scale = b.dataset.scale;
    document.querySelectorAll("[data-scale]").forEach(o => o.setAttribute("aria-checked", String(o === b)));
    renderChart();
    writeHash();
  }));
  document.querySelectorAll("[data-curve]").forEach(b => b.addEventListener("click", () => {
    if (b.dataset.curve === state.curve) return;
    // keep the reader's date: the new curve shows its latest day on or before it
    const date = state.main && !state.followLatest ? state.main.date : null;
    setCurve(b.dataset.curve, { date });
  }));
  document.addEventListener("keydown", ev => {
    if (ev.target.closest("select, input, textarea") || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    if (ev.key === "ArrowLeft") { ev.preventDefault(); step(-1); }
    if (ev.key === "ArrowRight") { ev.preventDefault(); step(1); }
  });
  new ResizeObserver(() => renderChart()).observe(el.chart);

  function init() {
    const h = readHash();
    state.compareKey = h.compare;
    state.scale = h.scale;
    el.compare.value = h.compare;
    document.querySelectorAll("[data-scale]").forEach(o => o.setAttribute("aria-checked", String(o.dataset.scale === h.scale)));
    setCurve(h.curve, { date: h.date });
  }

  init();
})();

/* Data Splicer: front end.
   Static site. Reads harmonized metrics from data/ (or from window.__PDA_DATA__ in the single-file build),
   plus any datasets the visitor imports (kept in this browser). */
(function () {
  "use strict";

  const EMBED = window.__PDA_DATA__ || null;
  const app = document.getElementById("app");
  const tip = document.getElementById("tip");
  const S = { index: null, catalog: null, status: null, geo: { county: {}, state: {} }, metrics: {}, imports: [], pendingImport: null };
  const IMPORT_KEY = "pda.imports.v1";
  const LEVEL_LABEL = { county: "County", state: "State" };
  const LEVEL_PLURAL = { county: "counties", state: "states" };

  // ---------- utils ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const h = (html) => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content; };

  async function getJSON(path) {
    if (EMBED && path in EMBED) return EMBED[path];
    const r = await fetch("data/" + path, { cache: "no-cache" });
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return r.json();
  }

  function fmt(v, format, compact) {
    if (v == null || !isFinite(v)) return "–";
    switch (format) {
      case "currency":
        if (compact) return "$" + compactNum(v);
        return "$" + Math.round(v).toLocaleString();
      case "percent": return (Math.abs(v) < 10 ? v.toFixed(1) : v.toFixed(compact ? 0 : 1)) + "%";
      case "rate": return compact ? compactNum(v) : v.toLocaleString(undefined, { maximumFractionDigits: 1 });
      default:
        if (compact) return compactNum(v);
        return Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : (+v.toPrecision(4)).toLocaleString();
    }
  }
  function compactNum(v) {
    const a = Math.abs(v);
    if (a >= 1e9) return +(v / 1e9).toPrecision(3) + "B";
    if (a >= 1e6) return +(v / 1e6).toPrecision(3) + "M";
    if (a >= 1e3) return +(v / 1e3).toPrecision(3) + "k";
    return +v.toPrecision(3) + "";
  }

  function loadImports() {
    try { S.imports = JSON.parse(localStorage.getItem(IMPORT_KEY) || "[]"); } catch (e) { S.imports = []; }
  }
  function saveImports() {
    try { localStorage.setItem(IMPORT_KEY, JSON.stringify(S.imports)); return true; } catch (e) { return false; }
  }

  function metricList() {
    const base = (S.index?.metrics || []).slice();
    for (const m of S.imports) {
      base.push({ id: m.id, name: m.name, short: m.short || m.name, unit: m.unit, format: m.format, source: m.source,
        description: m.description, imported: true, levels: Object.fromEntries(Object.entries(m.levels).map(([l, ys]) => [l, Object.keys(ys).sort()])) });
    }
    return base;
  }
  const metaOf = (id) => metricList().find((m) => m.id === id);

  async function getMetric(id) {
    if (S.metrics[id]) return S.metrics[id];
    const imp = S.imports.find((m) => m.id === id);
    if (imp) return (S.metrics[id] = imp);
    const m = await getJSON(`metrics/${id}.json`);
    return (S.metrics[id] = m);
  }

  function sourceOf(id) { return (S.catalog?.sources || []).find((s) => s.id === id); }

  function placeName(level, fips) {
    if (level === "state") return S.geo.state[fips]?.name || fips;
    const c = S.geo.county[fips];
    return c ? `${c.name}, ${c.state}` : fips;
  }

  // ---------- routing ----------
  function parseHash() {
    const raw = location.hash.replace(/^#\/?/, "");
    const [view, q] = raw.split("?");
    const params = Object.fromEntries(new URLSearchParams(q || ""));
    return { view: view || "cards", params };
  }
  function setHash(view, params, replace) {
    const q = new URLSearchParams(params).toString();
    const url = `#/${view}${q ? "?" + q : ""}`;
    if (replace) history.replaceState(null, "", url); else location.hash = url;
  }
  let lastView = null;
  async function route() {
    const { view, params } = parseHash();
    const sameView = view === lastView;
    const keepY = window.scrollY;
    lastView = view;
    document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("active", a.dataset.view === view));
    hideTip();
    try {
      if (view === "catalog") renderCatalog(params);
      else if (view === "import") renderImport(params);
      else if (view === "about") renderAbout();
      else if (view === "compare") await renderCompare(params);
      else {
        if (!window.CardsView) await new Promise((r) => addEventListener("DOMContentLoaded", r, { once: true }));
        await window.CardsView.render(app, params);
      }
    } catch (e) {
      console.error(e);
      app.innerHTML = `<div class="card"><h2>Something went wrong</h2><p class="muted">${esc(e.message)}</p></div>`;
    }
    // only jump to the top when moving to another page; picking cards keeps your place
    window.scrollTo(0, sameView ? keepY : 0);
  }

  // ---------- compare ----------
  const PRESETS = [
    { label: "Violent crime vs home values", p: { x: "zhvi", y: "crime_violent_rate", lvl: "county", lx: "1" } },
    { label: "Property crime vs home values", p: { x: "zhvi", y: "crime_property_rate", lvl: "county", lx: "1" } },
    { label: "Violent crime vs food access", p: { x: "food_low_access_share", y: "crime_violent_rate", lvl: "county" } },
    { label: "Violent crime vs food deserts", p: { x: "food_desert_pop_share", y: "crime_violent_rate", lvl: "county" } },
    { label: "Food deserts vs poverty", p: { x: "poverty_rate", y: "food_desert_pop_share", lvl: "county" } },
  ];

  function pickYear(meta, level, want, other) {
    const ys = meta?.levels?.[level] || [];
    if (!ys.length) return null;
    if (want && want !== "auto" && ys.includes(want)) return want;
    // "auto": latest year shared with the other metric, else this metric's latest
    // "auto": latest year both share; otherwise the year closest to the other metric's latest
    const os = other?.levels?.[level] || [];
    const shared = ys.filter((y) => os.includes(y));
    if (shared.length) return shared[shared.length - 1];
    if (!os.length) return ys[ys.length - 1];
    const target = +os[os.length - 1];
    return ys.reduce((best, y) => (Math.abs(+y - target) <= Math.abs(+best - target) ? y : best), ys[0]);
  }

  async function renderCompare(params) {
    const list = metricList();
    if (!list.length) {
      app.innerHTML = `<div class="card"><h2>No data yet</h2><p class="muted">The data pipeline hasn't run yet. Once it finishes, metrics will show up here. You can also <a href="#/import">import a dataset</a>.</p></div>`;
      return;
    }
    const has = (id) => list.some((m) => m.id === id);
    const p = { x: "zhvi", y: "crime_violent_rate", lvl: "county", st: "all", xy: "auto", yy: "auto", c: "", lx: "", ly: "", q: "", ...params };
    if (!has(p.x)) p.x = list[0].id;
    if (!has(p.y)) p.y = (list.find((m) => m.id !== p.x) || list[0]).id;
    let xm = metaOf(p.x), ym = metaOf(p.y);
    const levels = ["county", "state"].filter((l) => xm.levels[l] && ym.levels[l]);
    if (!levels.includes(p.lvl)) p.lvl = levels[0] || "county";
    const lvl = p.lvl;
    const xYear = pickYear(xm, lvl, p.xy, ym), yYear = pickYear(ym, lvl, p.yy, xm);
    const cm = p.c ? metaOf(p.c) : null;
    const cYear = cm ? pickYear(cm, lvl, "auto", ym) : null;

    const opt = (m, sel) => `<option value="${esc(m.id)}"${m.id === sel ? " selected" : ""}>${esc(m.name)}${m.imported ? " (imported)" : ""}</option>`;
    const yearOpts = (meta, sel) => `<option value="auto"${!sel || sel === "auto" ? " selected" : ""}>Best match</option>` +
      (meta.levels[lvl] || []).slice().reverse().map((y) => `<option${y === sel ? " selected" : ""}>${y}</option>`).join("");
    const stateOpts = `<option value="all">All states</option>` + Object.entries(S.geo.state).sort((a, b) => a[1].name.localeCompare(b[1].name))
      .map(([f, s]) => `<option value="${f}"${f === p.st ? " selected" : ""}>${esc(s.name)}</option>`).join("");

    app.innerHTML = `
      <div class="stack">
        <div>
          <h1>Compare public data</h1>
          <p class="muted">Pick two measures. Each dataset is matched to the same counties or states so they can be compared directly.</p>
          <div class="chips" id="presets">${PRESETS.filter((pr) => has(pr.p.x) && has(pr.p.y)).map((pr, i) =>
            `<button class="chip${pr.p.x === p.x && pr.p.y === p.y ? " on" : ""}" data-i="${PRESETS.indexOf(pr)}">${esc(pr.label)}</button>`).join("")}</div>
        </div>
        <div class="card">
          <div class="row">
            <label class="field grow">Across (x-axis)<select id="x">${list.map((m) => opt(m, p.x)).join("")}</select></label>
            <label class="field">Year<select id="xy">${yearOpts(xm, p.xy)}</select></label>
            <button id="swap" title="Swap axes" aria-label="Swap axes">⇄</button>
            <label class="field grow">Up (y-axis)<select id="y">${list.map((m) => opt(m, p.y)).join("")}</select></label>
            <label class="field">Year<select id="yy">${yearOpts(ym, p.yy)}</select></label>
          </div>
          <div class="row" style="margin-top:12px">
            <label class="field">Compare by<select id="lvl">${levels.map((l) => `<option value="${l}"${l === lvl ? " selected" : ""}>${LEVEL_LABEL[l]}</option>`).join("") || `<option>—</option>`}</select></label>
            <label class="field">Where<select id="st"${lvl === "state" ? " disabled" : ""}>${stateOpts}</select></label>
            <label class="field grow">Adjust for<select id="c"><option value="">Nothing</option>${list.filter((m) => m.levels[lvl] && m.id !== p.x && m.id !== p.y).map((m) => opt(m, p.c)).join("")}</select></label>
            <label class="toggle"><input type="checkbox" id="lx"${p.lx ? " checked" : ""}> Log x</label>
            <label class="toggle"><input type="checkbox" id="ly"${p.ly ? " checked" : ""}> Log y</label>
          </div>
        </div>
        <div id="out"><p class="muted">Loading data…</p></div>
      </div>`;

    const update = (patch) => setHash("compare", Object.fromEntries(Object.entries({ ...p, ...patch }).filter(([, v]) => v !== "" && v != null)));
    $("#presets").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setHash("compare", PRESETS[+b.dataset.i].p); });
    for (const id of ["x", "y", "xy", "yy", "lvl", "st", "c"]) {
      $("#" + id).addEventListener("change", (e) => {
        const patch = { [id]: e.target.value };
        if (id === "x") patch.xy = "auto";
        if (id === "y") patch.yy = "auto";
        update(patch);
      });
    }
    $("#lx").addEventListener("change", (e) => update({ lx: e.target.checked ? "1" : "" }));
    $("#ly").addEventListener("change", (e) => update({ ly: e.target.checked ? "1" : "" }));
    $("#swap").addEventListener("click", () => update({ x: p.y, y: p.x, xy: p.yy, yy: p.xy, lx: p.ly, ly: p.lx }));

    if (!levels.length) {
      $("#out").innerHTML = `<div class="card empty">These two datasets don't share a geography level, so they can't be lined up yet.</div>`;
      return;
    }

    const [X, Y, C] = await Promise.all([getMetric(p.x), getMetric(p.y), p.c ? getMetric(p.c) : null]);
    const xv = X.levels[lvl]?.[xYear] || {}, yv = Y.levels[lvl]?.[yYear] || {}, cv = C ? (C.levels[lvl]?.[cYear] || {}) : null;
    const inScope = (f) => lvl === "state" || p.st === "all" || f.startsWith(p.st);
    const pts = [];
    let xOnly = 0, yOnly = 0, droppedLog = 0;
    for (const f in xv) {
      if (!inScope(f)) continue;
      if (!(f in yv)) { xOnly++; continue; }
      if (cv && !(f in cv)) continue;
      const pt = { f, x: xv[f], y: yv[f], c: cv ? cv[f] : null, name: placeName(lvl, f) };
      if ((p.lx && pt.x <= 0) || (p.ly && pt.y <= 0)) { droppedLog++; continue; }
      pts.push(pt);
    }
    for (const f in yv) if (inScope(f) && !(f in xv)) yOnly++;

    renderResults({ p, lvl, X, Y, C, xYear, yYear, cYear, pts, xOnly, yOnly, droppedLog });
  }

  function renderResults(ctx) {
    const { p, lvl, X, Y, C, xYear, yYear, cYear, pts, xOnly, yOnly, droppedLog } = ctx;
    const out = $("#out");
    const scope = lvl === "county" && p.st !== "all" ? ` in ${S.geo.state[p.st]?.name || ""}` : "";
    if (pts.length < 3) {
      out.innerHTML = `<div class="card empty"><h3>Not enough overlap</h3><p>Only ${pts.length} ${LEVEL_PLURAL[lvl]}${scope} have both values
        (${xOnly} have only ${esc(X.short || X.name)}, ${yOnly} have only ${esc(Y.short || Y.name)}).</p>
        ${noteBlock([X, Y, C])}</div>`;
      return;
    }
    const xs = pts.map((d) => (p.lx ? Math.log10(d.x) : d.x)), ys = pts.map((d) => (p.ly ? Math.log10(d.y) : d.y));
    const r = Stats.pearson(xs, ys), rho = Stats.spearman(xs, ys), pv = Stats.pValue(r, pts.length);
    const pr = C ? Stats.partial(xs, ys, pts.map((d) => d.c)) : null;
    const dir = r > 0 ? "higher" : "lower";
    const lc = (m) => { const t = m.short || m.name; return /^[A-Z][A-Z]/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1); };
    const xn = lc(X), yn = lc(Y);
    let summary = `Across ${pts.length.toLocaleString()} ${LEVEL_PLURAL[lvl]}${scope}: ` + plainLink(r, esc(xn), esc(yn));
    if (C) {
      const cn = esc(lc(C));
      summary += Math.abs(r) >= 0.1 && Math.abs(pr) < Math.abs(r) * 0.6
        ? ` Much of that goes away once ${cn} is taken into account, so ${cn} explains a lot of it.`
        : Math.abs(pr) >= 0.1 ? ` The pattern still holds after taking ${cn} into account.` : ` After taking ${cn} into account, there's no clear link left.`;
    }
    const yearTxt = (m, y) => (m.levels[lvl] && Object.keys(m.levels[lvl]).length > 1 ? ` (${y})` : ` (${y})`);
    const suggest = !C && metaOf("median_household_income") && metaOf("poverty_rate") && p.x !== "poverty_rate" && p.y !== "poverty_rate"
      ? `<button class="chip" id="adj-pov">Adjust for poverty</button> <button class="chip" id="adj-inc">Adjust for income</button>` : "";

    out.innerHTML = `
      <div class="stack">
        <div class="card stack">
          <p class="summary">${summary}</p>
          <div class="headline detail">
            <div class="stat"><div class="k">Correlation (r)</div><div class="v">${r.toFixed(2)}</div><div class="s">${pFmt(pv)}</div></div>
            <div class="stat"><div class="k">Rank correlation (ρ)</div><div class="v">${rho.toFixed(2)}</div><div class="s">less sensitive to outliers</div></div>
            ${C ? `<div class="stat"><div class="k">Adjusted r</div><div class="v">${pr.toFixed(2)}</div><div class="s">holding ${esc(lc(C))} fixed</div></div>` : ""}
            <div class="stat"><div class="k">${LEVEL_LABEL[lvl]} matched</div><div class="v">${pts.length.toLocaleString()}</div><div class="s">${xOnly.toLocaleString()} x-only · ${yOnly.toLocaleString()} y-only</div></div>
          </div>
          ${suggest ? `<div class="chips">${suggest}</div>` : ""}
          <div class="chart-wrap" id="chart"></div>
          <div class="row"><input type="search" id="find" placeholder="Find a ${lvl}…" value="${esc(p.q || "")}" style="min-width:240px">
            <span class="grow"></span>
            <button id="tbl">Show table</button>${EMBED ? "" : `<button id="csv">Download CSV</button>`}<button id="copy">Copy CSV</button></div>
          <div id="tablebox" hidden></div>
          <p class="small muted">This shows how two measures move together across places, not what causes what.${droppedLog ? ` ${droppedLog} zero or negative values left out of the log scale.` : ""}</p>
          ${detailsToggle()}
        </div>
        <div class="two">
          ${[["x-axis", X, xYear], ["y-axis", Y, yYear]].concat(C ? [["adjusted for", C, cYear]] : []).map(([role, m, y]) => metricCard(role, m, y)).join("")}
        </div>
      </div>`;

    const adj = (id) => setHash("compare", { ...cleanP(p), c: id });
    $("#adj-pov")?.addEventListener("click", () => adj("poverty_rate"));
    $("#adj-inc")?.addEventListener("click", () => adj("median_household_income"));

    const chart = scatter($("#chart"), pts, { X, Y, xYear: xYear + "", yYear: yYear + "", logx: !!p.lx, logy: !!p.ly, C, lvl });
    const find = $("#find");
    const doFind = () => chart.highlight(find.value.trim().toLowerCase());
    find.addEventListener("input", doFind);
    if (p.q) doFind();

    const cols = [{ k: "name", t: LEVEL_LABEL[lvl] }, { k: "x", t: X.short || X.name, m: X }, { k: "y", t: Y.short || Y.name, m: Y }]
      .concat(C ? [{ k: "c", t: C.short || C.name, m: C }] : []);
    let sortK = "y", sortDir = -1;
    const drawTable = () => {
      const rows = pts.slice().sort((a, b) => (a[sortK] > b[sortK] ? 1 : a[sortK] < b[sortK] ? -1 : 0) * sortDir);
      $("#tablebox").innerHTML = `<div class="table-scroll"><table><thead><tr>${cols.map((c) =>
        `<th data-k="${c.k}" class="${c.m ? "num" : ""}">${esc(c.t)}${sortK === c.k ? (sortDir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead><tbody>${
        rows.map((d) => `<tr>${cols.map((c) => c.m ? `<td class="num">${fmt(d[c.k], c.m.format)}</td>` : `<td>${esc(d.name)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
      $("#tablebox thead").addEventListener("click", (e) => {
        const th = e.target.closest("th"); if (!th) return;
        if (sortK === th.dataset.k) sortDir *= -1; else { sortK = th.dataset.k; sortDir = th.dataset.k === "name" ? 1 : -1; }
        drawTable();
      });
    };
    $("#tbl").addEventListener("click", (e) => {
      const box = $("#tablebox"); box.hidden = !box.hidden; e.target.textContent = box.hidden ? "Show table" : "Hide table";
      if (!box.hidden) drawTable();
    });
    const csvText = () => {
      const head = ["fips", "name", `${X.name} (${xYear})`, `${Y.name} (${yYear})`].concat(C ? [`${C.name} (${cYear})`] : []);
      const lines = [head].concat(pts.map((d) => [d.f, d.name, d.x, d.y].concat(C ? [d.c] : [])))
        .map((r) => r.map((v) => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(","));
      return lines.join("\n");
    };
    $("#csv")?.addEventListener("click", () => download(`${X.id}_vs_${Y.id}_${lvl}.csv`, csvText(), "text/csv"));
    $("#copy").addEventListener("click", async (e) => {
      try { await navigator.clipboard.writeText(csvText()); e.target.textContent = "Copied"; }
      catch (err) { e.target.textContent = "Copy blocked"; }
      setTimeout(() => (e.target.textContent = "Copy CSV"), 1500);
    });
  }

  function cleanP(p) { return Object.fromEntries(Object.entries(p).filter(([, v]) => v !== "" && v != null)); }
  function pFmt(pv) {
    if (!isFinite(pv)) return "";
    if (pv < 0.001) return "very unlikely to be chance";
    if (pv < 0.05) return `p = ${pv.toFixed(3)}`;
    return `p = ${pv.toFixed(2)}, could be chance`;
  }

  function noteBlock(ms) {
    return ms.filter(Boolean).map((m) => (m.notes || []).map((n) => `<p class="note">${esc(n)}</p>`).join("")).join("");
  }

  function metricCard(role, m, year) {
    const src = sourceOf(m.source);
    const prog = m.progress;
    const pct = prog && prog.agencies_total ? Math.round(100 * prog.agencies_done / prog.agencies_total) : null;
    return `<div class="card stack">
      <div><span class="badge">${esc(role)}</span></div>
      <div><h3>${esc(m.name)}</h3><p class="small muted">${esc(m.description || "")}</p></div>
      <p class="small">Source: ${src ? `<a href="${esc(src.url)}" target="_blank" rel="noopener">${esc(src.name)}</a>` : esc(m.sourceLabel || m.source || "imported")} · year ${esc(year)}${m.unit ? " · " + esc(m.unit) : ""}</p>
      ${pct != null && pct < 100 ? `<div><div class="small muted">County crime data still loading: ${pct}% of police agencies fetched</div><div class="progress"><div style="width:${pct}%"></div></div></div>` : ""}
      ${(m.notes || []).map((n) => `<p class="note">${esc(n)}</p>`).join("")}
    </div>`;
  }

  function download(name, text, type) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ---------- scatter chart (SVG) ----------
  function niceTicks(lo, hi, n = 6) {
    const span = hi - lo || 1;
    const step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => span / s <= n) || 10 * mag;
    const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(+v.toPrecision(12));
    return out;
  }
  function logTicks(lo, hi) {
    const out = [];
    for (let e = Math.floor(lo); e <= Math.ceil(hi); e++) for (const m of [1, 2, 5]) { const v = Math.log10(m) + e; if (v >= lo - 1e-9 && v <= hi + 1e-9) out.push(v); }
    return out.length > 9 ? out.filter((v) => Math.abs(v - Math.round(v)) < 1e-9) : out;
  }

  function scatter(el, pts, o) {
    const W = 920, H = 520, m = { l: 74, r: 20, t: 16, b: 56 };
    const tx = (v) => (o.logx ? Math.log10(v) : v), ty = (v) => (o.logy ? Math.log10(v) : v);
    const xs = pts.map((d) => tx(d.x)), ys = pts.map((d) => ty(d.y));
    const pad = (lo, hi) => { const s = (hi - lo) || Math.abs(hi) || 1; return [lo - s * 0.04, hi + s * 0.04]; };
    let [x0, x1] = pad(Math.min(...xs), Math.max(...xs)), [y0, y1] = pad(Math.min(...ys), Math.max(...ys));
    if (!o.logy && y0 < 0 && Math.min(...ys) >= 0) y0 = 0;
    if (!o.logx && x0 < 0 && Math.min(...xs) >= 0) x0 = 0;
    const sx = (v) => m.l + (v - x0) / (x1 - x0) * (W - m.l - m.r);
    const sy = (v) => H - m.b - (v - y0) / (y1 - y0) * (H - m.t - m.b);
    const xt = o.logx ? logTicks(x0, x1) : niceTicks(x0, x1), yt = o.logy ? logTicks(y0, y1) : niceTicks(y0, y1);
    const lab = (v, log, m_) => fmt(log ? Math.pow(10, v) : v, m_.format, true);
    const fit = Stats.ols(xs, ys);
    const r = Math.max(3.2, Math.min(5, 900 / Math.sqrt(pts.length) / 6));

    el.innerHTML = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.Y.name)} versus ${esc(o.X.name)}">
      <g class="grid">${yt.map((v) => `<line x1="${m.l}" x2="${W - m.r}" y1="${sy(v)}" y2="${sy(v)}"/>`).join("")}${xt.map((v) => `<line y1="${m.t}" y2="${H - m.b}" x1="${sx(v)}" x2="${sx(v)}"/>`).join("")}</g>
      ${yt.map((v) => `<text x="${m.l - 8}" y="${sy(v) + 4}" text-anchor="end">${lab(v, o.logy, o.Y)}</text>`).join("")}
      ${xt.map((v) => `<text x="${sx(v)}" y="${H - m.b + 18}" text-anchor="middle">${lab(v, o.logx, o.X)}</text>`).join("")}
      <text class="axis-title" x="${(m.l + W - m.r) / 2}" y="${H - 12}" text-anchor="middle">${esc(o.X.name)} (${esc(o.xYear)})${o.logx ? " · log scale" : ""}</text>
      <text class="axis-title" transform="translate(16 ${(m.t + H - m.b) / 2}) rotate(-90)" text-anchor="middle">${esc(o.Y.name)} (${esc(o.yYear)})${o.logy ? " · log" : ""}</text>
      <line class="trend" x1="${sx(x0)}" y1="${sy(fit.intercept + fit.slope * x0)}" x2="${sx(x1)}" y2="${sy(fit.intercept + fit.slope * x1)}" clip-path="url(#clip)"/>
      <clipPath id="clip"><rect x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}"/></clipPath>
      <g class="dots">${pts.map((d, i) => `<circle class="dot" data-i="${i}" cx="${sx(xs[i]).toFixed(1)}" cy="${sy(ys[i]).toFixed(1)}" r="${r.toFixed(1)}"/>`).join("")}</g>
      <g class="hits">${pts.map((d, i) => `<circle class="hit" data-i="${i}" cx="${sx(xs[i]).toFixed(1)}" cy="${sy(ys[i]).toFixed(1)}" r="${Math.max(9, r + 4)}"/>`).join("")}</g>
    </svg>`;
    const dots = el.querySelectorAll(".dot");
    el.querySelector(".hits").addEventListener("mousemove", (e) => {
      const c = e.target.closest(".hit"); if (!c) return hideTip();
      const d = pts[+c.dataset.i];
      showTip(e, `<b>${esc(d.name)}</b>
        <div class="r"><span>${esc(o.X.short || o.X.name)}</span><span>${fmt(d.x, o.X.format)}</span></div>
        <div class="r"><span>${esc(o.Y.short || o.Y.name)}</span><span>${fmt(d.y, o.Y.format)}</span></div>
        ${o.C ? `<div class="r"><span>${esc(o.C.short || o.C.name)}</span><span>${fmt(d.c, o.C.format)}</span></div>` : ""}`);
    });
    el.querySelector(".hits").addEventListener("mouseleave", hideTip);
    return {
      highlight(q) {
        dots.forEach((dot, i) => {
          const hit = q && pts[i].name.toLowerCase().includes(q);
          dot.classList.toggle("hl", !!hit);
          dot.classList.toggle("dim", !!q && !hit);
          if (hit) dot.parentNode.appendChild(dot);
        });
      },
    };
  }
  function showTip(e, html) {
    tip.innerHTML = html; tip.hidden = false;
    const w = tip.offsetWidth, hh = tip.offsetHeight;
    let x = e.clientX + 14, y = e.clientY + 14;
    if (x + w > innerWidth - 8) x = e.clientX - w - 14;
    if (y + hh > innerHeight - 8) y = e.clientY - hh - 14;
    tip.style.left = x + "px"; tip.style.top = y + "px";
  }
  function hideTip() { tip.hidden = true; }

  // ---------- catalog ----------
  function renderCatalog(params) {
    const sources = S.catalog?.sources || [];
    const statusLabel = { "built-in": "Built in", searchable: "Searchable", importable: "Import CSV", planned: "Planned", listed: "Listed" };
    app.innerHTML = `
      <div class="stack">
        <div><h1>Data sources</h1>
        <p class="muted">Every repository the site knows about. <b>Built in</b> sources update automatically. <b>Searchable</b> catalogs can be searched below and imported in one click. Anything else that offers a CSV keyed by county or state can be brought in through <a href="#/import">Import</a>.</p></div>
        <div class="card stack">
          <h2>Search open-data portals</h2>
          <p class="small muted">Searches Data.gov plus the Socrata portals run by cities, states and agencies (Chicago, NYC, CDC and others).</p>
          <form class="row" id="sform"><input type="search" id="sq" class="grow" placeholder="e.g. county obesity, crime incidents, grocery stores" value="${esc(params.q || "")}"><button class="primary">Search</button></form>
          <div id="sres"></div>
        </div>
        <div class="row"><input type="search" id="filter" placeholder="Filter known sources…" class="grow"></div>
        <div class="grid-cards" id="cards"></div>
      </div>`;
    const drawCards = () => {
      const q = $("#filter").value.toLowerCase();
      const order = ["built-in", "searchable", "importable", "planned", "listed"];
      const list = sources.filter((s) => !q || JSON.stringify(s).toLowerCase().includes(q))
        .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
      $("#cards").innerHTML = list.map((s) => `<div class="card src stack">
        <div class="row" style="justify-content:space-between;align-items:center"><h3><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a></h3><span class="badge ${esc(s.status)}">${statusLabel[s.status] || s.status}</span></div>
        <div class="meta">${esc(s.publisher)} · ${esc(s.kind)} · ${esc(s.geography.join(", "))}</div>
        <p class="small">${esc(s.note)}</p>
        <div class="meta">${s.topics.map(esc).join(" · ")}</div>
      </div>`).join("") || `<div class="empty">No sources match.</div>`;
    };
    $("#filter").addEventListener("input", drawCards);
    drawCards();
    $("#sform").addEventListener("submit", (e) => { e.preventDefault(); const q = $("#sq").value.trim(); if (q) { setHash("catalog", { q }, true); portalSearch(q); } });
    if (params.q) portalSearch(params.q);
  }

  async function portalSearch(q) {
    const box = $("#sres");
    box.innerHTML = `<p class="muted small">Searching…</p>`;
    const enc = encodeURIComponent(q);
    const socrata = fetch(`https://api.us.socrata.com/api/catalog/v1?q=${enc}&only=dataset&limit=15`).then((r) => r.json()).then((j) =>
      (j.results || []).map((x) => ({
        portal: x.metadata?.domain, title: x.resource?.name, desc: x.resource?.description, updated: x.resource?.updatedAt,
        link: x.permalink || x.link, csv: x.metadata?.domain ? `https://${x.metadata.domain}/resource/${x.resource.id}.csv?$limit=200000` : null,
      })));
    // Data.gov blocks cross-site requests, so the hosted site asks it through its own Cloudflare Function
    const hosted = /^https?:$/.test(location.protocol) && !EMBED;
    const ckan = hosted
      ? fetch(`/api/datagov?q=${enc}`).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((j) => j.results || [])
      : Promise.reject(new Error("only on the hosted site"));
    const [a, b] = await Promise.allSettled([socrata, ckan]);
    const rows = [], errs = [];
    if (a.status === "fulfilled") rows.push(...a.value); else errs.push("Socrata");
    if (b.status === "fulfilled") rows.push(...b.value); else errs.push("Data.gov");
    if (!rows.length) {
      box.innerHTML = `<div class="empty">${errs.length ? `Couldn't reach ${errs.join(" or ")} from this page.` : "No datasets found."}</div>`;
      return;
    }
    box.innerHTML = (errs.length ? `<p class="note warn">Couldn't reach ${errs.join(" or ")}; showing the rest.</p>` : "") + rows.map((r, i) => `
      <div class="result"><div><a href="${esc(r.link)}" target="_blank" rel="noopener"><b>${esc(r.title)}</b></a>
        <div class="d">${esc(r.portal || "")}${r.updated ? " · updated " + esc(String(r.updated).slice(0, 10)) : ""}</div>
        <div class="d">${esc((r.desc || "").slice(0, 220))}${(r.desc || "").length > 220 ? "…" : ""}</div></div>
        ${r.csv ? `<button data-i="${i}">Import</button>` : `<span class="small muted">no CSV</span>`}</div>`).join("");
    box.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-i]"); if (!btn) return;
      const r = rows[+btn.dataset.i];
      S.pendingImport = { url: r.csv, name: r.title, sourceLabel: r.portal, link: r.link };
      setHash("import", {});
    });
  }

  // ---------- import ----------
  function parseCSV(text, maxRows = 250000) {
    const rows = []; let row = [], field = "", q = false, i = 0;
    const delim = (text.slice(0, 2000).split("\t").length > text.slice(0, 2000).split(",").length) ? "\t" : ",";
    while (i < text.length) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
        else field += ch;
      } else if (ch === '"') q = true;
      else if (ch === delim) { row.push(field); field = ""; }
      else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        row.push(field); field = ""; rows.push(row); row = [];
        if (rows.length > maxRows) break;
      } else field += ch;
      i++;
    }
    if (field || row.length) { row.push(field); rows.push(row); }
    const head = (rows.shift() || []).map((s) => s.trim());
    return { head, rows: rows.filter((r) => r.length > 1 || (r[0] || "").trim()) };
  }

  function normCounty(s) {
    let t = String(s).toUpperCase().split(",")[0].trim().replace(/\bST\.? /g, "SAINT ").replace(/\bSTE\. /g, "SAINTE ");
    for (const suf of [" CITY AND BOROUGH", " CENSUS AREA", " MUNICIPALITY", " BOROUGH", " COUNTY", " PARISH", " PLANNING REGION"]) {
      if (t.endsWith(suf)) { t = t.slice(0, -suf.length); break; }
    }
    return t.replace(/[^A-Z0-9]/g, "");
  }
  function stateFipsFrom(v) {
    const s = String(v || "").trim(); if (!s) return null;
    if (/^\d{1,2}$/.test(s)) { const f = s.padStart(2, "0"); return S.geo.state[f] ? f : null; }
    const up = s.toUpperCase();
    for (const [f, st] of Object.entries(S.geo.state)) if (st.abbr === up || st.name.toUpperCase() === up) return f;
    return null;
  }
  let countyIndex = null;
  function countyFipsFromName(name, stateVal) {
    if (!countyIndex) {
      countyIndex = {};
      for (const [f, c] of Object.entries(S.geo.county)) (countyIndex[f.slice(0, 2)] ||= {})[normCounty(c.name)] = f;
    }
    let st = stateFipsFrom(stateVal);
    if (!st && String(name).includes(",")) st = stateFipsFrom(String(name).split(",").pop());
    if (!st) return null;
    const n = normCounty(name);
    return countyIndex[st]?.[n] || countyIndex[st]?.[n + "CITY"] || null;  // Virginia's independent cities
  }
  const GEO_TYPES = {
    county_fips: { label: "County FIPS code (e.g. 06037)", level: "county", map: (v) => { const d = String(v).replace(/\D/g, ""); if (!d) return null; const f = (d.length > 5 ? d.slice(-5) : d.padStart(5, "0")); return S.geo.county[f] ? f : null; } },
    county_name: { label: "County name (+ state column)", level: "county", map: (v, st) => countyFipsFromName(v, st) },
    state_fips: { label: "State FIPS code (e.g. 06)", level: "state", map: (v) => stateFipsFrom(String(v).replace(/\D/g, "")) },
    state_name: { label: "State name or abbreviation", level: "state", map: (v) => stateFipsFrom(v) },
  };
  function guessGeo(head, rows) {
    const sample = rows.slice(0, 200);
    let best = null;
    head.forEach((hname, i) => {
      const vals = sample.map((r) => r[i]).filter(Boolean);
      if (!vals.length) return;
      for (const [t, g] of Object.entries(GEO_TYPES)) {
        if (t === "county_name") continue;
        if (t === "county_fips" && !/fips|geoid|county|fip|geo_id|code/i.test(hname)) continue;
        if (t === "state_fips" && !/state/i.test(hname)) continue;
        const ok = vals.filter((v) => g.map(v)).length / vals.length;
        // an exact code column beats a name column, and counties beat states
        const score = ok + (t === "county_fips" ? 1.0 : 0);
        if (ok > 0.6 && (!best || score > best.score)) best = { col: i, type: t, score };
      }
      if (/county/i.test(hname) && !/fips|code|id/i.test(hname)) {
        const stCol = head.findIndex((x) => /state/i.test(x) && !/fips/i.test(x));
        if (stCol >= 0) {
          const ok = vals.filter((v, k) => countyFipsFromName(v, sample[k]?.[stCol])).length / vals.length;
          // a matching county column beats a state column: it's the finer geography
          if (ok > 0.5 && (!best || ok + 0.5 > best.score)) best = { col: i, type: "county_name", stateCol: stCol, score: ok + 0.5 };
        }
      }
    });
    return best;
  }

  function renderImport() {
    const pend = S.pendingImport; S.pendingImport = null;
    app.innerHTML = `
      <div class="stack">
        <div><h1>Import a dataset</h1>
        <p class="muted">Bring in any CSV that has a county or state column. It's matched to the same places as the built-in data, then you can compare it with anything else. Imports stay in this browser.</p></div>
        <div class="card stack">
          <div class="two">
            <div class="stack"><h3>From a file</h3><input type="file" id="file" accept=".csv,.tsv,.txt,text/csv"></div>
            <div class="stack"><h3>From a link</h3><form class="row" id="uform"><input type="url" id="url" class="grow" placeholder="https://…/data.csv" value="${esc(pend?.url || "")}"><button>Fetch</button></form>
            <p class="small muted">Works with sites that allow downloads from other pages (Socrata portals do). Otherwise, download the file and use "From a file".</p></div>
          </div>
          <div id="imsg"></div>
        </div>
        <div id="map"></div>
        ${S.imports.length ? `<div class="card stack"><h3>Your imported datasets</h3>${S.imports.map((m, i) => `<div class="result"><div><b>${esc(m.name)}</b><div class="d">${esc(m.sourceLabel || "")} · ${Object.entries(m.levels).map(([l, ys]) => `${Object.values(ys).reduce((a, v) => a + Object.keys(v).length, 0)} ${l} values`).join(", ")}</div></div>
          <div class="row"><a class="btn" href="#/compare?x=${esc(m.id)}">Compare</a><button data-del="${i}">Remove</button></div></div>`).join("")}</div>` : ""}
      </div>`;
    const msg = (t, warn) => ($("#imsg").innerHTML = t ? `<p class="note${warn ? " warn" : ""}">${t}</p>` : "");
    const load = (text, meta) => {
      const parsed = parseCSV(text);
      if (!parsed.head.length || !parsed.rows.length) return msg("That file didn't look like a table with a header row.", true);
      msg(`Read ${parsed.rows.length.toLocaleString()} rows and ${parsed.head.length} columns.`);
      mapping(parsed, meta);
    };
    $("#file").addEventListener("change", (e) => {
      const f = e.target.files[0]; if (!f) return;
      const rd = new FileReader();
      rd.onload = () => load(rd.result, { name: f.name.replace(/\.[^.]+$/, ""), sourceLabel: "Uploaded file: " + f.name });
      rd.readAsText(f);
    });
    const fetchUrl = async (u, meta) => {
      msg("Downloading…");
      try {
        let r;
        try { r = await fetch(u); if (!r.ok) throw new Error("HTTP " + r.status); }
        catch (direct) {
          // the source blocks cross-site downloads: relay it through this site's own server (hosted copy only)
          if (EMBED || !/^https?:$/.test(location.protocol)) throw direct;
          r = await fetch("/api/fetch?url=" + encodeURIComponent(u));
          if (!r.ok) { let m = "HTTP " + r.status; try { m = (await r.json()).error || m; } catch (e) {} throw new Error(m); }
        }
        load(await r.text(), meta || { name: "", sourceLabel: new URL(u).hostname, link: u });
      } catch (err) {
        msg(`Couldn't download that link from this page (${esc(err.message)}). The site may block downloads from other pages. Download the file and use "From a file" instead.`, true);
      }
    };
    $("#uform").addEventListener("submit", (e) => { e.preventDefault(); const u = $("#url").value.trim(); if (u) fetchUrl(u); });
    app.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => {
      const m = S.imports.splice(+b.dataset.del, 1)[0]; delete S.metrics[m.id]; saveImports(); renderImport();
    }));
    if (pend?.url) fetchUrl(pend.url, { name: pend.name, sourceLabel: pend.sourceLabel, link: pend.link });
  }

  function mapping(parsed, meta) {
    const { head, rows } = parsed;
    const g = guessGeo(head, rows) || { col: 0, type: "county_fips" };
    const numericCols = head.map((_, i) => rows.slice(0, 200).filter((r) => r[i] !== "" && r[i] != null && isFinite(+String(r[i]).replace(/[$,%]/g, ""))).length).map((n, i) => [i, n]);
    const valGuess = (numericCols.filter(([i]) => i !== g.col).sort((a, b) => b[1] - a[1])[0] || [-1])[0];
    const yearGuess = head.findIndex((x) => /^(year|yr|data_?year|date)$/i.test(x));
    const colOpts = (sel, extra = "") => extra + head.map((x, i) => `<option value="${i}"${i === sel ? " selected" : ""}>${esc(x || `Column ${i + 1}`)}</option>`).join("");
    const box = $("#map");
    box.innerHTML = `
      <div class="card stack">
        <h2>Match it up</h2>
        <div class="table-scroll" style="max-height:220px"><table><thead><tr>${head.map((x) => `<th>${esc(x)}</th>`).join("")}</tr></thead>
          <tbody>${rows.slice(0, 6).map((r) => `<tr>${head.map((_, i) => `<td>${esc(r[i])}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
        <div class="row">
          <label class="field">Place column<select id="mgc">${colOpts(g.col)}</select></label>
          <label class="field">It contains<select id="mgt">${Object.entries(GEO_TYPES).map(([k, t]) => `<option value="${k}"${k === g.type ? " selected" : ""}>${t.label}</option>`).join("")}</select></label>
          <label class="field" id="mscw">State column<select id="msc">${colOpts(g.stateCol ?? -1, `<option value="-1">(in the name)</option>`)}</select></label>
        </div>
        <div class="row">
          <label class="field">Value<select id="mvc">${colOpts(valGuess, `<option value="-1"${valGuess < 0 ? " selected" : ""}>Count the rows</option>`)}</select></label>
          <label class="field">If a place appears more than once<select id="mag"><option value="sum">Add them up</option><option value="mean">Average them</option><option value="last">Keep the last one</option></select></label>
          <label class="field">Year<select id="myc">${colOpts(yearGuess, `<option value="-1"${yearGuess < 0 ? " selected" : ""}>Same for every row:</option>`)}</select></label>
          <label class="field" id="myfw">&nbsp;<input type="number" id="myf" value="${new Date().getFullYear() - 1}" style="width:100px"></label>
        </div>
        <div class="row">
          <label class="field grow">Name<input type="text" id="mname" value="${esc(meta.name || "")}" placeholder="e.g. Adult obesity rate"></label>
          <label class="field">Shown as<select id="mfmt"><option value="number">Number</option><option value="percent">Percent</option><option value="currency">Dollars</option><option value="rate">Rate</option></select></label>
          <label class="field">Unit<input type="text" id="munit" placeholder="e.g. % of adults" style="width:150px"></label>
          <label class="toggle"><input type="checkbox" id="mper"> Divide by population (per 100,000)</label>
        </div>
        <div id="mres" class="small"></div>
        <div class="row"><button class="primary" id="msave">Save and compare</button></div>
      </div>`;
    const sync = () => {
      $("#mscw").hidden = $("#mgt").value !== "county_name";
      $("#myfw").style.visibility = $("#myc").value === "-1" ? "visible" : "hidden";
      $("#mres").innerHTML = preview().html;
    };
    const build = () => {
      const gc = +$("#mgc").value, gt = GEO_TYPES[$("#mgt").value], sc = +$("#msc").value, vc = +$("#mvc").value, yc = +$("#myc").value;
      const fixedYear = String($("#myf").value || "").trim(), agg = $("#mag").value;
      const acc = {}, miss = {};
      let used = 0;
      for (const r of rows) {
        const raw = r[gc]; if (raw == null || raw === "") continue;
        const f = gt.map(raw, sc >= 0 ? r[sc] : null);
        if (!f) { miss[raw] = (miss[raw] || 0) + 1; continue; }
        let y = fixedYear;
        if (yc >= 0) { const m = String(r[yc] || "").match(/(19|20)\d\d/); if (!m) continue; y = m[0]; }
        let v = 1;
        if (vc >= 0) { v = +String(r[vc] ?? "").replace(/[$,%\s]/g, ""); if (r[vc] === "" || !isFinite(v)) continue; }
        const a = ((acc[y] ||= {})[f] ||= { s: 0, n: 0, last: 0 });
        a.s += v; a.n++; a.last = v; used++;
      }
      const per = $("#mper").checked, popM = S.metrics.population;
      const levelVals = {};
      for (const [y, places] of Object.entries(acc)) {
        levelVals[y] = {};
        for (const [f, a] of Object.entries(places)) {
          let v = agg === "mean" ? a.s / a.n : agg === "last" ? a.last : a.s;
          if (per) {
            const pops = popM?.levels?.[gt.level]; const py = pops && Object.keys(pops).sort().pop();
            const pop = py ? pops[py][f] : null; if (!pop) continue; v = v / pop * 1e5;
          }
          levelVals[y][f] = +(+v).toPrecision(6);
        }
      }
      return { level: gt.level, levelVals, used, miss };
    };
    const preview = () => {
      const b = build();
      const places = new Set(); Object.values(b.levelVals).forEach((v) => Object.keys(v).forEach((f) => places.add(f)));
      const missList = Object.entries(b.miss).sort((a, c) => c[1] - a[1]);
      const years = Object.keys(b.levelVals).sort();
      return {
        b, ok: places.size > 0,
        html: places.size
          ? `<p class="note">Matched <b>${places.size.toLocaleString()} ${LEVEL_PLURAL[b.level]}</b> from ${b.used.toLocaleString()} rows${years.length ? `, years ${esc(years[0])}${years.length > 1 ? "–" + esc(years[years.length - 1]) : ""}` : ""}.` +
            (missList.length ? ` ${missList.reduce((a, [, n]) => a + n, 0).toLocaleString()} rows didn't match a ${b.level}, e.g. ${missList.slice(0, 4).map(([k]) => `<code>${esc(k)}</code>`).join(", ")}.` : "") + `</p>`
          : `<p class="note warn">Nothing matched yet. Check the place column and what it contains.</p>`,
      };
    };
    for (const id of ["mgc", "mgt", "msc", "mvc", "mag", "myc", "myf", "mper"]) $("#" + id).addEventListener("change", sync);
    if ($("#mper")) $("#mper").addEventListener("change", async () => { if (!S.metrics.population) { try { await getMetric("population"); } catch (e) {} } sync(); });
    sync();
    $("#msave").addEventListener("click", async () => {
      if ($("#mper").checked && !S.metrics.population) { try { await getMetric("population"); } catch (e) {} }
      const { b, ok } = preview();
      if (!ok) return;
      const name = $("#mname").value.trim() || "Imported dataset";
      const per = $("#mper").checked;
      const m = {
        id: "imp_" + Date.now().toString(36), name, short: name, imported: true,
        unit: $("#munit").value.trim() || (per ? "per 100k residents" : ""), format: per ? "rate" : $("#mfmt").value,
        source: "import", sourceLabel: meta.sourceLabel || "Imported", link: meta.link || "",
        description: `Imported by you${meta.sourceLabel ? " from " + meta.sourceLabel : ""}.`,
        notes: per ? ["Divided by the latest Census population for each place, times 100,000."] : [],
        levels: { [b.level]: b.levelVals },
      };
      S.imports.push(m); S.metrics[m.id] = m;
      const saved = saveImports();
      const other = b.level === "county" ? "crime_violent_rate" : "crime_violent_rate";
      if (!saved) alert("Imported for this visit only. This browser isn't letting the site keep it.");
      setHash("compare", { x: m.id, y: metaOf(other) ? other : (metricList().find((x) => x.id !== m.id)?.id || m.id), lvl: b.level });
    });
  }

  // ---------- about ----------
  function renderAbout() {
    const st = S.status || {};
    const crime = (S.index?.metrics || []).find((m) => m.id === "crime_violent_rate");
    const rows = Object.entries(st).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v.ok ? "OK" : "Failed"}</td><td>${esc((v.at || "").replace("T", " ").slice(0, 16))} UTC</td><td class="small muted">${esc(v.error || "")}</td></tr>`).join("");
    app.innerHTML = `
      <div class="stack" style="max-width:820px">
        <h1>How it works</h1>
        <div class="card stack">
          <h2>1. Collect</h2>
          <p>A scheduled job downloads each built-in source from its publisher: the FBI's crime API, Zillow's research files, USDA's food access atlas and the Census Bureau's American Community Survey. Rate-limited sources like the FBI's are fetched a little at a time and cached, so coverage grows with each run.</p>
          <h2>2. Line up</h2>
          <p>Every dataset is converted to the same keys: a <b>place</b> (state or county FIPS code) and a <b>year</b>. That's the hard part, and each source needs its own rules:</p>
          <ul>
            <li><b>Crime</b> is reported by police agency. Agencies are assigned to their county and their offenses are added up, then divided by the county's Census population. A county is shown only when its reporting agencies cover at least 85% of residents.</li>
            <li><b>Food access</b> comes by census tract. Tracts are rolled up to counties and states, weighted by population.</li>
            <li><b>Home values</b> are monthly. They're averaged into calendar years.</li>
            <li><b>Imported data</b> is matched by FIPS code or by county and state name.</li>
          </ul>
          <h2>3. Compare</h2>
          <p>Pick any two measures to see a scatter plot, the correlation, a rank correlation that's less swayed by outliers, and optionally the correlation after adjusting for a third measure like poverty. Every point can be downloaded as CSV.</p>
        </div>
        <div class="card stack">
          <h2>Data status</h2>
          ${crime ? `<p class="small">${esc(((S.metrics.crime_violent_rate || {}).notes || []).slice(-1)[0] || "")}</p>` : ""}
          ${rows ? `<table><thead><tr><th>Source</th><th>Last run</th><th>When</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : `<p class="muted">The pipeline hasn't reported yet.</p>`}
          <p class="small muted">Data built: ${esc((S.index?.generated || "").replace("T", " ").slice(0, 16))} UTC</p>
        </div>
        <div class="card stack">
          <h2>Reading the results</h2>
          <p class="note">A correlation says two measures rise and fall together across places, not that one causes the other. Income, poverty, population density and region shape almost everything. Use "Adjust for" to check whether a link survives once one of those is held fixed.</p>
          <p class="note">Each source has its own gaps: voluntary crime reporting, store data from 2019, Zillow's estimates for small counties. Every comparison lists the notes for its sources.</p>
        </div>
      </div>`;
    if (crime && !S.metrics.crime_violent_rate) getMetric("crime_violent_rate").then(() => { if (parseHash().view === "about") renderAbout(); }).catch(() => {});
  }

  // ---------- plain-language helpers ----------
  // "Places with more X usually have higher Y" instead of "r = 0.54"
  function plainLink(r, xName, yName) {
    const a = Math.abs(r);
    if (!isFinite(r) || a < 0.1) return `There's no clear link between ${xName} and ${yName}.`;
    const dir = r > 0 ? "higher" : "lower";
    if (a < 0.3) return `Places with higher ${xName} tend to have slightly ${dir} ${yName}, but it's a loose pattern with lots of exceptions.`;
    if (a < 0.5) return `Places with higher ${xName} tend to have ${dir} ${yName}, though plenty of places buck the trend.`;
    if (a < 0.7) return `Places with higher ${xName} usually have ${dir} ${yName}.`;
    return `Places with higher ${xName} almost always have ${dir} ${yName}.`;
  }
  // 1,926 per 100k -> "about 1 in 52 people"
  function oneIn(rate) {
    if (!rate || rate <= 0) return "";
    const n = 1e5 / rate;
    if (n < 1.5) return "";
    const r = n < 20 ? Math.round(n) : n < 200 ? Math.round(n / 5) * 5 : n < 2000 ? Math.round(n / 50) * 50 : Math.round(n / 500) * 500;
    return `about 1 for every ${r.toLocaleString()} people`;
  }
  let showDetails = false;
  try { showDetails = localStorage.getItem("ds.details") === "1"; } catch (e) {}
  document.body.classList.toggle("details", showDetails);
  function detailsToggle() {
    return `<label class="toggle details-toggle"><input type="checkbox" class="dt"${showDetails ? " checked" : ""}> Show the numbers behind this</label>`;
  }
  document.addEventListener("change", (e) => {
    if (!e.target.classList?.contains("dt")) return;
    showDetails = e.target.checked;
    document.body.classList.toggle("details", showDetails);
    document.querySelectorAll("input.dt").forEach((i) => (i.checked = showDetails));
    try { localStorage.setItem("ds.details", showDetails ? "1" : "0"); } catch (err) {}
  });

  // ---------- shared with cards.js ----------
  window.PDA = { S, EMBED, $, esc, fmt, getJSON, getMetric, metricList, metaOf, sourceOf, placeName, setHash, parseHash,
                 showTip, hideTip, download, LEVEL_LABEL, LEVEL_PLURAL, pickYear,
                 plainLink, oneIn, detailsToggle };

  // ---------- boot ----------
  async function boot() {
    loadImports();
    const safe = (p, d) => getJSON(p).catch(() => d);
    const [index, catalog, status, counties, states] = await Promise.all([
      safe("metrics/index.json", { metrics: [] }), safe("catalog.json", { sources: [] }), safe("status.json", {}),
      safe("geo/counties.json", {}), safe("geo/states.json", {}),
    ]);
    Object.assign(S, { index, catalog, status });
    S.geo.county = counties; S.geo.state = states;
    window.addEventListener("hashchange", route);
    route();
  }
  boot();
})();

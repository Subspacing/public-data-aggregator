/* Data Splicer: the card picker ("Explore").
   Every dataset, group, place and year is a card. Pick cards; the page works out the comparison:
   - cards of the same kind become side-by-side series (White + Black)
   - different topics become dimensions (2 = scatter, 3+ = scatter colored by the third + a correlation grid)
   - several places become small charts side by side */
(function () {
  "use strict";
  const P = window.PDA;
  const { S, esc, fmt } = P;
  const KIND_LABEL = { topic: "Topic", group: "Group", place: "Place", time: "Year" };
  const KIND_PLURAL = { topic: "Topics", group: "Groups", place: "Places", time: "Years" };
  const SUBJECT = { bea: "Economy", "bls-laus": "Economy", "irs-soi": "Economy", "census-cbp": "Businesses", "cdc-places": "Health",
    chr: "Health", "epa-airdata": "Environment & hazards", noaa: "Environment & hazards", "fema-nri": "Environment & hazards",
    "fema-openfema": "Environment & hazards", usrc: "Religion", "mit-election": "Elections", "county-returns": "Elections", "fbi-cde": "Crime", "zillow-research": "Housing", "usda-ers-lram": "Food", "census-acs": "People & money", import: "Your imports" };
  const SYN = {
    white: "white caucasian", black: "black african american", hispanic: "hispanic latino latina latinx",
    asian: "asian", aian: "american indian native alaska indigenous", nhpi: "pacific islander native hawaiian",
    male: "male men man boys", female: "female women woman girls",
    evangelical: "evangelical protestant baptist christian", catholic: "catholic catholics", lds: "mormon mormons lds latter-day saints",
    jewish: "jewish jews judaism", muslim: "muslim muslims islam", mainline: "mainline protestant methodist lutheran presbyterian episcopal",
    black_protestant: "black protestant black church", orthodox: "orthodox christian greek orthodox",
    farming: "farming farm farms agriculture agricultural ranching crops forestry fishing", mining: "mining oil gas drilling fracking coal energy",
    manufacturing: "manufacturing factories factory industrial", information: "tech technology software internet media telecom information",
    finance: "finance banking banks insurance wall street", health: "health healthcare hospitals medical", hospitality: "tourism hotels restaurants travel hospitality",
    government: "government military public sector federal state", real_estate: "real estate housing rental property", retail: "retail stores shopping",
    construction: "construction building", transport: "transportation trucking shipping logistics warehousing", arts: "arts entertainment recreation casinos sports",
  };
  // fixed color per group, so a group keeps its color whatever else is picked
  const GROUP_COLOR = { white: 1, black: 2, hispanic: 3, asian: 4, female: 5, male: 6, nhpi: 7, aian: 8 };
  const MAX_SCATTER_SERIES = 3;

  let CARDS = null;
  const SOURCE_SHORT = { "fbi-cde": "FBI", "zillow-research": "Zillow", "usda-ers-lram": "USDA", "census-acs": "Census Bureau", bea: "U.S. Commerce Dept. (BEA)",
    "cdc-places": "CDC", chr: "County Health Rankings (CDC data)", "bls-laus": "Bureau of Labor Statistics", "census-cbp": "Census Bureau",
    "irs-soi": "IRS", "epa-airdata": "EPA", noaa: "NOAA", "fema-nri": "FEMA", "fema-openfema": "FEMA", usrc: "U.S. Religion Census",
    "mit-election": "MIT Election Lab", "county-returns": "Published county returns" };
  function yearSpan(m) {
    const ys = new Set(Object.values(m.levels || {}).flat());
    Object.values(m.groups || {}).forEach((d) => Object.values(d.values).forEach((v) => Object.values(v.levels || {}).flat().forEach((y) => ys.add(y))));
    const a = [...ys].sort();
    return a.length ? (a.length > 1 ? `${a[0]}–${a[a.length - 1]}` : a[0]) : "";
  }

  // ---------- card catalog ----------
  function buildCards() {
    const cards = [];
    const crimeSubject = (id) =>
      /gun|knife/.test(id) ? "Crime: weapons"
      : /arrests|offenders|victims/.test(id) ? "Crime: people involved"
      : /crime_(violent|property)_rate/.test(id) ? "Crime: overall" : "Crime: by type";
    for (const m of P.metricList()) {
      if (!Object.keys(m.levels || {}).length && !Object.keys(m.groups || {}).length) continue;   // no data yet
      const src = m.imported ? (S.imports.find((x) => x.id === m.id)?.sourceLabel || "Your import") : SOURCE_SHORT[m.source] || m.source;
      cards.push({
        id: "t." + m.id, kind: "topic", label: m.short || m.name, sub: m.name, metric: m.id, src: [src, yearSpan(m)].filter(Boolean).join(" · "),
        subject: m.imported ? "Your imports" : m.source === "fbi-cde" ? crimeSubject(m.id)
          : m.source === "census-acs" && /home_value|renter/.test(m.id) ? "Housing"
          : m.source === "census-acs" && /college|high_school/.test(m.id) ? "Education"
          : m.source === "census-acs" && !/^(population|median_household_income|median_home_value_acs|poverty_rate)$/.test(m.id) ? "People"
          : SUBJECT[m.source] || "Other",
        terms: [m.short, m.name, (m.tags || []).join(" "), m.description, SUBJECT[m.source]].join(" ").toLowerCase(),
      });
    }
    const groups = {};
    for (const m of P.metricList()) {
      for (const [dim, d] of Object.entries(m.groups || {})) {
        for (const [g, v] of Object.entries(d.values || {})) groups[g] = { dim, g, label: v.label, dimLabel: d.label };
      }
    }
    const ORDER = ["white", "black", "hispanic", "asian", "aian", "nhpi", "male", "female"];
    const rank = (x) => (ORDER.includes(x.g) ? ORDER.indexOf(x.g) : 100);
    for (const x of Object.values(groups).sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label))) {
      cards.push({ id: `g.${x.dim}.${x.g}`, kind: "group", label: x.label, sub: x.dimLabel, kindLabel: x.dim === "race" || x.dim === "ethnicity" ? "Race & ethnicity" : x.dimLabel, dim: x.dim, g: x.g,
        terms: `${x.label} ${SYN[x.g] || ""} ${x.dimLabel}`.toLowerCase() });
    }
    cards.push({ id: "p.us", kind: "place", label: "United States", sub: "All states", level: "us", terms: "united states us usa america national all states nationwide" });
    for (const [f, st] of Object.entries(S.geo.state).sort((a, b) => a[1].name.localeCompare(b[1].name))) {
      cards.push({ id: "p." + f, kind: "place", label: st.name, sub: "State", level: "state", fips: f, terms: `${st.name} ${st.abbr}`.toLowerCase() });
    }
    for (const [f, c] of Object.entries(S.geo.county)) {
      const st = S.geo.state[f.slice(0, 2)] || {};
      cards.push({ id: "p." + f, kind: "place", label: `${c.name}, ${c.state}`, sub: "County", level: "county", fips: f, county: true, pop: c.pop || 0,
        terms: `${c.name} ${c.state} ${st.name || ""}`.toLowerCase() });
    }
    const years = new Set();
    for (const m of P.metricList()) {
      for (const ys of Object.values(m.levels || {})) ys.forEach((y) => years.add(y));
    }
    cards.push({ id: "y.all", kind: "time", label: "All years on record", sub: "Full history; averages when comparing", all: true,
      terms: "all years on record every year history historical average averages long term all time" });
    [...years].sort().reverse().forEach((y) => cards.push({ id: "y." + y, kind: "time", label: y, sub: "Year", year: y, terms: y }));
    return cards;
  }
  const cardById = (id) => CARDS.find((c) => c.id === id);

  // ---------- availability helpers ----------
  function metaYears(meta, group, level) {
    if (!meta) return [];
    if (!group) return meta.levels?.[level] || [];
    return meta.groups?.[group.dim]?.values?.[group.g]?.levels?.[level] || [];
  }
  function supportsGroup(meta, group) { return !!meta.groups?.[group.dim]?.values?.[group.g]; }
  function hasLevel(meta, level) {
    if (meta.levels?.[level]?.length) return true;
    return Object.values(meta.groups || {}).some((d) => Object.values(d.values).some((v) => v.levels?.[level]?.length));
  }
  const groupOnly = (meta) => !Object.keys(meta.levels || {}).length && Object.keys(meta.groups || {}).length;
  function vals(metric, group, level, year) {
    if (group && metric.groups?.[group.dim]?.values?.[group.g]) return metric.groups[group.dim].values[group.g].levels?.[level]?.[year] || {};
    return metric.levels?.[level]?.[year] || {};
  }

  // each place's average over every year on record
  function avgVals(metric, meta, group, level, only) {
    let ys = metaYears(meta, group && supportsGroup(meta, group) ? group : null, level);
    if (only && only.length) ys = ys.filter((y) => only.includes(y));
    const sum = {}, n = {};
    for (const y of ys) for (const [f, v] of Object.entries(vals(metric, group, level, y))) { sum[f] = (sum[f] || 0) + v; n[f] = (n[f] || 0) + 1; }
    const out = {};
    for (const f in sum) out[f] = sum[f] / n[f];
    return { vals: out, label: ys.length > 1 ? `average of ${ys[0]}–${ys[ys.length - 1]}` : ys[0] || "" };
  }

  // why a card can't be added to the current hand (or "")
  function conflict(card, hand) {
    const topics = hand.filter((c) => c.kind === "topic").map((c) => P.metaOf(c.metric));
    const groups = hand.filter((c) => c.kind === "group");
    // groups and topics can be picked in any order; mismatches are explained in the result instead
    if (card.kind === "topic") {
      const m = P.metaOf(card.metric);
      // fine as long as every picked group still applies to some topic (this one or one already picked);
      // a topic without that breakdown is then shown as a total

      if (hand.some((c) => c.kind === "place" && c.county) && !hasLevel(m, "county")) return "No county-level data";
    }
    if (card.kind === "place" && card.county && topics.length && !topics.some((m) => hasLevel(m, "county"))) return "Picked topics have no county-level data";
    return "";
  }

  // ---------- search ----------
  const MULTI = ["new york", "new jersey", "new mexico", "new hampshire", "north carolina", "north dakota", "south carolina",
    "south dakota", "west virginia", "rhode island", "district of columbia", "united states", "pacific islander", "native american",
    "american indian", "african american", "property crime", "violent crime", "home value", "home values", "food desert", "food deserts",
    "food access", "median income", "household income", "poverty rate"];
  function tokens(q) {
    let s = " " + q.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim() + " ";
    const out = [];
    for (const m of MULTI) if (s.includes(" " + m + " ")) { out.push(m); s = s.replace(" " + m + " ", " "); }
    return out.concat(s.trim().split(" ").filter(Boolean));
  }
  function matchToken(card, t) {
    const label = card.label.toLowerCase();
    if (label === t) return 3;
    if (card.kind === "place" && !card.county && card.terms.split(" ").includes(t)) return 3; // state abbreviation
    if (card.terms.includes(t)) return label.startsWith(t) ? 2 : 1;
    return 0;
  }
  // best card(s) for each token: unambiguous ones can be added in one go
  const STOP = new Set(["county", "counties", "in", "and", "vs", "versus", "of", "the", "for", "by", "compare", "with", "data", "rate", "rates", "per", "to", "a"]);
  function interpret(q, hand, pass2) {
    const res = [];
    for (const t of tokens(q)) {
      if (t.length < 2 || STOP.has(t)) continue;
      const scored = CARDS.filter((c) => !c.county || t.length >= 4)
        .map((c) => ({ c, s: matchToken(c, t) })).filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s || (a.c.county ? 1 : 0) - (b.c.county ? 1 : 0) || (b.c.pop || 0) - (a.c.pop || 0));
      if (!scored.length) { res.push({ t, cards: [] }); continue; }
      const top = scored.filter((x) => x.s === scored[0].s && !x.c.county).map((x) => x.c);
      const cands = (top.length ? top : scored.slice(0, 8).map((x) => x.c)).slice(0, 10);
      // prefer cards that fit the hand (e.g. "crime" + White -> only crime topics with a race breakdown)
      const fits = cands.filter((c) => !conflict(c, hand));
      res.push({ t, cards: fits.length ? fits : cands });
    }
    if (!pass2) {
      const sure = res.filter((x) => x.cards.length === 1).map((x) => x.cards[0]);
      if (sure.length) return interpret(q, hand.concat(sure), true);
    }
    return res;
  }

  // ---------- page ----------
  async function render(app, params) {
    if (!CARDS || CARDS.__imports !== S.imports.length) { CARDS = buildCards(); CARDS.__imports = S.imports.length; }
    const hand = (params.c || "").split(",").map(cardById).filter(Boolean);
    const view = params.v || "time";
    const setHand = (h) => P.setHash("cards", h.length ? { c: h.map((c) => c.id).join(","), ...(view !== "time" ? { v: view } : {}) } : {});

    app.innerHTML = `
      <div class="stack">
        <div class="hero">
          <h1>Compare public data, side by side</h1>
          <p class="muted">Data Splicer pulls U.S. public data (crime, housing, income, health and more) from government sources and lines it up by place and year, so you can see how things relate. Every dataset, group, place and year is a card. Click a few cards below, such as a topic like <b>Violent crime</b> and a place like <b>Texas</b>, and the comparison appears on its own. Click a picked card to remove it.</p>
          <form id="askf" class="askbar"><input id="ask" type="text" maxlength="300" autocomplete="off" placeholder="Or just ask, e.g. How do Oregon's college graduates compare to other states?" aria-label="Ask a question"><button class="primary" id="askgo">Ask</button></form>
          <div id="askmsg" class="small" aria-live="polite"></div>
          <div id="interp"></div>
        </div>
        <div class="hand-head"><h2>Your cards</h2><span class="small muted">The comparison updates by itself whenever you add or remove a card. Click a card to remove it.</span></div>
        <div class="hand-wrap">
          <div class="hand" id="hand">${hand.length ? hand.map((c) => cardHTML(c, { inHand: true })).join("") : `<p class="muted small">No cards yet. Click any card below. Start with a <b>topic</b>, like Gun crime or Home value.</p>`}</div>
          ${hand.length ? `<button class="chip" id="clear">Clear all</button>` : ""}
        </div>
        <div id="why" aria-live="polite"></div>
        <div id="result"></div>
        <div id="browse"></div>
      </div>`;

    const q = document.createElement("input");   // search box was removed; kept as an unused stub
    const browse = app.querySelector("#browse");
    const add = (cards) => {
      const ids = new Set(hand.map((c) => c.id));
      setHand(hand.concat(cards.filter((c) => !ids.has(c.id))));
    };
    app.querySelector("#hand").addEventListener("click", (e) => {
      const b = e.target.closest("[data-card]"); if (!b) return;
      setHand(hand.filter((c) => c.id !== b.dataset.card));
    });
    app.querySelector("#clear")?.addEventListener("click", () => setHand([]));
    const onPick = (e) => {
      const b = e.target.closest("[data-card]"); if (!b) return;
      const c = cardById(b.dataset.card);
      if (b.classList.contains("off")) { explain(app.querySelector("#why"), c, hand, setHand); return; }
      add([c]);
    };
    browse.addEventListener("click", onPick);
    browse.addEventListener("click", (e) => {
      const all = e.target.closest("[data-secall]");
      if (all) return browse.querySelectorAll(".sec").forEach((sec) => setSec(sec, all.dataset.secall === "close"));
      const b = e.target.closest(".secbtn");
      if (b) { const sec = b.closest(".sec"); setSec(sec, !sec.querySelector(".secbody").hidden); }
    });
    app.querySelector("#interp").addEventListener("click", onPick);

    // ---- ask a question in plain English ----
    const askMsg = app.querySelector("#askmsg");
    if (P._askNote) { askMsg.innerHTML = P._askNote; P._askNote = ""; }
    const catalogueText = () => {
      const line = (c, extra) => `${c.id}|${c.label}|${extra || ""}`;
      return [
        ...CARDS.filter((c) => c.kind === "topic").map((c) => line(c, `${c.subject}${c.src ? " " + c.src.split("·").pop().trim() : ""}`)),
        ...CARDS.filter((c) => c.kind === "group").map((c) => line(c, c.sub)),
        ...CARDS.filter((c) => c.kind === "place" && !c.county).map((c) => line(c, c.sub)),
        line(CARDS.find((c) => c.id === "y.all"), "all years"),
      ].join("\n");
    };
    const goCards = (ids, note) => {
      P._askNote = note || "";
      P.setHash("cards", { c: ids.join(",") });
      if (!ids.length) { askMsg.innerHTML = note || ""; P._askNote = ""; }
    };
    app.querySelector("#askf").addEventListener("submit", async (e) => {
      e.preventDefault();
      const text = app.querySelector("#ask").value.trim();
      if (text.length < 3) return;
      const btn = app.querySelector("#askgo");
      btn.disabled = true; btn.textContent = "Thinking…"; askMsg.textContent = "";
      let ids = [], note = "";
      try {
        const r = await fetch("/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ q: text, catalogue: catalogueText() }) });
        if (!r.ok) throw new Error("unavailable");
        const j = await r.json();
        ids = j.cards.filter((id) => cardById(id));
        for (const name of j.counties || []) {
          const n = name.toLowerCase().replace(/\s+/g, " ").trim();
          const hit = CARDS.find((c) => c.county && c.label.toLowerCase() === n) || CARDS.find((c) => c.county && c.label.toLowerCase().startsWith(n.split(",")[0].replace(/ county$/, "")) && n.includes(c.label.split(", ")[1]?.toLowerCase() || "~"));
          if (hit && !ids.includes(hit.id)) ids.push(hit.id);
        }
        note = j.say ? `<span class="ask-say">${esc(j.say)}</span>` : "";
      } catch (err) {
        // the AI helper isn't available: fall back to matching key words
        ids = interpret(text, []).filter((x) => x.cards.length === 1).map((x) => x.cards[0].id);
        note = ids.length
          ? `<span class="ask-say">The question helper isn't switched on yet, so I matched key words instead. Check the cards below, and add or remove any.</span>`
          : `<span class="ask-say">I couldn't match that to any cards. Try pairing a topic with a place, for example "college degree Oregon".</span>`;
      }
      btn.disabled = false; btn.textContent = "Ask";
      if (!ids.length) { note = note || `<span class="ask-say">Nothing in the data matches that yet.</span>`; askMsg.innerHTML = note; return; }
      goCards(ids, note);
    });

    const drawSearch = () => {
      const text = q.value.trim();
      const interp = text ? interpret(text, hand) : [];
      const sure = interp.filter((x) => x.cards.length === 1).map((x) => x.cards[0]).filter((c) => !hand.some((h) => h.id === c.id));
      const addBtn = document.createElement("button");
      addBtn.hidden = !sure.length;
      addBtn.textContent = sure.length ? `Add ${sure.map((c) => c.label).join(" + ")}` : "Add cards";
      addBtn.onclick = () => add(sure);
      app.querySelector("#interp").innerHTML = interp.length ? `<div class="interp">${interp.map((x) => `
        <div class="interp-row"><span class="tok">“${esc(x.t)}”</span>${x.cards.length
          ? `<div class="cards mini">${x.cards.map((c) => cardHTML(c, { hand })).join("")}</div>${x.cards.length > 1 ? `<span class="small muted">pick one</span>` : ""}`
          : `<span class="small muted">no matching card</span>`}</div>`).join("")}</div>` : "";
      drawBrowse(text);
    };
    
    // every section starts closed when you arrive; after that it keeps your choices
    const closedSecs = (P._closedSecs = P._closedSecs || new Set(["*"]));
    const secHTML = (key, title, body, n) => {
      const shut = closedSecs.has("*") ? true : closedSecs.has(key);
      return `<div class="sec" data-sec="${esc(key)}"><button class="subj secbtn" aria-expanded="${!shut}"><span class="plus">${shut ? "+" : "−"}</span> ${esc(title)} <span class="muted small">(${n})</span></button><div class="secbody"${shut ? " hidden" : ""}>${body}</div></div>`;
    };
    const setSec = (sec, shut) => {
      const key = sec.dataset.sec;
      if (closedSecs.has("*")) {   // first change: write down the real state of every section, then apply this one
        closedSecs.delete("*");
        browse.querySelectorAll(".sec").forEach((s) => closedSecs.add(s.dataset.sec));
      }
      shut ? closedSecs.add(key) : closedSecs.delete(key);
      sec.querySelector(".secbody").hidden = shut;
      sec.querySelector(".plus").textContent = shut ? "+" : "−";
      sec.querySelector(".secbtn").setAttribute("aria-expanded", String(!shut));
    };
    const drawBrowse = (text) => {
      if (text) { browse.innerHTML = ""; return; }
      const by = (k) => CARDS.filter((c) => c.kind === k && !c.county);
      const topics = by("topic");
      const ORDER = ["Crime: overall", "Crime: by type", "Crime: weapons", "Crime: people involved", "Economy", "Businesses", "People & money",
        "Housing", "Health", "Education", "People", "Food", "Religion", "Elections", "Environment & hazards", "Your imports"];
      const subjects = [...new Set(topics.map((c) => c.subject))].sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99));
      browse.innerHTML = `
        <section class="deck"><h2>Topics</h2><div class="secbar"><button class="chip" data-secall="open">+ Open all</button> <button class="chip" data-secall="close">− Close all</button></div>${subjects.map((s) => secHTML("t:" + s, s, `<div class="cards">${topics.filter((c) => c.subject === s).map((c) => cardHTML(c, { hand })).join("")}</div>`, topics.filter((c) => c.subject === s).length)).join("")}</section>
        <section class="deck"><h2>Groups</h2><p class="small muted">Pick one or more to compare them side by side. Groups only apply to topics that are broken down that way.</p>
          ${[[["race", "ethnicity"], "Race & ethnicity"], [["sex"], "Sex / gender"], [["religion"], "Religion"], [["industry"], "Industry"]].map(([dims, title]) => {
            const gs = by("group").filter((c) => dims.includes(c.dim));
            const dim = dims[0];
            const compact = dim === "industry" || dim === "religion";
            return gs.length ? secHTML("g:" + title, title, `<div class="cards${compact ? " compact" : ""}">${gs.map((c) => cardHTML(c, { hand, compact })).join("")}</div>`, gs.length) : "";
          }).join("")}</section>
        <section class="deck"><h2>Places</h2><p class="small muted">Counties are in search: type a county name.</p><div class="cards compact">${by("place").map((c) => cardHTML(c, { hand, compact: true })).join("")}</div></section>
        <section class="deck"><h2>Years</h2><div class="cards compact">${by("time").map((c, i) => cardHTML(c, { hand, compact: true }).replace("<button ", i > 16 ? '<button data-old="1" hidden ' : "<button ")).join("")}
          ${by("time").length > 17 ? `<button class="chip" id="moreyears">Show older years (back to ${esc(by("time").slice(-1)[0].label)})</button>` : ""}</div></section>`;
      browse.querySelector("#moreyears")?.addEventListener("click", (e) => { browse.querySelectorAll("[data-old]").forEach((b) => (b.hidden = false)); e.target.remove(); });
    };
    q.addEventListener("input", drawSearch);
    q.addEventListener("keydown", (e) => { if (e.key === "Enter") return; });
    drawSearch();
    if (!hand.length) q.focus({ preventScroll: true });

    await renderResult(app.querySelector("#result"), hand, view);
  }

  // a greyed-out card was clicked: say why, and offer topics that do work with it
  function explain(box, card, hand, setHand) {
    const why = conflict(card, hand);
    let alt = "";
    if (card.kind === "group") {
      const fits = CARDS.filter((c) => c.kind === "topic" && supportsGroup(P.metaOf(c.metric), card));
      const topics = hand.filter((c) => c.kind === "topic");
      alt = fits.length
        ? `Topics that are broken down by ${esc(card.sub.toLowerCase())}: ${fits.map((c) => `<button class="chip" data-swap="${esc(c.id)}">${esc(c.label)}</button>`).join(" ")}
           ${topics.length ? `<span class="small muted">(clicking one swaps out ${esc(topics.map((t) => t.label).join(", "))} and adds ${esc(card.label)})</span>` : ""}
           ${(card.dim === "race" || card.dim === "sex" || card.dim === "ethnicity") && !fits.some((c) => /arrests|offenders|victims/.test(c.metric)) && topics.some((t) => /^crime_/.test(t.metric))
             ? `<div class="small muted" style="flex-basis:100%">Crime by race and sex (Arrests, Offenders, Victims) is still being fetched and will show up here automatically.</div>` : ""}`
        : `No topic with a ${esc(card.sub.toLowerCase())} breakdown is loaded yet.${card.dim === "race" || card.dim === "sex" ? " Crime by race and sex (Arrests, Offenders, Victims) is still being fetched and will appear automatically." : ""}`;
    } else if (card.kind === "topic") {
      alt = `Remove the group cards to use ${esc(card.label)}, or pick a topic that has that breakdown.`;
    }
    box.innerHTML = `<div class="why"><b>${esc(card.label)}</b> can't be added: ${esc(why.charAt(0).toLowerCase() + why.slice(1))}.<div class="why-alt">${alt}</div><button class="why-x" aria-label="Close">×</button></div>`;
    box.querySelector(".why-x").onclick = () => (box.innerHTML = "");
    box.querySelectorAll("[data-swap]").forEach((b) => (b.onclick = () => {
      setHand(hand.filter((c) => c.kind !== "topic").concat([cardById(b.dataset.swap), card]));
    }));
    box.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function cardHTML(c, o = {}) {
    const why = o.hand && !o.inHand ? conflict(c, o.hand) : "";
    const picked = o.hand && o.hand.some((h) => h.id === c.id);
    return `<button class="dcard k-${c.kind}${why ? " off" : ""}${picked ? " picked" : ""}${o.compact ? " sm" : ""}" data-card="${esc(c.id)}"
      title="${esc(why ? why + " (click for options)" : (o.inHand ? "Remove " : "Add ") + c.label)}"${picked && !o.inHand ? " disabled" : ""}>
      <span class="kind">${esc(c.kindLabel || KIND_LABEL[c.kind])}</span><span class="lbl">${esc(c.label)}</span>
      ${!o.compact && c.sub && c.sub !== c.label ? `<span class="sub">${esc(c.sub)}</span>` : ""}
      ${c.src && !o.compact ? `<span class="src">Source: ${esc(c.src)}</span>` : ""}
      ${o.inHand ? `<span class="x" aria-hidden="true">×</span>` : ""}</button>`;
  }

  // ---------- turning a hand into a comparison ----------
  async function renderResult(box, hand, view = "time") {
    const topicCards = hand.filter((c) => c.kind === "topic");
    const groups = hand.filter((c) => c.kind === "group");
    const places = hand.filter((c) => c.kind === "place");
    const allYears = hand.some((c) => c.kind === "time" && c.all);
    const years = allYears ? [] : hand.filter((c) => c.kind === "time" && !c.all).map((c) => c.year).sort();
    if (!topicCards.length) {
      const g = groups[0];
      const fits = g ? CARDS.filter((c) => c.kind === "topic" && supportsGroup(P.metaOf(c.metric), g)).slice(0, 6) : [];
      box.innerHTML = hand.length ? `<div class="card-note">Almost there: add a <b>topic</b> card and the comparison appears here.${fits.length ? ` Topics that work with ${esc(g.label)}: ${fits.map((c) => `<button class="chip" data-add="${esc(c.id)}">+ ${esc(c.label)}</button>`).join(" ")}` : ""}</div>` : examples();
      box.querySelectorAll("[data-add]").forEach((b) => (b.onclick = () => P.setHash("cards", { c: hand.map((c) => c.id).concat(b.dataset.add).join(",") })));
      box.querySelectorAll("[data-ex]").forEach((b) => b.addEventListener("click", () => P.setHash("cards", { c: b.dataset.ex })));
      return;
    }
    const prevH = box.offsetHeight;
    box.style.minHeight = prevH ? prevH + "px" : "";
    box.innerHTML = `<p class="muted">Loading data…</p>`;
    const unused = groups.filter((g) => !topicCards.some((c) => supportsGroup(P.metaOf(c.metric), g)));
    const metrics = await Promise.all(topicCards.map((c) => P.getMetric(c.metric)));
    const metas = topicCards.map((c) => P.metaOf(c.metric));
    const ctx = { hand, metrics, metas, groups, places, years, allYears, view, notes: [] };
    let html;
    try {
      html = metrics.length === 1 ? oneTopic(ctx) : trendCompare(ctx) || snapshot(ctx, null);
    } catch (e) {
      console.error(e);
      html = { html: `<div class="card-note">Couldn't build this comparison: ${esc(e.message)}</div>` };
    }
    const notes = [...new Set(metrics.flatMap((m) => m.notes || []).concat(ctx.notes))];
    const crimePicked = topicCards.some((c) => /^crime_/.test(c.metric));
    const crimeByGroup = CARDS.filter((c) => c.kind === "topic" && /arrests|offenders|victims/.test(c.metric));
    let hint = "";
    if (unused.length) {
      const demographic = unused.filter((g) => ["race", "ethnicity", "sex"].includes(g.dim));
      const other = unused.filter((g) => !demographic.includes(g));
      const rows = [];
      if (crimePicked && demographic.length) {
        rows.push(`<div><b>${esc(topicCards.filter((c) => /^crime_/.test(c.metric)).map((c) => c.label).join(", "))}</b> is a total for everyone: the FBI doesn't break it down by race or sex. `
          + (crimeByGroup.length
            ? `Crime by race and sex comes from these cards: ${crimeByGroup.map((c) => `<button class="chip" data-swapcrime="${esc(c.id)}">Use ${esc(c.label)}</button>`).join(" ")}</div>`
            : `Crime by race and sex (the <b>Arrests</b>, <b>Offenders</b> and <b>Victims</b> cards) is still being downloaded from the FBI tonight; those cards will appear here when it's done.</div>`));
      }
      for (const g of crimePicked ? other : unused) {
        const fits = CARDS.filter((c) => c.kind === "topic" && supportsGroup(P.metaOf(c.metric), g)).slice(0, 6);
        rows.push(`<div><b>${esc(g.label)}</b> doesn't apply to ${esc(topicCards.map((c) => c.label).join(" or "))}${fits.length ? `. Topics it works with: ${fits.map((c) => `<button class="chip" data-add="${esc(c.id)}">+ ${esc(c.label)}</button>`).join(" ")}` : ", and no loaded topic has that breakdown yet."}</div>`);
      }
      hint = `<div class="why">${rows.join("")}</div>`;
    }
    // race + sex picked together: separate lines, not combinations
    const dims = new Set(groups.map((g) => (g.dim === "ethnicity" ? "race" : g.dim)));
    if (dims.size > 1) {
      const ex = groups.find((g) => g.dim === "sex"), ex2 = groups.find((g) => g.dim !== "sex");
      hint += `<div class="card-note small">Groups from different categories show as separate lines${ex && ex2 ? `: <b>${esc(ex.label)}</b> means all ${esc(ex.label === "Male" ? "men" : ex.label === "Female" ? "women" : ex.label)}, and <b>${esc(ex2.label)}</b> means all ${esc(ex2.label)} people` : ""}, not combinations like "${esc(ex2 ? ex2.label : "")} ${esc(ex ? (ex.label === "Male" ? "men" : ex.label === "Female" ? "women" : ex.label) : "")}". The public data isn't published crossed that way.</div>`;
    }
    const srcLine = metrics.map((m) => {
      const src = P.sourceOf(m.source);
      const imp = m.imported ? `${esc(m.sourceLabel || "your import")}${m.link ? ` (<a href="${esc(m.link)}" target="_blank" rel="noopener">original</a>)` : ""}` : "";
      const who = src ? `<a href="${esc(src.url)}" target="_blank" rel="noopener">${esc(src.name)}</a>${src.publisher && !src.name.includes(src.publisher) ? ` (${esc(src.publisher)})` : ""}` : imp || esc(m.source);
      const upd = m.updated ? `, downloaded ${esc(String(m.updated).slice(0, 10))}` : "";
      return `<li><b>${esc(m.short || m.name)}:</b> ${who}${upd}</li>`;
    }).join("");
    const switcher = "";
    box.innerHTML = `${hint}<div class="card stack outcome">${switcher}${html.html}
      <div class="sources"><h3>Where these numbers come from</h3><ul>${srcLine}</ul>
        <p class="small muted">Official public data, downloaded straight from each publisher and lined up by place and year. Nothing is estimated by this site except the rates and averages described in the notes.</p></div>
      <details class="notes"><summary>About this data (${notes.length} notes)</summary>${notes.map((n) => `<p class="note">${esc(n)}</p>`).join("")}</details></div>`;
    html.after && html.after(box);
    window.PDAExport && window.PDAExport.attach(box.querySelector(".outcome"));
    box.style.minHeight = "";
    box.querySelectorAll(".seg [data-view]").forEach((b) => (b.onclick = () => {
      const q = { c: hand.map((c) => c.id).join(",") };
      if (b.dataset.view !== "time") q.v = b.dataset.view;
      P.setHash("cards", q);
    }));
    box.querySelectorAll("[data-actual]").forEach((b) => (b.onclick = () => {
      const on = b.getAttribute("aria-pressed") !== "true";
      b.setAttribute("aria-pressed", on);
      b.textContent = on ? "Show as % change" : "Show actual values";
      box.querySelectorAll(".tv-index").forEach((e) => (e.hidden = on));
      box.querySelectorAll(".tv-actual").forEach((e) => (e.hidden = !on));
      if (on) box.dispatchEvent(new Event("draw-actual"));
    }));
    box.querySelectorAll("[data-swapcrime]").forEach((b) => (b.onclick = () => {
      const keep = hand.filter((c) => !(c.kind === "topic" && /^crime_/.test(c.metric)));
      P.setHash("cards", { c: [b.dataset.swapcrime].concat(keep.map((c) => c.id)).join(",") });
    }));
    box.querySelectorAll("[data-add]").forEach((b) => (b.onclick = () => {
      const ids = hand.map((c) => c.id);
      if (!ids.includes(b.dataset.add)) P.setHash("cards", { c: ids.concat(b.dataset.add).join(",") });
    }));
    const panel = box.querySelector(".outcome");
    if (panel && renderResult.last !== hand.map((c) => c.id).join()) panel.classList.add("fresh");
    renderResult.last = hand.map((c) => c.id).join();
  }

  function examples() {
    const ex = [
      ["Offenders by race in Texas", "t.crime_offenders_rate,g.race.white,g.race.black,p.48"],
      ["Arrests by sex, California vs Texas", "t.crime_arrests_rate,g.sex.male,g.sex.female,p.06,p.48"],
      ["Gun crime: Texas vs California", "t.crime_gun_rate,p.48,p.06"],
      ["Violent crime vs home values", "t.zhvi,t.crime_violent_rate"],
      ["Food deserts, poverty and income", "t.food_desert_pop_share,t.poverty_rate,t.median_household_income"],
      ["Income by race in Georgia counties", "t.median_household_income,g.race.white,g.race.black,p.13"],
      ["What is Texas's economy made of?", "t.gdp_industry_share,p.48"],
      ["Which states depend most on farming?", "t.gdp_industry_share,g.industry.farming"],
      ["Farming vs violent crime, all years", "t.gdp_industry_share,g.industry.farming,t.crime_violent_rate,y.all"],
    ].filter(([, ids]) => ids.split(",").every((id) => cardById(id)));
    if (!ex.length) return "";
    return `<div class="examples"><span class="small muted">Examples:</span> ${ex.map(([t, ids]) => `<button class="chip" data-ex="${esc(ids)}">${esc(t)}</button>`).join("")}</div>`;
  }

  // series = what gets its own color: groups (or the total), or places when there are no groups
  function seriesFor(ctx, meta) {
    const gs = ctx.groups.filter((g) => supportsGroup(meta, g));
    const skipped = ctx.groups.filter((g) => !supportsGroup(meta, g));
    if (skipped.length) ctx.notes.push(`${meta.short || meta.name} has no breakdown for ${skipped.map((g) => g.label).join(", ")}, so it's shown as a total.`);
    return gs.length ? gs.map((g, i) => ({ group: g, label: g.label, color: GROUP_COLOR[g.g] || (i % 8) + 1 })) : [{ group: null, label: /^crime_|population|poverty/.test(meta.id) ? "Everyone" : meta.short || meta.name, color: 1 }];
  }
  const unitLabel = (m, group) => (group && m.per_group_note ? `${m.unit.replace(" residents", "")} residents of each group` : m.unit);

  // --- one topic: trend per place, or a ranking of places
  function oneTopic(ctx) {
    const m = ctx.metrics[0], meta = ctx.metas[0];
    if (groupOnly(meta) && !ctx.groups.some((g) => supportsGroup(meta, g))) return breakdown(ctx, m, meta);
    let series = seriesFor(ctx, meta);
    const specific = ctx.places.filter((p) => p.level !== "us");
    const title = `${esc(m.name)}${series[0].group ? " by " + esc(series.map((s) => s.label).join(", ")) : ""}`;

    if (!specific.length) {
      // ranking across states (or counties when that's all there is)
      const level = hasLevel(meta, "state") ? "state" : "county";
      let year = ctx.years.find((y) => series.every((s) => metaYears(meta, s.group, level).includes(y)))
        || lastCommon(series.map((s) => metaYears(meta, s.group, level)));
      let getter = (s) => vals(m, s.group, level, year);
      if (ctx.allYears) {
        const avgs = series.map((s) => avgVals(m, meta, s.group, level));
        year = avgs[0].label;
        getter = (s) => avgs[series.indexOf(s)].vals;
      }
      if (!year) return { html: `<h2>${title}</h2><div class="card-note">No year has data for all picked groups.</div>` };
      const cols = series.map(getter);
      const rows = Object.keys(level === "state" ? S.geo.state : S.geo.county).map((f) => ({
        f, name: P.placeName(level, f), v: cols.map((c) => c[f]),
      })).filter((r) => r.v.some((v) => v != null));
      rows.sort((a, b) => (b.v[0] ?? -Infinity) - (a.v[0] ?? -Infinity));
      const shown = level === "county" && rows.length > 40 ? rows.slice(0, 20).concat([{ gap: true }], rows.slice(-20)) : rows;
      return {
        html: `<h2>${title}</h2><p class="muted">${P.LEVEL_PLURAL[level] === "states" ? "States" : "Counties"}, ${esc(year)}, ${esc(unitLabel(m, series[0].group))}. Sorted by ${esc(series[0].label)}.</p>
          ${legend(series)}<div class="fig" id="fig"></div>`,
        after: (box) => dotPlot(box.querySelector("#fig"), shown, series, m),
      };
    }

    // trend (or bars, when there's one year) for each picked place
    const panels = specific.map((p) => {
      let level = p.level;
      let fips = p.fips;
      if (level === "county" && !hasLevel(meta, "county")) { level = "state"; fips = p.fips.slice(0, 2); ctx.notes.push(`${m.short} isn't available by county, so ${p.label} shows its state.`); }
      if (!hasLevel(meta, level)) return null;
      return { p, level, fips, name: P.placeName(level, fips) };
    }).filter(Boolean);
    if (!panels.length) return { html: `<h2>${title}</h2><div class="card-note">${esc(m.short)} isn't available for those places.</div>` };
    // the whole U.S. can ride along as one more line (states combined)
    const usPick = ctx.places.find((p) => p.level === "us");
    const usCache = new Map();
    if (usPick && hasLevel(meta, "state")) {
      panels.push({ p: usPick, level: "us", fips: "us", name: "United States" });
      series.forEach((s) => usCache.set(s.group || null, placeSeries(m, meta, s.group, usPick)));
    }
    const cell = (s, pn, y) => (pn.level === "us" ? usCache.get(s.group || null)?.[y] : vals(m, s.group, pn.level, y)[pn.fips]);
    const allYears = [...new Set(series.flatMap((s) => panels.flatMap((pn) => (pn.level === "us" ? metaYears(meta, s.group, "state") : metaYears(meta, s.group, pn.level)))))].sort();
    const yrs = ctx.years.length ? allYears.filter((y) => ctx.years.includes(y)) : allYears;
    // with several places and no groups, color by place on one chart; with groups, one panel per place
    let lineSets;
    if (panels.length > 1 && !series[0].group) {
      lineSets = [{ title: "", lines: panels.map((pn, i) => ({ label: pn.name, color: i + 1, pts: yrs.map((y) => [y, cell({ group: null }, pn, y)]) })) }];
      series = panels.map((pn, i) => ({ label: pn.name, color: i + 1 }));
    } else {
      lineSets = panels.map((pn) => ({ title: panels.length > 1 ? pn.name : "", lines: series.map((s) => ({ label: s.label, color: s.color, pts: yrs.map((y) => [y, cell(s, pn, y)]) })) }));
    }
    const latest = summarizeLatest(lineSets, m);
    const single = yrs.length <= 1;
    return {
      html: `<h2>${title}${panels.length === 1 ? " · " + esc(panels[0].name) : ""}</h2>
        <p class="muted">${esc(unitLabel(m, series[0].group))}${single ? ", " + esc(yrs[0] || "") : ", by year"}.</p>
        ${latest}${legend(series)}
        <div class="multiples ${lineSets.length > 1 ? "n" + Math.min(lineSets.length, 3) : ""}">${lineSets.map((ls, i) => `<div>${ls.title ? `<h3>${esc(ls.title)}</h3>` : ""}<div class="fig" id="fig${i}"></div></div>`).join("")}</div>`,
      after: (box) => {
        const all = lineSets.flatMap((ls) => ls.lines.flatMap((l) => l.pts.map((p) => p[1]))).filter((v) => v != null);
        const ymax = Math.max(...all, 0);
        lineSets.forEach((ls, i) => (single ? barChart : lineChart)(box.querySelector("#fig" + i), ls.lines, m, ymax));
      },
    };
  }

  // every group of a topic for each picked place, e.g. what a state's economy is made of
  function breakdown(ctx, m, meta) {
    const [dim, d] = Object.entries(meta.groups)[0];
    const places = ctx.places.filter((p) => p.level !== "us");
    if (!places.length) {
      return { html: `<h2>${esc(m.name)}</h2><div class="card-note">Add a <b>place</b> card (like Texas) to see its ${esc(d.label.toLowerCase())} mix,
        or ${/^[aeiou]/i.test(d.label) ? "an" : "a"} <b>${esc(d.label.toLowerCase())}</b> card (like ${esc(Object.values(d.values)[0].label)}) to rank every state by it.</div>` };
    }
    const panels = places.slice(0, 6).map((p) => {
      let level = p.level, fips = p.fips;
      if (level === "county" && !hasLevel(meta, "county")) { level = "state"; fips = fips.slice(0, 2); }
      const yrs = [...new Set(Object.values(d.values).flatMap((v) => v.levels?.[level] || []))].sort();
      const year = ctx.years.find((y) => yrs.includes(y)) || yrs[yrs.length - 1];
      const rows = Object.entries(d.values).map(([g, v]) => ({ label: v.label, color: 1,
        pts: [[year, ctx.allYears ? avgVals(m, meta, { dim, g }, level).vals[fips] : vals(m, { dim, g }, level, year)[fips]]] }))
        .filter((r) => r.pts[0][1] != null).sort((a, b) => b.pts[0][1] - a.pts[0][1]);
      return { name: P.placeName(level, fips), year: ctx.allYears ? `average of ${yrs[0]}–${yrs[yrs.length - 1]}` : year, rows };
    });
    const sentence = (pn) => pn.rows.length >= 3
      ? `In ${esc(pn.name)}, the biggest is <b>${esc(pn.rows[0].label)}</b> (${fmt(pn.rows[0].pts[0][1], m.format)}), then ${esc(pn.rows[1].label)} (${fmt(pn.rows[1].pts[0][1], m.format)}) and ${esc(pn.rows[2].label)} (${fmt(pn.rows[2].pts[0][1], m.format)}).`
      : `Not enough published detail for ${esc(pn.name)}.`;
    return {
      html: `<h2>${esc(m.name)}</h2><p class="muted">${esc(m.unit)}, ${esc(panels[0].year || "")}. Add ${/^[aeiou]/i.test(d.label) ? "an" : "a"} ${esc(d.label.toLowerCase())} card to compare one across places.</p>
        ${panels.map((pn) => `<p class="summary">${sentence(pn)}</p>`).join("")}
        <div class="multiples ${panels.length > 1 ? "n" + Math.min(panels.length, 3) : ""}">${panels.map((pn, i) => `<div>${panels.length > 1 ? `<h3>${esc(pn.name)}</h3>` : ""}<div class="fig" id="bd${i}"></div></div>`).join("")}</div>`,
      after: (box) => panels.forEach((pn, i) => barChart(box.querySelector("#bd" + i), pn.rows, m)),
    };
  }

  function summarizeLatest(lineSets, m) {
    const rows = [];
    for (const ls of lineSets) {
      for (const l of ls.lines) {
        const pts = l.pts.filter((p) => p[1] != null);
        if (!pts.length) continue;
        const [y, v] = pts[pts.length - 1];
        const first = pts[0];
        const chg = pts.length > 1 && first[1] ? (v - first[1]) / first[1] * 100 : null;
        rows.push(`<div class="stat"><div class="k"><i class="sw c${l.color}"></i>${esc(l.label)}${ls.title ? " · " + esc(ls.title) : ""}</div>
          <div class="v">${fmt(v, m.format)}</div>${m.format === "rate" && P.oneIn(v) ? `<div class="s plain">${P.oneIn(v)}${m.unit && /100k/.test(m.unit) ? "" : ""} a year</div>` : ""}
          <div class="s">${esc(y)}${chg != null ? ` · ${chg >= 0 ? "up" : "down"} ${Math.abs(chg).toFixed(0)}% since ${esc(first[0])}` : ""}</div></div>`);
      }
    }
    return rows.length ? `<div class="headline">${rows.slice(0, 8).join("")}</div>` : "";
  }

  // --- two or more topics over time: each line indexed to 100 in the first shared year
  const SUM_IDS = /^(gdp|population|disaster_declarations)$/;
  function placeSeries(m, meta, group, place) {
    // {year: value} for a place; "us" = all states combined (summed or population-weighted)
    const g = group && supportsGroup(meta, group) ? group : null;
    if (!place || place.level === "us") {
      const out = {};
      for (const y of metaYears(meta, g, "state")) {
        const v = vals(m, g, "state", y);
        let num = 0, den = 0;
        for (const [f, x] of Object.entries(v)) {
          const w = SUM_IDS.test(m.id) ? 1 : S.geo.state[f]?.pop || 0;
          if (!w) continue;
          num += x * w; den += SUM_IDS.test(m.id) ? 0 : w;
        }
        const n = Object.keys(v).length;
        if (n >= 40) out[y] = SUM_IDS.test(m.id) ? num : num / den;   // need most states for a fair national figure
      }
      return out;
    }
    let level = place.level, fips = place.fips;
    if (level === "county" && !hasLevel(meta, "county")) { level = "state"; fips = fips.slice(0, 2); }
    const out = {};
    for (const y of metaYears(meta, g, level)) { const v = vals(m, g, level, y)[fips]; if (v != null) out[y] = v; }
    return out;
  }

  function trendCompare(ctx) {
    const { metrics, metas } = ctx;
    const places = ctx.places.length ? ctx.places.slice(0, 4) : [{ level: "us", label: "United States" }];
    // one line per topic (or topic × group when the topic has the picked groups)
    const lineDefs = [];
    metrics.forEach((m, i) => {
      const gs = ctx.groups.filter((g) => supportsGroup(metas[i], g));
      (gs.length ? gs : [null]).forEach((g) => lineDefs.push({ m, meta: metas[i], g, label: (m.short || m.name) + (g ? ` (${g.label})` : "") }));
    });
    lineDefs.forEach((d, i) => (d.color = (i % 8) + 1));
    const single = lineDefs.filter((d) => [...new Set([...Object.values(d.meta.levels || {}).flat()])].length < 2 && !groupOnly(d.meta));
    if (single.length) ctx.notes.push(`${single.map((d) => d.label).join(", ")} ${single.length > 1 ? "have" : "has"} only one year of data, so ${single.length > 1 ? "they aren't" : "it isn't"} drawn as a line and ${single.length > 1 ? "are" : "is"} shown as a snapshot below.`);
    const usable = lineDefs.filter((d) => !single.includes(d));
    if (usable.length < 2) return null;
    const lo = ctx.years.length ? ctx.years[0] : null, hi = ctx.years.length > 1 ? ctx.years[ctx.years.length - 1] : null;
    const panels = places.map((p) => {
      const name = p.level === "us" ? "United States" : P.placeName(p.level, p.fips);
      const raw = usable.map((d) => {
        let sr = placeSeries(d.m, d.meta, d.g, p);
        if (lo) sr = Object.fromEntries(Object.entries(sr).filter(([y]) => y >= lo && (!hi || y <= hi)));
        return { ...d, sr };
      }).filter((d) => Object.keys(d.sr).length >= 2);
      const common = raw.length ? Object.keys(raw[0].sr).filter((y) => raw.every((d) => d.sr[y] != null)).sort() : [];
      const base = common[0], last = common[common.length - 1];
      const years = [...new Set(raw.flatMap((d) => Object.keys(d.sr)))].sort();
      const lines = raw.map((d) => ({
        label: d.label, color: d.color, m: d.m,
        pts: years.map((y) => [y, base && d.sr[y] != null && d.sr[base] ? (d.sr[y] / d.sr[base]) * 100 : null, d.sr[y]]),
        actual: years.map((y) => [y, d.sr[y] ?? null]),
      }));
      const changes = base && last && base !== last ? raw.map((d) => ({ label: d.label, color: d.color, pct: (d.sr[last] / d.sr[base] - 1) * 100 })) : [];
      let r = NaN;
      if (raw.length >= 2 && common.length >= 4) r = Stats.pearson(common.map((y) => raw[0].sr[y]), common.map((y) => raw[1].sr[y]));
      return { name, lines, base, last, changes, r, n: common.length };
    }).filter((pn) => pn.lines.length >= 2);
    if (!panels.length) {
      return null;
    }
    const verb = (pct) => (Math.abs(pct) < 1 ? "barely changed" : `${pct > 0 ? "rose" : "fell"} ${Math.abs(pct).toFixed(0)}%`);
    const sentence = (pn) => {
      if (!pn.changes.length) return `<p class="summary">${esc(pn.name)}: the topics don't share a span of years.</p>`;
      const parts = pn.changes.map((c) => `<i class="sw c${c.color}"></i><b>${esc(c.label)}</b> ${verb(c.pct)}`);
      const [a, b] = pn.changes;
      const same = a && b && Math.sign(a.pct) === Math.sign(b.pct) && Math.abs(a.pct) >= 1 && Math.abs(b.pct) >= 1;
      const opposite = a && b && Math.sign(a.pct) !== Math.sign(b.pct) && Math.abs(a.pct) >= 1 && Math.abs(b.pct) >= 1;
      return `<p class="summary">${places.length > 1 || ctx.places.length ? `In ${esc(pn.name)}, from` : `Across the U.S., from`} ${esc(pn.base)} to ${esc(pn.last)}: ${parts.join(", ")}.
        ${same ? " They moved in the same direction." : opposite ? " They moved in opposite directions." : ""}
        ${isFinite(pn.r) ? `<span class="detail small muted"> Year-by-year correlation r = ${pn.r.toFixed(2)} over ${pn.n} years. Things that change over time often move together by coincidence, so treat this as a description, not a cause.</span>` : ""}</p>`;
    };
    return {
      html: `<h2>${usable.map((d) => esc(d.label)).join(" vs ")}${places.length === 1 ? " · " + esc(panels[0].name) : ""}</h2>
        <p class="muted">Each line starts at 100 in the first year they all have data, so you can see how much each rose or fell, whatever its units. Hover for actual values.</p>
        ${panels.map(sentence).join("")}
        ${legend(usable.map((d) => ({ label: d.label, color: d.color })))}
        <div class="row"><button class="chip" data-actual aria-pressed="false">Show actual values</button></div>
        <div class="tv-index multiples ${panels.length > 1 ? "n" + Math.min(panels.length, 2) : ""}">${panels.map((pn, i) => `<div>${panels.length > 1 ? `<h3>${esc(pn.name)}</h3>` : ""}<div class="fig" id="ti${i}"></div></div>`).join("")}</div>
        <div class="tv-actual" hidden>${panels.map((pn, i) => `<div>${panels.length > 1 ? `<h3>${esc(pn.name)}</h3>` : ""}<div class="multiples n2">${pn.lines.map((l, j) => `<div><h3><i class="sw c${l.color}"></i>${esc(l.label)} <span class="muted small">(${esc(l.m.unit || "")})</span></h3><div class="fig" id="ta${i}_${j}"></div></div>`).join("")}</div></div>`).join("")}</div>
        ${single.length ? snapshot(ctx, single).html : ""}`,
      after: (box) => {
        const iv = panels.flatMap((pn) => pn.lines.flatMap((l) => l.pts.map((p) => p[1]))).filter((v) => v != null);
        const range = [Math.min(...iv, 100), Math.max(...iv, 100)];
        panels.forEach((pn, i) => lineChart(box.querySelector("#ti" + i), pn.lines, { format: "index" }, null, { fit: true, ref: 100, base: pn.base, range }));
        let drawn = false;
        box.addEventListener("draw-actual", () => {
          if (drawn) return; drawn = true;
          panels.forEach((pn, i) => pn.lines.forEach((l, j) => lineChart(box.querySelector(`#ta${i}_${j}`), [{ label: l.label, color: l.color, pts: l.actual }], l.m, null, { fit: true, small: true })));
        });
      },
    };
  }

  // --- topics with one year of data (or no shared years): latest value per place, as simple bars. No scatter plots.
  function snapshot(ctx, only) {
    const defs = only || ctx.metrics.flatMap((m, i) => {
      const gs = ctx.groups.filter((g) => supportsGroup(ctx.metas[i], g));
      return (gs.length ? gs : [null]).map((g) => ({ m, meta: ctx.metas[i], g, label: (m.short || m.name) + (g ? ` (${g.label})` : "") }));
    });
    const places = ctx.places.length ? ctx.places.slice(0, 6) : [{ level: "us", label: "United States" }];
    const blocks = defs.map((d, di) => {
      const rows = places.map((p) => {
        const sr = placeSeries(d.m, d.meta, d.g, p);
        const ys = Object.keys(sr).sort(), y = ys[ys.length - 1];
        return y ? { name: p.level === "us" ? "United States" : P.placeName(p.level, p.fips), v: sr[y], y } : null;
      }).filter(Boolean);
      const max = Math.max(...rows.map((r) => Math.abs(r.v)), 1e-9);
      return `<div class="snap"><h3><i class="sw c${(di % 8) + 1}"></i>${esc(d.label)} <span class="muted small">${esc(d.m.unit || "")}</span></h3>${rows.length
        ? `<div class="bars">${rows.map((r) => `<div class="bar-row"><span>${esc(r.name)} <span class="muted small">${esc(r.y)}</span></span><span class="track"><span class="bar" style="width:${(Math.abs(r.v) / max * 100).toFixed(1)}%;--c:var(--c${(di % 8) + 1})"></span></span><span class="bv">${fmt(r.v, d.m.format)}</span></div>`).join("")}</div>`
        : `<p class="muted small">No data for ${ctx.places.length ? "the picked places" : "the whole U.S."}${ctx.places.length ? "" : ". Add a place card, like Texas."}</p>`}</div>`;
    });
    return { html: `${only ? "<hr>" : `<h2>${defs.map((d) => esc(d.label)).join(" vs ")}</h2>`}
      <p class="muted">${only ? "These have a single year of data, so they can't be drawn as a trend. Latest value:" : "These topics don't have several years of data in common, so there are no trend lines to overlay. Here is the latest value for each:"}</p>${blocks.join("")}` };
  }

  // --- two or more topics: places as points
  function manyTopics(ctx) {
    const { metrics, metas } = ctx;
    const [X, Y, Z] = metrics, [xm, ym, zm] = metas;
    // level: counties when every topic has them, else states
    // counties when every topic has them and enough of them overlap; otherwise states
    const overlap = (lvl) => {
      const sets = metrics.map((m, i) => {
        const g = ctx.groups.find((x) => supportsGroup(metas[i], x)) || null;
        const ys = metaYears(metas[i], g, lvl);
        return new Set(Object.keys(vals(m, g, lvl, ys[ys.length - 1]) || {}));
      });
      return [...sets[0]].filter((f) => sets.every((st) => st.has(f))).length;
    };
    const countyOK = metas.every((m) => hasLevel(m, "county")) && overlap("county") >= 30;
    const level = countyOK ? "county" : metas.every((m) => hasLevel(m, "state")) ? "state" : null;
    if (!countyOK && metas.every((m) => hasLevel(m, "county")) && level === "state") ctx.notes.push("Compared by state: not enough counties have all of these values yet.");
    if (!level) return { html: `<div class="card-note">These topics don't share a geography (state or county), so they can't be lined up.</div>` };
    // series: groups supported by at least one topic; scatter keeps at most 3 colors (beyond that, use small multiples)
    let series = ctx.groups.length ? ctx.groups.map((g, i) => ({ group: g, label: g.label, color: GROUP_COLOR[g.g] || (i % 8) + 1 })) : [{ group: null, label: "All people", color: 1 }];
    for (const g of ctx.groups) {
      const missing = metas.filter((m) => !supportsGroup(m, g));
      if (missing.length) ctx.notes.push(`${missing.map((m) => m.short || m.name).join(", ")} has no ${g.label} breakdown, so it uses the total for everyone.`);
    }
    const states = ctx.places.filter((p) => p.level === "state").map((p) => p.fips);
    const counties = ctx.places.filter((p) => p.level === "county").map((p) => p.fips);
    const inScope = (f) => {
      if (level === "county") return !states.length || states.includes(f.slice(0, 2)) || counties.includes(f);
      return states.length < 3 || states.includes(f);
    };
    const highlight = new Set(level === "state" ? states : counties);
    const yearOf = (m, other, s) => {
      const ys = metaYears(m, s.group && supportsGroup(m, s.group) ? s.group : null, level);
      const want = ctx.years.find((y) => ys.includes(y));
      if (want) return want;
      const os = metaYears(other, null, level);
      const shared = ys.filter((y) => os.includes(y));
      if (shared.length) return shared[shared.length - 1];
      const t = +os[os.length - 1];
      return ys.reduce((b, y) => (Math.abs(+y - t) <= Math.abs(+b - t) ? y : b), ys[ys.length - 1]);
    };
    const points = (s, facetState) => {
      const yx = yearOf(xm, ym, s), yy = yearOf(ym, xm, s), yz = Z ? yearOf(zm, xm, s) : null;
      const gx = s.group && supportsGroup(xm, s.group) ? s.group : null, gy = s.group && supportsGroup(ym, s.group) ? s.group : null;
      const gz = Z && s.group && supportsGroup(zm, s.group) ? s.group : null;
      let vx = vals(X, gx, level, yx), vy = vals(Y, gy, level, yy), vz = Z ? vals(Z, gz, level, yz) : null;
      let ylab = [yx, yy, yz];
      if (ctx.allYears) {
        // average every topic over the years they all have, so the periods match
        const lists = [metaYears(xm, gx, level), metaYears(ym, gy, level)].concat(Z ? [metaYears(zm, gz, level)] : []);
        const shared = lists.reduce((a, b) => a.filter((y) => b.includes(y)));
        const ax = avgVals(X, xm, gx, level, shared), ay = avgVals(Y, ym, gy, level, shared), az = Z ? avgVals(Z, zm, gz, level, shared) : null;
        vx = ax.vals; vy = ay.vals; vz = az ? az.vals : null;
        ylab = [ax.label, ay.label, az ? az.label : null];
      }
      const out = [];
      for (const f in vx) {
        if (!(f in vy) || !inScope(f) || (vz && !(f in vz))) continue;
        if (facetState && f.slice(0, 2) !== facetState) continue;
        out.push({ f, x: vx[f], y: vy[f], z: vz ? vz[f] : null, name: P.placeName(level, f), hl: highlight.has(f) });
      }
      return { pts: out, years: ylab };
    };
    // facets: by state (county level, 2+ states), else by group when there are too many groups for one chart
    let facets;
    if (level === "county" && states.length >= 2) facets = states.slice(0, 6).map((sf) => ({ title: S.geo.state[sf]?.name, series: series.map((s) => ({ ...s, ...points(s, sf) })) }));
    else if (series.length > MAX_SCATTER_SERIES || (Z && series.length > 1)) facets = series.map((s) => ({ title: s.label, series: [{ ...s, ...points(s) }] }));
    else facets = [{ title: "", series: series.map((s) => ({ ...s, ...points(s) })) }];

    const all = facets.flatMap((f) => f.series);
    const n = all.reduce((a, s) => a + s.pts.length, 0);
    if (n < 3) return { html: `<div class="card-note">Fewer than 3 ${P.LEVEL_PLURAL[level]} have all of these values${states.length ? " in the picked places" : ""}.</div>` };
    const yrs = all[0].years;
    const stats = facets.flatMap((fc) => fc.series.filter((s) => s.pts.length >= 3).map((s) => {
      const r = Stats.pearson(s.pts.map((p) => p.x), s.pts.map((p) => p.y));
      const label = [fc.title, series.length > 1 && fc.title !== s.label ? s.label : ""].filter(Boolean).join(" · ") || s.label;
      return { s, r, n: s.pts.length, label };
    }));
    const lead = stats[0];
    const scopeTxt = level === "county" && states.length ? " in " + states.map((f) => S.geo.state[f]?.name).join(", ") : "";
    const sentence = (st) => P.plainLink(st.r, esc(lc(named(X, xm, st.s.group))), esc(lc(named(Y, ym, st.s.group))));
    const numbers = (st) => `<span class="detail small muted"> (correlation r = ${st.r.toFixed(2)}, ${st.n.toLocaleString()} ${P.LEVEL_PLURAL[level]}; ${Stats.strength(st.r).replace(/^a /, "")})</span>`;
    const summary = stats.length === 1
      ? `<p class="summary">${scopeTxt ? `In ${esc(scopeTxt.slice(4))}: ` : ""}${sentence(lead)}${numbers(lead)}</p>`
      : `<ul class="summary">${stats.map((st) => `<li>${series.length > 1 ? `<i class="sw c${st.s.color}"></i>` : ""}<b>${esc(st.label)}:</b> ${sentence(st)}${numbers(st)}</li>`).join("")}</ul>`;
    const zNote = Z ? `<p class="small muted">Color shows ${esc(Z.name)} (${esc(yrs[2])}): lighter is lower, darker is higher.</p>` : "";
    const matrix = metrics.length >= 3 ? corrMatrix(ctx, level, inScope, series[0]) : "";
    return {
      html: `<h2>${metrics.map((m, i) => esc(named(m, metas[i], series.length === 1 ? series[0].group : null))).join(" × ")}</h2>
        <p class="muted">Each dot is a ${level}${scopeTxt}. ${esc(named(X, xm, series.length === 1 ? series[0].group : null))}: ${esc(yrs[0])}. ${esc(named(Y, ym, series.length === 1 ? series[0].group : null))}: ${esc(yrs[1])}.${highlight.size ? " Picked places are outlined." : ""}</p>
        ${summary}${facets.length === 1 && series.length > 1 ? legend(series) : ""}${zNote}
        <div class="multiples ${facets.length > 1 ? "n" + Math.min(facets.length, 3) : ""}">${facets.map((f, i) => `<div>${f.title ? `<h3>${esc(f.title)}</h3>` : ""}<div class="fig" id="sc${i}"></div></div>`).join("")}</div>
        ${matrix}
        <p class="small muted">This shows how measures move together across places, not what causes what.</p>
        ${P.detailsToggle()}`,
      after: (box) => facets.forEach((f, i) => {
        const g = f.series.length === 1 ? f.series[0].group : null;
        scatter(box.querySelector("#sc" + i), f.series, { X: { ...X, short: named(X, xm, g) }, Y: { ...Y, short: named(Y, ym, g) }, Z, small: facets.length > 1 });
      }),
    };
  }
  const PROPER = /^(Republican|Democratic|Evangelical|Catholic|Jewish|Muslim|Mainline|Black|Orthodox|Latter-day|Native|Hispanic|American|Asian|White|Zillow|Census)\b/;
  const lc = (m) => { const t = typeof m === "string" ? m : m.short || m.name; return /^[A-Z][A-Z]/.test(t) || PROPER.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1); };
  // what a topic means once a group is applied to it
  function named(m, meta, group) {
    if (!group || !supportsGroup(meta, group)) return m.short || m.name;
    if (group.dim === "industry") return `${group.label} share of the economy`;
    if (group.dim === "religion") return `${group.label} share of residents`;
    return `${m.short || m.name} (${group.label})`;
  }

  function corrMatrix(ctx, level, inScope, s) {
    const { metrics, metas } = ctx;
    const series = metrics.map((m, i) => {
      const meta = metas[i];
      const g = s.group && supportsGroup(meta, s.group) ? s.group : null;
      if (ctx.allYears) return avgVals(m, meta, g, level).vals;
      const ys = metaYears(meta, g, level);
      const y = ctx.years.find((x) => ys.includes(x)) || ys[ys.length - 1];
      return vals(m, g, level, y);
    });
    const cell = (i, j) => {
      if (i === j) return `<td class="diag">—</td>`;
      const a = [], b = [];
      for (const f in series[i]) if (f in series[j] && inScope(f)) { a.push(series[i][f]); b.push(series[j][f]); }
      const r = a.length >= 3 ? Stats.pearson(a, b) : NaN;
      if (!isFinite(r)) return `<td>–</td>`;
      const pct = Math.round(Math.abs(r) * 100);
      const col = r >= 0 ? "var(--pos)" : "var(--neg)";
      const a_ = Math.abs(r);
      const word = a_ < 0.1 ? "No clear link" : `${a_ < 0.3 ? "Slightly" : a_ < 0.5 ? "Somewhat" : "Strongly"} ${r > 0 ? "rise together" : "opposite"}`;
      return `<td style="background:color-mix(in oklab, ${col} ${pct}%, var(--neutral))" title="${a.length} ${P.LEVEL_PLURAL[level]}">${word}<span class="detail"><br><b>r = ${r.toFixed(2)}</b></span></td>`;
    };
    return `<h3>How each pair relates across ${P.LEVEL_PLURAL[level]}</h3>
      <div class="table-scroll matrix"><table><thead><tr><th></th>${metrics.map((m) => `<th>${esc(m.short || m.name)}</th>`).join("")}</tr></thead>
      <tbody>${metrics.map((m, i) => `<tr><th>${esc(m.short || m.name)}</th>${metrics.map((_, j) => cell(i, j)).join("")}</tr>`).join("")}</tbody></table></div>
      <p class="small muted">Blue: the two go up together. Orange: when one goes up, the other goes down. Gray: little link.</p>`;
  }

  // ---------- charts ----------
  function legend(series) {
    if (series.length < 2) return "";
    return `<div class="legend">${series.map((s) => `<span><i class="sw c${s.color}"></i>${esc(s.label)}</span>`).join("")}</div>`;
  }
  function niceTicks(lo, hi, n = 5) {
    const span = hi - lo || 1, mag = Math.pow(10, Math.floor(Math.log10(span / n)));
    const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => span / s <= n) || 10 * mag;
    const out = []; const top = Math.ceil(hi / step - 1e-9) * step;   // always reach past the highest value
    for (let v = Math.ceil(lo / step) * step; v <= top + step * 1e-9; v += step) out.push(+v.toPrecision(12));
    return out;
  }
  function size(el, h) { const W = Math.max(280, el.clientWidth || 600); return { W, H: h || Math.round(Math.min(420, Math.max(260, W * 0.5))) }; }

  function lineChart(el, lines, m, ymaxShared, o = {}) {
    const { W, H } = size(el, o.small ? 220 : undefined);
    const mg = { l: 56, r: o.small ? 20 : 110, t: 12, b: 30 };
    const isIdx = m.format === "index";
    const yf = (v, compact) => (isIdx ? `${v >= 100 ? "+" : ""}${(v - 100).toFixed(0)}%` : fmt(v, m.format, compact));
    const xs = [...new Set(lines.flatMap((l) => l.pts.map((p) => p[0])))].sort();
    if (!xs.length) { el.innerHTML = `<p class="muted small">No data.</p>`; return; }
    el._exp = lines.flatMap((l) => l.pts.filter((p) => (p[2] ?? p[1]) != null).map((p) => [l.label, p[0], isIdx ? p[2] : p[1], isIdx ? Math.round(p[1] * 100) / 100 : ""]));
    const allv = lines.flatMap((l) => l.pts.map((p) => p[1])).filter((v) => v != null);
    const ymax = o.range ? o.range[1] : ymaxShared || Math.max(...allv, o.ref ?? -Infinity);
    let ymin = 0;
    if (o.fit) { const mn = o.range ? o.range[0] : Math.min(...allv, o.ref ?? Infinity); const span = (ymax - mn) || Math.abs(ymax) || 1; ymin = mn - span * 0.08; if (!isIdx && mn >= 0 && ymin < 0) ymin = 0; }
    const yt = niceTicks(ymin, ymax + (ymax - ymin) * 0.05);
    const y0 = Math.min(yt[0], ymin), y1 = yt[yt.length - 1] || 1;
    const sx = (x) => mg.l + (xs.length === 1 ? 0.5 : xs.indexOf(x) / (xs.length - 1)) * (W - mg.l - mg.r);
    const sy = (v) => H - mg.b - ((v - y0) / (y1 - y0)) * (H - mg.t - mg.b);
    const every = Math.ceil(xs.length / Math.max(2, Math.floor((W - mg.l - mg.r) / 56)));
    const ends = lines.map((l) => { const p = l.pts.filter((q) => q[1] != null).pop(); return p ? { l, y: sy(p[1]) } : null; }).filter(Boolean).sort((a, b) => a.y - b.y);
    for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14;
    el.innerHTML = `<svg class="chart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Line chart">
      <g class="grid">${yt.map((v) => `<line x1="${mg.l}" x2="${W - mg.r}" y1="${sy(v)}" y2="${sy(v)}"/>`).join("")}</g>
      ${yt.filter((v) => v >= y0).map((v) => `<text x="${mg.l - 8}" y="${sy(v) + 4}" text-anchor="end">${yf(v, true)}</text>`).join("")}
      ${o.ref != null ? `<line class="refline" x1="${mg.l}" x2="${W - mg.r}" y1="${sy(o.ref)}" y2="${sy(o.ref)}"/>` : ""}
      ${xs.map((x, i) => ((i % every === 0 && (i === xs.length - 1 || sx(xs[xs.length - 1]) - sx(x) > 44)) || i === xs.length - 1) ? `<text x="${sx(x)}" y="${H - 8}" text-anchor="middle">${esc(x)}</text>` : "").join("")}
      ${lines.map((l) => { const segs = []; let cur = []; l.pts.forEach((p) => { if (p[1] == null) { if (cur.length) segs.push(cur); cur = []; } else cur.push(p); }); if (cur.length) segs.push(cur);
        return segs.map((sg) => `<path class="ln c${l.color}" d="${sg.map((p, i) => `${i ? "L" : "M"}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join("")}"/>`).join("")
          + l.pts.filter((p) => p[1] != null).map((p) => `<circle class="pt c${l.color}" cx="${sx(p[0]).toFixed(1)}" cy="${sy(p[1]).toFixed(1)}" r="4"/>`).join(""); }).join("")}
      ${o.small ? "" : ends.map((e) => `<text class="endlbl" x="${W - mg.r + 8}" y="${e.y + 4}">${esc(e.l.label.length > 16 ? e.l.label.slice(0, 15) + "…" : e.l.label)}</text>`).join("")}
      <line class="cross" x1="0" x2="0" y1="${mg.t}" y2="${H - mg.b}" visibility="hidden"/>
      <rect class="hit" x="${mg.l}" y="${mg.t}" width="${W - mg.l - mg.r}" height="${H - mg.t - mg.b}"/>
    </svg>`;
    const svg = el.querySelector("svg"), cross = svg.querySelector(".cross");
    svg.querySelector(".hit").addEventListener("mousemove", (e) => {
      const r = svg.getBoundingClientRect();
      const px = (e.clientX - r.left) * (W / r.width);
      const x = xs.reduce((b, v) => (Math.abs(sx(v) - px) < Math.abs(sx(b) - px) ? v : b), xs[0]);
      cross.setAttribute("x1", sx(x)); cross.setAttribute("x2", sx(x)); cross.setAttribute("visibility", "visible");
      P.showTip(e, `<b>${esc(x)}</b>${lines.map((l) => { const p = l.pts.find((q) => q[0] === x);
        const val = isIdx ? (p?.[2] != null ? `${fmt(p[2], l.m.format)}${p[1] != null ? ` (${yf(p[1])} vs ${esc(o.base)})` : ""}` : "–") : fmt(p?.[1], m.format);
        return `<div class="r"><span><i class="sw c${l.color}"></i>${esc(l.label)}</span><span>${val}</span></div>`; }).join("")}`);
    });
    svg.querySelector(".hit").addEventListener("mouseleave", () => { cross.setAttribute("visibility", "hidden"); P.hideTip(); });
  }

  function barChart(el, lines, m) {
    const rows = lines.map((l) => ({ label: l.label, color: l.color, v: l.pts.find((p) => p[1] != null)?.[1] })).filter((r) => r.v != null);
    const max = Math.max(...rows.map((r) => r.v), 0) || 1;
    el._exp = rows.map((r) => [r.label, "", r.v, ""]); el.classList.add("bars-wrap");
    el.innerHTML = `<div class="bars">${rows.map((r) => `<div class="bar-row"><span class="bl">${esc(r.label)}</span>
      <span class="track"><span class="bar c${r.color}" style="width:${(r.v / max * 100).toFixed(1)}%"></span></span><span class="bv">${fmt(r.v, m.format)}</span></div>`).join("")}</div>`;
  }

  function dotPlot(el, rows, series, m) {
    const W = Math.max(300, el.clientWidth || 600), rowH = 22, mg = { l: 150, r: 24, t: 24 };
    const H = mg.t + rows.length * rowH + 8;
    const all = rows.flatMap((r) => r.v || []).filter((v) => v != null);
    const xt = niceTicks(0, Math.max(...all) * 1.05);
    const x1 = xt[xt.length - 1] || 1;
    const sx = (v) => mg.l + v / x1 * (W - mg.l - mg.r);
    el._exp = rows.filter((r) => !r.gap).flatMap((r) => r.v.map((v, k) => (v == null ? null : [series[k].label, r.name, v, ""])).filter(Boolean));
    el.innerHTML = `<svg class="chart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Ranking">
      <g class="grid">${xt.map((v) => `<line x1="${sx(v)}" x2="${sx(v)}" y1="${mg.t - 6}" y2="${H - 4}"/>`).join("")}</g>
      ${xt.map((v) => `<text x="${sx(v)}" y="${mg.t - 10}" text-anchor="middle">${fmt(v, m.format, true)}</text>`).join("")}
      ${rows.map((r, i) => { const y = mg.t + i * rowH + rowH / 2;
        if (r.gap) return `<text x="${mg.l - 8}" y="${y + 4}" text-anchor="end">⋯</text>`;
        const vs = r.v.filter((v) => v != null);
        return `<g class="row" data-i="${i}"><rect class="hit" x="0" y="${y - rowH / 2}" width="${W}" height="${rowH}"/>
          <text x="${mg.l - 8}" y="${y + 4}" text-anchor="end">${esc(r.name.length > 22 ? r.name.slice(0, 21) + "…" : r.name)}</text>
          ${vs.length > 1 ? `<line class="span" x1="${sx(Math.min(...vs))}" x2="${sx(Math.max(...vs))}" y1="${y}" y2="${y}"/>` : ""}
          ${r.v.map((v, k) => v == null ? "" : `<circle class="pt c${series[k].color}" cx="${sx(v).toFixed(1)}" cy="${y}" r="5"/>`).join("")}</g>`; }).join("")}
    </svg>`;
    el.querySelector("svg").addEventListener("mousemove", (e) => {
      const g = e.target.closest(".row"); if (!g) return P.hideTip();
      const r = rows[+g.dataset.i];
      P.showTip(e, `<b>${esc(r.name)}</b>${series.map((s, k) => `<div class="r"><span><i class="sw c${s.color}"></i>${esc(s.label)}</span><span>${fmt(r.v[k], m.format)}</span></div>`).join("")}`);
    });
    el.querySelector("svg").addEventListener("mouseleave", P.hideTip);
  }

  function scatter(el, series, o) {
    const { W, H } = size(el, o.small ? 300 : undefined);
    const mg = { l: 62, r: 16, t: 12, b: 40 };
    const pts = series.flatMap((s) => s.pts.map((p) => ({ ...p, s })));
    if (!pts.length) { el.innerHTML = `<p class="muted small">No places with all values.</p>`; return; }
    // a few extreme places (e.g. a tiny oil county) would squash everything: spread such an axis out (log scale)
    const spread = (a) => { const s_ = a.slice().sort((p, q) => p - q), med = s_[Math.floor(s_.length / 2)]; return s_[0] > 0 && med > 0 && s_[s_.length - 1] / med > 30; };
    const lx = spread(pts.map((p) => p.x)), ly = spread(pts.map((p) => p.y));
    const tf = (log) => (v) => (log ? Math.log10(v) : v);
    const tx = tf(lx), ty = tf(ly);
    const ext = (a, log) => { const lo = Math.min(...a), hi = Math.max(...a), pad = (hi - lo || Math.abs(hi) || 1) * 0.05; return [!log && lo >= 0 && lo - pad < 0 ? 0 : lo - pad, hi + pad]; };
    const [x0, x1] = ext(pts.map((p) => tx(p.x)), lx), [y0, y1] = ext(pts.map((p) => ty(p.y)), ly);
    const sx = (v) => mg.l + (tx(v) - x0) / (x1 - x0) * (W - mg.l - mg.r);
    const sy = (v) => H - mg.b - (ty(v) - y0) / (y1 - y0) * (H - mg.t - mg.b);
    const logTicks = (lo, hi) => { const out = []; for (let e = Math.floor(lo); e <= Math.ceil(hi); e++) for (const m of [1, 2, 5]) { const v = m * 10 ** e; if (Math.log10(v) >= lo && Math.log10(v) <= hi) out.push(v); } return out.length > 8 ? out.filter((v) => /^1/.test(String(v))) : out; };
    const zs = pts.map((p) => p.z).filter((v) => v != null);
    const zlo = Math.min(...zs), zhi = Math.max(...zs);
    const zfill = (z) => `color-mix(in oklab, var(--seq-hi) ${Math.round(15 + 85 * (z - zlo) / ((zhi - zlo) || 1))}%, var(--seq-lo))`;
    const r = Math.max(3, Math.min(5, 600 / Math.sqrt(pts.length) / 5));
    const inside = (lo, hi) => (v) => v >= lo - 1e-9 && v <= hi + 1e-9;
    const xt = lx ? logTicks(x0, x1) : niceTicks(x0, x1, o.small ? 4 : 6).filter(inside(x0, x1));
    const yt = ly ? logTicks(y0, y1) : niceTicks(y0, y1, 5).filter(inside(y0, y1));
    const fits = series.filter((s) => s.pts.length >= 3).map((s) => ({ s, f: Stats.ols(s.pts.map((p) => tx(p.x)), s.pts.map((p) => ty(p.y))) }));
    const inv = (log) => (v) => (log ? 10 ** v : v);
    const ix = inv(lx), iy = inv(ly);
    el.innerHTML = `<svg class="chart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.Y.name)} versus ${esc(o.X.name)}">
      <defs><clipPath id="clip${el.id}"><rect x="${mg.l}" y="${mg.t}" width="${W - mg.l - mg.r}" height="${H - mg.t - mg.b}"/></clipPath></defs>
      <g class="grid">${yt.map((v) => `<line x1="${mg.l}" x2="${W - mg.r}" y1="${sy(v)}" y2="${sy(v)}"/>`).join("")}${xt.map((v) => `<line y1="${mg.t}" y2="${H - mg.b}" x1="${sx(v)}" x2="${sx(v)}"/>`).join("")}</g>
      ${yt.map((v) => `<text x="${mg.l - 6}" y="${sy(v) + 4}" text-anchor="end">${fmt(v, o.Y.format, true)}</text>`).join("")}
      ${xt.map((v) => `<text x="${sx(v)}" y="${H - mg.b + 16}" text-anchor="middle">${fmt(v, o.X.format, true)}</text>`).join("")}
      <text class="axis-title" x="${(mg.l + W - mg.r) / 2}" y="${H - 4}" text-anchor="middle">${esc(o.X.short || o.X.name)}${lx ? " (spread out)" : ""}</text>
      <text class="axis-title" transform="translate(12 ${(mg.t + H - mg.b) / 2}) rotate(-90)" text-anchor="middle">${esc(o.Y.short || o.Y.name)}${ly ? " (spread out)" : ""}</text>
      <g clip-path="url(#clip${el.id})">${fits.map(({ s, f }) => `<line class="trend tc${s.color}" x1="${sx(ix(x0))}" y1="${sy(iy(f.intercept + f.slope * x0))}" x2="${sx(ix(x1))}" y2="${sy(iy(f.intercept + f.slope * x1))}"/>`).join("")}</g>
      <g>${pts.map((p, i) => `<circle class="dot c${p.s.color}${p.hl ? " pk" : ""}" data-i="${i}" cx="${sx(p.x).toFixed(1)}" cy="${sy(p.y).toFixed(1)}" r="${p.hl ? r + 2 : r}"${p.z != null ? ` style="fill:${zfill(p.z)}"` : ""}/>`).join("")}</g>
    </svg>`;
    if (lx || ly) el.insertAdjacentHTML("beforeend", `<p class="small muted">A few places have extreme values, so the ${lx && ly ? "axes are" : (lx ? "bottom" : "side") + " axis is"} spread out: each step multiplies (×10) instead of adding. That's a log scale.</p>`);
    const svg = el.querySelector("svg");
    svg.addEventListener("mousemove", (e) => {
      const rect = svg.getBoundingClientRect();
      const mx = (e.clientX - rect.left) * (W / rect.width), my = (e.clientY - rect.top) * (H / rect.height);
      let best = null, bd = 144;
      pts.forEach((p) => { const d = (sx(p.x) - mx) ** 2 + (sy(p.y) - my) ** 2; if (d < bd) { bd = d; best = p; } });
      if (!best) return P.hideTip();
      P.showTip(e, `<b>${esc(best.name)}</b>${series.length > 1 ? `<div class="small"><i class="sw c${best.s.color}"></i>${esc(best.s.label)}</div>` : ""}
        <div class="r"><span>${esc(o.X.short)}</span><span>${fmt(best.x, o.X.format)}</span></div>
        <div class="r"><span>${esc(o.Y.short)}</span><span>${fmt(best.y, o.Y.format)}</span></div>
        ${o.Z ? `<div class="r"><span>${esc(o.Z.short)}</span><span>${fmt(best.z, o.Z.format)}</span></div>` : ""}`);
    });
    svg.addEventListener("mouseleave", P.hideTip);
  }

  function lastCommon(lists) {
    if (!lists.length) return null;
    const common = lists.reduce((a, b) => a.filter((y) => b.includes(y)));
    return common[common.length - 1] || null;
  }

  window.CardsView = { render };
})();

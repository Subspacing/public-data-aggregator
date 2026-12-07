/* Plain-English explanations for jargon. Any matching term on the page gets a dotted underline;
   hover, focus or tap shows what it means. Runs over whatever the views render. */
(function () {
  "use strict";
  const G = [
    [["per capita", "per-capita", "per 100k", "per 100,000", "per 100k residents", "per 100,000 residents"],
      "Per capita / per 100,000",
      "A count divided by the number of people, so big and small places can be compared fairly. \"500 per 100,000\" means 500 cases for every 100,000 people who live there."],
    [["in group", "of each group", "residents of each group", "per 100,000 residents of each group"],
      "Rate within a group",
      "The count for a group divided by how many people in that group live there. For example, arrests of women per 100,000 women. Comparing raw counts would mostly show which group is larger."],
    [["correlation", "correlation (r)", "r ="],
      "Correlation (r)",
      "A number from −1 to 1 for how closely two measures rise and fall together across places. 1: always together. −1: one rises as the other falls. 0: no pattern. It doesn't show that one causes the other."],
    [["rank correlation", "ρ"],
      "Rank correlation (ρ)",
      "Like correlation, but uses each place's rank (1st, 2nd, 3rd…) instead of its exact value, so a few extreme places can't dominate the result."],
    [["adjusted r", "adjusting for", "adjust for", "holding", "after adjusting"],
      "Adjusting for something",
      "Checking whether a link holds up once a third factor is taken into account. If crime and food deserts are both tied to poverty, adjusting for poverty shows how much of the link is left beyond it."],
    [["could be chance", "p ="],
      "Could be chance (p-value)",
      "How likely a pattern this strong would show up by luck alone. Small p (below 0.05) means luck is an unlikely explanation. Large p means the pattern could easily be random."],
    [["very unlikely to be chance"],
      "Very unlikely to be chance",
      "The pattern is strong enough, across enough places, that random luck almost certainly doesn't explain it. It still doesn't mean one thing causes the other."],
    [["weak", "moderate", "strong"],
      "How strong a relationship is",
      "A rough guide to correlation size: under 0.3 is weak, 0.3–0.5 moderate, above 0.5 strong. Even a strong relationship can come from a third factor."],
    [["gdp", "economic output", "gross domestic product"],
      "GDP (gross domestic product)",
      "The total value of everything businesses, government and workers in an area produce in a year. It measures how big an economy is, not how well off its residents are."],
    [["gdp per person", "per person"],
      "Per person",
      "A total divided by the number of residents, so large and small places can be compared."],
    [["personal income"],
      "Personal income",
      "All money residents receive in a year: wages, business profits, rent, interest and dividends, plus benefits like Social Security. Taxes aren't taken out."],
    [["current dollars", "not adjusted for inflation"],
      "Current dollars",
      "Amounts as they were at the time, not adjusted for inflation. A rise over time partly reflects prices going up."],
    [["share of the economy", "% of gdp"],
      "Share of the economy",
      "The part of an area's GDP that comes from one industry. For example, 5% from farming means farming produces 5 cents of every dollar of output."],
    [["unemployment rate", "unemployment", "labor force"],
      "Unemployment rate",
      "Of people who are working or actively looking for work (the labor force), the share who don't have a job. People who aren't looking, like retirees and students, aren't counted."],
    [["air quality index", "aqi"],
      "Air quality index (AQI)",
      "The EPA's 0–500 scale for daily air pollution. 0–50 is good, 51–100 moderate, 101–150 unhealthy for sensitive groups (children, older adults, people with asthma), and above that unhealthy for everyone."],
    [["age-adjusted"],
      "Age-adjusted",
      "Recalculated as if every place had the same age mix. Older places naturally have more heart disease, for example, and this removes that effect so places can be compared fairly."],
    [["earned income tax credit", "eitc"],
      "Earned Income Tax Credit (EITC)",
      "A federal tax credit for working people with low or moderate incomes. The share of tax returns claiming it is a rough sign of how many working families earn modest incomes."],
    [["adjusted gross income", "per tax return"],
      "Income per tax return",
      "Total income reported to the IRS (wages, business income, investments) minus a few adjustments, averaged over all returns filed. People who don't file aren't included."],
    [["risk score", "national risk index"],
      "FEMA risk score",
      "FEMA's 0–100 score ranking a county against all others for a natural hazard. It combines how often the hazard happens, what it would damage, and how well the community can recover."],
    [["social vulnerability"],
      "Social vulnerability",
      "How hard it would be for a community to prepare for and recover from a disaster, based on factors like poverty, age, disability, housing and access to a car."],
    [["adherents", "congregation", "congregations"],
      "Adherents of congregations",
      "People connected to a local church, synagogue, mosque or other congregation: members, their children and regular attendees, as reported by the religious groups themselves."],
    [["life expectancy"],
      "Life expectancy",
      "How many years a baby born today would live on average if today's death rates stayed the same throughout their life."],
    [["premature death", "years of life lost"],
      "Premature death",
      "Years of life lost to deaths before age 75. A death at 25 adds 50 years; a death at 70 adds 5. It weighs early deaths more heavily."],
    [["frequent mental distress", "mental distress"],
      "Frequent mental distress",
      "Adults who say their mental health was \"not good\" on 14 or more of the past 30 days."],
    [["food insecurity"],
      "Food insecurity",
      "Not having reliable access to enough affordable, nutritious food at some point during the year."],
    [["median"],
      "Median",
      "The middle value: half are above it and half below. Unlike an average, a few very rich households or very expensive homes don't pull it up."],
    [["fips", "fips code"],
      "FIPS code",
      "A standard number the government gives every state (2 digits, e.g. 06 = California) and county (5 digits, e.g. 06037 = Los Angeles County). It's how datasets get matched to the same places."],
    [["census tract", "tract", "tracts"],
      "Census tract",
      "A small neighborhood-sized area the Census Bureau uses, usually 2,500–8,000 people. Counties are made of tracts."],
    [["acs", "american community survey", "5-year estimates", "acs 5-year"],
      "American Community Survey (ACS)",
      "The Census Bureau's ongoing survey of about 3.5 million households a year. \"5-year estimates\" pool five years of answers so even small counties have enough responses to be reliable."],
    [["zhvi", "zillow home value index", "typical home value"],
      "Zillow Home Value Index (ZHVI)",
      "Zillow's estimate of a typical home's value in an area: roughly the middle of the market, built from Zillow's own home value estimates rather than actual sale prices."],
    [["smoothed", "seasonally adjusted"],
      "Smoothed, seasonally adjusted",
      "Adjusted to remove normal ups and downs, like home prices rising every spring, so real changes are easier to see."],
    [["nibrs", "incident-based"],
      "Incident-based reporting (NIBRS)",
      "The FBI's newer crime reporting system. Instead of monthly totals, police report each incident with details about offenders, victims and what happened. Most agencies switched around 2021."],
    [["offenders", "offender"],
      "Offenders",
      "People reported as committing a crime, based on what victims, witnesses and police describe. Not necessarily arrested or convicted."],
    [["arrests", "arrest"],
      "Arrests",
      "Times police took someone into custody. Arrests depend on policing, such as where officers patrol and which crimes are prioritized, as well as on crime itself."],
    [["victims", "victim"],
      "Victims",
      "People harmed in crimes that were reported to police. Many crimes are never reported, so the real numbers are higher."],
    [["violent crime"],
      "Violent crime",
      "The FBI's category for murder, rape, robbery and aggravated assault (an attack causing serious injury or using a weapon)."],
    [["aggravated assault", "aggravated assaults"],
      "Aggravated assault",
      "An attack meant to cause serious injury, usually with a weapon. Fights without serious injury or a weapon are \"simple assault\" and aren't counted here."],
    [["robbery", "robberies"],
      "Robbery",
      "Taking something from a person by force or threat, like a mugging or holdup. Not the same as burglary."],
    [["burglary"],
      "Burglary",
      "Breaking into a building (a home, store or office) to steal or commit another crime. Nobody has to be there."],
    [["larceny", "larceny-theft"],
      "Larceny-theft",
      "Stealing without force or breaking in, like shoplifting, pickpocketing or taking things from a car."],
    [["arson"],
      "Arson",
      "Deliberately setting fire to property."],
    [["gun crime", "involving a gun", "with a gun"],
      "Gun crime",
      "Violent crimes (murder, rape, robbery, aggravated assault) where police recorded a firearm (handgun, rifle, shotgun or unknown type) as a weapon used. It doesn't count gun-law violations like illegal possession."],
    [["property crime"],
      "Property crime",
      "The FBI's category for burglary, theft, motor vehicle theft and arson."],
    [["coverage", "cover", "covers"],
      "Coverage",
      "The share of residents living where police agencies sent in their crime data. Low coverage means the numbers miss part of the population."],
    [["lower bound", "lower bounds"],
      "Lower bound",
      "The true number is at least this high and could be higher, because some records are missing details."],
    [["food desert", "food deserts", "lila", "low-income, low-access", "low-income and low-access"],
      "Food desert",
      "USDA's term for a low-income neighborhood where many people live far from a supermarket: over 1 mile in cities, or over 10 miles in rural areas."],
    [["low access", "low food access", "far from a supermarket"],
      "Low food access",
      "Living more than 1 mile (cities) or 10 miles (rural areas) from the nearest supermarket, supercenter or large grocery store."],
    [["poverty rate", "poverty line"],
      "Poverty rate",
      "The share of people whose family income is below the federal poverty line, about $31,000 a year for a family of four in 2024."],
    [["ethnicity", "hispanic / latino", "hispanic"],
      "Ethnicity vs. race",
      "Government data treats Hispanic/Latino as an ethnicity, separate from race, so a Hispanic person can be of any race. That's why Hispanic is its own card."],
    [["log scale", "log x", "log y", "log"],
      "Log scale",
      "An axis where each step multiplies instead of adds ($50k, $100k, $200k…). Useful when values range from small to huge, so the many smaller places don't get squashed together."],
    [["trend line"],
      "Trend line",
      "The straight line that best fits the dots, showing the overall direction of the relationship."],
    [["scaled up", "didn't report"],
      "Scaled up for non-reporting",
      "Some police agencies don't send data. The rate is adjusted as if the missing areas look like the ones that reported."],
  ];
  // phrase -> entry; longest phrases first so "violent crime" wins over "crime"
  const MAP = new Map();
  G.forEach(([phrases, title, text], i) => phrases.forEach((p) => MAP.set(p.toLowerCase(), { i, title, text })));
  const phrases = [...MAP.keys()].sort((a, b) => b.length - a.length);
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const RE = new RegExp(`(^|[^\\w])(${phrases.map(escRe).join("|")})(?=$|[^\\w])`, "gi");
  const SKIP = "script,style,svg,input,select,textarea,option,button,.term,code,.tip,nav,.brand,th.num,td.num,.lbl,.kind,.bl";
  const BLOCK = "p,li,h1,h2,h3,.stat,.note,.summary,td,th,label,summary,.d,.sub";

  function annotate(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (!n.nodeValue.trim() || n.parentElement.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const block = node.parentElement.closest(BLOCK) || node.parentElement;
      const used = block.__terms || (block.__terms = new Set());
      const text = node.nodeValue;
      RE.lastIndex = 0;
      let m, last = 0, frag = null;
      while ((m = RE.exec(text))) {
        const phrase = m[2], e = MAP.get(phrase.toLowerCase());
        if (!e || used.has(e.i)) continue;
        // "r =" and "p =" only count inside numbers-heavy blocks
        used.add(e.i);
        frag = frag || document.createDocumentFragment();
        const start = m.index + m[1].length;
        frag.appendChild(document.createTextNode(text.slice(last, start)));
        const span = document.createElement("span");
        span.className = "term"; span.tabIndex = 0; span.dataset.term = e.i;
        span.setAttribute("role", "button"); span.setAttribute("aria-label", `${phrase}: what this means`);
        span.textContent = phrase;
        frag.appendChild(span);
        last = start + phrase.length;
      }
      if (frag) {
        frag.appendChild(document.createTextNode(text.slice(last)));
        node.parentNode.replaceChild(frag, node);
      }
    }
  }

  const tip = document.getElementById("tip");
  let pinned = null;
  function show(el) {
    const e = G[+el.dataset.term];
    tip.innerHTML = `<b>${e[1]}</b><div>${e[2]}</div>`;
    tip.hidden = false;
    tip.classList.add("gloss");
    const r = el.getBoundingClientRect(), w = Math.min(300, innerWidth - 16);
    tip.style.maxWidth = w + "px";
    let x = Math.min(Math.max(8, r.left), innerWidth - tip.offsetWidth - 8);
    let y = r.bottom + 8;
    if (y + tip.offsetHeight > innerHeight - 8) y = r.top - tip.offsetHeight - 8;
    tip.style.left = x + "px"; tip.style.top = y + "px";
  }
  function hide() { if (!pinned) { tip.hidden = true; tip.classList.remove("gloss"); } }
  document.addEventListener("mouseover", (e) => { const t = e.target.closest?.(".term"); if (t) show(t); });
  document.addEventListener("mouseout", (e) => { if (e.target.closest?.(".term")) hide(); });
  document.addEventListener("focusin", (e) => { if (e.target.classList?.contains("term")) show(e.target); });
  document.addEventListener("focusout", (e) => { if (e.target.classList?.contains("term")) { pinned = null; hide(); } });
  document.addEventListener("click", (e) => {   // tap on phones: toggle
    const t = e.target.closest?.(".term");
    if (t) { e.preventDefault(); pinned = pinned === t ? null : t; pinned ? show(t) : hide(); }
    else if (pinned) { pinned = null; hide(); }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { pinned = null; hide(); } });

  // annotate whatever the views render
  const app = document.getElementById("app");
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; annotate(app); });
  }).observe(app, { childList: true, subtree: true });
  window.Glossary = { annotate, entries: G };
})();

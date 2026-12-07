"""FBI crime by group (race, ethnicity, sex) at state level: arrests, and violent-crime offenders and victims.

- Arrests: /arrest/state/{ST}/all?type=totals gives arrestee race and sex for a period (all offenses).
- Offenders / victims: /nibrs/state/{ST}/{offense}?type=totals gives offender and victim race, ethnicity and sex,
  from incident-based (NIBRS) reports. Violent crime = murder, rape (3 codes), robbery, aggravated assault.
- Coverage: the share of residents covered by reporting agencies, from the monthly counts endpoints.

Rates are per 100,000 residents *of that group* (Census ACS population by race / ethnicity / sex), scaled by
coverage. Records with unknown race/sex count toward the total only, so group rates are lower bounds.
Fetching shares fbi.py's request budget and is incremental, like the agency data.
"""
from __future__ import annotations

from collections import defaultdict

from common import FIPS_BY_ABBR, GEO_DIR, METRICS_DIR, STATES, groups_block, log, now_iso, read_json, rnd, write_json, write_metric

ARREST_FIRST, NIBRS_FIRST = 2019, 2021
VIOLENT = ["09A", "11A", "11B", "11C", "120", "13A"]
RACE = {"White": "white", "Black or African American": "black", "American Indian or Alaska Native": "aian",
        "Asian": "asian", "Native Hawaiian or Other Pacific Islander": "nhpi"}
ETH = {"Hispanic or Latino": "hispanic"}
SEX = {"Male": "male", "Female": "female"}
MIN_COVERAGE = 0.6
FIREARMS = {"Handgun", "Firearm", "Rifle", "Shotgun", "Other Firearm", "Handgun (Automatic)", "Firearm (Automatic)",
            "Rifle (Automatic)", "Shotgun (Automatic)", "Other Firearm (Automatic)"}
KNIVES = {"Knife/Cutting Instrument"}
# id, name, short, offense codes, weapon set, search words
WEAPON_METRICS = [
    ("crime_gun_rate", "Violent crimes involving a gun (FBI)", "Gun crime", ["09A", "11A", "11B", "11C", "120", "13A"], FIREARMS,
     "gun guns firearm firearms shooting shootings handgun rifle weapon violent"),
    ("crime_gun_murder_rate", "Murders with a gun (FBI)", "Gun murders", ["09A"], FIREARMS, "gun guns firearm murder homicide killing shooting"),
    ("crime_gun_robbery_rate", "Robberies with a gun (FBI)", "Gun robberies", ["120"], FIREARMS, "gun guns firearm robbery armed robbery holdup"),
    ("crime_gun_assault_rate", "Aggravated assaults with a gun (FBI)", "Gun assaults", ["13A"], FIREARMS, "gun guns firearm assault shooting"),
    ("crime_knife_rate", "Violent crimes involving a knife (FBI)", "Knife crime", ["09A", "11A", "11B", "11C", "120", "13A"], KNIVES,
     "knife knives stabbing cutting weapon violent"),
]
MIN_GROUP_POP = 50000  # smaller groups give rates that swing wildly on a handful of records


def _cov(resp, state_name):
    pops = (resp or {}).get("populations") or {}
    part = (pops.get("participated_population") or {}).get(state_name) or {}
    full = (pops.get("population") or {}).get(state_name) or {}
    by = defaultdict(list)
    for k, v in part.items():
        if full.get(k):
            by[int(k[-4:])].append(v / full[k])
    return {str(y): round(sum(v) / len(v), 3) for y, v in by.items() if len(v) >= 12}


def fetch(api, cache_path, stale, order, last_year):
    """Spend budget on missing/stale entries. Raises StopIteration (from api.get) when the budget is gone."""
    c = read_json(cache_path, {})
    try:
        for abbr in order:
            name = next(n for _, a, n in STATES if a == abbr)
            k = f"cov_arrest:{abbr}"
            if stale(c.get(k), 30):
                r = api.get(f"/arrest/state/{abbr}/all", {"type": "counts", "from": f"01-{ARREST_FIRST}", "to": f"12-{last_year}"})
                if r is not None:
                    c[k] = {"fetched": now_iso(), "years": _cov(r, name)}
            k = f"cov_nibrs:{abbr}"
            if stale(c.get(k), 30):
                r = api.get(f"/nibrs/state/{abbr}/13A", {"type": "counts", "from": f"01-{NIBRS_FIRST}", "to": f"12-{last_year}"})
                if r is not None:
                    c[k] = {"fetched": now_iso(), "years": _cov(r, name)}
            for y in range(ARREST_FIRST, last_year + 1):
                k = f"arrests:{abbr}:{y}"
                if stale(c.get(k), 180):
                    r = api.get(f"/arrest/state/{abbr}/all", {"type": "totals", "from": f"01-{y}", "to": f"12-{y}"})
                    if r is not None:
                        c[k] = {"fetched": now_iso(), "race": r.get("Arrestee Race") or {}, "sex": r.get("Arrestee Sex") or {}}
            for y in range(NIBRS_FIRST, last_year + 1):
                for off in VIOLENT:
                    k = f"nibrs:{abbr}:{y}:{off}"
                    if stale(c.get(k), 180) or "weapons" not in c[k]:
                        r = api.get(f"/nibrs/state/{abbr}/{off}", {"type": "totals", "from": f"01-{y}", "to": f"12-{y}"})
                        if r is not None:
                            c[k] = {"fetched": now_iso(), "offender": r.get("offender") or {}, "victim": r.get("victim") or {},
                                    "weapons": (r.get("offense") or {}).get("weapons") or {}}
            # offense counts per year (for "share involving a gun")
            for off in VIOLENT:
                k = f"nibrs_counts:{abbr}:{off}"
                if stale(c.get(k), 30):
                    r = api.get(f"/nibrs/state/{abbr}/{off}", {"type": "counts", "from": f"01-{NIBRS_FIRST}", "to": f"12-{last_year}"})
                    if r is not None:
                        series = next((v for kk, v in ((r.get("offenses") or {}).get("actuals") or {}).items()
                                       if kk.endswith("Offenses") and not kk.startswith("United States")), {}) or {}
                        yearly = defaultdict(lambda: [0, 0])
                        for mm, v in series.items():
                            if v is not None:
                                yearly[mm[-4:]][0] += v
                                yearly[mm[-4:]][1] += 1
                        c[k] = {"fetched": now_iso(), "years": {y: n for y, (n, months) in yearly.items() if months == 12}}
            write_json(cache_path, c)
    finally:
        write_json(cache_path, c)


def build(cache_path, last_year):
    c = read_json(cache_path, {})
    pop = read_json(METRICS_DIR / "population.json", {})
    st_tot = pop.get("levels", {}).get("state", {})
    tot_pop = st_tot[max(st_tot)] if st_tot else {}
    gpop = {}  # group -> {fips: pop}
    for dim, d in (pop.get("groups") or {}).items():
        for g, v in d["values"].items():
            ys = v["levels"].get("state") or {}
            if ys:
                gpop[g] = ys[max(ys)]
    # Police-style "White": Census White alone + Some other race + Two or more races (see notes)
    extra = (read_json(GEO_DIR / "race_extra.json", {}) or {}).get("state", {})
    if extra and "white" in gpop:
        gpop["white"] = {f: v + (extra.get(f, {}).get("sor") or 0) + (extra.get(f, {}).get("multi") or 0)
                         for f, v in gpop["white"].items()}
    if not tot_pop:
        log("  [fbi groups] no Census population yet; skipping")
        return

    def put(store, dim, g, y, sf, value):
        store.setdefault(dim, {}).setdefault(g, {}).setdefault("state", {}).setdefault(y, {})[sf] = value

    arrests_total, arrests_g = defaultdict(dict), {}
    off_total, off_g, vic_total, vic_g = defaultdict(dict), {}, defaultdict(dict), {}
    unknown = {"off": [0, 0], "vic": [0, 0]}
    for _, abbr, _ in STATES:
        sf = FIPS_BY_ABBR[abbr]
        P = tot_pop.get(sf)
        if not P:
            continue
        cov_a = (c.get(f"cov_arrest:{abbr}") or {}).get("years", {})
        cov_n = (c.get(f"cov_nibrs:{abbr}") or {}).get("years", {})
        for y in range(ARREST_FIRST, last_year + 1):
            e, cov = c.get(f"arrests:{abbr}:{y}"), cov_a.get(str(y))
            if not e or not cov or cov < MIN_COVERAGE:
                continue
            total = sum(v or 0 for v in e["sex"].values()) or sum(v or 0 for v in e["race"].values())
            if not total:
                continue
            arrests_total[y][sf] = rnd(total / (P * cov) * 1e5, 1)
            for label, g in RACE.items():
                n, gp = e["race"].get(label), (gpop.get(g) or {}).get(sf)
                if n is not None and gp and gp >= MIN_GROUP_POP:
                    put(arrests_g, "race", g, y, sf, rnd(n / (gp * cov) * 1e5, 1))
            for label, g in SEX.items():
                n, gp = e["sex"].get(label), (gpop.get(g) or {}).get(sf)
                if n is not None and gp:
                    put(arrests_g, "sex", g, y, sf, rnd(n / (gp * cov) * 1e5, 1))
        for y in range(NIBRS_FIRST, last_year + 1):
            cov = cov_n.get(str(y))
            ents = [c.get(f"nibrs:{abbr}:{y}:{o}") for o in VIOLENT]
            if not cov or cov < MIN_COVERAGE or any(e is None for e in ents):
                continue
            for side, tot_store, g_store, unk in (("offender", off_total, off_g, unknown["off"]),
                                                   ("victim", vic_total, vic_g, unknown["vic"])):
                sums = {"race": defaultdict(float), "ethnicity": defaultdict(float), "sex": defaultdict(float)}
                for e in ents:
                    for dim in sums:
                        for label, n in ((e.get(side) or {}).get(dim) or {}).items():
                            sums[dim][label] += n or 0
                total = sum(sums["race"].values())
                if not total:
                    continue
                unk[0] += sums["race"].get("Unknown", 0) + sums["race"].get("Not Specified", 0)
                unk[1] += total
                tot_store[y][sf] = rnd(total / (P * cov) * 1e5, 1)
                for dim, mapping in (("race", RACE), ("ethnicity", ETH), ("sex", SEX)):
                    for label, g in mapping.items():
                        gp = (gpop.get(g) or {}).get(sf)
                        if gp and gp >= MIN_GROUP_POP and label in sums[dim]:
                            put(g_store, dim, g, y, sf, rnd(sums[dim][label] / (gp * cov) * 1e5, 1))

    # weapons (no breakdown by group: the FBI doesn't cross weapons with offender race)
    weap = {w[0]: defaultdict(dict) for w in WEAPON_METRICS}
    gun_share = defaultdict(dict)
    for _, abbr, _ in STATES:
        sf = FIPS_BY_ABBR[abbr]
        P = tot_pop.get(sf)
        cov_n = (c.get(f"cov_nibrs:{abbr}") or {}).get("years", {})
        for y in range(NIBRS_FIRST, last_year + 1):
            cov = cov_n.get(str(y))
            if not P or not cov or cov < MIN_COVERAGE:
                continue
            for mid, _, _, offs, wset, _ in WEAPON_METRICS:
                ents = [c.get(f"nibrs:{abbr}:{y}:{o}") for o in offs]
                if any(e is None or "weapons" not in e for e in ents):
                    continue
                n = sum((e["weapons"].get(w) or 0) for e in ents for w in wset)
                weap[mid][y][sf] = rnd(n / (P * cov) * 1e5, 1)
            # share of violent offenses involving a gun
            ents = [c.get(f"nibrs:{abbr}:{y}:{o}") for o in VIOLENT]
            offs_n = [((c.get(f"nibrs_counts:{abbr}:{o}") or {}).get("years") or {}).get(str(y)) for o in VIOLENT]
            if all(e and "weapons" in e for e in ents) and all(v is not None for v in offs_n) and sum(offs_n):
                guns = sum((e["weapons"].get(w) or 0) for e in ents for w in FIREARMS)
                gun_share[y][sf] = rnd(min(100.0, 100 * guns / sum(offs_n)), 1)
    wnotes = ["From incident-based (NIBRS) reports, 2021 onward; states where reporting agencies cover less than 60% of residents are left out.",
              "Police can record up to three weapons per offense, so an offense with, say, a handgun and a rifle counts twice.",
              "'Gun' includes handguns, rifles, shotguns and firearms of unknown type. Not broken down by race or sex: the FBI doesn't publish weapons crossed with offender details."]
    for mid, name, short, offs, wset, words in WEAPON_METRICS:
        write_metric({"id": mid, "name": name, "short": short, "unit": "per 100k residents", "format": "rate", "source": "fbi-cde",
                      "tags": ["crime"] + words.split(), "description": f"{name.replace(' (FBI)', '')} per 100,000 residents, by calendar year.",
                      "notes": wnotes, "levels": {"state": dict(weap[mid])}})
    write_metric({"id": "crime_gun_share", "name": "Share of violent crimes involving a gun (FBI)", "short": "Gun share of violent crime",
                  "unit": "%", "format": "percent", "source": "fbi-cde",
                  "tags": ["crime", "gun", "guns", "firearm", "share", "percent", "violent", "shooting"],
                  "description": "Of murders, rapes, robberies and aggravated assaults reported to police, the percent where a gun was involved.",
                  "notes": wnotes, "levels": {"state": dict(gun_share)}})

    pct = lambda u: f"{100 * u[0] / u[1]:.0f}%" if u[1] else "some"
    per_group = ("Per 100,000 residents of each group (Census ACS population). Police record most Hispanic people as White, and FBI data "
                 "has no 'Some other race' or 'Two or more races', so the White rate divides by Census White, Some Other Race and "
                 "Two or More Races combined. Groups under 50,000 people in a state are left out.")
    write_metric({
        "id": "crime_arrests_rate", "name": "Arrests (FBI)", "short": "Arrests", "unit": "per 100k residents",
        "format": "rate", "source": "fbi-cde", "tags": ["crime", "arrests", "arrested", "police", "fbi"],
        "description": "Arrests for all offenses per 100,000 residents, by calendar year, scaled up for agencies that didn't report.",
        "per_group_note": per_group,
        "notes": ["Arrests reflect police activity and enforcement priorities as well as offending, and one person can be arrested more than once.",
                  "State level only. Arrest data has race and sex, but not Hispanic ethnicity.",
                  per_group],
        "levels": {"state": dict(arrests_total)}, "groups": groups_block(arrests_g),
    })
    common_notes = ["From incident-based (NIBRS) reports, 2021 onward; states where reporting agencies cover less than 60% of residents are left out.",
                    "Violent crime here = murder, rape, robbery and aggravated assault."]
    write_metric({
        "id": "crime_offenders_rate", "name": "Violent crime offenders (FBI)", "short": "Offenders", "unit": "per 100k residents",
        "format": "rate", "source": "fbi-cde", "tags": ["crime", "violent", "offenders", "suspects", "perpetrators", "fbi"],
        "description": "People reported as offenders in violent incidents, per 100,000 residents, by calendar year.",
        "per_group_note": per_group,
        "notes": common_notes + [f"Offender race comes from victims, witnesses and police. It's unknown for about {pct(unknown['off'])} of offenders; those count in the total only, so group rates are lower bounds.",
                                 "An offender is counted once per incident, so a person involved in several incidents is counted several times.",
                                 per_group],
        "levels": {"state": dict(off_total)}, "groups": groups_block(off_g),
    })
    write_metric({
        "id": "crime_victims_rate", "name": "Violent crime victims (FBI)", "short": "Victims", "unit": "per 100k residents",
        "format": "rate", "source": "fbi-cde", "tags": ["crime", "violent", "victims", "victimization", "fbi"],
        "description": "Victims of violent incidents reported to police, per 100,000 residents, by calendar year.",
        "per_group_note": per_group,
        "notes": common_notes + [f"Victim race is unknown for about {pct(unknown['vic'])} of victims; those count in the total only.",
                                 "Only crimes reported to police are included.", per_group],
        "levels": {"state": dict(vic_total)}, "groups": groups_block(vic_g),
    })

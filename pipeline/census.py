"""Census Bureau ACS 5-year: geography tables (names, population) plus a few common control metrics.

No API key needed at this volume. Writes:
  site/data/geo/counties.json, site/data/geo/states.json
  metrics: population, median_household_income, median_home_value_acs, poverty_rate
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import json
import os

from common import GEO_DIR, STATE_BY_FIPS, groups_block, http_get, log, rnd, write_json, write_metric

VARS = {
    "B01003_001E": "pop",
    "B19013_001E": "income",
    "B25077_001E": "home_value",
    "B17001_002E": "pov_n",
    "B17001_001E": "pov_d",
}


# breakdowns: population (for per-capita rates), median income and poverty, by race / ethnicity / sex
RACE_SUFFIX = {"white": "A", "black": "B", "aian": "C", "asian": "D", "nhpi": "E", "hispanic": "I"}
POP_VARS = {"white": "B02001_002E", "black": "B02001_003E", "aian": "B02001_004E", "asian": "B02001_005E",
            "nhpi": "B02001_006E", "hispanic": "B03003_003E", "male": "B01001_002E", "female": "B01001_026E"}
# FBI race data has no "Some other race" or "Two or more races"; police record most of those people as White.
EXTRA_VARS = {"sor": "B02001_007E", "multi": "B02001_008E"}
GROUP_VARS = (list(POP_VARS.values()) + list(EXTRA_VARS.values()) + [f"B19013{x}_001E" for x in RACE_SUFFIX.values()]
              + [f"B17001{x}_{n}E" for x in RACE_SUFFIX.values() for n in ("001", "002")])
DIM_OF = {"white": "race", "black": "race", "aian": "race", "asian": "race", "nhpi": "race",
          "hispanic": "ethnicity", "male": "sex", "female": "sex"}


def _num(v):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return None if x < 0 else x  # ACS uses large negative sentinels for missing


def fetch(year: int, geo: str, variables=None):
    key = os.environ.get("CENSUS_API_KEY")
    if not key:
        raise RuntimeError("no CENSUS_API_KEY (the Census data API now requires one)")
    url = f"https://api.census.gov/data/{year}/acs/acs5?get=NAME,{','.join(variables or VARS)}&for={geo}&key={key}"
    body = http_get(url, timeout=120).decode("utf-8", "replace")
    try:
        rows = json.loads(body)
    except json.JSONDecodeError:
        raise RuntimeError(f"Census API did not return data: {body[:120]!r}")
    head = rows[0]
    return [dict(zip(head, r)) for r in rows[1:]]


def popest_fallback():
    """No key needed: county and state population from the Census population estimates file."""
    this_year = dt.date.today().year
    for v in range(this_year - 1, this_year - 4, -1):
        url = (f"https://www2.census.gov/programs-surveys/popest/datasets/2020-{v}/counties/totals/"
               f"co-est{v}-alldata.csv")
        try:
            text = http_get(url, timeout=180).decode("latin-1")
            break
        except Exception as e:
            log(f"  popest vintage {v} not available ({e})")
    else:
        raise RuntimeError("No population estimates file reachable")
    log(f"  using Census population estimates, vintage {v}")
    counties, states, pop = {}, {}, {"county": {}, "state": {}}
    for r in csv.DictReader(io.StringIO(text)):
        sf = r["STATE"].zfill(2)
        if sf not in STATE_BY_FIPS:
            continue
        p = float(r.get(f"POPESTIMATE{v}") or 0) or None
        if r["SUMLEV"] == "050":
            f = sf + r["COUNTY"].zfill(3)
            counties[f] = {"name": r["CTYNAME"], "state": STATE_BY_FIPS[sf][0], "pop": p}
            pop["county"][f] = p
        elif r["SUMLEV"] == "040":
            states[sf] = {"name": r["STNAME"], "abbr": STATE_BY_FIPS[sf][0], "pop": p}
            pop["state"][sf] = p
    write_json(GEO_DIR / "counties.json", counties)
    write_json(GEO_DIR / "states.json", states)
    write_metric({
        "id": "population", "name": "Population", "short": "Population", "unit": "people", "format": "number",
        "source": "census-acs", "description": "Resident population, July 1 estimate (Census Population Estimates Program).",
        "notes": [f"Vintage {v} estimates."], "levels": {l: {v: d} for l, d in pop.items()},
    })


def run():
    log("[census] ACS 5-year")
    if not os.environ.get("CENSUS_API_KEY"):
        log("  CENSUS_API_KEY not set: loading population only (income, poverty and home value need the key)")
        popest_fallback()
        return
    this_year = dt.date.today().year
    year = None
    for y in range(this_year - 1, this_year - 5, -1):
        try:
            county_rows = fetch(y, "county:*&in=state:*")
            state_rows = fetch(y, "state:*")
            year = y
            break
        except Exception as e:  # vintage not published yet
            log(f"  ACS {y} not available ({e}); trying earlier")
    if year is None:
        popest_fallback()
        raise RuntimeError("ACS unreachable; loaded population estimates only")
    log(f"  using ACS {year} 5-year ({year - 4}-{year})")

    counties, states = {}, {}
    m = {k: {"county": {}, "state": {}} for k in ("pop", "income", "home_value", "pov")}

    # breakdowns
    gp, gi, gv = {}, {}, {}  # {dim: {group: {level: {year: {fips: v}}}}}
    extra = {"county": {}, "state": {}}
    for lvl, geo in (("county", "county:*&in=state:*"), ("state", "state:*")):
        try:
            rows = fetch(year, geo, GROUP_VARS)
        except Exception as e:
            log(f"  breakdowns unavailable at {lvl} level ({e})")
            continue
        for r in rows:
            sf = r["state"]
            if sf not in STATE_BY_FIPS:
                continue
            fips = sf + r["county"] if lvl == "county" else sf
            extra[lvl][fips] = {k: _num(r.get(v)) for k, v in EXTRA_VARS.items()}
            for g, var in POP_VARS.items():
                v = _num(r.get(var))
                if v is not None:
                    gp.setdefault(DIM_OF[g], {}).setdefault(g, {}).setdefault(lvl, {}).setdefault(year, {})[fips] = v
            for g, x in RACE_SUFFIX.items():
                v = _num(r.get(f"B19013{x}_001E"))
                if v is not None:
                    gi.setdefault(DIM_OF[g], {}).setdefault(g, {}).setdefault(lvl, {}).setdefault(year, {})[fips] = v
                n, d = _num(r.get(f"B17001{x}_002E")), _num(r.get(f"B17001{x}_001E"))
                if n is not None and d and d >= 50:  # skip tiny groups: the percentage would be noise
                    gv.setdefault(DIM_OF[g], {}).setdefault(g, {}).setdefault(lvl, {}).setdefault(year, {})[fips] = rnd(100 * n / d, 2)

    for lvl, rows in (("county", county_rows), ("state", state_rows)):
        for r in rows:
            sf = r["state"]
            if sf not in STATE_BY_FIPS:
                continue  # skip PR and territories for now
            fips = sf + r["county"] if lvl == "county" else sf
            pop = _num(r["B01003_001E"])
            if lvl == "county":
                counties[fips] = {"name": r["NAME"].split(",")[0], "state": STATE_BY_FIPS[sf][0], "pop": pop}
            else:
                states[fips] = {"name": r["NAME"], "abbr": STATE_BY_FIPS[sf][0], "pop": pop}
            m["pop"][lvl][fips] = pop
            m["income"][lvl][fips] = _num(r["B19013_001E"])
            m["home_value"][lvl][fips] = _num(r["B25077_001E"])
            n, d = _num(r["B17001_002E"]), _num(r["B17001_001E"])
            m["pov"][lvl][fips] = rnd(100 * n / d, 2) if n is not None and d else None

    write_json(GEO_DIR / "counties.json", counties)
    write_json(GEO_DIR / "states.json", states)
    if extra["state"]:
        write_json(GEO_DIR / "race_extra.json", {"year": year, **extra})

    def clean(d):
        return {k: v for k, v in d.items() if v is not None}

    span = f"{year - 4}–{year}"
    common = {"source": "census-acs", "notes": [f"ACS 5-year estimates for {span}, filed under {year}."]}
    write_metric({
        **common, "id": "population", "name": "Population", "short": "Population", "unit": "people",
        "format": "number", "description": "Total population (ACS table B01003).",
        "levels": {l: {year: clean(v)} for l, v in m["pop"].items()},
        "groups": groups_block(gp),
    })
    write_metric({
        **common, "id": "median_household_income", "name": "Median household income", "short": "Median income",
        "unit": "USD", "format": "currency", "description": "Median household income in the past 12 months (ACS B19013).",
        "levels": {l: {year: clean(v)} for l, v in m["income"].items()},
        "groups": groups_block(gi),
    })
    write_metric({
        **common, "id": "median_home_value_acs", "name": "Median home value (owner-reported, Census)",
        "short": "Home value (Census)", "unit": "USD", "format": "currency",
        "description": "Median value of owner-occupied housing units as reported by owners (ACS B25077).",
        "levels": {l: {year: clean(v)} for l, v in m["home_value"].items()},
    })
    write_metric({
        **common, "id": "poverty_rate", "name": "Poverty rate", "short": "Poverty rate", "unit": "%",
        "format": "percent", "description": "Share of people below the federal poverty line (ACS B17001).",
        "levels": {l: {year: clean(v)} for l, v in m["pov"].items()},
        "groups": groups_block(gv),
    })
    return year


if __name__ == "__main__":
    run()

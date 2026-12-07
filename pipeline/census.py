"""Census Bureau ACS 5-year: geography tables (names, population) plus a few common control metrics.

No API key needed at this volume. Writes:
  site/data/geo/counties.json, site/data/geo/states.json
  metrics: population, median_household_income, median_home_value_acs, poverty_rate
"""
from __future__ import annotations

import datetime as dt

from common import GEO_DIR, STATE_BY_FIPS, http_json, log, rnd, write_json, write_metric

VARS = {
    "B01003_001E": "pop",
    "B19013_001E": "income",
    "B25077_001E": "home_value",
    "B17001_002E": "pov_n",
    "B17001_001E": "pov_d",
}


def _num(v):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return None if x < 0 else x  # ACS uses large negative sentinels for missing


def fetch(year: int, geo: str):
    url = f"https://api.census.gov/data/{year}/acs/acs5?get=NAME,{','.join(VARS)}&for={geo}"
    rows = http_json(url, timeout=120)
    head = rows[0]
    return [dict(zip(head, r)) for r in rows[1:]]


def run():
    log("[census] ACS 5-year")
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
        raise RuntimeError("No ACS vintage reachable")
    log(f"  using ACS {year} 5-year ({year - 4}-{year})")

    counties, states = {}, {}
    m = {k: {"county": {}, "state": {}} for k in ("pop", "income", "home_value", "pov")}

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

    def clean(d):
        return {k: v for k, v in d.items() if v is not None}

    span = f"{year - 4}–{year}"
    common = {"source": "census-acs", "notes": [f"ACS 5-year estimates for {span}, filed under {year}."]}
    write_metric({
        **common, "id": "population", "name": "Population", "short": "Population", "unit": "people",
        "format": "number", "description": "Total population (ACS table B01003).",
        "levels": {l: {year: clean(v)} for l, v in m["pop"].items()},
    })
    write_metric({
        **common, "id": "median_household_income", "name": "Median household income", "short": "Median income",
        "unit": "USD", "format": "currency", "description": "Median household income in the past 12 months (ACS B19013).",
        "levels": {l: {year: clean(v)} for l, v in m["income"].items()},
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
    })
    return year


if __name__ == "__main__":
    run()

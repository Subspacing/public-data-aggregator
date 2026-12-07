"""Environment and hazards:
- EPA AirData: annual air quality index by county (counties with monitors)
- NOAA nClimDiv: annual average temperature and total precipitation by county
- FEMA National Risk Index: natural hazard risk scores by county
- OpenFEMA: federal disaster declarations by county and year
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import json
import re
import zipfile

from common import FIPS_BY_NAME, STATE_BY_FIPS, county_lookup, http_get, latest_pop, log, metric, norm_county, rnd, state_rollup

FIRST = 1980  # EPA AirData starts 1980; FEMA declarations use DISASTER_FIRST
DISASTER_FIRST = 2000
CLIMATE_FIRST = 1950


def epa():
    lookup = county_lookup()
    this = dt.date.today().year
    med, bad = {}, {}
    for y in range(FIRST, this):
        try:
            blob = http_get(f"https://aqs.epa.gov/aqsweb/airdata/annual_aqi_by_county_{y}.zip", timeout=120, retries=2,
                            headers={"User-Agent": "Mozilla/5.0 (compatible; data-splicer/0.1; +https://github.com/Subspacing/public-data-aggregator)",
                                     "Accept": "application/zip,*/*", "Accept-Language": "en-US,en;q=0.9",
                                     "Referer": "https://aqs.epa.gov/aqsweb/airdata/download_files.html"})
        except Exception as e:
            log(f"  EPA {y}: {e}")
            if y == FIRST and "closed connection" in str(e):
                try:
                    http_get("https://aqs.epa.gov/aqsweb/airdata/download_files.html", timeout=30, retries=1)
                except Exception as e2:
                    raise RuntimeError(f"EPA's AirData server refuses connections from this runner ({e2})")
            continue
        zf = zipfile.ZipFile(io.BytesIO(blob))
        text = zf.read(zf.namelist()[0]).decode("latin-1")
        for r in csv.DictReader(io.StringIO(text)):
            sf = FIPS_BY_NAME.get((r.get("State") or "").lower())
            if not sf:
                continue
            f = lookup.get(sf, {}).get(norm_county(r.get("County", ""))) or lookup.get(sf, {}).get(norm_county(r.get("County", "")) + "CITY")
            if not f:
                continue
            try:
                days = float(r["Days with AQI"])
                unhealthy = sum(float(r[k]) for k in ("Unhealthy for Sensitive Groups Days", "Unhealthy Days", "Very Unhealthy Days", "Hazardous Days"))
                m = float(r["Median AQI"])
            except (KeyError, ValueError):
                continue
            if days >= 180:  # mostly complete years only
                med.setdefault(y, {})[f] = m
                bad.setdefault(y, {})[f] = rnd(100 * unhealthy / days, 2)
    if not med:
        raise RuntimeError("no EPA files")
    pop = latest_pop()
    notes = ["EPA AirData annual summaries. Only counties with air monitors reporting most of the year are included.",
             "State values are averages of monitored counties, weighted by population."]
    metric("air_quality_median", "Air quality index (median day)", "Air pollution (AQI)", "AQI", "number", "epa-airdata",
           "air quality pollution smog aqi environment", "The air quality index on a typical day: 0–50 is good, 51–100 moderate, above 100 unhealthy for some.",
           notes, {"county": med, "state": {y: {s: rnd(v, 1) for s, v in state_rollup(v_, pop).items()} for y, v_ in med.items()}})
    metric("unhealthy_air_days_share", "Days with unhealthy air", "Unhealthy air days", "% of days", "percent", "epa-airdata",
           "air quality pollution smog unhealthy wildfire smoke environment", "Share of days when air was unhealthy at least for sensitive groups (AQI over 100).",
           notes, {"county": bad, "state": {y: {s: rnd(v, 2) for s, v in state_rollup(v_, pop).items()} for y, v_ in bad.items()}})


# NOAA's own state numbering (alphabetical, no DC/HI; Alaska = 50)
NOAA_STATES = ["AL", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD", "MA", "MI",
               "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN",
               "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY"]


def noaa():
    from common import FIPS_BY_ABBR
    base = "https://www.ncei.noaa.gov/pub/data/cirs/climdiv/"
    listing = http_get(base, timeout=60).decode("utf-8", "replace")
    code_to_fips = {f"{i + 1:02d}": FIPS_BY_ABBR[a] for i, a in enumerate(NOAA_STATES)}
    code_to_fips["50"] = FIPS_BY_ABBR["AK"]
    pop = latest_pop()
    out = {}
    for elem, kind in (("tmpccy", "temp"), ("pcpncy", "precip")):
        names = sorted(set(re.findall(rf"climdiv-{elem}-v[\d.]+-\d+", listing)))
        if not names:
            raise RuntimeError(f"NOAA {elem} file not found")
        text = http_get(base + names[-1], timeout=300).decode("ascii", "replace")
        vals = {}
        for line in text.splitlines():
            if len(line) < 11 + 12 * 7:
                continue
            st, co, year = line[0:2], line[2:5], int(line[7:11])
            sf = code_to_fips.get(st)
            if not sf or year < CLIMATE_FIRST:
                continue
            months = [float(line[11 + i * 7: 18 + i * 7]) for i in range(12)]
            if any(m < -9 for m in months):
                continue
            v = sum(months) / 12 if kind == "temp" else sum(months)
            vals.setdefault(year, {})[sf + co] = rnd(v, 1 if kind == "temp" else 2)
        out[kind] = vals
        log(f"  NOAA {elem}: {names[-1]}, {len(vals)} years")
    note = ["NOAA nClimDiv county climate data (gridded from weather stations). Hawaii isn't covered.",
            "State values are averages of their counties, weighted by population."]
    for kind, mid, name, short, unit, words, desc in (
            ("temp", "avg_temperature", "Average temperature", "Temperature", "°F", "temperature weather climate heat hot cold",
             "Average air temperature over the year, in degrees Fahrenheit."),
            ("precip", "annual_precipitation", "Yearly rain and snow", "Precipitation", "inches per year", "rain rainfall precipitation snow weather climate",
             "Total precipitation (rain plus melted snow) over the year, in inches.")):
        v = out[kind]
        metric(mid, name, short, unit, "number", "noaa", words, desc, note,
               {"county": v, "state": {y: {s: rnd(x, 1) for s, x in state_rollup(c, pop).items()} for y, c in v.items()}})


NRI_COLS = [  # column, id, name, short, words
    ("RISK_SCORE", "hazard_risk_score", "Natural hazard risk (overall)", "Hazard risk", "natural disasters hazards risk"),
    ("WFIR_RISKS", "wildfire_risk_score", "Wildfire risk", "Wildfire risk", "wildfire fire risk"),
    ("HRCN_RISKS", "hurricane_risk_score", "Hurricane risk", "Hurricane risk", "hurricane storm risk"),
    ("TRND_RISKS", "tornado_risk_score", "Tornado risk", "Tornado risk", "tornado storm risk"),
    ("RFLD_RISKS", "flood_risk_score", "River flooding risk", "Flood risk", "flood flooding river risk"),
    ("HWAV_RISKS", "heat_risk_score", "Heat wave risk", "Heat wave risk", "heat wave heatwave hot risk"),
    ("SOVI_SCORE", "social_vulnerability_score", "Social vulnerability", "Social vulnerability", "vulnerability poverty disadvantage"),
]


def nri():
    pop = latest_pop()
    page = http_get("https://hazards.fema.gov/nri/data-resources", timeout=60).decode("utf-8", "replace")
    links = re.findall(r'href="([^"]*NRI_Table_Counties[^"]*\.zip)"', page, re.I)
    if not links:
        raise RuntimeError("NRI county table link not found on the data page")
    url = links[0] if links[0].startswith("http") else "https://hazards.fema.gov" + ("" if links[0].startswith("/") else "/nri/") + links[0]
    log(f"  NRI link: {url}")
    blob = http_get(url, timeout=600)
    zf = zipfile.ZipFile(io.BytesIO(blob))
    name = max((n for n in zf.namelist() if n.lower().endswith(".csv")), key=lambda n: zf.getinfo(n).file_size)
    log(f"  FEMA NRI: {name}")
    rows = list(csv.DictReader(io.StringIO(zf.read(name).decode("utf-8-sig", "replace"))))
    ver = re.search(r"(20\d\d)", " ".join(zf.namelist())) or None
    year = int(ver.group(1)) if ver else dt.date.today().year
    for col, mid, nm, short, words in NRI_COLS:
        vals = {}
        for r in rows:
            f = (r.get("STCOFIPS") or "").zfill(5)
            if f[:2] not in STATE_BY_FIPS:
                continue
            try:
                vals[f] = float(r[col])
            except (KeyError, ValueError):
                continue
        if not vals:
            log(f"  NRI: no {col}")
            continue
        metric(mid, nm, short, "score 0–100", "number", "fema-nri", "fema " + words,
               f"{nm} score from FEMA's National Risk Index: how a county compares with all others (100 = highest).",
               ["FEMA National Risk Index. Scores rank counties against each other; they aren't probabilities.",
                "State values are averages of their counties, weighted by population."],
               {"county": {year: {f: rnd(v, 1) for f, v in vals.items()}}, "state": {year: {s: rnd(v, 1) for s, v in state_rollup(vals, pop).items()}}})



def disasters():
    counts, st_counts = {}, {}
    skip = 0
    while True:
        url = ("https://www.fema.gov/api/open/v2/DisasterDeclarationsSummaries?$select=fipsStateCode,fipsCountyCode,declarationDate,disasterNumber"
               f"&$filter=declarationDate%20ge%20'{DISASTER_FIRST}-01-01T00:00:00.000z'&$top=10000&$skip={skip}")
        data = json.loads(http_get(url, timeout=180)).get("DisasterDeclarationsSummaries", [])
        if not data:
            break
        for d in data:
            sf, cf, y = (d.get("fipsStateCode") or "").zfill(2), (d.get("fipsCountyCode") or "").zfill(3), int(d["declarationDate"][:4])
            if sf not in STATE_BY_FIPS:
                continue
            st_counts.setdefault(y, {}).setdefault(sf, set()).add(d["disasterNumber"])
            if cf != "000":
                counts.setdefault(y, {}).setdefault(sf + cf, set()).add(d["disasterNumber"])
        skip += len(data)
        if len(data) < 10000:
            break
    log(f"  OpenFEMA: {skip} declaration rows")
    metric("disaster_declarations", "Federal disaster declarations", "Disaster declarations", "declarations", "number", "fema-openfema",
           "disasters fema emergencies hurricanes floods storms declarations",
           "Number of separate federal disaster or emergency declarations covering the area in the year.",
           ["OpenFEMA disaster declarations. Places with no declaration in a year aren't listed rather than shown as zero.",
            "2020 is unusual: every state had a COVID-19 declaration."],
           {"county": {y: {f: len(s) for f, s in d.items()} for y, d in counts.items()},
            "state": {y: {f: len(s) for f, s in d.items()} for y, d in st_counts.items()}})


def run():
    log("[environment] EPA air, NOAA climate, FEMA hazards")
    errs = []
    for f in (epa, noaa, nri, disasters):
        try:
            f()
        except Exception as e:
            log(f"  {f.__name__} failed: {e}")
            errs.append(f"{f.__name__}: {e}")
    if len(errs) == 4:
        raise RuntimeError("; ".join(errs))


if __name__ == "__main__":
    run()

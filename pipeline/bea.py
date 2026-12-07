"""Bureau of Economic Analysis (BEA) regional accounts, from BEA's bulk CSV downloads (no key needed).

- GDP by industry, current dollars: states (SAGDP2) and counties (CAGDP2)
- Population and personal income per person: states and counties (CAINC1)

Metrics: gdp, gdp_per_capita, personal_income_per_capita, gdp_industry_share (grouped by industry).
"""
from __future__ import annotations

import csv
import io
import re
import zipfile
from collections import defaultdict

from common import STATE_BY_FIPS, groups_block, http_get, log, rnd, write_metric

BASE = "https://apps.bea.gov/regional/zip/"
FIRST_YEAR = 1969  # personal income goes back to 1969; GDP starts 1997 (states) / 2001 (counties)

SECTORS = {  # BEA description (normalized) -> industry group key
    "agriculture, forestry, fishing and hunting": "farming",
    "mining, quarrying, and oil and gas extraction": "mining",
    "utilities": "utilities", "construction": "construction", "manufacturing": "manufacturing",
    "wholesale trade": "wholesale", "retail trade": "retail", "transportation and warehousing": "transport",
    "information": "information", "finance and insurance": "finance",
    "real estate and rental and leasing": "real_estate",
    "professional, scientific, and technical services": "professional",
    "management of companies and enterprises": "management",
    "administrative and support and waste management and remediation services": "admin",
    "educational services": "education", "health care and social assistance": "health",
    "arts, entertainment, and recreation": "arts", "accommodation and food services": "hospitality",
    "other services (except government and government enterprises)": "other_services",
    "government and government enterprises": "government",
}


def _rows(zipname: str, table_prefix: str):
    blob = http_get(BASE + zipname, timeout=600)
    zf = zipfile.ZipFile(io.BytesIO(blob))
    names = [n for n in zf.namelist() if n.upper().startswith(table_prefix.upper() + "_") and "ALL_AREAS" in n.upper() and n.lower().endswith(".csv")]
    if not names:
        raise RuntimeError(f"{zipname}: no {table_prefix} ALL_AREAS file in {zf.namelist()[:12]}")
    log(f"  {zipname}: {names[0]}")
    text = zf.read(names[0]).decode("latin-1")
    for r in csv.DictReader(io.StringIO(text)):
        yield {(k or "").strip(): (v or "").strip() for k, v in r.items()}


def _fips(r):
    f = re.sub(r"\D", "", r.get("GeoFIPS", ""))
    if len(f) != 5:
        return None, None
    if f.endswith("000"):
        return ("state", f[:2]) if f[:2] in STATE_BY_FIPS else (None, None)
    return ("county", f) if f[:2] in STATE_BY_FIPS else (None, None)


def _num(v):
    try:
        return float(v.replace(",", ""))
    except (ValueError, AttributeError):
        return None  # (D) suppressed, (NA), etc.


def _years(r):
    return [k for k in r if k.isdigit() and int(k) >= FIRST_YEAR]


def _norm_desc(d):
    return re.sub(r"\s*\d+/\s*$", "", d).strip().lower()


def run():
    log("[bea] GDP by industry, personal income")
    gdp = {"state": defaultdict(dict), "county": defaultdict(dict)}
    ind = defaultdict(lambda: {"state": defaultdict(dict), "county": defaultdict(dict)})
    for zipname, prefix in (("SAGDP.zip", "SAGDP2"), ("CAGDP2.zip", "CAGDP2")):
        try:
            for r in _rows(zipname, prefix):
                lvl, f = _fips(r)
                if not lvl:
                    continue
                desc = _norm_desc(r.get("Description", ""))
                key = "total" if r.get("LineCode") == "1" or desc == "all industry total" else SECTORS.get(desc)
                if not key:
                    continue
                for y in _years(r):
                    v = _num(r[y])
                    if v is None:
                        continue
                    v *= 1000  # thousands of dollars -> dollars
                    if key == "total":
                        gdp[lvl][y][f] = v
                    else:
                        ind[key][lvl][y][f] = v
        except Exception as e:
            log(f"  {zipname} failed: {e}")
    pop = {"state": defaultdict(dict), "county": defaultdict(dict)}
    pinc = {"state": defaultdict(dict), "county": defaultdict(dict)}
    try:
        for r in _rows("CAINC1.zip", "CAINC1"):
            lvl, f = _fips(r)
            if not lvl:
                continue
            line = r.get("LineCode")
            for y in _years(r):
                v = _num(r[y])
                if v is None:
                    continue
                if line == "2":
                    pop[lvl][y][f] = v
                elif line == "3":
                    pinc[lvl][y][f] = v
    except Exception as e:
        log(f"  CAINC1.zip failed: {e}")

    if not any(gdp[l] for l in gdp):
        raise RuntimeError("no GDP rows parsed")
    per_cap = {l: {y: {f: rnd(v / pop[l][y][f], 0) for f, v in ys.items() if pop[l].get(y, {}).get(f)} for y, ys in gdp[l].items()} for l in gdp}
    shares = {}
    for k, lv in ind.items():
        shares[k] = {l: {y: {f: rnd(100 * v / gdp[l][y][f], 2) for f, v in ys.items() if gdp[l].get(y, {}).get(f)} for y, ys in lv[l].items()} for l in lv}
    notes = ["Bureau of Economic Analysis estimates, in current dollars (not adjusted for inflation)."]
    write_metric({"id": "gdp", "name": "GDP (economic output)", "short": "GDP", "unit": "USD", "format": "currency", "source": "bea",
                  "tags": ["gdp", "economy", "economic output", "production", "income", "business"],
                  "description": "Gross domestic product: the value of everything produced in the area in a year.",
                  "notes": notes, "levels": {l: dict(v) for l, v in gdp.items()}})
    write_metric({"id": "gdp_per_capita", "name": "GDP per person", "short": "GDP per person", "unit": "USD per person", "format": "currency",
                  "source": "bea", "tags": ["gdp", "economy", "per capita", "productivity", "wealth"],
                  "description": "GDP divided by population. Places with lots of commuters or headquarters can look high.",
                  "notes": notes, "levels": per_cap})
    write_metric({"id": "personal_income_per_capita", "name": "Personal income per person", "short": "Income per person",
                  "unit": "USD per person", "format": "currency", "source": "bea",
                  "tags": ["income", "personal income", "per capita", "wages", "earnings", "money"],
                  "description": "All income residents receive (wages, business income, investments, Social Security and other benefits) divided by population.",
                  "notes": notes, "levels": {l: dict(v) for l, v in pinc.items()}})
    write_metric({"id": "gdp_industry_share", "name": "Share of the economy (GDP) by industry", "short": "GDP by industry",
                  "unit": "% of GDP", "format": "percent", "source": "bea",
                  "tags": ["gdp", "economy", "industry", "industries", "sector", "farming", "agriculture", "manufacturing", "mining", "oil",
                           "tourism", "tech", "jobs", "business"],
                  "description": "How much of the area's economic output comes from each industry.",
                  "notes": notes + ["Real estate looks large everywhere because it includes the rental value of owner-occupied homes.",
                                    "Many county figures are withheld by BEA to protect business confidentiality, so some counties are missing an industry."],
                  "levels": {l: dict(v) for l, v in gdp.items() if False},
                  "groups": groups_block({"industry": shares})})


if __name__ == "__main__":
    run()

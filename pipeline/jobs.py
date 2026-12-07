"""Jobs, business and income:
- Bureau of Labor Statistics, Local Area Unemployment Statistics: annual county unemployment (bulk files)
- Census County Business Patterns: number of businesses by type (API, Census key)
- IRS Statistics of Income: average income per tax return, share of returns claiming the EITC (bulk CSV)
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import json
import os
import re

from common import STATE_BY_FIPS, http_get, latest_pop, log, metric, rnd

BLS_UA = {"User-Agent": "data-splicer/0.1 (public data comparison site; https://github.com/Subspacing/public-data-aggregator)",
          "Accept": "*/*", "Accept-Language": "en-US"}


def bls():
    import openpyxl
    email = os.environ.get("BLS_CONTACT_EMAIL", "").strip()
    if email:
        BLS_UA["User-Agent"] = f"data-splicer/0.1 ({email}; https://github.com/Subspacing/public-data-aggregator)"
        BLS_UA["From"] = email
    this = dt.date.today().year
    lf, un = {"county": {}, "state": {}}, {"county": {}, "state": {}}
    got = []
    for y in range(1990, this):
        url = f"https://www.bls.gov/lau/laucnty{str(y)[2:]}.xlsx"
        try:
            blob = http_get(url, headers=BLS_UA, timeout=120, retries=2)
        except Exception as e:
            log(f"  BLS {y}: {e}")
            if "403" in str(e):
                raise RuntimeError("BLS refused the download (HTTP 403). Set the BLS_CONTACT_EMAIL repository variable to a contact email.")
            continue
        ws = openpyxl.load_workbook(io.BytesIO(blob), read_only=True, data_only=True).worksheets[0]
        for row in ws.iter_rows(values_only=True):
            cells = [c for c in row]
            if len(cells) < 10 or not str(cells[1] or "").strip().isdigit() or not str(cells[2] or "").strip().isdigit():
                continue
            sf, cf = str(cells[1]).strip().zfill(2), str(cells[2]).strip().zfill(3)
            if sf not in STATE_BY_FIPS:
                continue
            nums = [c for c in cells[5:] if isinstance(c, (int, float))]
            if len(nums) < 4:
                continue
            labor, _emp, unemp = nums[0], nums[1], nums[2]
            f = sf + cf
            lf["county"].setdefault(y, {})[f] = labor
            un["county"].setdefault(y, {})[f] = unemp
            lf["state"].setdefault(y, {})[sf] = lf["state"].get(y, {}).get(sf, 0) + labor
            un["state"].setdefault(y, {})[sf] = un["state"].get(y, {}).get(sf, 0) + unemp
        got.append(y)
    if not got:
        raise RuntimeError("no BLS files downloaded")
    rate = {lvl: {y: {f: rnd(100 * un[lvl][y][f] / v, 1) for f, v in ys.items() if v} for y, ys in lf[lvl].items()} for lvl in lf}
    metric("unemployment_rate", "Unemployment rate", "Unemployment", "% of labor force", "percent", "bls-laus",
           "jobs unemployment unemployed employment work labor economy",
           "Share of people in the labor force (working or looking for work) who don't have a job. Annual average.",
           [f"Bureau of Labor Statistics, Local Area Unemployment Statistics, {got[0]}–{got[-1]} annual averages.",
            "State figures are the sum of their counties."], rate)


CBP = [  # NAICS 2022 code, NAICS 2017 code, id, name, short, words
    ("445110", "445110", "grocery", "Grocery stores & supermarkets", "Grocery stores", "grocery stores supermarkets food"),
    ("445131", "445120", "convenience", "Convenience stores", "Convenience stores", "convenience stores corner store"),
    ("445320", "445310", "liquor", "Liquor stores", "Liquor stores", "liquor stores alcohol beer wine"),
    ("722511", "722511", "restaurants", "Sit-down restaurants", "Restaurants", "restaurants dining"),
    ("722513", "722513", "fast_food", "Fast-food restaurants", "Fast food", "fast food burgers takeout"),
    ("722410", "722410", "bars", "Bars & taverns", "Bars", "bars taverns pubs drinking"),
    ("456110", "446110", "pharmacies", "Pharmacies & drug stores", "Pharmacies", "pharmacy pharmacies drug stores"),
    ("459110", "451110", "sporting_goods", "Sporting goods stores (including gun shops)", "Sporting goods & gun shops",
     "sporting goods gun shops guns firearms hunting"),
    ("522110", "522110", "banks", "Bank branches", "Banks", "banks banking branches"),
    ("813110", "813110", "religious_orgs", "Churches & religious organizations", "Churches & religious orgs", "churches religious congregations worship"),
    ("713940", "713940", "gyms", "Gyms & fitness centers", "Gyms", "gyms fitness exercise"),
    ("713210", "713210", "casinos", "Casinos", "Casinos", "casinos gambling"),
]


def cbp():
    key = os.environ.get("CENSUS_API_KEY")
    if not key:
        raise RuntimeError("CENSUS_API_KEY not set")
    this = dt.date.today().year
    pop = latest_pop()
    for y in range(this - 2, this - 6, -1):
        for var in ("NAICS2022", "NAICS2017"):
            try:
                http_get(f"https://api.census.gov/data/{y}/cbp?get=ESTAB&for=state:06&{var}=722511&key={key}", timeout=60)
                year, naics_var = y, var
                break
            except Exception:
                continue
        else:
            continue
        break
    else:
        raise RuntimeError("no County Business Patterns year reachable")
    log(f"  CBP {year} ({naics_var})")
    for code22, code17, mid, name, short, words in CBP:
        code = code22 if naics_var == "NAICS2022" else code17
        lv = {}
        for lvl, geo in (("county", "county:*&in=state:*"), ("state", "state:*")):
            try:
                rows = json.loads(http_get(f"https://api.census.gov/data/{year}/cbp?get=ESTAB&for={geo}&{naics_var}={code}&key={key}", timeout=120))
            except Exception as e:
                log(f"  CBP {mid} {lvl}: {e}")
                continue
            head = rows[0]
            vals = {}
            for r in rows[1:]:
                d = dict(zip(head, r))
                if d["state"] not in STATE_BY_FIPS:
                    continue
                f = d["state"] + d["county"] if lvl == "county" else d["state"]
                p = pop.get(f)
                try:
                    n = float(d["ESTAB"])
                except (TypeError, ValueError):
                    continue
                if p:
                    vals[f] = rnd(n / p * 1e4, 2)
            lv[lvl] = {year: vals}
        metric(f"biz_{mid}_rate", f"{name} per 10,000 residents", short, "per 10k residents", "rate", "census-cbp",
               "business businesses stores " + words, f"Number of {name.lower()} per 10,000 residents.",
               [f"Census County Business Patterns, {year}: business locations with paid employees (one-person businesses aren't counted).",
                "Places with no such business aren't listed rather than shown as zero."], lv)


def irs():
    this = dt.date.today().year
    for y in range(this - 2, this - 6, -1):
        url = f"https://www.irs.gov/pub/irs-soi/{str(y)[2:]}incyallnoagi.csv"
        try:
            text = http_get(url, timeout=180).decode("latin-1")
            break
        except Exception as e:
            log(f"  IRS {y}: {e}")
    else:
        raise RuntimeError("no IRS county file found")
    log(f"  IRS SOI county {y}")
    agi, eitc = {"county": {}, "state": {}}, {"county": {}, "state": {}}
    for r in csv.DictReader(io.StringIO(text)):
        r = {k.strip().upper(): (v or "").strip() for k, v in r.items() if k}
        sf, cf = r.get("STATEFIPS", "").zfill(2), r.get("COUNTYFIPS", "").zfill(3)
        if sf not in STATE_BY_FIPS:
            continue
        lvl, f = ("state", sf) if cf == "000" else ("county", sf + cf)
        try:
            n1, a = float(r["N1"]), float(r["A00100"])
        except (KeyError, ValueError):
            continue
        if n1:
            agi[lvl][f] = rnd(a * 1000 / n1, 0)
            try:
                eitc[lvl][f] = rnd(100 * float(r["N59660"]) / n1, 2)
            except (KeyError, ValueError):
                pass
    notes = [f"IRS Statistics of Income, county data for tax year {y}."]
    metric("agi_per_return", "Average income per tax return", "Income per tax return", "USD per return", "currency", "irs-soi",
           "income taxes irs adjusted gross income earnings money", "Average adjusted gross income reported on individual tax returns.",
           notes + ["An average, so a few very high incomes pull it up (unlike a median)."], {l: {y: v} for l, v in agi.items()})
    metric("eitc_share", "Tax returns claiming the Earned Income Tax Credit", "EITC claims", "% of tax returns", "percent", "irs-soi",
           "eitc earned income tax credit low income working poor taxes", "Share of tax returns claiming the EITC, a credit for low- and moderate-income workers.",
           notes, {l: {y: v} for l, v in eitc.items()})


def run():
    log("[jobs] BLS unemployment, County Business Patterns, IRS income")
    errs = []
    for f in (bls, cbp, irs):
        try:
            f()
        except Exception as e:
            log(f"  {f.__name__} failed: {e}")
            errs.append(f"{f.__name__}: {e}")
    if len(errs) == 3:
        raise RuntimeError("; ".join(errs))
    if errs:
        log("  partial: " + "; ".join(errs))


if __name__ == "__main__":
    run()

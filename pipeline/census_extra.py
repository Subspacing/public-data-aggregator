"""More Census Bureau American Community Survey (5-year) measures, counties and states.

Education, veterans, born abroad, language, commute, internet, work from home, renters, median age,
uninsured, disability, same-sex couple households.
"""
from __future__ import annotations

import datetime as dt
import json
import os

from common import STATE_BY_FIPS, http_get, log, metric, rnd

DETAIL = {
    "edu_total": "B15003_001E", "hs": [f"B15003_{n:03d}E" for n in range(17, 26)], "ba": [f"B15003_{n:03d}E" for n in range(22, 26)],
    "vet_total": "B21001_001E", "vet": "B21001_002E",
    "fb_total": "B05002_001E", "fb": "B05002_013E",
    "lang_total": "C16001_001E", "lang_en": "C16001_002E",  # C16001 is published for every county
    "commute_agg": "B08013_001E", "commuters": "B08303_001E",
    "bb_total": "B28002_001E", "bb": "B28002_004E",
    "wfh_total": "B08301_001E", "wfh": "B08301_021E",
    "ten_total": "B25003_001E", "rent": "B25003_003E",
    "age": "B01002_001E", "hh": "B11001_001E",
}
SUBJECT = {"uninsured": "S2701_C05_001E", "disability": "S1810_C03_001E"}


def _flat(v):
    """Logical names ('vet') or codes ('B21001_002E') -> list of Census variable codes."""
    out = []
    for x in (v if isinstance(v, list) else [v]):
        y = DETAIL.get(x, x)
        out.extend(y if isinstance(y, list) else [y])
    return out


def _get(url):
    body = http_get(url, timeout=180).decode("utf-8", "replace")
    try:
        rows = json.loads(body)
    except json.JSONDecodeError:
        raise RuntimeError(f"Census API did not return data: {body[:120]!r}")
    return [dict(zip(rows[0], r)) for r in rows[1:]]


def _num(v):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return None if x < 0 else x


def _same_sex_vars(year, key):
    """Find the same-sex couple household variables in table B11009 by their labels."""
    try:
        g = json.loads(http_get(f"https://api.census.gov/data/{year}/acs/acs5/groups/B11009.json?key={key}", timeout=60))
        out = [k for k, v in g["variables"].items() if k.endswith("E") and "same-sex" in v["label"].lower()
               and v["label"].rstrip(":").lower().endswith(("same-sex", "same-sex married couple", "same-sex unmarried partner"))]
        log(f"  same-sex variables: {out}")
        return out
    except Exception as e:
        log(f"  B11009 lookup failed: {e}")
        return []


def run():
    key = os.environ.get("CENSUS_API_KEY")
    if not key:
        raise RuntimeError("CENSUS_API_KEY not set")
    log("[census_extra] more ACS measures")
    this = dt.date.today().year
    for year in range(this - 1, this - 4, -1):
        try:
            _get(f"https://api.census.gov/data/{year}/acs/acs5?get=NAME&for=state:06&key={key}")
            break
        except Exception:
            continue
    log(f"  ACS {year}")
    ss = _same_sex_vars(year, key)
    dvars = sorted({x for v in DETAIL.values() for x in _flat(v)} | set(ss))
    data = {"county": {}, "state": {}}
    for lvl, geo in (("county", "county:*&in=state:*"), ("state", "state:*")):
        for i in range(0, len(dvars), 45):
            chunk = dvars[i:i + 45]
            for r in _get(f"https://api.census.gov/data/{year}/acs/acs5?get={','.join(chunk)}&for={geo}&key={key}"):
                if r["state"] not in STATE_BY_FIPS:
                    continue
                f = r["state"] + r["county"] if lvl == "county" else r["state"]
                data[lvl].setdefault(f, {}).update({k: _num(r.get(k)) for k in chunk})
        try:
            for r in _get(f"https://api.census.gov/data/{year}/acs/acs5/subject?get={','.join(SUBJECT.values())}&for={geo}&key={key}"):
                if r["state"] not in STATE_BY_FIPS:
                    continue
                f = r["state"] + r["county"] if lvl == "county" else r["state"]
                data[lvl].setdefault(f, {}).update({k: _num(r.get(v)) for k, v in SUBJECT.items()})
        except Exception as e:
            log(f"  subject tables failed at {lvl}: {e}")

    ss_keys = ss

    def share(num_keys, den_key, invert=False):
        out = {}
        for lvl, rows in data.items():
            vals = {}
            for f, r in rows.items():
                d = r.get(_flat(den_key)[0])
                codes = _flat(num_keys)
                present = [r.get(k) for k in codes if r.get(k) is not None]
                n = sum(present) if present and (len(present) == len(codes) or num_keys is ss_keys) else None
                if d and n is not None:
                    vals[f] = rnd(100 * ((d - n) if invert else n) / d, 2)
            out[lvl] = {year: vals}
        return out

    def plain(k, scale=1.0):
        k = _flat(k)[0] if k in DETAIL else k
        return {lvl: {year: {f: rnd(r[k] * scale, 2) for f, r in rows.items() if r.get(k) is not None}} for lvl, rows in data.items()}

    span = f"ACS 5-year estimates for {year - 4}–{year}, filed under {year}."
    src = "census-acs"
    metric("college_degree_share", "Adults with a bachelor's degree or higher", "College degree", "% of adults 25+", "percent", src,
           "education college degree bachelor university schooling", "Share of adults 25 and older with at least a bachelor's degree.", [span],
           share(DETAIL["ba"], "edu_total"))
    metric("high_school_share", "Adults with a high school diploma or more", "High school diploma", "% of adults 25+", "percent", src,
           "education high school diploma ged graduation schooling", "Share of adults 25 and older with a high school diploma, GED or more.", [span],
           share(DETAIL["hs"], "edu_total"))
    metric("veterans_share", "Veterans", "Veterans", "% of adults", "percent", src, "veterans military armed forces service members",
           "Share of civilian adults (18+) who are military veterans.", [span], share("vet", "vet_total"))
    metric("foreign_born_share", "Born outside the U.S.", "Born abroad", "% of residents", "percent", src,
           "foreign born immigrants immigration born abroad", "Share of residents born outside the United States (citizens and non-citizens).",
           [span], share("fb", "fb_total"))
    metric("non_english_share", "Speak a language other than English at home", "Non-English at home", "% of residents 5+", "percent", src,
           "language spanish non-english bilingual speak", "Share of residents 5 and older who speak a language other than English at home.",
           [span], share("lang_en", "lang_total", invert=True))
    ca, cw = DETAIL["commute_agg"], DETAIL["commuters"]
    commute = {lvl: {year: {f: rnd(r[ca] / r[cw], 1) for f, r in rows.items()
                            if r.get(ca) is not None and r.get(cw)}} for lvl, rows in data.items()}
    metric("commute_minutes", "Average commute time", "Commute time", "minutes one way", "number", src,
           "commute commuting travel time traffic driving", "Average one-way travel time to work, for workers who don't work from home.",
           [span], commute)
    metric("broadband_share", "Households with broadband internet", "Broadband internet", "% of households", "percent", src,
           "internet broadband online connectivity", "Share of households with a broadband internet subscription of any type.", [span],
           share("bb", "bb_total"))
    metric("work_from_home_share", "Work from home", "Work from home", "% of workers", "percent", src,
           "work from home remote work telework", "Share of workers 16 and older who usually work from home.", [span], share("wfh", "wfh_total"))
    metric("renter_share", "Households that rent", "Renters", "% of households", "percent", src, "renters renting tenants housing rent",
           "Share of occupied homes that are rented rather than owned.", [span], share("rent", "ten_total"))
    metric("median_age", "Median age", "Median age", "years", "number", src, "age median age older younger aging",
           "Half of residents are older than this, half younger.", [span], plain("age"))
    metric("uninsured_share", "No health insurance", "Uninsured", "% of residents", "percent", src, "health insurance uninsured coverage",
           "Share of residents (not in institutions) without health insurance.", [span], plain("uninsured"))
    metric("disability_share", "People with a disability", "Disability", "% of residents", "percent", src, "disability disabled",
           "Share of residents (not in institutions) with a hearing, vision, mental, walking, self-care or independent-living difficulty.",
           [span], plain("disability"))
    if ss:
        metric("same_sex_couples_share", "Same-sex couple households", "Same-sex couples", "% of households", "percent", src,
               "same-sex couples gay lesbian lgbt lgbtq married partners", "Share of all households that are a same-sex married or unmarried couple.",
               [span, "Counts couples only; it isn't a measure of how many residents are gay, lesbian or bisexual.",
                "State level only: the Census Bureau doesn't publish this table for counties."], share(ss, "hh"))


if __name__ == "__main__":
    run()

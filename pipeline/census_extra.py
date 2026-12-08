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


FIRST_YEAR = 2009   # first ACS 5-year edition


def _tables(codes):
    """Group variable codes by Census table, so one table missing in an early year doesn't lose the rest."""
    out = {}
    for c in codes:
        out.setdefault(c.split("_")[0], []).append(c)
    return out


def _fetch_year(year, key, ss):
    """{level: {fips: {variable: value}}} for one ACS 5-year edition; tables that don't exist that year are skipped."""
    data = {"county": {}, "state": {}}
    dvars = sorted({x for v in DETAIL.values() for x in _flat(v)} | set(ss))
    skipped = []
    for lvl, geo in (("county", "county:*&in=state:*"), ("state", "state:*")):
        for table, codes in _tables(dvars).items():
            try:
                for r in _get(f"https://api.census.gov/data/{year}/acs/acs5?get={','.join(codes)}&for={geo}&key={key}"):
                    if r["state"] not in STATE_BY_FIPS:
                        continue
                    f = r["state"] + r["county"] if lvl == "county" else r["state"]
                    data[lvl].setdefault(f, {}).update({k: _num(r.get(k)) for k in codes})
            except Exception as e:
                if table not in skipped:
                    skipped.append(table)
        if year >= 2017:   # the subject-table column layout used below is the one from 2017 on
            try:
                for r in _get(f"https://api.census.gov/data/{year}/acs/acs5/subject?get={','.join(SUBJECT.values())}&for={geo}&key={key}"):
                    if r["state"] not in STATE_BY_FIPS:
                        continue
                    f = r["state"] + r["county"] if lvl == "county" else r["state"]
                    data[lvl].setdefault(f, {}).update({k: _num(r.get(v)) for k, v in SUBJECT.items()})
            except Exception as e:
                log(f"  {year}: subject tables failed at {lvl}: {e}")
    if skipped:
        log(f"  {year}: tables not available: {', '.join(skipped)}")
    return data


def _compute(year, data, ss):
    """All measures for one edition -> {metric_id: {level: {fips: value}}}."""
    def share(num_keys, den_key, invert=False):
        out = {}
        for lvl, rows in data.items():
            vals = {}
            for f, r in rows.items():
                d = r.get(_flat(den_key)[0])
                codes = _flat(num_keys)
                present = [r.get(k) for k in codes if r.get(k) is not None]
                n = sum(present) if present and (len(present) == len(codes) or num_keys is ss) else None
                if d and n is not None:
                    vals[f] = rnd(100 * ((d - n) if invert else n) / d, 2)
            out[lvl] = vals
        return out

    def plain(k):
        k = _flat(k)[0] if k in DETAIL else k
        return {lvl: {f: rnd(r[k], 2) for f, r in rows.items() if r.get(k) is not None} for lvl, rows in data.items()}

    ca, cw = DETAIL["commute_agg"], DETAIL["commuters"]
    res = {
        "college_degree_share": share(DETAIL["ba"], "edu_total"),
        "high_school_share": share(DETAIL["hs"], "edu_total"),
        "veterans_share": share("vet", "vet_total"),
        "foreign_born_share": share("fb", "fb_total"),
        "non_english_share": share("lang_en", "lang_total", invert=True),
        "commute_minutes": {lvl: {f: rnd(r[ca] / r[cw], 1) for f, r in rows.items() if r.get(ca) is not None and r.get(cw)} for lvl, rows in data.items()},
        "broadband_share": share("bb", "bb_total"),
        "work_from_home_share": share("wfh", "wfh_total"),
        "renter_share": share("rent", "ten_total"),
        "median_age": plain("age"),
        "uninsured_share": plain("uninsured") if year >= 2017 else {"county": {}, "state": {}},
        "disability_share": plain("disability") if year >= 2017 else {"county": {}, "state": {}},
    }
    if ss:
        res["same_sex_couples_share"] = share(ss, "hh")
    return res


def run():
    key = os.environ.get("CENSUS_API_KEY")
    if not key:
        raise RuntimeError("CENSUS_API_KEY not set")
    log("[census_extra] more ACS measures, every edition since 2009")
    this = dt.date.today().year
    latest = None
    for y in range(this - 1, this - 4, -1):
        try:
            _get(f"https://api.census.gov/data/{y}/acs/acs5?get=NAME&for=state:06&key={key}")
            latest = y
            break
        except Exception:
            continue
    if latest is None:
        raise RuntimeError("no ACS 5-year edition reachable")
    acc = {}   # metric id -> {level: {year: {fips: value}}}
    for year in range(latest, FIRST_YEAR - 1, -1):
        ss = _same_sex_vars(year, key)
        try:
            data = _fetch_year(year, key, ss)
            res = _compute(year, data, ss)
        except Exception as e:
            log(f"  ACS {year}: skipped ({e})")
            continue
        n = {k: len(v.get("county", {})) for k, v in res.items()}
        log(f"  ACS {year}: counties per measure {n}")
        for mid, lv in res.items():
            for lvl, vals in lv.items():
                if vals:
                    acc.setdefault(mid, {}).setdefault(lvl, {})[str(year)] = vals
    span = "ACS 5-year estimates: each year's figures cover that year and the four before it."
    src = "census-acs"
    META = [
        ("college_degree_share", "Adults with a bachelor's degree or higher", "College degree", "% of adults 25+", "education college degree bachelor university schooling", "Share of adults 25 and older with at least a bachelor's degree.", []),
        ("high_school_share", "Adults with a high school diploma or more", "High school diploma", "% of adults 25+", "education high school diploma ged graduation schooling", "Share of adults 25 and older with a high school diploma, GED or more.", []),
        ("veterans_share", "Veterans", "Veterans", "% of adults", "veterans military armed forces service members", "Share of civilian adults (18+) who are military veterans.", []),
        ("foreign_born_share", "Born outside the U.S.", "Born abroad", "% of residents", "foreign born immigrants immigration born abroad", "Share of residents born outside the United States (citizens and non-citizens).", []),
        ("non_english_share", "Speak a language other than English at home", "Non-English at home", "% of residents 5+", "language spanish non-english bilingual speak", "Share of residents 5 and older who speak a language other than English at home.", []),
        ("commute_minutes", "Average commute time", "Commute time", "minutes one way", "commute commuting travel time traffic driving", "Average one-way travel time to work, for workers who don't work from home.", []),
        ("broadband_share", "Households with broadband internet", "Broadband internet", "% of households", "internet broadband online connectivity", "Share of households with a broadband internet subscription of any type.", []),
        ("work_from_home_share", "Work from home", "Work from home", "% of workers", "work from home remote work telework", "Share of workers 16 and older who usually work from home.", []),
        ("renter_share", "Households that rent", "Renters", "% of households", "renters renting tenants housing rent", "Share of occupied homes that are rented rather than owned.", []),
        ("median_age", "Median age", "Median age", "years", "age median age older younger aging", "Half of residents are older than this, half younger.", []),
        ("uninsured_share", "No health insurance", "Uninsured", "% of residents", "health insurance uninsured coverage", "Share of residents (not in institutions) without health insurance.", ["Available from 2017 on."]),
        ("disability_share", "People with a disability", "Disability", "% of residents", "disability disabled", "Share of residents (not in institutions) with a hearing, vision, mental, walking, self-care or independent-living difficulty.", ["Available from 2017 on."]),
        ("same_sex_couples_share", "Same-sex couple households", "Same-sex couples", "% of households", "same-sex couples gay lesbian lgbt lgbtq married partners", "Share of all households that are a same-sex married or unmarried couple.",
         ["Counts couples only; it isn't a measure of how many residents are gay, lesbian or bisexual.", "State level only: the Census Bureau doesn't publish this table for counties."]),
    ]
    for mid, name, short, unit, tags, desc, extra in META:
        levels = acc.get(mid)
        if not levels:
            log(f"  {mid}: no data")
            continue
        fmt = "number" if unit in ("years", "minutes one way") else "percent"
        metric(mid, name, short, unit, fmt, src, tags, desc, [span] + extra, levels)


if __name__ == "__main__":
    run()

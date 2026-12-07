"""Shared helpers for the ingest pipeline: HTTP, paths, geography tables, metric output."""
from __future__ import annotations

import datetime as dt
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SITE_DATA = ROOT / "site" / "data"
METRICS_DIR = SITE_DATA / "metrics"
GEO_DIR = SITE_DATA / "geo"
CACHE = ROOT / "cache"

UA = "data-splicer/0.1 (+https://github.com/Subspacing/public-data-aggregator)"

# 50 states + DC. (fips, abbr, name)
STATES = [
    ("01", "AL", "Alabama"), ("02", "AK", "Alaska"), ("04", "AZ", "Arizona"), ("05", "AR", "Arkansas"),
    ("06", "CA", "California"), ("08", "CO", "Colorado"), ("09", "CT", "Connecticut"), ("10", "DE", "Delaware"),
    ("11", "DC", "District of Columbia"), ("12", "FL", "Florida"), ("13", "GA", "Georgia"), ("15", "HI", "Hawaii"),
    ("16", "ID", "Idaho"), ("17", "IL", "Illinois"), ("18", "IN", "Indiana"), ("19", "IA", "Iowa"),
    ("20", "KS", "Kansas"), ("21", "KY", "Kentucky"), ("22", "LA", "Louisiana"), ("23", "ME", "Maine"),
    ("24", "MD", "Maryland"), ("25", "MA", "Massachusetts"), ("26", "MI", "Michigan"), ("27", "MN", "Minnesota"),
    ("28", "MS", "Mississippi"), ("29", "MO", "Missouri"), ("30", "MT", "Montana"), ("31", "NE", "Nebraska"),
    ("32", "NV", "Nevada"), ("33", "NH", "New Hampshire"), ("34", "NJ", "New Jersey"), ("35", "NM", "New Mexico"),
    ("36", "NY", "New York"), ("37", "NC", "North Carolina"), ("38", "ND", "North Dakota"), ("39", "OH", "Ohio"),
    ("40", "OK", "Oklahoma"), ("41", "OR", "Oregon"), ("42", "PA", "Pennsylvania"), ("44", "RI", "Rhode Island"),
    ("45", "SC", "South Carolina"), ("46", "SD", "South Dakota"), ("47", "TN", "Tennessee"), ("48", "TX", "Texas"),
    ("49", "UT", "Utah"), ("50", "VT", "Vermont"), ("51", "VA", "Virginia"), ("53", "WA", "Washington"),
    ("54", "WV", "West Virginia"), ("55", "WI", "Wisconsin"), ("56", "WY", "Wyoming"),
]
STATE_BY_FIPS = {f: (a, n) for f, a, n in STATES}
FIPS_BY_ABBR = {a: f for f, a, n in STATES}
FIPS_BY_NAME = {n.lower(): f for f, a, n in STATES}


def log(*args):
    print(*args, file=sys.stderr, flush=True)


def now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()


def http_get(url: str, headers: dict | None = None, timeout: int = 180, retries: int = 3) -> bytes:
    """GET with retries. Raises the last error. 4xx (except 429) are not retried."""
    hdrs = {"User-Agent": UA, "Accept": "*/*"}
    hdrs.update(headers or {})
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=hdrs)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            last = e
            if e.code != 429 and 400 <= e.code < 500:
                raise
            time.sleep(5 * (attempt + 1))
        except Exception as e:  # network hiccup
            last = e
            time.sleep(5 * (attempt + 1))
    raise last  # type: ignore[misc]


def http_json(url: str, headers: dict | None = None, **kw):
    return json.loads(http_get(url, headers=headers, **kw).decode("utf-8"))


def read_json(path: Path, default=None):
    try:
        return json.loads(path.read_text())
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def write_json(path: Path, obj, compact: bool = True):
    path.parent.mkdir(parents=True, exist_ok=True)
    if compact:
        path.write_text(json.dumps(obj, separators=(",", ":"), sort_keys=True))
    else:
        path.write_text(json.dumps(obj, indent=2, sort_keys=True))


def rnd(v, digits=2):
    if v is None:
        return None
    return round(float(v), digits)


def write_metric(metric: dict):
    """metric = {id, name, short, unit, format, source, description, notes, levels:{level:{year:{fips:value}}}}"""
    metric["updated"] = now_iso()
    # drop empty years / levels
    levels = {}
    for lvl, years in metric["levels"].items():
        ys = {str(y): vals for y, vals in years.items() if vals}
        if ys:
            levels[lvl] = ys
    metric["levels"] = levels
    write_json(METRICS_DIR / f"{metric['id']}.json", metric)
    counts = {l: {y: len(v) for y, v in ys.items()} for l, ys in levels.items()}
    log(f"  wrote metric {metric['id']}: {counts}")


_COUNTY_SUFFIXES = [
    " CITY AND BOROUGH", " CENSUS AREA", " MUNICIPALITY", " BOROUGH", " COUNTY", " PARISH", " PLANNING REGION",
]


def norm_county(name: str) -> str:
    """Normalize a county name for matching across sources ('St. Louis County' -> 'SAINTLOUIS')."""
    s = name.upper().split(",")[0].strip()
    s = s.replace("ST. ", "SAINT ").replace("STE. ", "SAINTE ").replace("ST ", "SAINT ")
    for suf in _COUNTY_SUFFIXES:
        if s.endswith(suf):
            s = s[: -len(suf)]
            break
    return re.sub(r"[^A-Z0-9]", "", s)


def county_lookup() -> dict:
    """{state_fips: {normalized_name: county_fips}} from the geo table written by census.py."""
    counties = read_json(GEO_DIR / "counties.json", {})
    out: dict = {}
    for fips, c in counties.items():
        out.setdefault(fips[:2], {})[norm_county(c["name"])] = fips
    return out


# Group (breakdown) dimensions shared by every source, so cards line up across datasets.
# Race follows Census "race alone" and FBI race categories; Hispanic/Latino is an ethnicity that
# overlaps every race, so it's its own dimension.
GROUP_DIMS = {
    "race": ("Race", {"white": "White", "black": "Black", "aian": "American Indian / Alaska Native",
                      "asian": "Asian", "nhpi": "Native Hawaiian / Pacific Islander"}),
    "ethnicity": ("Ethnicity", {"hispanic": "Hispanic / Latino"}),
    "sex": ("Sex", {"male": "Male", "female": "Female"}),
    "industry": ("Industry", {
        "farming": "Farming, forestry & fishing", "mining": "Mining, oil & gas", "utilities": "Utilities",
        "construction": "Construction", "manufacturing": "Manufacturing", "wholesale": "Wholesale trade",
        "retail": "Retail", "transport": "Transportation & warehousing", "information": "Tech, media & telecom",
        "finance": "Finance & insurance", "real_estate": "Real estate", "professional": "Professional & technical services",
        "management": "Corporate headquarters", "admin": "Business support services", "education": "Private education",
        "health": "Health care", "arts": "Arts & recreation", "hospitality": "Hotels & restaurants",
        "other_services": "Other services", "government": "Government & military"}),
}


def groups_block(values: dict) -> dict:
    """values = {dim: {group: {level: {year: {fips: v}}}}} -> metric 'groups' block with labels."""
    out = {}
    for dim, gs in values.items():
        label, names = GROUP_DIMS[dim]
        vals = {g: {"label": names[g], "levels": lv} for g, lv in gs.items() if any(lv.values())}
        if vals:
            out[dim] = {"label": label, "values": vals}
    return out


GROUP_DIMS["religion"] = ("Religion", {
    "evangelical": "Evangelical Protestant", "mainline": "Mainline Protestant", "black_protestant": "Black Protestant",
    "catholic": "Catholic", "orthodox": "Orthodox Christian", "lds": "Latter-day Saints (Mormon)",
    "jewish": "Jewish", "muslim": "Muslim", "other": "Other religions"})


def state_rollup(county_vals: dict, weights: dict | None = None) -> dict:
    """County values -> state values: weighted average (weights = e.g. population) or plain sum when weights is None."""
    num, den = {}, {}
    for f, v in county_vals.items():
        if v is None:
            continue
        s = f[:2]
        if weights is None:
            num[s] = num.get(s, 0) + v
            den[s] = 1
        else:
            w = weights.get(f)
            if not w:
                continue
            num[s] = num.get(s, 0) + v * w
            den[s] = den.get(s, 0) + w
    return {s: (num[s] if weights is None else num[s] / den[s]) for s in num if den.get(s)}


def latest_pop() -> dict:
    """{fips: population} for counties and states, from the population metric."""
    m = read_json(METRICS_DIR / "population.json", {})
    out = {}
    for lvl in ("county", "state"):
        ys = m.get("levels", {}).get(lvl) or {}
        if ys:
            out.update(ys[max(ys)])
    return out


def metric(id, name, short, unit, fmt, source, tags, description, notes, levels, groups=None):
    m = {"id": id, "name": name, "short": short, "unit": unit, "format": fmt, "source": source,
         "tags": tags if isinstance(tags, list) else tags.split(), "description": description, "notes": notes,
         "levels": levels}
    if groups:
        m["groups"] = groups
    write_metric(m)

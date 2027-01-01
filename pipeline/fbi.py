"""FBI Crime Data Explorer (UCR Summary Reporting System) via api.usa.gov/crime/fbi/cde.

The API is per police agency, rate-limited (1,000 requests/hour with a free api.data.gov key,
far less with DEMO_KEY). So this connector is incremental: each run spends a request budget,
stores compact yearly results in cache/fbi/, and rebuilds the metrics from whatever is cached.
Coverage grows run by run until every agency is fetched, then it only refreshes stale entries.

County rates = sum of offenses reported by every local agency assigned to the county
             / county population (Census) x 100,000.
A county-year is published only when the reporting agencies cover >= 85% of the county's population
(using the populations the FBI attaches to each agency) and no agency in the county is still unfetched.
State-run, university, tribal and federal agencies are skipped: they have no resident population,
and their crimes are usually also inside a local agency's area.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import time
import urllib.error
from collections import defaultdict

import fbi_groups

from common import (CACHE, FIPS_BY_ABBR, GEO_DIR, STATES, county_lookup, http_json, log, norm_county,
                    now_iso, read_json, rnd, write_json, write_metric)

BASE = "https://api.usa.gov/crime/fbi/cde"
OFFENSES = {"V": "violent", "P": "property"}
# specific crimes: state level only (by county they'd multiply the agency fetching by five)
STATE_OFFENSES = {"HOM": ("murder", "Murder", "Murder and non-negligent manslaughter", "murder homicide killing killings"),
                  "RPE": ("rape", "Rape", "Rape", "rape sexual assault sex crime"),
                  "ROB": ("robbery", "Robbery", "Robbery (taking property by force or threat)", "robbery robberies mugging holdup"),
                  "ASS": ("assault", "Aggravated assault", "Aggravated assault (an attack causing serious injury or using a weapon)", "assault aggravated attack"),
                  "BUR": ("burglary", "Burglary", "Burglary (breaking into a building to commit a crime)", "burglary break-in break in"),
                  "LAR": ("theft", "Theft", "Larceny-theft (theft without force, like shoplifting or stealing from cars)", "theft larceny stealing shoplifting"),
                  "MVT": ("car_theft", "Car theft", "Motor vehicle theft", "car theft auto theft vehicle stolen cars"),
                  "ARS": ("arson", "Arson", "Arson", "arson fire")}
FIRST_YEAR = 2019          # police agencies (county roll-ups)
STATE_FIRST_YEAR = 1985    # state totals go back much further
LAST_YEAR = dt.date.today().year - 1   # refined at run time by _pick_last_year(): the FBI publishes a year well after it ends
MIN_COVERAGE = 0.85
SKIP_TYPES = re.compile(r"state police|university|college|tribal|federal|other state|other$", re.I)
FBI_DIR = CACHE / "fbi"


class Budget:
    def __init__(self, n):
        self.left = n
        self.used = 0
        self.exhausted = False


class Api:
    def __init__(self, key: str, budget: Budget):
        self.key = key
        self.budget = budget
        self.min_gap = 3.7 if key != "DEMO_KEY" else 2.0  # stay under 1,000/hour
        self.fail_streak = 0
        self.failures = 0

    def get(self, path, params=None):
        if self.budget.left <= 0:
            self.budget.exhausted = True
            raise StopIteration
        q = "&".join(f"{k}={v}" for k, v in (params or {}).items())
        url = f"{BASE}{path}" + (f"?{q}" if q else "")
        self.budget.left -= 1
        self.budget.used += 1
        t = time.time()
        try:
            out = http_json(url, headers={"X-Api-Key": self.key, "Accept": "application/json"}, retries=2,
                            timeout=60)
            self.fail_streak = 0
            return out
        except urllib.error.HTTPError as e:
            if e.code == 429:
                log("  rate limited (429); stopping this run")
                self.budget.left = 0
                self.budget.exhausted = True
                raise StopIteration
            if e.code in (401, 403):
                # one forbidden path (for example a year the FBI hasn't released for that endpoint) is not a bad key
                self.forbidden = getattr(self, "forbidden", 0) + 1
                log(f"  forbidden (HTTP {e.code}): {path} {params or ''}")
                if self.forbidden >= 6 and self.budget.used <= self.forbidden + 3:
                    raise SystemExit(f"FBI API rejected the key (HTTP {e.code}). Check the FBI_API_KEY secret.")
                if self.forbidden >= 40:
                    raise SystemExit(f"FBI API keeps answering HTTP {e.code}; stopping. Check the FBI_API_KEY secret.")
                return None
            return self._failed(path, f"HTTP {e.code}")
        except Exception as e:  # timeouts, resets: skip this item, retry it next run
            return self._failed(path, type(e).__name__)
        finally:
            dt_ = time.time() - t
            if dt_ < self.min_gap:
                time.sleep(self.min_gap - dt_)


def _failed_impl(self, path, why):
    self.fail_streak += 1
    self.failures += 1
    log(f"  skipped {path} ({why}); will retry next run")
    if self.fail_streak >= 10:
        log("  10 failures in a row: the FBI API looks down; stopping this run")
        self.budget.left = 0
        raise StopIteration
    return None


Api._failed = _failed_impl


def _yearly(resp: dict, prefer: str | None) -> dict:
    """Collapse the monthly SRS response to {year: {"n": offenses, "months": k, "pop": population}}.
    `prefer` is a name prefix (agency or state) used to pick our series among state/national ones."""
    actuals = (resp.get("offenses") or {}).get("actuals") or {}
    keys = [k for k in actuals if k.endswith("Offenses")]
    if not keys:
        return {}
    pick = None
    if prefer:
        pl = prefer.lower()
        pick = next((k for k in keys if k.lower().startswith(pl)), None)
    if pick is None:
        cand = [k for k in keys if not k.lower().startswith("united states")]
        pick = cand[0] if cand else keys[0]
    series = actuals[pick] or {}
    pops = (resp.get("populations") or {})
    popser = {}
    base = pick[: -len(" Offenses")]
    for group in ("participated_population", "population"):
        g = pops.get(group) or {}
        s = g.get(base) or (next(iter(g.values())) if len(g) == 1 else None)
        if s:
            popser = s
            if group == "participated_population":
                break
    rates = ((resp.get("offenses") or {}).get("rates") or {}).get(pick) or {}
    part = (pops.get("participated_population") or {}).get(base) or {}
    full = (pops.get("population") or {}).get(base) or {}
    out: dict = {}
    for mmyyyy, v in series.items():
        if v is None:
            continue
        y = int(mmyyyy[-4:])
        o = out.setdefault(y, {"n": 0, "months": 0, "pop": None})
        o["n"] += v
        o["months"] += 1
        p = popser.get(mmyyyy)
        if p:
            o["pop"] = p
        if rates.get(mmyyyy) is not None:
            o["rate"] = round(o.get("rate", 0) + rates[mmyyyy], 3)
        if part.get(mmyyyy) and full.get(mmyyyy):
            o.setdefault("_cov", []).append(part[mmyyyy] / full[mmyyyy])
    for o in out.values():
        cov = o.pop("_cov", None)
        if cov:
            o["cov"] = round(sum(cov) / len(cov), 3)
    return {str(y): o for y, o in out.items()}


def _stale(entry, days):
    if not entry or "fetched" not in entry:
        return True
    try:
        t = dt.datetime.fromisoformat(entry["fetched"])
    except ValueError:
        return True
    return (dt.datetime.now(dt.timezone.utc) - t).days >= days


def _pick_last_year(key):
    """Newest year the FBI API actually has. Asking for a year it hasn't published is answered with HTTP 403,
    which looks like a bad key (this broke every run on 1 January 2027)."""
    global LAST_YEAR
    off = list(OFFENSES)[0]
    for y in range(dt.date.today().year - 1, dt.date.today().year - 5, -1):
        try:
            resp = http_json(f"{BASE}/summarized/state/CA/{off}?from=01-{y}&to=12-{y}",
                             headers={"X-Api-Key": key, "Accept": "application/json"}, retries=1, timeout=60)
            if resp:
                LAST_YEAR = y
                log(f"[fbi] newest published year: {y}")
                return
        except Exception as e:
            log(f"  {y}: not available from the FBI yet ({e})")
        time.sleep(4)
    log(f"[fbi] couldn't confirm the newest year; using {LAST_YEAR}")


def run():
    key = os.environ.get("FBI_API_KEY") or "DEMO_KEY"
    _pick_last_year(key)
    # ~970 requests/hour (under the 1,000/hour limit) for up to ~2.8 hours per run
    default_budget = 2700 if key != "DEMO_KEY" else 40
    budget = Budget(int(os.environ.get("FBI_MAX_REQUESTS") or default_budget))
    api = Api(key, budget)
    log(f"[fbi] key={'DEMO_KEY' if key == 'DEMO_KEY' else 'set'} budget={budget.left}")
    span = {"from": f"01-{FIRST_YEAR}", "to": f"12-{LAST_YEAR}"}

    priority = [s.strip().upper() for s in (os.environ.get("FBI_PRIORITY_STATES") or "CA,WA,TX,IL,NY,FL").split(",")]
    order = [a for a in priority if a in FIPS_BY_ABBR] + [a for _, a, _ in STATES if a not in priority]

    states_cache = read_json(FBI_DIR / "states.json", {})
    try:
        # 1) state totals (cheap, gives nationwide state-level comparisons fast)
        for abbr in order:
            for off in list(OFFENSES) + list(STATE_OFFENSES):
                k = f"{abbr}:{off}"
                old = states_cache.get(k)
                short_history = old and min((int(y) for y in (old.get("years") or {"9999": 0})), default=9999) > STATE_FIRST_YEAR + 1
                if _stale(old, 30) or short_history:
                    resp = api.get(f"/summarized/state/{abbr}/{off}", {"from": f"01-{STATE_FIRST_YEAR}", "to": f"12-{LAST_YEAR}"})
                    if resp is None:
                        continue
                    if not states_cache and budget.used == 1:
                        write_json(FBI_DIR / "samples" / "state_sample.json", resp, compact=False)
                    name = next(n for _, a, n in STATES if a == abbr)
                    states_cache[k] = {"fetched": now_iso(), "years": _yearly(resp, name)}
        # 2) crime by race / ethnicity / sex (state level)
        fbi_groups.fetch(api, FBI_DIR / "groups.json", _stale, order, LAST_YEAR)
        # 3) agency lists, 4) agency offense series, in priority order
        for abbr in order:
            agencies = read_json(FBI_DIR / f"agencies_{abbr}.json")
            if _stale(agencies, 120):
                raw = api.get(f"/agency/byStateAbbr/{abbr}")
                if raw is None:
                    continue
                lst = []
                groups = raw.items() if isinstance(raw, dict) else [("", raw)]
                for county, items in groups:
                    for a in items or []:
                        lst.append({"ori": a.get("ori"), "name": a.get("agency_name"),
                                    "type": a.get("agency_type_name") or "",
                                    "county": county or a.get("counties") or ""})
                agencies = {"fetched": now_iso(), "agencies": lst}
                write_json(FBI_DIR / f"agencies_{abbr}.json", agencies)
            series = read_json(FBI_DIR / f"agency_{abbr}.json", {})
            try:
                for a in agencies["agencies"]:
                    if not a["ori"] or SKIP_TYPES.search(a["type"]):
                        continue
                    for off in OFFENSES:
                        e = series.get(a["ori"], {}).get(off)
                        if _stale(e, 150):
                            resp = api.get(f"/summarized/agency/{a['ori']}/{off}", span)
                            if resp is None:
                                continue
                            if not (FBI_DIR / "samples" / "agency_sample.json").exists():
                                write_json(FBI_DIR / "samples" / "agency_sample.json", resp, compact=False)
                            series.setdefault(a["ori"], {})[off] = {"fetched": now_iso(),
                                                                    "years": _yearly(resp, a["name"])}
            finally:
                if series:
                    write_json(FBI_DIR / f"agency_{abbr}.json", series)
    except StopIteration:
        log("  request budget used up; continuing next run")
    finally:
        write_json(FBI_DIR / "states.json", states_cache)
    log(f"  requests used this run: {budget.used} ({api.failures} skipped after errors)")
    build_metrics()


def build_metrics():
    fbi_groups.build(FBI_DIR / "groups.json", LAST_YEAR)
    counties = read_json(GEO_DIR / "counties.json", {})
    lookup = county_lookup()
    levels = {off: {"county": defaultdict(dict), "state": defaultdict(dict)} for off in list(OFFENSES) + list(STATE_OFFENSES)}
    progress = {"states_done": 0, "agencies_total": 0, "agencies_done": 0, "unmatched_counties": 0}

    states_cache = read_json(FBI_DIR / "states.json", {})
    for k, e in states_cache.items():
        abbr, off = k.split(":")
        sf = FIPS_BY_ABBR.get(abbr)
        if off not in levels:
            continue
        for y, o in (e.get("years") or {}).items():
            if o["months"] != 12 or o.get("cov", 1) < 0.8:
                continue  # partial year, or too few agencies reporting (e.g. 2021 in many states)
            if o.get("rate") is not None:
                levels[off]["state"][int(y)][sf] = rnd(o["rate"], 1)
            elif o.get("pop"):
                levels[off]["state"][int(y)][sf] = rnd(o["n"] / o["pop"] * 1e5, 1)
    progress["states_done"] = len({k.split(':')[0] for k in states_cache})

    for _, abbr, _ in STATES:
        agencies = read_json(FBI_DIR / f"agencies_{abbr}.json")
        if not agencies:
            continue
        series = read_json(FBI_DIR / f"agency_{abbr}.json", {})
        sf = FIPS_BY_ABBR[abbr]
        names = lookup.get(sf, {})
        by_county = defaultdict(list)
        for a in agencies["agencies"]:
            if not a["ori"] or SKIP_TYPES.search(a["type"]):
                continue
            progress["agencies_total"] += 1
            if all(off in series.get(a["ori"], {}) for off in OFFENSES):
                progress["agencies_done"] += 1
            first = str(a["county"]).split(",")[0]
            nc = norm_county(first)
            cf = names.get(nc) or names.get(nc + "CITY")
            if not cf:
                progress["unmatched_counties"] += 1
                continue
            by_county[cf].append(a["ori"])
        for cf, oris in by_county.items():
            cpop = (counties.get(cf) or {}).get("pop")
            if not cpop:
                continue
            for off in OFFENSES:
                entries = [series.get(o, {}).get(off) for o in oris]
                if any(e is None for e in entries):
                    continue  # county not fully fetched yet
                for y in range(FIRST_YEAR, LAST_YEAR + 1):
                    n, covered = 0, 0
                    for e in entries:
                        o = (e.get("years") or {}).get(str(y))
                        if o and o["months"] == 12:
                            n += o["n"]
                            covered += o.get("pop") or 0
                    if covered / cpop >= MIN_COVERAGE:
                        levels[off]["county"][y][cf] = rnd(n / cpop * 1e5, 1)

    pct = 100 * progress["agencies_done"] / max(progress["agencies_total"], 1)
    notes = [
        "Offenses reported to the FBI by local police and sheriffs; reporting is voluntary.",
        f"County rates are published only where reporting agencies cover at least {int(MIN_COVERAGE * 100)}% "
        "of residents, so some counties are missing.",
        "The FBI's 2021 switch to incident-based reporting left many agencies without 2021 data.",
        f"Coverage so far: {progress['agencies_done']:,} of {progress['agencies_total']:,} local agencies "
        f"fetched ({pct:.0f}%); state totals for {progress['states_done']} states.",
    ]
    for off, (slug, short, desc, words) in STATE_OFFENSES.items():
        write_metric({
            "id": f"crime_{slug}_rate", "name": f"{short} rate (FBI)", "short": short, "unit": "per 100k residents",
            "format": "rate", "source": "fbi-cde", "tags": ["crime"] + words.split() + ["violent" if off in ("HOM", "RPE", "ROB", "ASS") else "property"],
            "description": f"{desc}: offenses known to police per 100,000 residents, by calendar year.",
            "notes": [n for n in notes if not n.startswith("County rates") and not n.startswith("Coverage so far")] + ["State level only for now."],
            "levels": {"state": dict(levels[off]["state"])},
        })
    for off, label in OFFENSES.items():
        write_metric({
            "id": f"crime_{label}_rate", "name": f"{label.capitalize()} crime rate (FBI)",
            "short": f"{label.capitalize()} crime", "unit": "per 100k residents", "format": "rate",
            "source": "fbi-cde",
            "description": ("Murder, rape, robbery and aggravated assault" if off == "V" else
                            "Burglary, larceny-theft, motor vehicle theft and arson") +
                           " offenses known to police, per 100,000 residents, by calendar year.",
            "notes": notes, "progress": progress,
            "levels": {l: dict(v) for l, v in levels[off].items()},
        })


if __name__ == "__main__":
    import sys
    if "--build-only" in sys.argv:
        build_metrics()
    else:
        run()

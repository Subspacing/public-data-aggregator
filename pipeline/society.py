"""Religion and elections.
- U.S. Religion Census 2020 (Association of Statisticians of American Religious Bodies): congregation adherents by county
- MIT Election Data + Science Lab: county presidential returns 2000–2024 (Harvard Dataverse)
"""
from __future__ import annotations

import csv
import io
import json
import re
from collections import defaultdict

from common import STATE_BY_FIPS, groups_block, http_get, log, metric, rnd, state_rollup

USRC_PAGES = ["https://www.usreligioncensus.org/node/1637", "https://usreligioncensus.org/node/1637",
              "https://www.usreligioncensus.org/node/1639"]
TRADITIONS = [  # (key, words to find in a column header)
    ("evangelical", ["evangelical"]), ("mainline", ["mainline"]), ("black_protestant", ["black protestant"]),
    ("catholic", ["catholic"]), ("orthodox", ["orthodox"]), ("lds", ["latter", "lds"]),
    ("jewish", ["jewish", "judaism"]), ("muslim", ["muslim", "islam"]), ("other", ["other"]),
]


KEYWORDS = [  # group name keywords -> tradition, used when the file has no tradition column
    ("lds", ["latter-day", "latter day"]), ("jewish", ["jewish", "judaism", "chabad", "reform judaism", "conservative judaism"]),
    ("muslim", ["muslim", "islam"]), ("catholic", ["catholic church"]),
    ("orthodox", ["orthodox church", "greek orthodox", "russian orthodox", "antiochian", "serbian orthodox", "coptic", "armenian apostolic"]),
    ("black_protestant", ["african methodist", "national baptist", "church of god in christ", "progressive national baptist",
                          "christian methodist episcopal", "missionary baptist", "full gospel baptist"]),
    ("mainline", ["united methodist", "evangelical lutheran church in america", "presbyterian church (u.s.a.)", "episcopal church",
                  "united church of christ", "american baptist churches", "disciples of christ", "reformed church in america", "moravian"]),
    ("evangelical", ["southern baptist", "non-denominational", "nondenominational", "assemblies of god", "lutheran church--missouri",
                     "lutheran church-missouri", "church of the nazarene", "seventh-day adventist", "churches of christ", "church of god",
                     "presbyterian church in america", "independent", "pentecostal", "baptist", "wesleyan", "christian and missionary alliance",
                     "evangelical", "mennonite", "amish", "calvary chapel", "vineyard", "foursquare", "full gospel", "church of christ"]),
]


def _traditions(url, pops_in):
    import openpyxl
    wb = openpyxl.load_workbook(io.BytesIO(http_get(url, timeout=900)), read_only=True, data_only=True)
    log(f"  detail sheets: {wb.sheetnames}")
    ws = next((wb[n] for n in wb.sheetnames if "count" in n.lower()), None)
    if ws is None:
        return {}
    it = ws.iter_rows(values_only=True)
    head = None
    for i, row in enumerate(it):
        cells = [str(c or "").strip().lower() for c in row]
        if any("fips" in c for c in cells) and any("adherent" in c for c in cells):
            head = cells
            break
        if i > 20:
            return {}
    log(f"  detail columns: {head[:20]}")
    fi = next(i for i, h in enumerate(head) if "fips" in h)
    pi = next((i for i, h in enumerate(head) if "population" in h), None)
    gi = next((i for i, h in enumerate(head) if h in ("group name", "group", "religious body", "name") or "group name" in h), None)
    ti = next((i for i, h in enumerate(head) if "tradition" in h), None)
    ai = next((i for i, h in enumerate(head) if h == "adherents"), None) or next((i for i, h in enumerate(head) if "adherent" in h and "%" not in h and "rate" not in h and "per" not in h), None)
    log(f"  using group={head[gi] if gi is not None else None}, tradition={head[ti] if ti is not None else None}, adherents={head[ai] if ai is not None else None}")
    if ai is None or (gi is None and ti is None):
        return {}
    sums, pops = defaultdict(lambda: defaultdict(float)), dict(pops_in)
    unmapped = defaultdict(float)
    for row in it:
        try:
            f = str(int(float(row[fi]))).zfill(5)
            a = float(row[ai] or 0)
        except (TypeError, ValueError):
            continue
        if f[:2] not in STATE_BY_FIPS:
            continue
        if pi is not None and row[pi] and f not in pops:
            pops[f] = float(row[pi])
        key = None
        if ti is not None and row[ti]:
            t = str(row[ti]).lower()
            key = next((k for k, w in TRADITIONS if any(x in t for x in w)), None)
        if key is None and gi is not None and row[gi]:
            g = str(row[gi]).lower()
            key = next((k for k, w in KEYWORDS if any(x in g for x in w)), None)
            if key is None:
                unmapped[str(row[gi])] += a
                key = "other"
        sums[key or "other"][f] += a
    top = sorted(unmapped.items(), key=lambda x: -x[1])[:15]
    log(f"  largest groups counted as 'other': {top}")
    return {k: {f: rnd(100 * v / pops[f], 2) for f, v in d.items() if pops.get(f)} for k, d in sums.items()}


def religion():
    import openpyxl
    links = []
    for page in USRC_PAGES:
        try:
            html = http_get(page, timeout=60).decode("utf-8", "replace")
        except Exception as e:
            log(f"  USRC page {page}: {e}")
            continue
        for href in re.findall(r'href="([^"]+\.xlsx?)"', html, re.I):
            if href.startswith("/"):
                href = "https://www.usreligioncensus.org" + href
            links.append(href)
    links = list(dict.fromkeys(links))
    log(f"  USRC files: {links}")
    summary = next((l for l in links if "summary" in l.lower()), links[0] if links else None)
    if not summary:
        raise RuntimeError("U.S. Religion Census download link not found")
    wb = openpyxl.load_workbook(io.BytesIO(http_get(summary, timeout=600)), read_only=True, data_only=True)
    log(f"  sheets: {wb.sheetnames}")
    ws = next((wb[n] for n in wb.sheetnames if "count" in n.lower()), None)
    if ws is None:
        raise RuntimeError("no county sheet in the Religion Census file")
    it = ws.iter_rows(values_only=True)
    head, hi = None, 0
    for hi, row in enumerate(it):
        cells = [str(c or "").strip() for c in row]
        if any("fips" in c.lower() for c in cells) and any("adherent" in c.lower() for c in cells):
            head = cells
            break
        if hi > 20:
            break
    if not head:
        raise RuntimeError("Religion Census header row not found")
    log(f"  columns: {head[:40]}")
    low = [h.lower() for h in head]
    fips_i = next(i for i, h in enumerate(low) if "fips" in h)
    pop_i = next((i for i, h in enumerate(low) if "population" in h), None)
    pct_i = next((i for i, h in enumerate(low) if "adherents as % of population" in h), None)
    total_i = next((i for i, h in enumerate(low) if h == "adherents"), None)
    trad_i = {}
    for key, words in TRADITIONS:
        for i, h in enumerate(low):
            if "adherent" in h and "rate" not in h and "%" not in h and any(w in h for w in words) and i not in trad_i.values():
                trad_i[key] = i
                break
    log(f"  tradition columns: {[(k, head[i]) for k, i in trad_i.items()]}; total: {head[total_i] if total_i is not None else None}")
    vals = defaultdict(dict)
    total, pops = {}, {}
    for row in it:
        try:
            f = str(int(float(row[fips_i]))).zfill(5)
            pop = float(row[pop_i]) if pop_i is not None else None
        except (TypeError, ValueError):
            continue
        if f[:2] not in STATE_BY_FIPS or not pop:
            continue
        pops[f] = pop
        lvl_key = f
        if pct_i is not None and row[pct_i] not in (None, ""):
            v = float(row[pct_i])
            total[lvl_key] = rnd(v * 100 if v <= 3 else v, 1)  # fraction or percent
        elif total_i is not None and row[total_i] not in (None, ""):
            total[lvl_key] = rnd(100 * float(row[total_i]) / pop, 1)
        for k, i in trad_i.items():
            try:
                vals[k][lvl_key] = rnd(100 * float(row[i] or 0) / pop, 2)
            except (TypeError, ValueError):
                pass
    if not vals:
        detail = next((l for l in links if "detail" in l.lower()), None)
        if detail:
            vals = _traditions(detail, pops)
    if not total and not vals:
        raise RuntimeError("no Religion Census rows parsed")
    notes = ["U.S. Religion Census 2020 (Association of Statisticians of American Religious Bodies): adherents of congregations, divided by the 2020 Census population.",
             "Counts people connected to a congregation, which covers about half of Americans. People who identify with a religion but don't belong to a congregation aren't counted.",
             "Can exceed 100% in a few counties where people travel in to worship."]
    metric("religious_adherence_share", "Belong to a religious congregation", "Religious congregations", "% of residents", "percent", "usrc",
           "religion religious church churches congregations faith worship",
           "Share of residents who are adherents of a congregation (any faith).", notes,
           {"county": {2020: total}, "state": {2020: {k: rnd(v, 1) for k, v in state_rollup(total, pops).items()}}})
    if vals:
        metric("religion_share", "Religious adherents by tradition", "Religion", "% of residents", "percent", "usrc",
               "religion religious faith church denomination evangelical catholic mormon jewish muslim",
               "Share of residents who are adherents of congregations in each religious tradition.", notes,
               {}, groups=groups_block({"religion": {k: {"county": {2020: v},
                                                         "state": {2020: {s_: rnd(x, 2) for s_, x in state_rollup(v, pops).items()}}}
                                                     for k, v in vals.items()}}))


def elections_github():
    """County presidential results 2008-2024 compiled by Tony McGovern from published returns (GitHub)."""
    base = "https://raw.githubusercontent.com/tonmcg/US_County_Level_Election_Results_08-24/master/"
    votes = defaultdict(lambda: defaultdict(float))
    text = http_get(base + "US_County_Level_Presidential_Results_08-16.csv", timeout=120).decode("utf-8", "replace")
    for r in csv.DictReader(io.StringIO(text)):
        f = (r.get("fips_code") or "").zfill(5)
        for y in (2008, 2012):
            try:
                votes[(y, f)]["R"] += float(r[f"gop_{y}"]); votes[(y, f)]["D"] += float(r[f"dem_{y}"]); votes[(y, f)]["O"] += float(r[f"oth_{y}"])
            except (KeyError, ValueError):
                pass
    for y in (2016, 2020, 2024):
        text = http_get(base + f"{y}_US_County_Level_Presidential_Results.csv", timeout=120).decode("utf-8", "replace")
        for r in csv.DictReader(io.StringIO(text)):
            f = (r.get("county_fips") or r.get("combined_fips") or "").zfill(5)
            try:
                gop, dem, tot = float(r["votes_gop"]), float(r["votes_dem"]), float(r["total_votes"])
            except (KeyError, ValueError):
                continue
            votes[(y, f)]["R"] += gop; votes[(y, f)]["D"] += dem; votes[(y, f)]["O"] += max(0.0, tot - gop - dem)
    return votes, ["County presidential results compiled by Tony McGovern from published returns (github.com/tonmcg/US_County_Level_Election_Results_08-24).",
                   "Share of all votes cast for president, including third-party candidates. Alaska reports by district, so its counties are missing."]


def elections():
    try:
        votes, notes = _elections_mit()
        source = "mit-election"
    except Exception as e:
        log(f"  MIT Election Lab download unavailable ({e}); using the GitHub compilation")
        votes, notes = elections_github()
        source = "county-returns"
    _write_elections(votes, notes, source)


def _elections_mit():
    meta = json.loads(http_get("https://dataverse.harvard.edu/api/datasets/:persistentId/?persistentId=doi:10.7910/DVN/VOQCHQ", timeout=120))
    files = meta["data"]["latestVersion"]["files"]
    f = max((x["dataFile"] for x in files if "countypres" in x["dataFile"]["filename"].lower()), key=lambda d: d.get("filesize", 0))
    log(f"  MIT election file: {f['filename']}")
    try:
        text = http_get(f"https://dataverse.harvard.edu/api/access/datafile/{f['id']}?format=original", timeout=600).decode("utf-8", "replace")
    except Exception as e:
        log(f"  original format refused ({e}); using the tab-separated version")
        text = http_get(f"https://dataverse.harvard.edu/api/access/datafile/{f['id']}", timeout=600).decode("utf-8", "replace")
    delim = "\t" if text[:500].count("\t") > text[:500].count(",") else ","
    rows = list(csv.DictReader(io.StringIO(text), delimiter=delim))
    has_total = defaultdict(bool)
    for r in rows:
        if (r.get("mode") or "TOTAL").upper() == "TOTAL":
            has_total[(r["year"], r.get("county_fips"))] = True
    votes = defaultdict(lambda: defaultdict(float))  # (year, fips) -> party -> votes
    for r in rows:
        fips = (r.get("county_fips") or "").split(".")[0]
        if not fips.isdigit():
            continue
        fips = fips.zfill(5)
        if fips[:2] not in STATE_BY_FIPS:
            continue
        mode = (r.get("mode") or "TOTAL").upper()
        if has_total[(r["year"], r.get("county_fips"))] and mode != "TOTAL":
            continue
        try:
            v = float(r["candidatevotes"])
        except (ValueError, KeyError):
            continue
        party = (r.get("party") or "").upper()
        key = "R" if party == "REPUBLICAN" else "D" if party == "DEMOCRAT" else "O"
        votes[(int(r["year"]), fips)][key] += v
    return votes, ["MIT Election Data and Science Lab, County Presidential Election Returns (Harvard Dataverse).",
                   "Share of all votes cast for president, including third-party candidates. Alaska reports by district, so its counties are missing."]


def _write_elections(votes, notes, source):
    lv = {"R": {"county": defaultdict(dict), "state": defaultdict(dict)}, "D": {"county": defaultdict(dict), "state": defaultdict(dict)}}
    st = defaultdict(lambda: defaultdict(float))
    for (y, fips), p in votes.items():
        tot = sum(p.values())
        if not tot:
            continue
        for k in ("R", "D"):
            lv[k]["county"][y][fips] = rnd(100 * p[k] / tot, 1)
        for k, v in p.items():
            st[(y, fips[:2])][k] += v
    for (y, s), p in st.items():
        tot = sum(p.values())
        for k in ("R", "D"):
            lv[k]["state"][y][s] = rnd(100 * p[k] / tot, 1)
    metric("vote_share_republican", "Vote for the Republican presidential candidate", "Republican vote", "% of votes", "percent", source,
           "election elections vote voting republican gop president politics", "Share of presidential votes for the Republican candidate.", notes,
           {l: dict(v) for l, v in lv["R"].items()})
    metric("vote_share_democratic", "Vote for the Democratic presidential candidate", "Democratic vote", "% of votes", "percent", source,
           "election elections vote voting democratic democrat president politics", "Share of presidential votes for the Democratic candidate.", notes,
           {l: dict(v) for l, v in lv["D"].items()})


def run():
    log("[society] Religion Census, election results")
    errs = []
    for f in (religion, elections):
        try:
            f()
        except Exception as e:
            log(f"  {f.__name__} failed: {e}")
            errs.append(f"{f.__name__}: {e}")
    if len(errs) == 2:
        raise RuntimeError("; ".join(errs))


if __name__ == "__main__":
    run()

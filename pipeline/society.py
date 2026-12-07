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

from common import STATE_BY_FIPS, groups_block, http_get, log, metric, rnd

USRC_PAGES = ["https://www.usreligioncensus.org/node/1637", "https://usreligioncensus.org/node/1637",
              "https://www.usreligioncensus.org/node/1639"]
TRADITIONS = [  # (key, words to find in a column header)
    ("evangelical", ["evangelical"]), ("mainline", ["mainline"]), ("black_protestant", ["black protestant"]),
    ("catholic", ["catholic"]), ("orthodox", ["orthodox"]), ("lds", ["latter", "lds"]),
    ("jewish", ["jewish", "judaism"]), ("muslim", ["muslim", "islam"]), ("other", ["other"]),
]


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
    total_i = next((i for i, h in enumerate(low) if "adherent" in h and ("total" in h or "all" in h) and "rate" not in h and "%" not in h), None)
    trad_i = {}
    for key, words in TRADITIONS:
        for i, h in enumerate(low):
            if "adherent" in h and "rate" not in h and "%" not in h and any(w in h for w in words) and i not in trad_i.values():
                trad_i[key] = i
                break
    log(f"  tradition columns: {[(k, head[i]) for k, i in trad_i.items()]}; total: {head[total_i] if total_i is not None else None}")
    vals = defaultdict(dict)
    total = {}
    for row in it:
        try:
            f = str(int(float(row[fips_i]))).zfill(5)
            pop = float(row[pop_i]) if pop_i is not None else None
        except (TypeError, ValueError):
            continue
        if f[:2] not in STATE_BY_FIPS or not pop:
            continue
        lvl_key = f
        if total_i is not None and row[total_i] not in (None, ""):
            total[lvl_key] = rnd(100 * float(row[total_i]) / pop, 1)
        for k, i in trad_i.items():
            try:
                vals[k][lvl_key] = rnd(100 * float(row[i] or 0) / pop, 2)
            except (TypeError, ValueError):
                pass
    if not total and not vals:
        raise RuntimeError("no Religion Census rows parsed")
    notes = ["U.S. Religion Census 2020 (Association of Statisticians of American Religious Bodies): adherents of congregations, divided by the 2020 Census population.",
             "Counts people connected to a congregation, which covers about half of Americans. People who identify with a religion but don't belong to a congregation aren't counted.",
             "Can exceed 100% in a few counties where people travel in to worship."]
    metric("religious_adherence_share", "Belong to a religious congregation", "Religious congregations", "% of residents", "percent", "usrc",
           "religion religious church churches congregations faith worship",
           "Share of residents who are adherents of a congregation (any faith).", notes, {"county": {2020: total}})
    if vals:
        metric("religion_share", "Religious adherents by tradition", "Religion", "% of residents", "percent", "usrc",
               "religion religious faith church denomination evangelical catholic mormon jewish muslim",
               "Share of residents who are adherents of congregations in each religious tradition.", notes,
               {}, groups=groups_block({"religion": {k: {"county": {2020: v}} for k, v in vals.items()}}))


def elections():
    meta = json.loads(http_get("https://dataverse.harvard.edu/api/datasets/:persistentId/?persistentId=doi:10.7910/DVN/VOQCHQ", timeout=120))
    files = meta["data"]["latestVersion"]["files"]
    f = max((x["dataFile"] for x in files if "countypres" in x["dataFile"]["filename"].lower()), key=lambda d: d.get("filesize", 0))
    log(f"  MIT election file: {f['filename']}")
    text = http_get(f"https://dataverse.harvard.edu/api/access/datafile/{f['id']}?format=original", timeout=600).decode("utf-8", "replace")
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
    notes = ["MIT Election Data and Science Lab, County Presidential Election Returns (Harvard Dataverse).",
             "Share of all votes cast for president, including third-party candidates. Alaska reports by district, so its counties are missing."]
    metric("vote_share_republican", "Vote for the Republican presidential candidate", "Republican vote", "% of votes", "percent", "mit-election",
           "election elections vote voting republican gop president politics", "Share of presidential votes for the Republican candidate.", notes,
           {l: dict(v) for l, v in lv["R"].items()})
    metric("vote_share_democratic", "Vote for the Democratic presidential candidate", "Democratic vote", "% of votes", "percent", "mit-election",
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

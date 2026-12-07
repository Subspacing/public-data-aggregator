"""USDA ERS food access ("food deserts"): Large Retailer Access Map (LRAM, formerly the Food Access
Research Atlas), 2019 data, census-tract level. Rolled up to county and state by population.

Metrics:
  food_low_access_share       % of people more than 1 mile (urban) / 10 miles (rural) from a supermarket
  food_lowinc_low_access_share% of people who are low-income AND that far from a supermarket
  food_desert_pop_share       % of people living in a USDA low-income, low-access tract ("food desert")
"""
from __future__ import annotations

import io
import zipfile
from collections import defaultdict

from common import CACHE, http_get, log, rnd, write_metric

LRAM_ZIP = ("https://www.ers.usda.gov/media/5627/"
            "2019-large-retailer-access-map-lram-formerly-known-as-the-food-access-research-atlas-fara-data.zip")
YEAR = 2019


def _f(v):
    if v is None or v == "" or v == "NULL":
        return 0.0
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def _rows_from_zip(blob: bytes):
    zf = zipfile.ZipFile(io.BytesIO(blob))
    names = zf.namelist()
    log(f"  zip contents: {names}")
    csvs = [n for n in names if n.lower().endswith(".csv")]
    xlsx = [n for n in names if n.lower().endswith(".xlsx")]
    if csvs:
        import csv
        text = zf.read(max(csvs, key=lambda n: zf.getinfo(n).file_size)).decode("utf-8-sig", "replace")
        yield from csv.DictReader(io.StringIO(text))
        return
    if not xlsx:
        raise RuntimeError("no data file in LRAM zip")
    import openpyxl  # installed in CI
    wb = openpyxl.load_workbook(io.BytesIO(zf.read(max(xlsx, key=lambda n: zf.getinfo(n).file_size))),
                                read_only=True, data_only=True)
    # the data sheet is the one with the most rows
    ws = max(wb.worksheets, key=lambda w: w.max_row or 0)
    log(f"  sheet: {ws.title} ({ws.max_row} rows)")
    it = ws.iter_rows(values_only=True)
    head = [str(h).strip() if h is not None else "" for h in next(it)]
    for r in it:
        yield dict(zip(head, r))


def run():
    log("[usda] LRAM 2019 food access")
    cache_file = CACHE / "usda_lram_2019.zip"
    if cache_file.exists():
        blob = cache_file.read_bytes()
    else:
        blob = http_get(LRAM_ZIP, timeout=600)
        # not committed (see .gitignore); just avoids re-downloading within a run
        cache_file.parent.mkdir(parents=True, exist_ok=True)
        cache_file.write_bytes(blob)

    agg = {"county": defaultdict(lambda: defaultdict(float)), "state": defaultdict(lambda: defaultdict(float))}
    cols_logged = False
    for row in _rows_from_zip(blob):
        low = {k.lower(): v for k, v in row.items() if k}
        if not cols_logged:
            log(f"  columns: {list(row.keys())[:40]}")
            cols_logged = True
        tract = str(low.get("censustract") or "").split(".")[0].zfill(11)
        if not tract.strip("0"):
            continue
        pop = _f(low.get("pop2010"))
        if pop <= 0:
            continue
        vals = {
            "pop": pop,
            "la": _f(low.get("lapop1_10")),
            "lalowi": _f(low.get("lalowi1_10")),
            "desert": pop if _f(low.get("lilatracts_1and10")) == 1 else 0.0,
        }
        for lvl, key in (("county", tract[:5]), ("state", tract[:2])):
            for k, v in vals.items():
                agg[lvl][key][k] += v

    def share(field):
        return {lvl: {YEAR: {f: rnd(100 * a[field] / a["pop"], 2) for f, a in d.items() if a["pop"] > 0}}
                for lvl, d in agg.items()}

    src = {"source": "usda-ers-lram", "unit": "%", "format": "percent"}
    notes = ["2019 store locations; population counts are from the 2010 Census (USDA's method).",
             "Tract values rolled up to counties and states, weighted by population.",
             "Connecticut uses its pre-2022 counties here, so it won't line up with newer Census data."]
    write_metric({**src, "id": "food_low_access_share", "name": "People far from a supermarket",
                  "short": "Low food access", "notes": notes, "levels": share("la"),
                  "description": "Share of residents living more than 1 mile (urban) or 10 miles (rural) from a "
                                 "supermarket, supercenter or large grocery store."})
    write_metric({**src, "id": "food_lowinc_low_access_share", "name": "Low-income people far from a supermarket",
                  "short": "Low-income, low access", "notes": notes, "levels": share("lalowi"),
                  "description": "Share of residents who are low-income and live more than 1 mile (urban) or "
                                 "10 miles (rural) from a supermarket."})
    write_metric({**src, "id": "food_desert_pop_share", "name": "People living in a food desert (USDA LILA tract)",
                  "short": "Food desert share", "notes": notes, "levels": share("desert"),
                  "description": "Share of residents living in census tracts USDA flags as low-income and "
                                 "low-access at 1 mile (urban) / 10 miles (rural), the usual 'food desert' definition."})


if __name__ == "__main__":
    run()

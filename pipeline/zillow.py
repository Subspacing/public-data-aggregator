"""Zillow Home Value Index (ZHVI), typical home value, all homes, mid-tier, smoothed & seasonally adjusted.

Monthly values are averaged into calendar years (complete years only).
"""
from __future__ import annotations

import csv
import io
from collections import defaultdict

from common import FIPS_BY_NAME, http_get, log, write_metric

BASE = "https://files.zillowstatic.com/research/public_csvs/zhvi/"
FILES = {
    "county": "County_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv",
    "state": "State_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv",
}
FIRST_YEAR = 2000


def _annualize(row: dict, date_cols: list[str]) -> dict:
    by_year = defaultdict(list)
    for c in date_cols:
        v = row.get(c)
        if v:
            try:
                by_year[int(c[:4])].append(float(v))
            except ValueError:
                pass
    return {y: round(sum(v) / len(v)) for y, v in by_year.items() if len(v) == 12 and y >= FIRST_YEAR}  # full years only


def run():
    log("[zillow] ZHVI")
    levels = {"county": defaultdict(dict), "state": defaultdict(dict)}
    for lvl, fname in FILES.items():
        text = http_get(BASE + fname, timeout=300).decode("utf-8-sig")
        reader = csv.DictReader(io.StringIO(text))
        date_cols = [c for c in reader.fieldnames if len(c) == 10 and c[:4].isdigit()]
        n = 0
        for row in reader:
            if lvl == "county":
                sf, cf = row.get("StateCodeFIPS", ""), row.get("MunicipalCodeFIPS", "")
                if not sf or not cf:
                    continue
                fips = sf.zfill(2) + cf.zfill(3)
            else:
                fips = FIPS_BY_NAME.get(row["RegionName"].strip().lower())
                if not fips:
                    continue
            for y, v in _annualize(row, date_cols).items():
                levels[lvl][y][fips] = v
            n += 1
        log(f"  {lvl}: {n} regions, {len(date_cols)} months")

    write_metric({
        "id": "zhvi", "name": "Typical home value (Zillow ZHVI)", "short": "Home value (Zillow)",
        "unit": "USD", "format": "currency", "source": "zillow-research",
        "description": "Zillow Home Value Index for all homes (single-family, condo, co-op), mid-tier, "
                       "smoothed and seasonally adjusted. Annual average of monthly values.",
        "notes": ["Zillow estimate built from its Zestimates, not recorded sale prices.",
                  "Some small counties are missing because Zillow has too few homes to estimate."],
        "levels": {l: dict(v) for l, v in levels.items()},
    })


if __name__ == "__main__":
    run()

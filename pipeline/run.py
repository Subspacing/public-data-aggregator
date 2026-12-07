"""Run the ingest pipeline. Each source runs on its own; one failing doesn't stop the others.

  python pipeline/run.py                 # all sources
  python pipeline/run.py census zillow   # just these
  python pipeline/run.py index           # only rebuild site/data/metrics/index.json
"""
from __future__ import annotations

import sys
import traceback

import bea
import census
import census_extra
import environment
import health
import jobs
import society
import fbi_probe
import fbi
import usda
import zillow
from common import METRICS_DIR, SITE_DATA, log, now_iso, read_json, write_json

# census first: it writes the geography tables the others match against
SOURCES = {"census": census.run, "census_extra": census_extra.run, "zillow": zillow.run, "usda": usda.run, "bea": bea.run,
           "health": health.run, "jobs": jobs.run, "environment": environment.run, "society": society.run, "fbi": fbi.run}
EXTRA = {"fbi_probe": fbi_probe.run, "fbi_build": fbi.build_metrics}  # only when asked for by name


def build_index(status: dict):
    metrics = []
    for p in sorted(METRICS_DIR.glob("*.json")):
        if p.name == "index.json":
            continue
        m = read_json(p)
        if not m:
            continue
        metrics.append({
            "id": m["id"], "name": m["name"], "short": m.get("short", m["name"]), "unit": m.get("unit", ""),
            "format": m.get("format", "number"), "source": m.get("source"), "description": m.get("description", ""),
            "levels": {l: sorted(ys.keys()) for l, ys in m["levels"].items()},
            "groups": {dim: {"label": d["label"], "values": {g: {"label": v["label"], "levels": {l: sorted(ys.keys()) for l, ys in v["levels"].items()}}
                                                                for g, v in d["values"].items()}}
                       for dim, d in (m.get("groups") or {}).items()},
            "tags": m.get("tags", []), "per_group_note": m.get("per_group_note", ""),
            "updated": m.get("updated"),
        })
    prev = read_json(SITE_DATA / "status.json", {})
    prev.update(status)
    write_json(SITE_DATA / "status.json", prev, compact=False)
    write_json(METRICS_DIR / "index.json", {"generated": now_iso(), "metrics": metrics}, compact=False)
    log(f"index: {len(metrics)} metrics")


def main(argv):
    for k, f in EXTRA.items():
        if k in argv:
            f()
    wanted = [a for a in argv if a in SOURCES] or ([] if ("index" in argv or any(a in EXTRA for a in argv)) else list(SOURCES))
    status, failed = {}, []
    for name in wanted:
        try:
            SOURCES[name]()
            status[name] = {"ok": True, "at": now_iso()}
        except Exception as e:
            traceback.print_exc()
            status[name] = {"ok": False, "at": now_iso(), "error": f"{type(e).__name__}: {e}"[:300]}
            failed.append(name)
    build_index(status)
    if failed:
        log(f"FAILED sources: {failed}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

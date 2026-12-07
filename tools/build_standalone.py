"""Bundle the site and its data into one self-contained HTML file: dist/data-splicer.html.

Handy for sharing or previewing without hosting. Zillow years before 2010 are trimmed to keep it small.
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "site"
OUT = ROOT / "dist" / "data-splicer.html"


def main():
    data = {}
    for p in sorted((SITE / "data").rglob("*.json")):
        rel = p.relative_to(SITE / "data").as_posix()
        obj = json.loads(p.read_text())
        if rel.startswith("metrics/") and rel != "metrics/index.json":
            for lvl in obj.get("levels", {}).values():
                for y in [y for y in lvl if y.isdigit() and int(y) < 2010]:
                    del lvl[y]
        if rel == "metrics/index.json":
            for m in obj["metrics"]:
                m["levels"] = {l: [y for y in ys if not (y.isdigit() and int(y) < 2010)] for l, ys in m["levels"].items()}
        data[rel] = obj
    html = (SITE / "index.html").read_text()
    css = (SITE / "styles.css").read_text()
    js = "\n".join((SITE / f).read_text() for f in ("stats.js", "app.js", "cards.js", "glossary.js"))
    payload = json.dumps(data, separators=(",", ":")).replace("</", "<\\/")
    html = html.replace('<link rel="stylesheet" href="styles.css">', f"<style>\n{css}\n</style>")
    html = html.replace('<script src="stats.js"></script>\n<script src="app.js"></script>\n<script src="cards.js"></script>\n<script src="glossary.js"></script>',
                        f"<script>window.__PDA_DATA__={payload};</script>\n<script>\n{js}\n</script>")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(html)
    print(f"wrote {OUT} ({OUT.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()

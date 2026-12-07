"""One-off: save raw samples of FBI demographic endpoints so parsers can be written against real shapes."""
import os
import urllib.error

from common import CACHE, http_json, log, write_json

BASE = "https://api.usa.gov/crime/fbi/cde"
PATHS = [
    ("/arrest/state/TX/all", {"type": "totals", "from": "01-2023", "to": "12-2023"}),
    ("/arrest/state/TX/all", {"type": "counts", "from": "01-2023", "to": "12-2023"}),
    ("/arrest/national/all/race", {"type": "counts", "from": "01-2023", "to": "12-2023"}),
    ("/arrest/state/TX/11/race", {"type": "totals", "from": "01-2023", "to": "12-2023"}),
    ("/nibrs/state/TX/all", {"type": "totals", "from": "01-2023", "to": "12-2023"}),
    ("/nibrs/state/TX/09A", {"type": "counts", "from": "01-2023", "to": "12-2023"}),
]


def run():
    key = os.environ.get("FBI_API_KEY") or "DEMO_KEY"
    for i, (path, params) in enumerate(PATHS):
        q = "&".join(f"{k}={v}" for k, v in params.items())
        try:
            data = http_json(f"{BASE}{path}?{q}", headers={"X-Api-Key": key}, retries=2)
        except urllib.error.HTTPError as e:
            data = {"_error": f"HTTP {e.code}", "_body": e.read()[:500].decode("utf-8", "replace")}
        write_json(CACHE / "fbi" / "samples" / f"probe2_{i}.json", {"path": path, "params": params, "data": data}, compact=False)
        log(f"  {path} {params['type']}: saved")

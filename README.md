# Data Splicer

Splice public data from many sites together: line it up by place and year, and compare it side by side.

Public datasets rarely share keys. The FBI reports crime by police agency, USDA reports food access by census tract, Zillow reports home values by month, and the Census Bureau uses FIPS codes. This project converts each source to the same **place** (state or county FIPS) and **year**, so any two measures can be compared directly.

## What's in it

- **Compare.** Pick any two measures and see a scatter plot, the correlation, the rank correlation, and the correlation after adjusting for a third measure like poverty or income. Data downloads as CSV.
- **Sources.** A catalog of known data repositories, plus a live search across Data.gov and the Socrata portals run by hundreds of cities, states and agencies.
- **Import.** Bring in any CSV keyed by county or state (FIPS codes or names). It's matched automatically and kept in your browser.

## Built-in sources

| Source | What | Geography | Notes |
|---|---|---|---|
| FBI Crime Data Explorer | Violent & property crime per 100k | state, county | Rolled up from police agencies; a county shows only when reporting agencies cover ≥85% of residents |
| Zillow Research (ZHVI) | Typical home value | state, county | Monthly values averaged into years |
| USDA Large Retailer Access Map (formerly Food Access Research Atlas) | People far from a supermarket; people in food deserts | tract → county, state | 2019 store data |
| Census ACS 5-year | Population, income, poverty, home value | state, county | Also used to adjust comparisons |

## How it runs

```
pipeline/            Python ingest: one module per source, standard library only (+ openpyxl)
  run.py             runs all sources; each one fails independently
site/                the static website (no build step)
  data/              harmonized output, written by the pipeline
cache/fbi/           compact FBI results, kept so crime coverage grows run by run
tools/build_standalone.py   bundles site + data into dist/data-splicer.html
.github/workflows/update-data.yml
```

The **Update data** workflow runs every 4 hours for crime data until all ~15,000 local agencies are fetched (the FBI API allows about 1,000 requests an hour), then keeps them fresh. Other sources refresh weekly. You can also run it by hand from the Actions tab and pick which sources to run.

### Settings

- `FBI_API_KEY` (repository secret): free key from https://api.data.gov/signup/. Without it the pipeline falls back to `DEMO_KEY`, which is limited to about 50 requests a day.
- `CENSUS_API_KEY` (repository secret): free key from https://api.census.gov/data/key_signup.html. Needed for income, poverty and Census home values. Without it, only population is loaded (from the Census population estimates file).
- `FBI_PRIORITY_STATES` (repository variable, optional): states to fetch first, e.g. `CA,WA,TX`.

### Run locally

```bash
pip install -r pipeline/requirements.txt
FBI_API_KEY=... python pipeline/run.py          # or: python pipeline/run.py census zillow usda
python -m http.server -d site 8000              # open http://localhost:8000
```

### Hosting (Cloudflare Pages)

Live at **https://data-splicer.pages.dev**. Cloudflare Pages is connected to this repo and redeploys on every push to `main`, including the data commits from the pipeline. Build settings: no framework, no build command, output directory `site`.

`functions/api/` holds two small Cloudflare Functions:
- `datagov`: relays Data.gov catalog searches, which Data.gov doesn't allow straight from other websites
- `fetch`: relays "Import from a link" downloads from public-data sites (.gov, .us, .edu, .org and a few data hosts) that block cross-site downloads

`dist/data-splicer.html` is also kept as a single-file copy with all the data built in.

## Adding a source

Write `pipeline/<source>.py` with a `run()` that calls `write_metric()` with values keyed `{level: {year: {fips: value}}}`, add it to `SOURCES` in `run.py`, and add an entry to `site/data/catalog.json`. The site picks it up automatically.

## Caveats

Correlation across places isn't causation. Income, poverty, density and region shape almost every measure here. Each metric carries its own notes (reporting gaps, vintages, methods), and the site shows them next to every comparison.

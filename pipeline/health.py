"""Health: CDC PLACES (county estimates of health conditions) and County Health Rankings (deaths and access).

CDC PLACES: model-based county estimates from the CDC's BRFSS survey; age-adjusted percent of adults.
County Health Rankings (University of Wisconsin Population Health Institute): death rates from CDC vital statistics,
life expectancy and more, by county and state.
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import json
import re

from common import STATE_BY_FIPS, http_get, log, metric, rnd, state_rollup

PLACES = [  # column prefix, id, name, short, words
    ("obesity", "obesity_share", "Adults with obesity", "Obesity", "obesity obese weight bmi"),
    ("diabetes", "diabetes_share", "Adults with diabetes", "Diabetes", "diabetes diabetic blood sugar"),
    ("csmoking", "smoking_share", "Adults who smoke", "Smoking", "smoking smokers cigarettes tobacco"),
    ("depression", "depression_share", "Adults ever told they have depression", "Depression", "depression mental health"),
    ("mhlth", "mental_distress_share", "Adults with frequent mental distress", "Mental distress", "mental health distress stress"),
    ("binge", "binge_drinking_share", "Adults who binge drink", "Binge drinking", "binge drinking alcohol drinking"),
    ("lpa", "inactive_share", "Adults with no leisure-time physical activity", "Physical inactivity", "exercise inactive physical activity fitness"),
    ("sleep", "short_sleep_share", "Adults sleeping less than 7 hours", "Short sleep", "sleep tired"),
    ("bphigh", "high_bp_share", "Adults with high blood pressure", "High blood pressure", "blood pressure hypertension heart"),
    ("chd", "heart_disease_share", "Adults with coronary heart disease", "Heart disease", "heart disease cardiac"),
]
CHR = [  # column name start, id, name, short, unit, fmt, scale, words, description
    ("Life Expectancy", "life_expectancy", "Life expectancy", "Life expectancy", "years", "number", 1, "life expectancy lifespan longevity",
     "Average number of years a person born now can expect to live, given current death rates."),
    ("Drug Overdose Deaths", "overdose_death_rate", "Drug overdose deaths", "Overdose deaths", "per 100k residents", "rate", 1,
     "overdose drugs opioids fentanyl deaths", "Drug overdose deaths per 100,000 residents."),
    ("Firearm Fatalities", "firearm_death_rate", "Gun deaths (all causes)", "Gun deaths", "per 100k residents", "rate", 1,
     "gun deaths firearm fatalities shootings suicide homicide guns", "Deaths from firearms (homicides, suicides and accidents together) per 100,000 residents."),
    ("Suicides", "suicide_rate", "Suicide deaths", "Suicides", "per 100k residents", "rate", 1, "suicide mental health deaths",
     "Suicide deaths per 100,000 residents (age-adjusted)."),
    ("Homicides", "homicide_rate", "Homicide deaths", "Homicides", "per 100k residents", "rate", 1, "homicide murder killings deaths",
     "Deaths by homicide per 100,000 residents."),
    ("Motor Vehicle Crash Deaths", "crash_death_rate", "Car crash deaths", "Car crash deaths", "per 100k residents", "rate", 1,
     "car crashes traffic deaths accidents driving", "Motor vehicle crash deaths per 100,000 residents."),
    ("Premature Death", "premature_death_rate", "Years of life lost before age 75", "Premature death", "years lost per 100k", "rate", 1,
     "premature death early death mortality", "Years of potential life lost before age 75, per 100,000 residents (age-adjusted)."),
    ("Primary Care Physicians", "primary_care_rate", "Primary care doctors", "Primary care doctors", "per 100k residents", "rate", 100000,
     "doctors physicians primary care health care access", "Primary care physicians per 100,000 residents."),
    ("Food Insecurity", "food_insecurity_share", "People without reliable access to enough food", "Food insecurity", "% of residents", "percent", 100,
     "food insecurity hunger food", "Share of residents who lacked adequate access to food in the past year."),
    ("Child Poverty", "child_poverty_share", "Children in poverty", "Child poverty", "% of children", "percent", 100, "child poverty kids children poor",
     "Share of people under 18 living in poverty."),
]


def places():
    cat = json.loads(http_get("https://api.us.socrata.com/api/catalog/v1?q=PLACES%20County%20Data%20GIS%20Friendly&domains=data.cdc.gov&only=dataset&limit=20"))
    best = None
    for x in cat.get("results", []):
        m = re.search(r"PLACES: County Data \(GIS Friendly Format\), (\d{4}) release", x["resource"]["name"])
        if m and (not best or int(m.group(1)) > best[0]):
            best = (int(m.group(1)), x["resource"]["id"])
    if not best:
        raise RuntimeError("PLACES county dataset not found")
    release, did = best
    year = release - 2  # each release models survey data from about two years earlier
    log(f"  PLACES {release} release ({did})")
    rows = list(csv.DictReader(io.StringIO(http_get(f"https://data.cdc.gov/resource/{did}.csv?$limit=10000", timeout=300).decode("utf-8"))))
    pop = {}
    vals = {p[0]: {} for p in PLACES}
    for r in rows:
        f = (r.get("countyfips") or "").zfill(5)
        if f[:2] not in STATE_BY_FIPS:
            continue
        try:
            pop[f] = float(r.get("totalpop18plus") or r.get("totalpopulation") or 0)
        except ValueError:
            pass
        for col, *_ in PLACES:
            v = r.get(f"{col}_adjprev")
            if v not in (None, ""):
                vals[col][f] = float(v)
    notes = [f"CDC PLACES {release} release: model-based county estimates from the CDC's Behavioral Risk Factor Surveillance System, "
             f"mostly {year} survey data, filed under {year}.", "Age-adjusted, so counties with older or younger residents can be compared fairly.",
             "State values are averages of their counties, weighted by adult population."]
    for col, mid, name, short, words in PLACES:
        c = {f: rnd(v, 1) for f, v in vals[col].items()}
        metric(mid, name, short, "% of adults", "percent", "cdc-places", "health " + words,
               f"{name}, age-adjusted percent of adults.", notes,
               {"county": {year: c}, "state": {year: {s: rnd(v, 1) for s, v in state_rollup(vals[col], pop).items()}}})


def chr_():
    this = dt.date.today().year
    for y in range(this + 1, this - 3, -1):
        url = f"https://www.countyhealthrankings.org/sites/default/files/media/document/analytic_data{y}.csv"
        try:
            text = http_get(url, timeout=300).decode("latin-1")
            break
        except Exception as e:
            log(f"  CHR {y}: {e}")
    else:
        raise RuntimeError("no County Health Rankings file found")
    log(f"  County Health Rankings {y}")
    lines = text.splitlines()
    head = next(csv.reader([lines[0]]))
    rows = csv.DictReader(io.StringIO("\n".join(lines[2:])), fieldnames=head)  # row 2 holds variable codes
    fips_col = next(h for h in head if "FIPS" in h and "5" in h)
    cols = {}
    for start, *_ in CHR:
        c = next((h for h in head if h.lower() == f"{start} raw value".lower()), None)
        cols[start] = c
        if not c:
            log(f"  CHR: no column for {start}")
    data = {start: {"county": {}, "state": {}} for start, *_ in CHR}
    for r in rows:
        f = (r.get(fips_col) or "").zfill(5)
        if f[:2] not in STATE_BY_FIPS:
            continue
        lvl, key = ("state", f[:2]) if f.endswith("000") else ("county", f)
        for start, *_rest in CHR:
            c = cols[start]
            if not c:
                continue
            try:
                v = float(r.get(c) or "")
            except ValueError:
                continue
            data[start][lvl][key] = v
    notes = [f"County Health Rankings & Roadmaps {y} release (University of Wisconsin Population Health Institute). "
             f"Each measure pools several earlier years of data (mostly from the CDC), filed under {y}.",
             "Counties with too few deaths to report reliably are left out."]
    for start, mid, name, short, unit, fmt, scale, words, desc in CHR:
        if not cols[start]:
            continue
        lv = {lvl: {y: {f: rnd(v * scale, 2) for f, v in d.items()}} for lvl, d in data[start].items()}
        metric(mid, name, short, unit, fmt, "chr", "health " + words, desc, notes, lv)


def run():
    log("[health] CDC PLACES + County Health Rankings")
    errs = []
    for f in (places, chr_):
        try:
            f()
        except Exception as e:
            log(f"  {f.__name__} failed: {e}")
            errs.append(f"{f.__name__}: {e}")
    if len(errs) == 2:
        raise RuntimeError("; ".join(errs))


if __name__ == "__main__":
    run()

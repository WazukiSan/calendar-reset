"""Writes rrule_cases.json: random rules with the dates python-dateutil gives.

dateutil is an independent implementation, so the JavaScript expander is
checked against somebody else's reading of the standard, not its own.
Run again only to change the cases: python test/make_rrule_cases.py
"""
import json
import random
from datetime import datetime, timedelta
from pathlib import Path

from dateutil.rrule import rrulestr

random.seed(2027)
DAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]


def some(values, most):
    return ",".join(map(str, sorted(random.sample(values, random.randint(1, most)))))


def rule():
    freq = random.choice(["DAILY", "WEEKLY", "WEEKLY", "MONTHLY", "MONTHLY", "YEARLY"])
    parts = [f"FREQ={freq}"]
    if random.random() < 0.5:
        parts.append(f"INTERVAL={random.randint(1, 4)}")
    if freq == "DAILY" and random.random() < 0.3:
        parts.append("BYDAY=" + ",".join(random.sample(DAYS, 3)))
    if freq == "WEEKLY" and random.random() < 0.8:
        parts.append("BYDAY=" + ",".join(random.sample(DAYS, random.randint(1, 5))))
        if random.random() < 0.4:
            parts.append("WKST=" + random.choice(["SU", "MO"]))
    if freq == "MONTHLY":
        kind = random.randint(0, 3)
        if kind == 1:
            parts.append("BYMONTHDAY=" + some([1, 15, 28, 31, -1, -2], 2))
        elif kind == 2:
            parts.append("BYDAY=" + random.choice(["1", "2", "3", "4", "5", "-1", "-2"]) + random.choice(DAYS))
        elif kind == 3:
            parts.append("BYDAY=MO,TU,WE,TH,FR;BYSETPOS=" + random.choice(["1", "-1", "2", "1,-1"]))
    if freq == "YEARLY":
        kind = random.randint(0, 3)
        if kind == 1:
            parts.append("BYMONTH=" + some(list(range(1, 13)), 3))
        elif kind == 2:
            parts.append(f"BYMONTH={random.randint(1, 12)};BYDAY={random.choice(['1', '2', '-1'])}{random.choice(DAYS)}")
        elif kind == 3:
            parts.append(f"BYDAY={random.choice(['1', '20', '-1'])}{random.choice(DAYS)}")
    end = random.random()
    return parts, end


cases = []
while len(cases) < 600:
    parts, end = rule()
    start = datetime(2019, 1, 1) + timedelta(days=random.randint(0, 2900), minutes=15 * random.randint(28, 72))
    if end < 0.25:
        parts.append(f"COUNT={random.randint(1, 120)}")
    elif end < 0.5:
        parts.append("UNTIL=" + (start + timedelta(days=random.randint(5, 2500))).strftime("%Y%m%dT%H%M%S"))
    text = ";".join(parts)
    found = rrulestr(text, dtstart=start).between(datetime(2026, 1, 1), datetime(2027, 12, 31, 23, 59), inc=True)
    cases.append({"rule": text, "start": start.isoformat(), "dates": [d.strftime("%Y%m%dT%H%M") for d in found]})

Path(__file__).with_name("rrule_cases.json").write_text("[\n" + ",\n".join(json.dumps(c) for c in cases) + "\n]\n")
print(len(cases), "cases,", sum(len(c["dates"]) for c in cases), "dates")

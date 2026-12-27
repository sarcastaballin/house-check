"""Turn HPD's public offense files into one small file for the page.

Output holds only counts per ~100 m map square for the latest 12 complete
months. No incident, address or date of any single offense is kept.
"""
import csv, datetime as dt, io, json, re, statistics, sys, urllib.request
from collections import Counter, defaultdict

URL = ("https://www.houstontx.gov/sites/default/files/migrated/police/cs/xls/"
       "NIBRSPublicView{}.csv")
CELL = 0.001                      # degrees, roughly 100 m
LAT0, LON0 = 29.4, -95.9          # south-west corner of the grid
LAT1, LON1 = 30.3, -94.9
VIOLENT = {"09A", "11A", "11B", "11C", "120", "13A"}   # FBI definition
PROPERTY = {"220", "240", "200"}  # burglary, vehicle theft, arson; plus all 23x theft
HALF_MILE = 804.67
M_LAT, M_LON = 110850.0, 96500.0  # metres per degree near Houston


def pick(header, *names):
    clean = [re.sub(r"[^a-z]", "", h.lower()) for h in header]
    for n in names:
        for i, h in enumerate(clean):
            if h == n:
                return i
    for n in names:
        for i, h in enumerate(clean):
            if n in h:
                return i
    raise SystemExit(f"HPD changed its columns: none of {names} in {header}")


def day(s):
    s = s.strip().split(" ")[0].split("T")[0]
    for f in ("%m/%d/%Y", "%Y-%m-%d", "%m/%d/%y"):
        try:
            return dt.datetime.strptime(s, f).date()
        except ValueError:
            pass
    return None


def rows(text):
    r = csv.reader(io.StringIO(text))
    head = next(r)
    c = {"d": pick(head, "rmsoccurrencedate", "occurrencedate"),
         "k": pick(head, "nibrsclass"), "n": pick(head, "offensecount"),
         "x": pick(head, "maplongitude", "longitude"),
         "y": pick(head, "maplatitude", "latitude")}
    top = max(c.values())
    for row in r:
        if len(row) <= top:
            continue
        d = day(row[c["d"]])
        if not d:
            continue
        try:
            n = max(1, int(float(row[c["n"]] or 1)))
        except ValueError:
            n = 1
        try:
            x, y = float(row[c["x"]]), float(row[c["y"]])
        except ValueError:
            x = y = None
        yield d, row[c["k"]].strip().upper().zfill(3), n, x, y


def last_complete_month(per_month):
    months = sorted(per_month)[-18:]
    typical = statistics.median(per_month[m] for m in months)
    good = [m for m in months if per_month[m] >= 0.7 * typical]
    return good[-1]


def build(data):
    per_month = Counter()
    for d, _, n, _, _ in data:
        per_month[(d.year, d.month)] += n
    ey, em = last_complete_month(per_month)
    end = dt.date(ey + em // 12, em % 12 + 1, 1)          # first day after window
    start = dt.date(end.year - 1, end.month, 1)
    cells, placed, total = defaultdict(lambda: [0, 0, 0]), 0, 0
    for d, k, n, x, y in data:
        if not start <= d < end:
            continue
        total += n
        if x is None or not (LON0 < x < LON1 and LAT0 < y < LAT1):
            continue
        placed += n
        c = cells[int((x - LON0) / CELL), int((y - LAT0) / CELL)]
        if k in VIOLENT:
            c[0] += n
        elif k in PROPERTY or k.startswith("23"):
            c[1] += n
            if k == "23F":
                c[2] += n
    if total < 100000 or placed < 0.8 * total:
        raise SystemExit(f"Data looks wrong: {total} offenses, {placed} with a location")
    ry, rx = int(HALF_MILE / M_LAT / CELL) + 1, int(HALF_MILE / M_LON / CELL) + 1
    near = [(i, j) for i in range(-rx, rx + 1) for j in range(-ry, ry + 1)
            if (i * CELL * M_LON) ** 2 + (j * CELL * M_LAT) ** 2 <= HALF_MILE ** 2]
    plain = dict(cells)
    sv, sp = [], []
    for i, j in plain:
        v = p = 0
        for a, b in near:
            c = plain.get((i + a, j + b))
            if c:
                v += c[0]
                p += c[1]
        sv.append(v)
        sp.append(p)
    q = lambda s: [sorted(s)[min(len(s) - 1, k * len(s) // 100)] for k in range(101)]
    flat = [z for (i, j), c in sorted(plain.items()) if any(c) for z in (i, j, *c)]
    return {"start": start.isoformat(), "end": (end - dt.timedelta(1)).isoformat(),
            "built": dt.date.today().isoformat(), "cell": CELL, "lat0": LAT0, "lon0": LON0,
            "total": total, "placed": placed, "q": {"v": q(sv), "p": q(sp)}, "cells": flat}


def main(out):
    data, this = [], dt.date.today().year
    for y in (this, this - 1, this - 2):
        req = urllib.request.Request(URL.format(y), headers={"User-Agent": "house-check"})
        try:
            with urllib.request.urlopen(req, timeout=300) as r:
                text = r.read().decode("utf-8-sig", "replace")
        except OSError as e:
            print(f"{y}: {e}")
            continue
        got = list(rows(text))
        print(f"{y}: {len(got)} rows")
        data += got
    if not data:
        raise SystemExit("No HPD files could be downloaded")
    result = build(data)
    with open(out, "w") as f:
        json.dump(result, f, separators=(",", ":"))
    print({k: result[k] for k in ("start", "end", "total", "placed")}, len(result["cells"]) // 5, "squares")


if __name__ == "__main__":
    main(sys.argv[1])

"""Turn HPD's public offense files into one small file for the page.

Output holds only counts per ~100 m map square for the latest 12 complete
months, plus violent and property totals for the year before. No incident, address or date of any single offense is kept.
"""
import csv, datetime as dt, io, json, re, statistics, sys, urllib.request
from collections import Counter, defaultdict

URL = ("https://www.houstontx.gov/sites/default/files/migrated/police/cs/xls/"
       "NIBRSPublicView{}.csv")
CELL = 0.001                      # degrees, roughly 100 m
LAT0, LON0 = 29.4, -95.9          # south-west corner of the grid
LAT1, LON1 = 30.3, -94.9
# Groups follow the FBI's violent and property crime definitions. Murder and
# sexual assault are kept as one group so a square can't point to a victim.
TYPES = ["assault", "robbery", "murder_sexual", "breakin", "cartheft", "burglary", "othertheft"]
VIOLENT_N = 3                     # the first three are violent, the rest property
CODE = {"13A": 0, "120": 1, "09A": 2, "11A": 2, "11B": 2, "11C": 2,
        "23F": 3, "240": 4, "220": 5, "200": 6}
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


def group(code):
    return CODE.get(code, 6 if code.startswith("23") else None)


PLACES = ["home", "parking", "street", "business", "other"]


def place(premise):
    t = premise.lower()
    if "residence" in t:
        return 0
    if "parking" in t:
        return 1
    if "highway" in t or "street" in t:
        return 2
    if not t.strip() or "unknown" in t:
        return 4
    return 3 if not re.search(r"park/|field|lake|school|church|abandoned|government|jail", t) else 4


def rows(text):
    r = csv.reader(io.StringIO(text))
    head = next(r)
    c = {"d": pick(head, "rmsoccurrencedate", "occurrencedate"),
         "k": pick(head, "nibrsclass"), "n": pick(head, "offensecount"),
         "x": pick(head, "maplongitude", "longitude"),
         "y": pick(head, "maplatitude", "latitude"), "m": pick(head, "premise"),
         "s": pick(head, "streetname"), "t": pick(head, "streettype")}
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
        yield (d, row[c["k"]].strip().upper().zfill(3), n, x, y,
               row[c["m"]], row[c["s"]].strip().upper(), row[c["t"]].strip().upper())


def last_complete_month(per_month):
    months = sorted(per_month)[-18:]
    typical = statistics.median(per_month[m] for m in months)
    good = [m for m in months if per_month[m] >= 0.7 * typical]
    return good[-1]


def build(data):
    per_month = Counter()
    for d, _, n, *_ in data:
        per_month[(d.year, d.month)] += n
    ey, em = last_complete_month(per_month)
    end = dt.date(ey + em // 12, em % 12 + 1, 1)          # first day after window
    start = dt.date(end.year - 1, end.month, 1)
    before = dt.date(end.year - 2, end.month, 1)
    # per square: seven types, then last year's violent and property totals, then anything else
    cells, placed, total = defaultdict(lambda: [0] * 10), 0, 0
    for d, k, n, x, y, *_ in data:
        if not before <= d < end:
            continue
        now, ok = d >= start, x is not None and LON0 < x < LON1 and LAT0 < y < LAT1
        total += n * now
        placed += n * (now and ok)
        if not ok:
            continue
        c, g = cells[int((x - LON0) / CELL), int((y - LAT0) / CELL)], group(k)
        if g is None:
            c[9] += n * now
        elif now:
            c[g] += n
        else:
            c[7 if g < VIOLENT_N else 8] += n
    if total < 100000 or placed < 0.8 * total:
        raise SystemExit(f"Data looks wrong: {total} offenses, {placed} with a location")
    ry, rx = int(HALF_MILE / M_LAT / CELL) + 1, int(HALF_MILE / M_LON / CELL) + 1
    near = [(i, j) for i in range(-rx, rx + 1) for j in range(-ry, ry + 1)
            if (i * CELL * M_LON) ** 2 + (j * CELL * M_LAT) ** 2 <= HALF_MILE ** 2]
    plain, sums = dict(cells), [[] for _ in range(9)]
    for (i, j), own in plain.items():
        if not any(own[:7]) and not own[9]:
            continue                                  # nothing here in the latest year
        t = [0] * 7
        for a, b in near:
            c = plain.get((i + a, j + b))
            if c:
                for k in range(7):
                    t[k] += c[k]
        for k, v in enumerate([sum(t[:VIOLENT_N]), sum(t[VIOLENT_N:]), *t]):
            sums[k].append(v)
    q = {}
    for name, v in zip(["violent", "property", *TYPES], sums):
        v.sort()
        q[name] = [v[min(len(v) - 1, k * len(v) // 100)] for k in range(101)]
    flat = [z for (i, j), c in sorted(plain.items()) if any(c[:9]) for z in (i, j, *c[:9])]
    return {"v": 3, "start": start.isoformat(), "end": (end - dt.timedelta(1)).isoformat(),
            "built": dt.date.today().isoformat(), "cell": CELL, "lat0": LAT0, "lon0": LON0,
            "total": total, "placed": placed, "q": q, "cells": flat}


def where(data, start, end):
    """Property crime only: type of place and street name, per map square."""
    cells, roads, kinds = defaultdict(lambda: [0] * 11), Counter(), defaultdict(Counter)
    for d, k, n, x, y, premise, street, stype in data:
        g = group(k)
        if not start <= d <= end or g is None or g < VIOLENT_N or x is None:
            continue
        if not (LON0 < x < LON1 and LAT0 < y < LAT1):
            continue
        at, p = (int((x - LON0) / CELL), int((y - LAT0) / CELL)), place(premise)
        cells[at][p] += n
        if g == 3:
            cells[at][5 + p] += n
        if g == 5 and p == 0:
            cells[at][10] += n
        if street:
            roads[(*at, street)] += n
            kinds[street][stype] += n
    names = sorted(kinds)
    index = {s: i for i, s in enumerate(names)}
    return {"start": start.isoformat(), "end": end.isoformat(), "places": PLACES,
            "streets": [[s, kinds[s].most_common(1)[0][0]] for s in names],
            "cells": [z for (i, j), c in sorted(cells.items()) for z in (i, j, *c)],
            "roads": [z for (i, j, s), n in sorted(roads.items()) for z in (i, j, index[s], n)]}


def main(out):
    data, this = [], dt.date.today().year
    for y in (this, this - 1, this - 2, this - 3):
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
    extra = where(data, dt.date.fromisoformat(result["start"]), dt.date.fromisoformat(result["end"]))
    for path, item in ((out, result), (out.replace("crime.json", "where.json"), extra)):
        with open(path, "w") as f:
            json.dump(item, f, separators=(",", ":"))
    print(len(extra["streets"]), "streets,", sum(extra["roads"][3::4]), "property offenses with a street")
    print({k: result[k] for k in ("start", "end", "total", "placed")}, len(result["cells"]) // 11, "squares")


if __name__ == "__main__":
    main(sys.argv[1])

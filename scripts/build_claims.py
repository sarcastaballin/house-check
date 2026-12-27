"""Count paid federal flood insurance claims per census block group in Harris County.

FEMA's records are already redacted. Only yearly counts per block group (a few
hundred homes) are kept, with the 2020 Census count of homes to compare against.
"""
import datetime as dt, json, sys, time, urllib.parse, urllib.request
from collections import defaultdict

FEMA = "https://www.fema.gov/api/open/v3/NfipClaims"
CENSUS = ("https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/"
          "tigerWMS_Census2020/MapServer/8/query")
COUNTY, START, PAGE = "48201", 2015, 5000


def get(url, params):
    full = url + "?" + urllib.parse.urlencode(params, quote_via=urllib.parse.quote, safe="$,'")
    for wait in (5, 20, 60, None):
        try:
            req = urllib.request.Request(full, headers={"User-Agent": "house-check (github.com/sarcastaballin/house-check)"})
            with urllib.request.urlopen(req, timeout=180) as r:
                return json.load(r)
        except Exception as e:
            print("retry:", e, file=sys.stderr)
            if wait is None:
                raise
            time.sleep(wait)


def main(out):
    homes = {}
    while True:
        page = get(CENSUS, {"where": f"STATE='{COUNTY[:2]}' AND COUNTY='{COUNTY[2:]}'", "outFields": "GEOID,HU100", "orderByFields": "GEOID",
                            "returnGeometry": "false", "resultOffset": len(homes), "resultRecordCount": 1000, "f": "json"})["features"]
        homes.update({f["attributes"]["GEOID"]: int(f["attributes"]["HU100"] or 0) for f in page})
        if len(page) < 1000:
            break
    assert len(homes) > 2500, f"only {len(homes)} block groups"

    this_year = dt.date.today().year
    paid, as_of, rows, lost, seen = defaultdict(lambda: [0] * (this_year - START + 1)), "", 0, 0, set()
    while True:
        d = get(FEMA, {"$filter": f"countyCode eq '{COUNTY}' and dateOfLoss ge '{START}-01-01'", "$orderby": "id", "$top": PAGE, "$skip": rows,
                       "$select": "id,dateOfLoss,netBuildingPaymentAmount,netContentsPaymentAmount,censusGeoid,asOfDate"})["NfipClaims"]
        for c in d:
            if c["id"] in seen:
                continue
            seen.add(c["id"])
            as_of = max(as_of, (c["asOfDate"] or "")[:10])
            if (c["netBuildingPaymentAmount"] or 0) + (c["netContentsPaymentAmount"] or 0) <= 0:
                continue
            if c["censusGeoid"] in homes:
                paid[c["censusGeoid"]][int(c["dateOfLoss"][:4]) - START] += 1
            else:
                lost += 1
        rows += len(d)
        if len(d) < PAGE:
            break
    total = sum(map(sum, paid.values()))
    print(f"{rows} claims, {total} paid and placed, {lost} paid but not placed, {len(homes)} areas, as of {as_of}")
    assert total > 20000 and lost < total * 0.03, "FEMA's data looks wrong"

    rate = sorted(sum(paid[g]) / n if g in paid else 0 for g, n in homes.items() if n >= 100)
    q = [round(rate[int(len(rate) * p / 100)], 4) for p in range(1, 100)]
    json.dump({"v": 1, "start": START, "asOf": as_of, "q": q,
               "areas": {g[5:]: [n] + (paid[g] if g in paid else []) for g, n in homes.items()}},
              open(out, "w"), separators=(",", ":"))
    print("quartiles", q[24], q[49], q[74], q[89])


main(sys.argv[1])

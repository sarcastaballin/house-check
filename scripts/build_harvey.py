"""One-off: split FEMA's 2017 modeled Harvey damage list into small map tiles.

Source: github.com/JustinGOSSES/Harvey_FEMA-HCAD_merged (FEMA model of
1 Sep 2017 joined to appraisal accounts). Only the account number, damage
level, modeled depth and position are kept.
Usage: python3 build_harvey.py Harvey_FEMA_HCAD_Damage_reduced.geojson.zip site/harvey
"""
import collections, json, math, os, sys, zipfile

LEVEL = {"AFF": 1, "MIN": 2, "MAJ": 3, "DES": 4}
z = zipfile.ZipFile(sys.argv[1])
name = next(n for n in z.namelist() if n.endswith("json") and "MACOSX" not in n)
best = {}
for f in json.load(z.open(name))["features"]:
    p = f["properties"]
    acct, lat, lon = p["HCAD_NUM"], float(p["LATITUDE"]), float(p["LONGITUDE"])
    row = [acct, LEVEL[p["DMG_LEVEL"]], round(float(p["IN_DEPTH"] or 0), 1), round(lat, 4), round(lon, 4)]
    if acct and (acct not in best or row[1:3] > best[acct][1:3]):
        best[acct] = row
tiles = collections.defaultdict(list)
for row in best.values():
    tiles[math.floor(row[3] * 20), math.floor(row[4] * 20)].append(row)
os.makedirs(sys.argv[2], exist_ok=True)
for (a, b), rows in tiles.items():
    with open(f"{sys.argv[2]}/{a}_{b}.json", "w") as f:
        json.dump(sorted(rows), f, separators=(",", ":"))
with open(f"{sys.argv[2]}/index.json", "w") as f:
    json.dump(sorted(f"{a}_{b}" for a, b in tiles), f, separators=(",", ":"))
print(len(best), "properties in", len(tiles), "tiles")

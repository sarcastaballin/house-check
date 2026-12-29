"""Turn OpenStreetMap shops and other places into one small file for the page.

Reads GeoJSON lines from `osmium export` on stdin. places.json holds
{"v": 1, "asof": date, "kinds": [...], "p": [lat, lon, name, kind, ...]}.
"""
import datetime as dt, json, sys

AMENITY = {"bar": "Bar", "pub": "Bar", "nightclub": "Nightclub", "biergarten": "Bar", "restaurant": "Restaurant",
           "fast_food": "Fast food", "cafe": "Cafe", "ice_cream": "Ice cream", "food_court": "Food court",
           "fuel": "Gas station", "car_wash": "Car wash", "bank": "Bank", "pharmacy": "Pharmacy", "clinic": "Clinic",
           "doctors": "Doctor", "dentist": "Dentist", "hospital": "Hospital", "veterinary": "Vet",
           "school": "School", "kindergarten": "Preschool or day care", "childcare": "Day care", "college": "College",
           "university": "University", "place_of_worship": "Place of worship", "social_facility": "Social service",
           "nursing_home": "Nursing home", "community_centre": "Community center", "events_venue": "Event venue",
           "police": "Police", "fire_station": "Fire station", "library": "Library", "post_office": "Post office",
           "cinema": "Movie theater", "theatre": "Theater", "casino": "Casino", "gambling": "Gambling",
           "stripclub": "Strip club", "hookah_lounge": "Hookah lounge", "studio": "Studio",
           "car_rental": "Car rental", "animal_boarding": "Pet boarding", "animal_shelter": "Animal shelter",
           "money_transfer": "Money transfer", "payday_lender": "Payday lender", "bureau_de_change": "Currency exchange",
           "driving_school": "Driving school", "music_school": "Music school", "language_school": "Language school",
           "funeral_hall": "Funeral home", "prison": "Jail", "courthouse": "Courthouse", "townhall": "City office"}
SHOP = {"supermarket": "Grocery store", "convenience": "Convenience store", "alcohol": "Liquor store", "wine": "Wine shop",
        "tobacco": "Smoke shop", "e-cigarette": "Vape shop", "cannabis": "Cannabis shop", "hairdresser": "Hair salon or barber",
        "beauty": "Beauty salon", "nails": "Nail salon", "massage": "Massage", "tattoo": "Tattoo shop", "laundry": "Laundry",
        "dry_cleaning": "Dry cleaner", "car": "Car dealer", "car_repair": "Car repair", "car_parts": "Auto parts",
        "tyres": "Tire shop", "motorcycle": "Motorcycle shop", "pawnbroker": "Pawn shop", "money_lender": "Lender",
        "bakery": "Bakery", "butcher": "Butcher", "clothes": "Clothing store", "shoes": "Shoe store", "florist": "Florist",
        "furniture": "Furniture store", "hardware": "Hardware store", "doityourself": "Home improvement store",
        "mobile_phone": "Phone store", "electronics": "Electronics store", "department_store": "Department store",
        "variety_store": "Discount store", "pet": "Pet store", "pet_grooming": "Pet grooming", "gift": "Gift shop",
        "jewelry": "Jewelry store", "optician": "Optician", "storage_rental": "Self storage", "mall": "Shopping mall",
        "second_hand": "Secondhand store", "charity": "Thrift store", "lottery": "Lottery", "funeral_directors": "Funeral home"}
LEISURE = {"fitness_centre": "Gym", "sports_centre": "Sports center", "bowling_alley": "Bowling alley", "dance": "Dance studio",
           "adult_gaming_centre": "Game room", "amusement_arcade": "Arcade", "hackerspace": "Workshop"}
TOURISM = {"hotel": "Hotel", "motel": "Motel", "hostel": "Hostel", "museum": "Museum", "gallery": "Gallery"}
BUILDING = {"retail": "Shopping center", "commercial": "Commercial building", "apartments": "Apartments", "church": "Church"}
NOT_OPEN = {"vacant", "no", "disused"}


def words(v):
    v = v.split(";")[0].replace("_", " ").strip()
    return v[:1].upper() + v[1:]


def kind(t):
    if t.get("amenity") in AMENITY:
        return AMENITY[t["amenity"]]
    s = t.get("shop")
    if s and s not in NOT_OPEN:
        return SHOP.get(s) or ("Shop" if s == "yes" else words(s) + " shop")
    for key, names in (("leisure", LEISURE), ("tourism", TOURISM)):
        if t.get(key) in names:
            return names[t[key]]
    if t.get("healthcare"):
        return "Clinic" if t["healthcare"] in ("yes", "centre") else words(t["healthcare"])
    for key, end in (("office", " office"), ("craft", " workshop"), ("club", " club")):
        v = t.get(key)
        if v and v not in NOT_OPEN:
            return end.strip().capitalize() if v in ("yes", "company") else words(v) + end
    if t.get("name"):
        return BUILDING.get(t.get("building")) or ("Shopping center" if t.get("landuse") == "retail" else None)
    return None


def middle(g):
    c = g["coordinates"]
    if g["type"] == "Point":
        return c
    ring = {"Polygon": lambda: c[0], "MultiPolygon": lambda: c[0][0], "LineString": lambda: c}.get(g["type"], lambda: None)()
    if not ring:
        return None
    xs, ys = [p[0] for p in ring], [p[1] for p in ring]
    return [(min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2]


def main(out):
    kinds, rows, seen = {}, [], set()
    for line in sys.stdin:
        line = line.strip("\x1e \n")
        if not line:
            continue
        f = json.loads(line)
        t = f.get("properties") or {}
        k, at = kind(t), middle(f["geometry"])
        if not k or not at:
            continue
        name = " ".join((t.get("name") or t.get("brand") or "").split())[:60]
        key = (round(at[1], 4), round(at[0], 4), name, k)
        if key in seen:           # osmium can give one place as both an outline and an area
            continue
        seen.add(key)
        rows.append((round(at[1], 5), round(at[0], 5), name, kinds.setdefault(k, len(kinds))))
    if len(rows) < 5000:
        raise SystemExit(f"only {len(rows)} places, something is wrong with the map file")
    rows.sort()
    with open(out, "w") as fh:
        json.dump({"v": 1, "asof": dt.date.today().isoformat(), "kinds": list(kinds), "p": [x for r in rows for x in r]},
                  fh, separators=(",", ":"), ensure_ascii=False)
    print(len(rows), "places,", sum(1 for r in rows if r[2]), "with a name,", len(kinds), "kinds")


if __name__ == "__main__":
    main(sys.argv[1])

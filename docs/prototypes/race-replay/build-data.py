# Builds the replay page's data from FIT files and open map data. Output is personal data: it stays in the gitignored sample-sources/.
# uv run --with fitdecode --with overturemaps --with shapely docs/prototypes/race-replay/build-data.py
import json
import math
import subprocess
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path

import fitdecode
from shapely.geometry import LineString, box, mapping, shape
from shapely.ops import transform

DATA = Path(__file__).resolve().parents[3] / "sample-sources/race-replay"


def records(path):
    """The run's official seconds, and [unix seconds, lon, lat, metres] per sample."""
    rows, seconds = [], None
    with fitdecode.FitReader(str(path)) as fit:
        for frame in fit:
            if frame.frame_type != fitdecode.FIT_FRAME_DATA:
                continue
            read = lambda name: frame.get_value(name, fallback=None)
            if frame.name == "session":
                seconds = round(read("total_elapsed_time"))
            if frame.name != "record" or read("position_lat") is None or read("distance") is None:
                continue
            degrees = 180 / 2**31
            rows.append([int(read("timestamp").timestamp()), round(read("position_long") * degrees, 7), round(read("position_lat") * degrees, 7), read("distance")])
    return seconds, rows


def write(name, value):
    (DATA / name).write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")))
    print(name, (DATA / name).stat().st_size)


seconds, race = records(DATA / "bangsaen21.fit")
write("track.json", {"seconds": seconds, "fields": ["unixSeconds", "lon", "lat", "distanceMeters"], "points": race})
best_seconds, best = records(DATA / "pb-half.fit")
write("pb.json", {"seconds": best_seconds, "points": [[row[0] - best[0][0], row[3]] for row in best]})

east = 111195 * math.cos(math.radians(race[0][2]))
to_metres = lambda x, y, z=None: (x * east, y * 111195)
route = transform(to_metres, LineString([row[1:3] for row in race]))
lons, lats = [row[1] for row in race], [row[2] for row in race]
west, south, right, north = min(lons) - 0.01, min(lats) - 0.01, max(lons) + 0.01, max(lats) + 0.01

query = f"""[out:json][timeout:90];nwr[name][~"^(tourism|historic|natural|man_made|amenity|shop|leisure|office)$"~"."]({south},{west},{north},{right});out tags bb;"""
request = urllib.request.Request("https://overpass-api.de/api/interpreter", urllib.parse.urlencode({"data": query}).encode(), {"User-Agent": "race-replay-prototype/0.2"})
landmarks = []
for item in json.load(urllib.request.urlopen(request, timeout=120))["elements"]:
    tags, bounds = item["tags"], item.get("bounds")
    key = next(k for k in ("tourism", "historic", "natural", "man_made", "leisure", "amenity", "shop", "office") if k in tags)
    if tags[key] in ("bay", "coastline", "water", "strait"):
        continue
    west_, south_, east_, north_ = (bounds["minlon"], bounds["minlat"], bounds["maxlon"], bounds["maxlat"]) if bounds else (item["lon"], item["lat"]) * 2
    area = box(west_, south_, east_, north_)
    small = key in ("shop", "office") or tags[key] in ("restaurant", "cafe", "fast_food", "bar", "bank", "atm", "pharmacy", "fuel", "clinic", "parking")
    if transform(to_metres, area).distance(route) > (60 if small else 400):
        continue
    landmarks.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [(west_ + east_) / 2, (south_ + north_) / 2]},
                      "properties": {"name": tags.get("name:th") or tags["name"], "kind": f"{key}={tags[key]}", "minor": small, "osmId": f"{item['type']}/{item['id']}"}})
write("landmarks.geojson", {"type": "FeatureCollection", "features": landmarks})

with tempfile.NamedTemporaryFile(suffix=".geojson") as file:
    subprocess.run(["overturemaps", "download", f"--bbox={west},{south},{right},{north}", "-f", "geojson", "--type=building", "-o", file.name], check=True)
    buildings = json.load(open(file.name))["features"]
near = route.buffer(700)
kept = []
for building in buildings:
    source = building["properties"]["sources"][0]["dataset"]
    outline = shape(building["geometry"])
    if source != "OpenStreetMap" and transform(to_metres, outline).intersects(near):
        kept.append({"type": "Feature", "properties": {"source": source}, "geometry": mapping(outline)})
write("overture-buildings.geojson", {"type": "FeatureCollection", "features": kept})
print(len(race), "samples,", len(landmarks), "landmarks,", len(kept), "of", len(buildings), "buildings")

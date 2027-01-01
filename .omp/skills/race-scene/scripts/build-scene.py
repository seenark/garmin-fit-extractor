#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["fitdecode", "numpy", "scipy", "shapely>=2", "rasterio", "pillow", "pmtiles", "overturemaps"]
# ///
"""Builds the data files of a Race Scene for a course anywhere in Thailand, from open data, with no account.

    uv run build-scene.py COURSE OUT [--margin KM] [--box W,S,E,N] [--also W,S,E,N] [--only NAME,...] [--date YYYY-MM-DD]

COURSE is a GeoJSON line, a GPX or a FIT file and stays outside the repo: nothing written here is the course, only what
stands near it. --margin (or --box) sets the box of satellite.jpg and terrain.pmtiles. --also adds an area, such as a
hill beside the course, where trees are picked too. Downloads are cached in $RACE_SCENE_CACHE or ~/.cache/race-scene;
delete that folder to fetch fresh data.

What each source's licence asks for (the scene's credits must say it):
- trees.json: Meta / WRI canopy height maps v2, CC BY 4.0. Credit "Canopy height: Meta and World Resources Institute".
- buildings.json footprints: Overture Maps buildings, ODbL. Credit "© OpenStreetMap contributors, Overture Maps
  Foundation" (the theme also merges Microsoft, Google and Esri footprints); the extracted database stays ODbL.
- buildings.json heights: Google Open Buildings 2.5D Temporal v1, CC BY 4.0 or ODbL. Credit "Building heights: Google
  Open Buildings".
- landmarks.geojson: OpenStreetMap through Overpass, ODbL. Credit "© OpenStreetMap contributors".
- satellite.jpg: Copernicus Sentinel-2 (Element84 / AWS open data), free and open. Credit "Contains modified
  Copernicus Sentinel data <year>".
- terrain.pmtiles: Copernicus GLO-30 through Mapterhorn. Credit "© Mapterhorn" and "produced using Copernicus
  WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the
  European Union and ESA; all rights reserved". The licence also asks whoever passes it on to state: "The
  organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use
  of the Copernicus WorldDEM-30", and not to suggest their endorsement.
"""
import argparse
import datetime
import functools
import gzip
import hashlib
import json
import math
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

import numpy as np
import rasterio
import shapely
from pmtiles.reader import Reader
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import Writer
from rasterio.features import rasterize
from rasterio.merge import merge
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject, transform, transform_bounds
from scipy import ndimage
from scipy.spatial import cKDTree
from shapely.geometry import LineString, MultiLineString, box, shape

OUTPUTS = ("trees", "buildings", "landmarks", "satellite", "terrain")
CACHE = Path(os.environ.get("RACE_SCENE_CACHE", Path.home() / ".cache/race-scene"))
AGENT = {"User-Agent": "race-scene-builder/1.0"}


def cached(name, key, make):
    """The file for this request, made by make(path) once."""
    path = CACHE / f"{hashlib.sha256(repr(key).encode()).hexdigest()[:20]}-{name}"
    if not path.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        part = path.with_name("part-" + path.name)
        make(part)
        part.replace(path)
    return path


def fetch(url, data=None, headers={}):
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data, AGENT | headers), timeout=180) as response:
                return response.read()
        except (urllib.error.URLError, TimeoutError) as error:
            if attempt == 3 or getattr(error, "code", 500) < 429:
                raise
            time.sleep(5 * 3**attempt)


def read_course(path):
    """The course as a list of lines of (lon, lat)."""
    suffix = path.suffix.lower()
    if suffix == ".fit":
        import fitdecode

        line = []
        with fitdecode.FitReader(str(path)) as fit:
            for frame in fit:
                if frame.frame_type != fitdecode.FIT_FRAME_DATA or frame.name != "record":
                    continue
                lat, lon = (frame.get_value(f"position_{name}", fallback=None) for name in ("lat", "long"))
                if lat is not None and lon is not None:
                    line.append((lon * 180 / 2**31, lat * 180 / 2**31))
        lines = [line]
    elif suffix == ".gpx":
        lines = [[(float(p.get("lon")), float(p.get("lat"))) for p in ET.parse(path).iter() if p.tag.split("}")[-1] in ("trkpt", "rtept")]]
    else:
        def walk(node):
            kind = node["type"]
            if kind == "FeatureCollection":
                return [line for feature in node["features"] for line in walk(feature)]
            if kind == "Feature":
                return walk(node["geometry"])
            if kind == "LineString":
                return [[tuple(p[:2]) for p in node["coordinates"]]]
            if kind == "MultiLineString":
                return [[tuple(p[:2]) for p in line] for line in node["coordinates"]]
            return []

        lines = walk(json.loads(path.read_text()))
    lines = [line for line in lines if len(line) > 1]
    if not lines:
        sys.exit(f"{path.name}: no course line")
    return lines


class Course:
    """The course in local metres, and the boxes around it."""

    def __init__(self, lines, also):
        points = np.array([p for line in lines for p in line])
        self.west, self.south = points.min(0)
        self.east, self.north = points.max(0)
        if not (97 < self.west and self.east < 106 and 5 < self.south and self.north < 21):
            sys.exit("the course is not in Thailand")
        self.lat = (self.south + self.north) / 2
        self.kx, self.ky = 111320 * math.cos(math.radians(self.lat)), 110574
        self.route = self.local(MultiLineString(lines)).simplify(1)
        self.also = [self.local(box(*b)) for b in also]
        # Where footprints and canopy are read: 0.01 degrees around the course, and the extra areas.
        bounds = [(self.west - 0.01, self.south - 0.01, self.east + 0.01, self.north + 0.01), *also]
        self.data_box = tuple(round(float(f(b[i] for b in bounds)), 5) for i, f in enumerate((min, min, max, max)))

    def local(self, geometry):
        return shapely.transform(geometry, lambda c: (c - (100.9, self.lat)) * (self.kx, self.ky))

    def degrees(self, geometry):
        return shapely.transform(geometry, lambda c: c / (self.kx, self.ky) + (100.9, self.lat))

    def view_box(self, margin):
        x, y = margin * 1000 / self.kx, margin * 1000 / self.ky
        return tuple(round(float(v), 3) for v in (self.west - x, self.south - y, self.east + x, self.north + y))


@functools.cache
def footprints(data_box):
    def download(path):
        tool = shutil.which("overturemaps")
        subprocess.run([tool, "download", "--bbox=" + ",".join(map(str, data_box)), "-f", "geojson", "--type=building", "-o", str(path)], check=True)

    features = json.loads(cached("overture.geojson", data_box, download).read_text())["features"]
    return [shape(f["geometry"]) for f in features]


def in_crs(geometries, crs):
    def project(c):
        return np.column_stack(transform("EPSG:4326", crs, c[:, 0], c[:, 1]))

    return shapely.transform(geometries, project)


def canopy(bounds):
    """Canopy height in metres on a web mercator grid, and its affine transform."""
    base = "https://dataforgood-fb-data.s3.amazonaws.com/forests/v2/global/dinov3_global_chm_v2_ml3/chm"

    def download(path):
        # One file per zoom-10 quadkey; open sea has none.
        west, south, east, north = transform_bounds("EPSG:3857", "EPSG:4326", *bounds)
        sources = []
        for x in range(tile_x(west, 10), tile_x(east, 10) + 1):
            for y in range(tile_y(north, 10), tile_y(south, 10) + 1):
                key = "".join(str((x >> i & 1) + 2 * (y >> i & 1)) for i in range(9, -1, -1))
                try:
                    sources.append(rasterio.open(f"/vsicurl/{base}/{key}.tif"))
                except rasterio.errors.RasterioIOError as error:
                    if "404" not in str(error):
                        raise
        # Read whole source pixels, or every tree lands up to half a pixel off.
        origin, res = sources[0].transform, sources[0].res[0]
        snapped = [o + math.floor((v - o) / res) * res for v, o in zip(bounds, (origin.c, origin.f, origin.c, origin.f))]
        array, affine = merge(sources, bounds=snapped, nodata=255)
        with open(path, "wb") as file:
            np.savez_compressed(file, a=array[0], t=np.array(affine)[:6])

    data = np.load(cached("canopy.npz", ("aligned", bounds), download))
    return np.where(data["a"] == 255, 0, data["a"]).astype("float32"), rasterio.Affine(*data["t"])


def tile_x(lon, zoom):
    return int((lon + 180) / 360 * 2**zoom)


def tile_y(lat, zoom):
    return int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 2**zoom)


def build_trees(course, out):
    area = shapely.union_all([course.route.buffer(250), *course.also])
    area_degrees = course.degrees(area)
    area_3857 = in_crs(area_degrees, "EPSG:3857")
    bounds = tuple(float(round(v)) for v in area_3857.buffer(60).bounds)
    clean, affine = canopy(bounds)
    burn = lambda shapes: rasterize(shapes, out_shape=clean.shape, transform=affine, dtype="uint8") == 1
    clean[burn([in_crs(g, "EPSG:3857") for g in footprints(course.data_box)])] = 0  # roofs read as canopy
    inside = burn([area_3857])
    smooth = ndimage.gaussian_filter(clean, 1.0)
    px = affine.a * math.cos(math.radians(course.lat))  # metres on the ground
    peaks = np.argwhere((smooth == ndimage.maximum_filter(smooth, 3)) & (clean >= 3) & inside)
    height = ndimage.maximum_filter(clean, 3)[peaks[:, 0], peaks[:, 1]]
    order = np.argsort(-(height * 100 + smooth[peaks[:, 0], peaks[:, 1]]), kind="stable")
    peaks, height = peaks[order], height[order]
    # Tallest first: each tree swallows the lower peaks inside its own crown.
    xy = peaks * px
    index = cKDTree(xy)
    dead = np.zeros(len(peaks), bool)
    keep = []
    for i in range(len(peaks)):
        if not dead[i]:
            keep.append(i)
            dead[index.query_ball_point(xy[i], max(2.5, 1.0 + 0.3 * height[i]))] = True
    peaks, height = peaks[keep], height[keep]
    # Crown radius: canopy pixels go to the nearest tree, if at least half that tree's height.
    cells = np.argwhere((clean >= 2) & ndimage.binary_dilation(inside, iterations=10))
    distance, nearest = cKDTree(peaks * px).query(cells * px, distance_upper_bound=12, workers=-1)
    found = np.isfinite(distance)
    owner = nearest[found]
    big = clean[cells[found, 0], cells[found, 1]] >= 0.5 * height[owner]
    count = np.bincount(owner[big], minlength=len(peaks))
    radius = np.clip(np.sqrt(count * px * px / math.pi), 1.0, 12)
    x, y = affine * (peaks[:, 1] + 0.5, peaks[:, 0] + 0.5)
    lon, lat = transform("EPSG:3857", "EPSG:4326", x, y)
    # A canopy peak on the running line is the road's own edge, not a tree.
    clear = shapely.distance(shapely.points((np.array(lon) - 100.9) * course.kx, (np.array(lat) - course.lat) * course.ky), course.route) > 5
    trees = [[round(o, 6), round(a, 6), round(float(h), 1), round(float(r), 1)] for o, a, h, r, ok in zip(lon, lat, height, radius, clear) if ok]
    write_json(out / "trees.json", trees)
    print(f"  {len(trees)} trees")


def height_samples(polygons):
    """(height, presence) of every 2 m sample of Google's 2.5D buildings inside each footprint."""
    values = [[] for _ in polygons]
    west, south, east, north = shapely.total_bounds(polygons)
    for zone in range(int((west + 180) / 6) + 1, int((east + 180) / 6) + 2):
        crs = f"EPSG:{32600 + zone}"
        url = f"https://storage.googleapis.com/open-buildings-temporal-data/v1/manifests/31_EPSG_{32600 + zone}_2023_06_30.json"
        manifest = json.loads(cached("manifest.json", url, lambda path: path.write_bytes(fetch(url))).read_text())
        projected = [in_crs(g, crs) for g in polygons]
        left, bottom, right, top = shapely.total_bounds(projected)
        for tileset in manifest["tilesets"]:
            for source in tileset["sources"]:
                x0, y1 = source["affineTransform"]["translateX"], source["affineTransform"]["translateY"]
                window = (max(left, x0), max(bottom, y1 - 12500), min(right, x0 + 12500), min(top, y1))
                if window[0] >= window[2] or window[1] >= window[3]:
                    continue
                tif = manifest["uriPrefix"].replace("gs://", "/vsicurl/https://storage.googleapis.com/") + source["uris"][0]

                def download(path):
                    with rasterio.open(tif) as raster:
                        win = rasterio.windows.from_bounds(*window, raster.transform).round_offsets().round_lengths()
                        size = (2, int(win.height) // 4, int(win.width) // 4)
                        data = raster.read([2, 3], window=win, out_shape=size, resampling=Resampling.nearest)
                        affine = raster.window_transform(win) * rasterio.Affine.scale(win.width / size[2], win.height / size[1])
                    with open(path, "wb") as file:
                        np.savez_compressed(file, d=data, t=np.array(affine)[:6])

                data = np.load(cached("heights.npz", (tif, [round(float(v)) for v in window]), download))
                bands = data["d"]
                labels = rasterize([(g, i + 1) for i, g in enumerate(projected)], out_shape=bands.shape[1:], transform=rasterio.Affine(*data["t"]), dtype="int32")
                rows, cols = np.nonzero((labels > 0) & (bands[0] != -99))
                order = np.argsort(labels[rows, cols], kind="stable")
                rows, cols = rows[order], cols[order]
                ids, starts = np.unique(labels[rows, cols], return_index=True)
                for i, chunk in zip(ids, np.split(bands[:, rows, cols].T, starts[1:])):
                    values[i - 1].append(chunk)
    return [np.concatenate(v) if v else np.empty((0, 2)) for v in values]


def build_buildings(course, out):
    near = [g for g in footprints(course.data_box) if course.local(g).distance(course.route) <= 300]
    buildings = []
    for outline, samples in zip(near, height_samples(near) if near else []):
        solid = samples[samples[:, 1] >= 0.34, 0]
        if len(solid) < 3 or len(solid) < 0.25 * len(samples) or np.median(solid) < 1.5:
            continue
        height = round(float(np.median(solid)), 1)
        if height >= 20:  # a tower's median is dragged down by its podium
            height = round(float(np.percentile(solid, 90)), 1)
        if height < 2:
            continue
        for part in getattr(outline, "geoms", [outline]):
            ring = part.simplify(0.000004).exterior.coords[:-1]
            buildings.append([height, [[round(x, 6), round(y, 6)] for x, y in ring]])
    write_json(out / "buildings.json", buildings)
    print(f"  {len(buildings)} buildings with a height, of {len(near)} footprints within 300 m")


def build_landmarks(course, out):
    bbox = f"{course.south - 0.01:.5f},{course.west - 0.01:.5f},{course.north + 0.01:.5f},{course.east + 0.01:.5f}"
    query = f'[out:json][timeout:90];nwr[name][~"^(tourism|historic|natural|man_made|amenity|shop|leisure|office)$"~"."]({bbox});out tags bb;'
    url = "https://overpass-api.de/api/interpreter"
    path = cached("overpass.json", query, lambda path: path.write_bytes(fetch(url, urllib.parse.urlencode({"data": query}).encode())))
    landmarks = []
    for item in json.loads(path.read_text())["elements"]:
        tags, bounds = item["tags"], item.get("bounds")
        key = next(k for k in ("tourism", "historic", "natural", "man_made", "leisure", "amenity", "shop", "office") if k in tags)
        if tags[key] in ("bay", "coastline", "water", "strait"):
            continue
        west, south, east, north = (bounds["minlon"], bounds["minlat"], bounds["maxlon"], bounds["maxlat"]) if bounds else (item["lon"], item["lat"]) * 2
        small = key in ("shop", "office") or tags[key] in ("restaurant", "cafe", "fast_food", "bar", "bank", "atm", "pharmacy", "fuel", "clinic", "parking")
        if course.local(box(west, south, east, north)).distance(course.route) > (60 if small else 400):
            continue
        landmarks.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [(west + east) / 2, (south + north) / 2]},
                          "properties": {"name": tags.get("name:th") or tags["name"], "kind": f"{key}={tags[key]}", "minor": small, "osmId": f"{item['type']}/{item['id']}"}})
    write_json(out / "landmarks.geojson", {"type": "FeatureCollection", "features": landmarks})
    print(f"  {len(landmarks)} landmarks")


def build_satellite(view, out, date):
    """The latest Sentinel-2 true colour image of the box without cloud, in web mercator at about 10 m."""
    west, south, east, north = view
    left, bottom, right, top = transform_bounds("EPSG:4326", "EPSG:3857", *view)
    step = 10 / math.cos(math.radians((south + north) / 2))
    width, height = round((right - left) / step), round((top - bottom) / step)

    def mosaic(items, asset, bands, shrink, resampling):
        shape_ = (height // shrink, width // shrink)
        affine = from_origin(left, top, (right - left) / shape_[1], (top - bottom) / shape_[0])
        result = np.zeros((bands, *shape_), "uint8")
        for item in items:
            part = np.zeros_like(result)
            with rasterio.open("/vsicurl/" + item["assets"][asset]["href"]) as source:
                reproject(rasterio.band(source, list(range(1, bands + 1))), part, dst_transform=affine, dst_crs="EPSG:3857", dst_nodata=0, resampling=resampling)
            np.copyto(result, part, where=(result.max(0) == 0)[None])
        return result

    query = {"collections": ["sentinel-2-l2a"], "bbox": view, "limit": 250, "query": {"eo:cloud_cover": {"lt": 30}},
             "sortby": [{"field": "properties.datetime", "direction": "desc"}]}
    if date:
        query["datetime"] = f"{date}T00:00:00Z/{date}T23:59:59Z"
        del query["query"]
    items = json.loads(fetch("https://earth-search.aws.element84.com/v1/search", json.dumps(query).encode(), {"Content-Type": "application/json"}))["features"]
    days = {}
    for item in items:
        # Reprocessed copies of one tile share its grid code; keep the first.
        days.setdefault(item["properties"]["datetime"][:10], {}).setdefault(item["properties"]["grid:code"], item)
    for day, tiles in days.items():
        tiles = list(tiles.values())
        scene = mosaic(tiles, "scl", 1, 6, Resampling.nearest)[0]
        # Scene classes: 0 no data, 3 cloud shadow, 8-10 cloud.
        empty, cloud = (scene == 0).mean(), np.isin(scene, (3, 8, 9, 10)).mean()
        print(f"  {day}: {cloud:.2%} cloud, {empty:.2%} empty in the box")
        if date or (empty < 0.001 and cloud < 0.005):
            break
    else:
        sys.exit("no cloud-free Sentinel-2 scene; choose one with --date")

    def download(path):
        from PIL import Image

        image = mosaic(tiles, "visual", 3, 1, Resampling.bilinear)
        Image.fromarray(np.moveaxis(image, 0, 2)).save(path, "JPEG", quality=80, optimize=True, progressive=True)

    shutil.copyfile(cached("satellite.jpg", (view, [t["id"] for t in tiles]), download), out / "satellite.jpg")
    print(f"  taken {day}, {width}x{height}, corners:")
    print(f"  [[{west}, {north}], [{east}, {north}], [{east}, {south}], [{west}, {south}]]")


def build_terrain(view, out):
    """Mapterhorn's terrarium tiles over the box, copied byte for byte out of its planet archive by range requests."""
    @functools.cache
    def read(offset, length):
        url = "https://download.mapterhorn.com/planet.pmtiles"
        return cached("range.bin", (url, offset, length), lambda path: path.write_bytes(fetch(url, headers={"Range": f"bytes={offset}-{offset + length - 1}"}))).read_bytes()

    archive = Reader(read)
    west, south, east, north = view
    path = out / "terrain.pmtiles"
    with open(path, "wb") as file:
        writer = Writer(file)
        # Zooms below 8 are tiles hundreds of kilometres wide, about 1 MB that no camera over a race asks for.
        for zoom in range(8, 13):
            ids = sorted((zxy_to_tileid(zoom, x, y), x, y) for x in range(tile_x(west, zoom), tile_x(east, zoom) + 1) for y in range(tile_y(north, zoom), tile_y(south, zoom) + 1))
            for tile_id, x, y in ids:
                tile = archive.get(zoom, x, y)
                if tile:
                    writer.write_tile(tile_id, tile)
        e7 = lambda v: int(round(v * 1e7))
        writer.finalize(
            {"tile_type": TileType.WEBP, "tile_compression": Compression.NONE, "min_lon_e7": e7(west), "min_lat_e7": e7(south),
             "max_lon_e7": e7(east), "max_lat_e7": e7(north), "center_zoom": 12, "center_lon_e7": e7((west + east) / 2), "center_lat_e7": e7((south + north) / 2)},
            {"attribution": '<a href="https://mapterhorn.com/attribution">© Mapterhorn</a>', "encoding": "terrarium", "tileSize": 512},
        )
    print(f"  box {west},{south},{east},{north}, zooms 8-12")


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")))


def main():
    boxes = lambda text: tuple(float(v) for v in text.split(","))
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("course", type=Path, nargs="?", help="GeoJSON, GPX or FIT; not needed for terrain or satellite with --box")
    parser.add_argument("out", type=Path)
    parser.add_argument("--margin", type=float, default=6, help="km around the course for satellite and terrain (default 6)")
    parser.add_argument("--box", type=boxes, help="west,south,east,north for satellite and terrain, instead of --margin")
    parser.add_argument("--also", type=boxes, action="append", default=[], help="an extra west,south,east,north area for trees")
    parser.add_argument("--only", default=",".join(OUTPUTS), help="comma list of " + ", ".join(OUTPUTS))
    parser.add_argument("--date", help="day of the satellite image, instead of the latest cloud-free one")
    args = parser.parse_args()
    only = args.only.split(",")
    if unknown := set(only) - set(OUTPUTS):
        parser.error(f"unknown output {', '.join(unknown)}")
    if not args.course and (not args.box or set(only) - {"satellite", "terrain"}):
        parser.error("a course is needed")
    course = Course(read_course(args.course), args.also) if args.course else None
    view = args.box or course.view_box(args.margin)
    args.out.mkdir(parents=True, exist_ok=True)
    steps = {"trees": lambda: build_trees(course, args.out), "buildings": lambda: build_buildings(course, args.out),
             "landmarks": lambda: build_landmarks(course, args.out), "satellite": lambda: build_satellite(view, args.out, args.date),
             "terrain": lambda: build_terrain(view, args.out)}
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_MAX_RETRY=4, GDAL_HTTP_RETRY_DELAY=3):
        for name in OUTPUTS:
            if name in only:
                start = time.monotonic()
                print(name, flush=True)
                steps[name]()
                print(f"  {time.monotonic() - start:.0f} s", flush=True)
    sizes = {f.name: f.stat().st_size for f in args.out.iterdir() if f.name in ("trees.json", "buildings.json", "landmarks.geojson", "satellite.jpg", "terrain.pmtiles")}
    print("\n".join(f"{size:>9}  {name}" for name, size in sorted(sizes.items())))
    print(f"{sum(sizes.values()):>9}  total" + ("  (over the 3 MB a scene may take)" if sum(sizes.values()) > 3_200_000 else ""))


if __name__ == "__main__":
    main()

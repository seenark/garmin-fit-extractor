#!/usr/bin/env python3
"""Regenerates every app icon in apps/web/public from docs/brand/app-icon-source.png (Pillow)."""
from collections import deque
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "docs/brand/app-icon-source.png"
OUT = ROOT / "apps/web/public"

# Blue of the artwork's outer border, measured from the source (also used as theme_color).
BLUE = (1, 62, 181)
# Square inside the rounded tile (source px); the white margin and shadow are outside it.
FULL_BLEED_BOX = (44, 44, 1204, 1204)
# Runner head to shoes (source px).
RUNNER_BOX = (100, 125, 910, 1125)
# Where the runner + badges sit in the source; must land inside the maskable safe zone.
CONTENT_SPAN = 1040
SAFE_ZONE = 0.8
# Corner windows searched for white background, and the max flood distance from the crop corner.
CORNER_WINDOW = 12
CORNER_REACH = 300


def is_background(px):
    return min(px) > 150 and max(px) - min(px) < 40


def fill_corners(im):
    """Paints the white outside the tile's rounded corners with BLUE, flooding only near the corners."""
    im = im.convert("RGB")
    w, h = im.size
    px = im.load()
    seen = set()
    queue = deque()
    for cx in (0, w - 1):
        for cy in (0, h - 1):
            for dx in range(CORNER_WINDOW):
                for dy in range(CORNER_WINDOW):
                    x, y = abs(cx - dx), abs(cy - dy)
                    if is_background(px[x, y]) and (x, y) not in seen:
                        seen.add((x, y))
                        queue.append((x, y, cx, cy))
    while queue:
        x, y, cx, cy = queue.popleft()
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if 0 <= nx < w and 0 <= ny < h and (nx, ny) not in seen \
                    and abs(nx - cx) < CORNER_REACH and abs(ny - cy) < CORNER_REACH \
                    and is_background(px[nx, ny]):
                seen.add((nx, ny))
                queue.append((nx, ny, cx, cy))
    grown = set()
    for x, y in seen:
        for dx in range(-3, 4):
            for dy in range(-3, 4):
                grown.add((x + dx, y + dy))
    for x, y in grown:
        if 0 <= x < w and 0 <= y < h and not (px[x, y][2] > 140 and px[x, y][0] < 60):
            px[x, y] = BLUE
    return im


def crop(src, box):
    return fill_corners(src.crop(box))


def resized(im, size):
    return im.resize((size, size), Image.LANCZOS)


def save_small(im, path):
    """256-colour palette: the textured artwork stays visually the same at a third of the bytes, which the service worker precaches."""
    im.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.FLOYDSTEINBERG).save(path, optimize=True)


def main():
    src = Image.open(SOURCE).convert("RGB")
    full = crop(src, FULL_BLEED_BOX)
    for name, size in (("icon-192.png", 192), ("icon-512.png", 512), ("apple-touch-icon.png", 180)):
        save_small(resized(full, size), OUT / name)

    size = 512
    tile = round(size * SAFE_ZONE * (FULL_BLEED_BOX[2] - FULL_BLEED_BOX[0]) / CONTENT_SPAN)
    canvas = Image.new("RGB", (size, size), BLUE)
    canvas.paste(resized(full, tile), ((size - tile) // 2, (size - tile) // 2))
    save_small(canvas, OUT / "maskable-512.png")

    figure = crop(src, RUNNER_BOX)
    side = max(figure.size)
    runner = Image.new("RGB", (side, side), BLUE)
    runner.paste(figure, ((side - figure.width) // 2, (side - figure.height) // 2))
    resized(runner, 64).save(OUT / "favicon.png", optimize=True)
    resized(runner, 32).save(OUT / "favicon-32.png", optimize=True)


if __name__ == "__main__":
    main()

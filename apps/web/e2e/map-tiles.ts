import type { Route } from "@playwright/test";

/** Serves the PMTiles fixture the way the API does: whole, or by byte range. */
export async function serveTiles(route: Route, tiles: Buffer) {
  const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range ?? "");
  if (!range) return route.fulfill({ status: 200, body: tiles, headers: { "accept-ranges": "bytes", "content-type": "application/octet-stream" } });
  const start = Number(range[1]), end = Math.min(tiles.length - 1, range[2] ? Number(range[2]) : tiles.length - 1);
  return route.fulfill({ status: 206, body: tiles.subarray(start, end + 1), headers: { "accept-ranges": "bytes", "content-range": `bytes ${start}-${end}/${tiles.length}`, "content-type": "application/octet-stream" } });
}

/** Map frame of run `i`: each sits in its own spot inside the PMTiles fixture's bbox (Bangkok), so none repeats another. */
export const frameOf = (i: number) => {
  const dLon = ((i % 6) - 2.5) * 0.0004, dLat = (Math.floor(i / 6) - 2) * 0.0004;
  return { north: 13.7345 + dLat, south: 13.7315 + dLat, west: 100.54154 + dLon, east: 100.54463 + dLon };
};

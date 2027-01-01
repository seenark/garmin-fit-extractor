// bun docs/prototypes/race-replay/serve.ts  (PORT overrides 4321)
import { existsSync, readdirSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "../../..");
const data = join(root, "sample-sources/race-replay");
const modules = join(root, "apps/web/node_modules");

const routes: Record<string, [file: string, type: string]> = {
  "/": [join(import.meta.dir, "index.html"), "text/html; charset=utf-8"],
  "/scene3d.js": [join(import.meta.dir, "scene3d.js"), "text/javascript"],
  "/runner.js": [join(import.meta.dir, "runner.js"), "text/javascript"],
  "/solids.js": [join(import.meta.dir, "solids.js"), "text/javascript"],
  "/shrine.js": [join(import.meta.dir, "shrine.js"), "text/javascript"],
  "/arch.js": [join(import.meta.dir, "arch.js"), "text/javascript"],
  "/headland.js": [join(import.meta.dir, "headland.js"), "text/javascript"],
  "/cape.js": [join(import.meta.dir, "cape.js"), "text/javascript"],
  "/roundabout.js": [join(import.meta.dir, "roundabout.js"), "text/javascript"],
  "/runner/runner.glb": [join(data, "runner/runner.glb"), "model/gltf-binary"],
  "/runner/mask.png": [join(data, "runner/mask.png"), "image/png"],
  "/stars.json": [join(data, "stars.json"), "application/json"],
  "/trees.json": [join(data, "trees.json"), "application/json"],
  "/buildings.json": [join(data, "buildings.json"), "application/json"],
  "/track.json": [join(data, "track.json"), "application/json"],
  "/pb.json": [join(data, "pb.json"), "application/json"],
  "/landmarks.geojson": [join(data, "landmarks.geojson"), "application/geo+json"],
  "/overture-buildings.geojson": [join(data, "overture-buildings.geojson"), "application/geo+json"],
  "/sentinel2.jpg": [join(data, "sentinel2-2026-11-21.jpg"), "image/jpeg"],
  "/clip.mp4": [join(data, "clip.mp4"), "video/mp4"],
  "/clip-cartoon.mp4": [join(data, "clip-cartoon.mp4"), "video/mp4"],
  "/tiles.pmtiles": [join(root, "map-data/thailand.pmtiles"), "application/octet-stream"],
  "/vendor/maplibre-gl.js": [join(modules, "maplibre-gl/dist/maplibre-gl.js"), "text/javascript"],
  "/vendor/maplibre-gl.css": [join(modules, "maplibre-gl/dist/maplibre-gl.css"), "text/css"],
  "/vendor/pmtiles.js": [join(modules, "pmtiles/dist/pmtiles.js"), "text/javascript"],
};

const stillsDir = join(data, "stills");
const stills = existsSync(stillsDir) ? readdirSync(stillsDir).filter((name) => name.endsWith(".jpg")).sort() : [];
for (const name of stills) routes[`/stills/${name}`] = [join(stillsDir, name), "image/jpeg"];
const CAMERA_NAMES = { auto: "กล้องอัตโนมัติ", high: "โดรนสูง 150 ม.", low: "โดรนต่ำ 50 ม.", close: "ตามหลังใกล้" };
const stillsPage = `<!doctype html><html lang="th"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>คลิปและภาพนิ่ง</title>
<style>body{margin:0;padding:12px;font:16px/1.4 system-ui,sans-serif}div{display:flex;gap:8px;overflow-x:auto}img,video{height:78vh;border-radius:12px}</style>
<h2>คลิปเต็มงาน: สมจริง และการ์ตูน</h2><div><video src="/clip.mp4" controls playsinline muted loop></video><video src="/clip-cartoon.mp4" controls playsinline muted loop></video></div>
${Object.entries(CAMERA_NAMES).map(([camera, title]) => `<h2>${title}</h2><div>${stills.filter((name) => name.startsWith(`${camera}-`)).map((name) => `<img src="/stills/${name}" alt="${title} ${name}">`).join("")}</div>`).join("\n")}</html>`;

const server = Bun.serve({
  hostname: "0.0.0.0",
  port: Number(process.env.PORT ?? 4321),
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/stills") return new Response(stillsPage, { headers: { "content-type": "text/html; charset=utf-8" } });
    const route = routes[path];
    if (!route) return new Response("Not found", { status: 404 });
    const file = Bun.file(route[0]);
    if (!(await file.exists())) return new Response("Not found", { status: 404 });
    const headers: Record<string, string> = { "content-type": route[1], "accept-ranges": "bytes", "cache-control": "no-cache" };

    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
    if (!range || (!range[1] && !range[2])) return new Response(file, { headers });
    const size = file.size;
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
    }
    headers["content-range"] = `bytes ${start}-${end}/${size}`;
    return new Response(file.slice(start, end + 1), { status: 206, headers });
  },
});

console.log(`http://localhost:${server.port}/`);
for (const address of Object.values(networkInterfaces()).flat()) {
  if (address?.family === "IPv4" && !address.internal) console.log(`http://${address.address}:${server.port}/`);
}

// Writes apps/web/src/lib/year-wrap/provinces.json: bun scripts/build-provinces.ts [geoBoundaries-THA-ADM1.geojson]
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const SOURCE_URL = "https://www.geoboundaries.org/data/snapshots/1c423398df24ddf6e730b116567d2181c9782778d0459c3f3b76ca2f9f12b6bc/gbOpen/THA/ADM1/geoBoundaries-THA-ADM1.geojson";
const MAPSHAPER = "mapshaper@0.8.37";
const OUTPUT = join(import.meta.dir, "../apps/web/src/lib/year-wrap/provinces.json");
const GRID = { west: 97.3, north: 20.5, step: 0.125, columns: 68, rows: 120 };
const STRETCH = Math.cos(13 * Math.PI / 180);

const NAMES: Record<string, string> = Object.fromEntries(`
10 กรุงเทพฯ, 11 สมุทรปราการ, 12 นนทบุรี, 13 ปทุมธานี, 14 พระนครศรีอยุธยา, 15 อ่างทอง, 16 ลพบุรี, 17 สิงห์บุรี, 18 ชัยนาท, 19 สระบุรี,
20 ชลบุรี, 21 ระยอง, 22 จันทบุรี, 23 ตราด, 24 ฉะเชิงเทรา, 25 ปราจีนบุรี, 26 นครนายก, 27 สระแก้ว,
30 นครราชสีมา, 31 บุรีรัมย์, 32 สุรินทร์, 33 ศรีสะเกษ, 34 อุบลราชธานี, 35 ยโสธร, 36 ชัยภูมิ, 37 อำนาจเจริญ, 38 บึงกาฬ, 39 หนองบัวลำภู,
40 ขอนแก่น, 41 อุดรธานี, 42 เลย, 43 หนองคาย, 44 มหาสารคาม, 45 ร้อยเอ็ด, 46 กาฬสินธุ์, 47 สกลนคร, 48 นครพนม, 49 มุกดาหาร,
50 เชียงใหม่, 51 ลำพูน, 52 ลำปาง, 53 อุตรดิตถ์, 54 แพร่, 55 น่าน, 56 พะเยา, 57 เชียงราย, 58 แม่ฮ่องสอน,
60 นครสวรรค์, 61 อุทัยธานี, 62 กำแพงเพชร, 63 ตาก, 64 สุโขทัย, 65 พิษณุโลก, 66 พิจิตร, 67 เพชรบูรณ์,
70 ราชบุรี, 71 กาญจนบุรี, 72 สุพรรณบุรี, 73 นครปฐม, 74 สมุทรสาคร, 75 สมุทรสงคราม, 76 เพชรบุรี, 77 ประจวบคีรีขันธ์,
80 นครศรีธรรมราช, 81 กระบี่, 82 พังงา, 83 ภูเก็ต, 84 สุราษฎร์ธานี, 85 ระนอง, 86 ชุมพร,
90 สงขลา, 91 สตูล, 92 ตรัง, 93 พัทลุง, 94 ปัตตานี, 95 ยะลา, 96 นราธิวาส
`.split(",").map((entry) => {
  const [code, name] = entry.trim().split(" ");
  return [`TH-${code}`, name!];
}));

type Ring = [number, number][];
interface Feature { properties: { shapeISO: string }; geometry: { type: "Polygon"; coordinates: Ring[] } | { type: "MultiPolygon"; coordinates: Ring[][] } }
type Geometry = { properties: { shapeISO: string } } & ({ type: "Polygon"; arcs: number[][] } | { type: "MultiPolygon"; arcs: number[][][] });
interface Topology { transform: { scale: number[]; translate: number[] }; arcs: number[][][]; objects: Record<string, { geometries: Geometry[] }> }

function inside(rings: readonly Ring[], x: number, y: number): boolean {
  let found = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i]!, [bx, by] = ring[j]!;
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) found = !found;
    }
  }
  return found;
}

function cellsOf(features: readonly Feature[]): Map<string, number[]> {
  const polygons = features.flatMap(({ properties, geometry }) => {
    const parts = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
    return parts.map((rings) => {
      const xs = rings[0]!.map(([x]) => x), ys = rings[0]!.map(([, y]) => y);
      return { iso: properties.shapeISO, rings, west: Math.min(...xs), east: Math.max(...xs), south: Math.min(...ys), north: Math.max(...ys) };
    });
  });
  const cells = new Map<string, number[]>();
  for (let row = 0; row < GRID.rows; row++) {
    for (let column = 0; column < GRID.columns; column++) {
      const x = GRID.west + (column + 0.5) * GRID.step / STRETCH, y = GRID.north - (row + 0.5) * GRID.step;
      const found = polygons.find((p) => x >= p.west && x <= p.east && y >= p.south && y <= p.north && inside(p.rings, x, y));
      if (!found) continue;
      const list = cells.get(found.iso) ?? [];
      list.push(row * GRID.columns + column);
      cells.set(found.iso, list);
    }
  }
  return cells;
}

const work = await mkdtemp(join(tmpdir(), "provinces-"));
try {
  let input = process.argv[2];
  if (!input) {
    const response = await fetch(SOURCE_URL);
    if (!response.ok) throw new Error(`${SOURCE_URL}: ${response.status}`);
    input = join(work, "source.geojson");
    await writeFile(input, new Uint8Array(await response.arrayBuffer()));
  }
  const simplified = join(work, "simplified.topojson");
  const mapshaper = Bun.spawn(["bunx", MAPSHAPER, "-i", input, "-simplify", "dp", "interval=100", "keep-shapes", "-clean",
    "-filter-fields", "shapeISO", "-o", "format=topojson", simplified], { stdout: "inherit", stderr: "inherit" });
  if (await mapshaper.exited !== 0) throw new Error("mapshaper failed");

  const source = JSON.parse(await readFile(input, "utf8")) as { features: Feature[] };
  const topology = JSON.parse(await readFile(simplified, "utf8")) as Topology;
  const cells = cellsOf(source.features);
  const provinces = Object.values(topology.objects)[0]!.geometries
    .map((geometry) => {
      const iso = geometry.properties.shapeISO;
      const name = NAMES[iso];
      const own = cells.get(iso);
      if (!name || !own || !geometry.arcs) throw new Error(`${iso}: no name, cells or boundary`);
      return { iso, name, polygons: geometry.type === "Polygon" ? [geometry.arcs] : geometry.arcs, cells: own };
    })
    .sort((a, b) => (a.iso < b.iso ? -1 : 1));
  if (new Set(provinces.map(({ iso }) => iso)).size !== 77) throw new Error(`${provinces.length} provinces, expected 77`);

  const json = JSON.stringify({
    source: "geoBoundaries THA ADM1 (https://www.geoboundaries.org), from OpenStreetMap, © OpenStreetMap contributors. Simplified to about 100 m.",
    license: "Open Database License (ODbL) 1.0, https://opendatacommons.org/licenses/odbl/1-0/",
    grid: { columns: GRID.columns },
    transform: topology.transform,
    arcs: topology.arcs,
    provinces,
  });
  await writeFile(OUTPUT, `${json}\n`);
  const total = provinces.reduce((sum, province) => sum + province.cells.length, 0);
  const fewest = Math.min(...provinces.map((province) => province.cells.length));
  console.log(`${provinces.length} provinces, ${total} cells (at least ${fewest} each), ${Buffer.byteLength(json) + 1} bytes, ${gzipSync(`${json}\n`, { level: 9 }).length} gzip`);
} finally {
  await rm(work, { recursive: true, force: true });
}

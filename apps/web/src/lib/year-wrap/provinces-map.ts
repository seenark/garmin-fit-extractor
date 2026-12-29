// The provinces of Thailand: the shape of provinces.json (scripts/build-provinces.ts), the province at a point, and the loader.
// Boundaries are OpenStreetMap data through geoBoundaries, ODbL 1.0.
import provincesUrl from "./provinces.json?url";

/** A boundary as a TopoJSON topology: quantized, delta-encoded arcs, and rings that list arcs (`~i` is arc i reversed). */
export interface ProvincesData {
  grid: { columns: number };
  transform: { scale: number[]; translate: number[] };
  arcs: number[][][];
  provinces: { iso: string; name: string; polygons: number[][][]; /** row * columns + column */ cells: number[] }[];
}

type Ring = readonly (readonly [number, number])[];
interface Polygon { rings: readonly Ring[]; west: number; east: number; south: number; north: number }
/** A square of the dotted map, counted from the north-west. */
export interface Cell { column: number; row: number }
export interface Province { iso: string; name: string; polygons: readonly Polygon[]; cells: readonly Cell[] }
export interface ProvinceMap { provinces: readonly Province[] }

export function parseProvinces({ grid, transform, arcs, provinces }: ProvincesData): ProvinceMap {
  const [sx, sy] = transform.scale as [number, number];
  const [tx, ty] = transform.translate as [number, number];
  const lines = arcs.map((arc) => {
    let x = 0, y = 0;
    return arc.map((delta): [number, number] => [(x += delta[0]!) * sx + tx, (y += delta[1]!) * sy + ty]);
  });
  const ringOf = (indices: number[]): Ring => indices.flatMap((index, i) => {
    const line = index < 0 ? [...lines[~index]!].reverse() : lines[index]!;
    // Each arc starts where the one before it ended.
    return i ? line.slice(1) : line;
  });
  return {
    provinces: provinces.map(({ iso, name, polygons, cells }) => ({
      iso,
      name,
      cells: cells.map((cell) => ({ column: cell % grid.columns, row: Math.floor(cell / grid.columns) })),
      polygons: polygons.map((polygon) => {
        const rings = polygon.map(ringOf);
        const xs = rings[0]!.map(([x]) => x), ys = rings[0]!.map(([, y]) => y);
        return { rings, west: Math.min(...xs), east: Math.max(...xs), south: Math.min(...ys), north: Math.max(...ys) };
      }),
    })),
  };
}

/**
 * A start this close to a province still counts as in it: a beach run can begin just past the simplified coastline.
 * Kept under 290 m, where Tachileik's border bridge and then Vientiane's Don Chan would turn Thai.
 */
const EDGE_METERS = 250;
const METERS_PER_DEGREE = 111_320;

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

function edgeDistance(rings: readonly Ring[], lon: number, lat: number, lonMeters: number): number {
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const ax = (ring[j]![0] - lon) * lonMeters, ay = (ring[j]![1] - lat) * METERS_PER_DEGREE;
      const dx = (ring[i]![0] - lon) * lonMeters - ax, dy = (ring[i]![1] - lat) * METERS_PER_DEGREE - ay;
      const length = dx * dx + dy * dy;
      const t = length ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length)) : 0;
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  }
  return best;
}

/** The province holding the point, else the one whose boundary is nearest within EDGE_METERS, else null. */
export function provinceAt(map: ProvinceMap, lon: number, lat: number): Province | null {
  const lonMeters = METERS_PER_DEGREE * Math.cos(lat * Math.PI / 180);
  const padX = EDGE_METERS / lonMeters, padY = EDGE_METERS / METERS_PER_DEGREE;
  let nearest: Province | null = null, best = EDGE_METERS;
  for (const province of map.provinces) {
    for (const { rings, west, east, south, north } of province.polygons) {
      if (lon < west - padX || lon > east + padX || lat < south - padY || lat > north + padY) continue;
      if (inside(rings, lon, lat)) return province;
      const distance = edgeDistance(rings, lon, lat, lonMeters);
      if (distance <= best) { nearest = province; best = distance; }
    }
  }
  return nearest;
}

let loading: Promise<ProvinceMap> | undefined;

/** Fetched once; a failure is retried on the next call. Not a dynamic import: a chunk that fails to load reloads the page. */
export function loadProvinces(): Promise<ProvinceMap> {
  loading ??= fetch(provincesUrl)
    .then(async (response) => {
      if (!response.ok) throw new Error(`โหลดแผนที่จังหวัดไม่สำเร็จ (${response.status})`);
      return parseProvinces(await response.json() as ProvincesData);
    })
    .catch((failure: unknown) => { loading = undefined; throw failure; });
  return loading;
}

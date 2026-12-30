// Pure Year Provinces model: the year's runs by the province each started in, a moment of the clip, and where the names go. No DOM, no I/O.
import { formatNumber } from "../formatters";
import type { WrapInput } from "./cards/contract";
import { clamp } from "./lines";
import { isUpToToday, yearFacts } from "./model";
import type { ProvincesOptions } from "./options";
import { provinceAt, type Cell, type Province, type ProvinceMap } from "./provinces-map";

export interface VisitedProvince {
  name: string;
  distanceMeters: number;
  /** How strongly its cells take the accent, up to 1 for the farthest run province. */
  strength: number;
  cells: readonly Cell[];
}
export interface ProvincesStory {
  year: number;
  /** The year is not over yet, so the title may say "this year". */
  current: boolean;
  map: ProvinceMap;
  /** By distance, farthest first. */
  visited: readonly VisitedProvince[];
  /** The ones listed and named on the map, and how many more there are. */
  shown: readonly VisitedProvince[];
  rest: number;
}

export interface Box { x: number; y: number; width: number; height: number }

/** Where the dotted map sits on the frame: the north-west corner, the pitch of the cells and the side of one. */
export const PROVINCES_MAP = { x: 60, y: 390, pitch: 11.6, cell: 10 };
/** The count and the list take this corner, down to the bottom of the frame. */
export const PROVINCES_LIST = { x: 590, y: 1110 };

const SHOWN = 8;
const FAINTEST = 0.55;
const HOLD = 1.2;

/** Null when no run of the year started in a province. A run counts whole, in the province of its first point. */
export function buildProvinces(input: WrapInput, map: ProvinceMap): ProvincesStory | null {
  const distances = new Map<Province, number>();
  for (const row of yearFacts(input).rows) {
    const start = row.routeShape?.points[0];
    if (row.mapFrame.status !== "available" || !start) continue;
    const { west, east, north, south } = row.mapFrame.frame;
    const province = provinceAt(map, west + start[0] * (east - west), north - start[1] * (north - south));
    if (province) distances.set(province, (distances.get(province) ?? 0) + (row.distanceMeters ?? 0));
  }
  if (distances.size === 0) return null;
  const sorted = [...distances].sort(([a, x], [b, y]) => y - x || a.name.localeCompare(b.name, "th"));
  const most = sorted[0]![1];
  const visited = sorted.map(([{ name, cells }, distanceMeters]) => ({
    name, cells, distanceMeters, strength: FAINTEST + (1 - FAINTEST) * Math.sqrt(most ? distanceMeters / most : 1),
  }));
  return { year: input.year, current: isUpToToday(input.year, input.today), map, visited, shown: visited.slice(0, SHOWN), rest: Math.max(0, visited.length - SHOWN) };
}

/** Visited cells of the map rows above `reach` are coloured: it moves from the northernmost visited row to the southernmost. */
export function provincesAt({ visited }: ProvincesStory, { seconds }: Pick<ProvincesOptions, "seconds">, at: number): { reach: number } {
  let top = Infinity, bottom = 0;
  for (const { cells } of visited) {
    for (const { row } of cells) {
      top = Math.min(top, row);
      bottom = Math.max(bottom, row + 1);
    }
  }
  return { reach: top + (bottom - top) * clamp(at / (seconds - HOLD)) };
}

/** Runs may lack a distance; a province known only from those has none to show. */
export const provinceKm = (meters: number) => (meters === 0 ? "ไม่ทราบระยะ" : meters < 1000 ? "<1 km" : `${formatNumber(Math.round(meters / 1000))} km`);

/** The picture in words, every visited province included. */
export function provincesSummary({ year, map, visited }: ProvincesStory): string {
  return [`จังหวัดที่ไปวิ่ง ${year}: ${visited.length} จาก ${map.provinces.length} จังหวัด`, ...visited.map((p) => `${p.name} ${provinceKm(p.distanceMeters)}`)].join(", ");
}

const ROOMY = 70;
const LABEL_HEIGHT = 34;
const LABEL_GAP = 8;
/** Provinces centred west of this column are named on their left, towards the sea and Myanmar. */
const WEST_COLUMNS = 24.6;
const LABEL_FRAME = { x: 24, y: 375, right: 1056, bottom: 1760 };

export const cellBox = ({ column, row }: Cell): Box =>
  ({ x: PROVINCES_MAP.x + column * PROVINCES_MAP.pitch, y: PROVINCES_MAP.y + row * PROVINCES_MAP.pitch, width: PROVINCES_MAP.cell, height: PROVINCES_MAP.cell });
export const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const gapTo = (box: Box, cells: readonly Cell[]) => Math.min(...cells.map(cellBox).map((cell) =>
  Math.hypot(Math.max(0, cell.x - box.x - box.width, box.x - cell.x - cell.width), Math.max(0, cell.y - box.y - box.height, box.y - cell.y - cell.height))));

function candidates(cells: readonly Box[], width: number): Box[] {
  const left = Math.min(...cells.map((c) => c.x)), right = Math.max(...cells.map((c) => c.x + c.width));
  const top = Math.min(...cells.map((c) => c.y)), bottom = Math.max(...cells.map((c) => c.y + c.height));
  const x = cells.reduce((sum, c) => sum + c.x + c.width / 2, 0) / cells.length;
  const y = cells.reduce((sum, c) => sum + c.y + c.height / 2, 0) / cells.length;
  const at = (boxLeft: number, middle: number): Box => ({ x: boxLeft, y: middle - LABEL_HEIGHT / 2, width, height: LABEL_HEIGHT });
  const west = at(left - LABEL_GAP - width, y).x, east = right + LABEL_GAP;
  const sides = x < PROVINCES_MAP.x + WEST_COLUMNS * PROVINCES_MAP.pitch ? [west, east] : [east, west];
  const places = cells.length > ROOMY ? [at(x - width / 2, y)] : [];
  for (let step = 0; step <= 4; step++) {
    for (const dy of step ? [-step * LABEL_HEIGHT, step * LABEL_HEIGHT] : [0]) places.push(...sides.map((side) => at(side, y + dy)));
    places.push(at(x - width / 2, top - LABEL_GAP - LABEL_HEIGHT / 2 - step * LABEL_HEIGHT), at(x - width / 2, bottom + LABEL_GAP + LABEL_HEIGHT / 2 + step * LABEL_HEIGHT));
  }
  return places;
}

/**
 * A box for each shown province's name, given the names' widths, or null to leave it to the list. Names are placed farthest run first and
 * never overlap each other, the list, or a small shown province. A name nearer to another visited province would name the wrong one, so it is left out.
 */
export function placeLabels({ visited, shown }: ProvincesStory, widths: readonly number[]): (Box | null)[] {
  const taken: Box[] = [
    { ...PROVINCES_LIST, width: 1080 - PROVINCES_LIST.x, height: 1920 - PROVINCES_LIST.y },
    ...shown.filter((p) => p.cells.length <= ROOMY).flatMap((p) => p.cells.map(cellBox)),
  ];
  return shown.map((province, i) => {
    const others = visited.filter((p) => p !== province);
    const place = candidates(province.cells.map(cellBox), widths[i]!).find((box) => {
      if (box.x < LABEL_FRAME.x || box.y < LABEL_FRAME.y || box.x + box.width > LABEL_FRAME.right || box.y + box.height > LABEL_FRAME.bottom) return false;
      if (taken.some((other) => overlaps(box, other))) return false;
      const gap = gapTo(box, province.cells);
      return others.every(({ cells }) => gapTo(box, cells) > gap);
    });
    if (place) taken.push(place);
    return place ?? null;
  });
}

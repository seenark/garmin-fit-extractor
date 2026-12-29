import { describe, expect, test } from "bun:test";
import type { SummaryRow } from "../summary-card/summary-api";
import data from "./provinces.json";
import { buildProvinces, cellBox, placeLabels, provinceKm, provincesAt, PROVINCES_LIST, type Box } from "./provinces";
import { parseProvinces, provinceAt, type Province } from "./provinces-map";

const map = parseProvinces(data);

type Point = readonly [number, number];
let seq = 0;
const row = (distanceMeters: number, places: Point[] | null, localDate = "2025-05-01"): SummaryRow => {
  const base = { id: `r${seq++}`, localDate, legacy: false, distanceMeters, timerTimeSeconds: distanceMeters * 0.3, elevationGainMeters: 0, runType: null, shoes: [] };
  if (!places) return { ...base, routeShape: null, mapFrame: { status: "unavailable", reason: "no_gps" } };
  const lons = places.map(([lon]) => lon), lats = places.map(([, lat]) => lat);
  const frame = { west: Math.min(...lons) - 0.01, east: Math.max(...lons) + 0.01, south: Math.min(...lats) - 0.01, north: Math.max(...lats) + 0.01 };
  const points = places.map(([lon, lat]): [number, number] => [(lon - frame.west) / (frame.east - frame.west), (frame.north - lat) / (frame.north - frame.south)]);
  return { ...base, routeShape: { points }, mapFrame: { status: "available", frame, tilesUrl: "/t.pmtiles" } };
};
const story = (rows: SummaryRow[]) => buildProvinces({ year: 2025, today: "2026-03-01", rows, previousYears: [], shoes: null }, map);

const BANGKOK: Point = [100.5418, 13.7314];
const PATHUM_THANI: Point = [100.53, 14.02];
const inside = ({ cells }: Province): Point => {
  const { column, row: line } = cells[Math.floor(cells.length / 2)]!;
  return [97.3 + (column + 0.5) * 0.125 / Math.cos(13 * Math.PI / 180), 20.5 - (line + 0.5) * 0.125];
};
const named = (name: string) => map.provinces.find((province) => province.name === name)!;

describe("the province at a point", () => {
  for (const [place, lon, lat, name] of [
    ["Lumphini Park", ...BANGKOK, "กรุงเทพฯ"],
    ["Samut Songkhram town", 100.0023, 13.4098, "สมุทรสงคราม"],
    ["Hua Hin beach at the waterline", 99.9646, 12.57, "ประจวบคีรีขันธ์"],
    ["Nong Khai town", 102.742, 17.878, "หนองคาย"],
    ["Phuket town", 98.3923, 7.8804, "ภูเก็ต"],
    ["Chao Anouvong Park, Vientiane", 102.606, 17.962, null],
    ["Don Chan, Vientiane's nearest riverside", 102.6065, 17.9565, null],
    ["Tachileik, at the bridge to Mae Sai", 99.881, 20.4475, null],
    ["the middle of the Gulf", 101.0, 10.5, null],
  ] as const) {
    test(place, () => expect(provinceAt(map, lon, lat)?.name ?? null).toBe(name));
  }

  test("all 77 provinces have a name of their own and a place on the dotted map", () => {
    expect(new Set(map.provinces.map((province) => province.name)).size).toBe(77);
    for (const { name, cells } of map.provinces) {
      expect(name.startsWith("จังหวัด")).toBe(false);
      expect(cells.length).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("Year Provinces", () => {
  test("a run across a border counts whole, in the province it started in", () => {
    const built = story([row(21000, [BANGKOK, PATHUM_THANI])])!;
    expect(built.visited.map((p) => [p.name, p.distanceMeters])).toEqual([["กรุงเทพฯ", 21000]]);
  });

  test("provinces go by distance, and the farthest is the strongest while the others stay visible", () => {
    const built = story([row(400, [PATHUM_THANI]), row(5000, [BANGKOK]), row(90_000, [inside(named("ภูเก็ต"))]), row(5000, [BANGKOK])])!;
    expect(built.visited.map((p) => p.name)).toEqual(["ภูเก็ต", "กรุงเทพฯ", "ปทุมธานี"]);
    const [most, middle, least] = built.visited.map((p) => p.strength);
    expect(most).toBe(1);
    expect(middle!).toBeGreaterThan(least!);
    expect(least!).toBeGreaterThanOrEqual(0.55);
    expect(built.visited.map((p) => provinceKm(p.distanceMeters))).toEqual(["90 km", "10 km", "<1 km"]);
  });

  test("more than eight provinces lists the eight farthest and counts the rest", () => {
    const built = story(map.provinces.slice(0, 11).map((province, i) => row(1000 * (i + 1), [inside(province)])))!;
    expect(built.shown.map((p) => p.distanceMeters)).toEqual([11000, 10000, 9000, 8000, 7000, 6000, 5000, 4000]);
    expect(built.rest).toBe(3);
  });

  test("a runner can visit all 77", () => {
    const built = story(map.provinces.map((province) => row(5000, [inside(province)])))!;
    expect(built.visited).toHaveLength(77);
    expect(built.rest).toBe(69);
  });

  test("colour moves from north to south and ends with every visited cell", () => {
    const built = story([row(5000, [inside(named("เชียงราย"))]), row(5000, [inside(named("ยะลา"))])])!;
    const coloured = (at: number) => {
      const { reach } = provincesAt(built, { seconds: 8 }, at);
      return built.visited.map((p) => p.cells.filter((cell) => cell.row < reach).length);
    };
    const total = built.visited.map((p) => p.cells.length);
    const north = built.visited.findIndex((p) => p.name === "เชียงราย");
    expect(coloured(0)).toEqual([0, 0]);
    expect(coloured(2)[north]).toBeGreaterThan(0);
    expect(coloured(2)[1 - north]).toBe(0);
    expect(coloured(8)).toEqual(total);
    expect(coloured(6.8)).toEqual(total);
  });

  test("a year with no run in a province has no Year Provinces", () => {
    expect(story([row(5000, [[101.0, 10.5]]), row(5000, null)])).toBeNull();
  });

  test("the names of crowded central provinces each stand nearest their own, clear of each other, the list and every small province", () => {
    const names = ["กรุงเทพฯ", "นนทบุรี", "สมุทรปราการ", "สมุทรสาคร", "สมุทรสงคราม", "นครปฐม", "ปทุมธานี", "พระนครศรีอยุธยา"];
    const built = story(names.map((name, i) => row(1000 * (10 - i), [inside(named(name))])))!;
    const placed = placeLabels(built, built.shown.map((p) => p.name.length * 16)).flatMap((box, i) => (box ? [{ box, province: built.shown[i]! }] : []));
    expect(placed.length).toBeGreaterThanOrEqual(4);
    const gap = (a: Box, b: Box) => Math.hypot(Math.max(0, a.x - b.x - b.width, b.x - a.x - a.width), Math.max(0, a.y - b.y - b.height, b.y - a.y - a.height));
    for (const { box, province } of placed) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(1080);
      expect(box.x + box.width <= PROVINCES_LIST.x || box.y + box.height <= PROVINCES_LIST.y).toBe(true);
      const nearest = built.visited.map((p) => ({ name: p.name, gap: Math.min(...p.cells.map((cell) => gap(box, cellBox(cell)))) })).sort((a, b) => a.gap - b.gap)[0]!;
      expect(nearest.name).toBe(province.name);
      expect(nearest.gap).toBeGreaterThan(0);
      expect(placed.some((other) => other.box !== box && gap(box, other.box) === 0)).toBe(false);
    }
  });

  test("a name with no free place is left out, the farther run ones kept", () => {
    const built = story([row(2000, [BANGKOK]), row(1000, [inside(named("นนทบุรี"))])])!;
    const [bangkok, nonthaburi] = placeLabels(built, [120, 2000]);
    expect(bangkok).not.toBeNull();
    expect(nonthaburi).toBeNull();
  });
});

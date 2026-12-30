import { describe, expect, test } from "bun:test";
import { perspective, project, type Camera } from "../real-map/camera";
import type { SummaryRow } from "../summary-card/summary-api";
import { STORY_SIZE } from "./cards/contract";
import { overlaps, type Box } from "./provinces";
import data from "./provinces.json";
import { parseProvinces } from "./provinces-map";
import { buildRaces, layoutEnding, racesAt, racesSeconds, racesSummary, type RacesStory } from "./races";

const map = parseProvinces(data);

type Place = readonly [number, number];
const BANGKOK: Place = [100.5418, 13.7314];
const PATHUM_THANI: Place = [100.53, 14.02];
const CHIANG_MAI: Place = [98.9853, 18.7883];
const PHUKET: Place = [98.3923, 7.8804];
const KHON_KAEN: Place = [102.833, 16.433];
const VIENTIANE: Place = [102.606, 17.962];

/** An invented triangle of about 2 km from `start`; `east` and `north` size it in degrees. */
const course = ([lon, lat]: Place, east = 0.02, north = 0.01): Place[] => [[lon, lat], [lon + east, lat], [lon + east / 2, lat + north]];

let seq = 0;
function row(places: Place[] | null, localDate = "2025-05-01", extra: Partial<SummaryRow> = {}): SummaryRow {
  const base: SummaryRow = {
    id: `r${seq++}`, localDate, legacy: false, distanceMeters: 10_000, timerTimeSeconds: 3000, elevationGainMeters: 0,
    runType: { id: "race", name: "Race", color: "#000000", pattern: "solid" }, shoes: [],
    routeShape: null, mapFrame: { status: "unavailable", reason: "no_gps" }, ...extra,
  };
  if (!places) return base;
  const lons = places.map(([lon]) => lon), lats = places.map(([, lat]) => lat);
  const frame = { west: Math.min(...lons) - 0.01, east: Math.max(...lons) + 0.01, south: Math.min(...lats) - 0.01, north: Math.max(...lats) + 0.01 };
  const points = places.map(([lon, lat]): [number, number] => [(lon - frame.west) / (frame.east - frame.west), (frame.north - lat) / (frame.north - frame.south)]);
  return { ...base, routeShape: { points }, mapFrame: { status: "available", frame, tilesUrl: "/t.pmtiles" }, ...extra };
}
const day = (i: number) => `2025-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + i % 28).padStart(2, "0")}`;
const build = (rows: SummaryRow[]) => buildRaces({ year: 2025, today: "2026-03-01", rows, previousYears: [], shoes: null }, map);
const storyOf = (...places: Place[]) => build(places.map((place, i) => row(course(place), day(i))))!;

/** The spec's timeline: when Race i starts, how long it travels and draws. */
function at(i: number, p: number) {
  const glide = p * 2.8 / 5.5;
  const start = i ? 1.2 + 2.6 + i * p - glide : 1.2;
  return { start, travel: i ? glide : 2.6, draw: p * 2 / 5.5 };
}
const options = (secondsPerRace = 5.5, detail: "full" | "streets" | "route" = "full") => ({ secondsPerRace, detail });
function* samples(story: RacesStory, chosen = options()) {
  const total = racesSeconds(story, chosen);
  for (let t = 0; t <= total; t += 1 / 60) yield racesAt(story, chosen, t);
}
const finite = ({ x, y, scale, pitch }: Camera) => [x, y, scale, pitch].every(Number.isFinite) && scale > 0;

describe("which runs are Year Races", () => {
  test("only Races with a route that started in a province, in date order", () => {
    const late = row(course(BANGKOK), "2025-06-01");
    const first = row(course(CHIANG_MAI), "2025-02-01", { runType: { id: "t", name: "วิ่งแข่ง 10K", color: "#000000", pattern: "solid" } });
    const sameDay = row(course(PHUKET), "2025-06-01");
    const story = build([
      late,
      row(course(BANGKOK), "2025-01-01", { runType: { id: "e", name: "Easy", color: "#000000", pattern: "solid" } }),
      row(course(BANGKOK), "2025-01-02", { runType: null }),
      row(null, "2025-01-03"),
      row(course(VIENTIANE), "2025-01-04"),
      row(course(BANGKOK), "2025-01-05", { mapFrame: { status: "unavailable", reason: "outside_coverage" } }),
      row(course(BANGKOK), "2024-05-05"),
      sameDay,
      first,
    ])!;
    expect(story.races.map((race) => race.id)).toEqual([first.id, late.id, sameDay.id]);
    expect(story.provinces.map((province) => province.name)).toEqual(["เชียงใหม่", "กรุงเทพฯ", "ภูเก็ต"]);
  });

  test("a year with no qualifying Race has no Year Races", () => {
    expect(build([row(course(VIENTIANE)), row(null)])).toBeNull();
  });

  test("the total is the sum of the Races, rounded once", () => {
    const story = build([row(course(BANGKOK), day(0), { distanceMeters: 10_400 }), row(course(BANGKOK), day(1), { distanceMeters: 10_400 }), row(course(PHUKET), day(2), { distanceMeters: 10_400 })])!;
    expect(story.distanceMeters).toBe(31_200);
    const words = racesSummary(story, { time: true });
    expect(words).toContain("3 สนาม, 2 จังหวัด, 31 km");
    expect(words).toContain("กรุงเทพฯ");
    expect(words).toContain("10.4 km 0:50:00");
  });

  test("the words carry a Race Name, and leave times out when they are off", () => {
    const story = build([row(course(BANGKOK), day(0), { raceName: { name: "City Night Run", source: "shared" } })])!;
    expect(racesSummary(story, { time: false })).toContain("City Night Run กรุงเทพฯ");
    expect(racesSummary(story, { time: false })).not.toContain("0:50:00");
  });
});

describe("the timeline", () => {
  for (const [count, p] of [[1, 3], [1, 5.5], [1, 10], [7, 3], [7, 5.5], [7, 10], [20, 3], [20, 5.5], [20, 10]] as const) {
    test(`${count} Races at ${p} s`, () => {
      const story = build(Array.from({ length: count }, (_, i) => row(course(BANGKOK), day(i))))!;
      // Opening, first zoom, the Races less the first one's glide, last zoom, ending.
      expect(racesSeconds(story, { secondsPerRace: p })).toBeCloseTo(1.2 + 2.6 + count * p - p * 2.8 / 5.5 + 2.4 + 4.5);
    });
  }

  test("seven Races at the default take 46.4 s", () => {
    expect(racesSeconds(storyOf(...Array<Place>(7).fill(BANGKOK)), { secondsPerRace: 5.5 })).toBeCloseTo(46.4);
  });
});

describe("the camera", () => {
  const far = storyOf(CHIANG_MAI, PHUKET, BANGKOK);

  test("reaches each Race's view at the end of its travel, the route inside the box, and rests there", () => {
    for (const p of [3, 5.5, 10]) {
      far.races.forEach((race, i) => {
        const { start, travel } = at(i, p);
        const arrived = racesAt(far, options(p, "route"), start + travel + 1e-6).camera;
        const resting = racesAt(far, options(p, "route"), at(i + 1, p).start - 1e-6).camera;
        expect(resting).toEqual(arrived);
        expect(racesAt(far, options(p, "route"), start + travel / 2).camera).not.toEqual(arrived);
        for (const point of race.points) {
          const [x, y] = project(arrived, point, STORY_SIZE);
          expect(x).toBeGreaterThanOrEqual(129.9);
          expect(x).toBeLessThanOrEqual(950.1);
          expect(y).toBeGreaterThanOrEqual(359.9);
          expect(y).toBeLessThanOrEqual(1290.1);
        }
      });
    }
  });

  test("a tilted route stays in the box, wide or tall", () => {
    const story = build([row(course(BANGKOK, 0.2, 0.002), day(0)), row(course(BANGKOK, 0.002, 0.2), day(1)), row(course(CHIANG_MAI, 0.1, 0.1), day(2))])!;
    story.races.forEach((race, i) => {
      const { start, travel } = at(i, 5.5);
      const { camera } = racesAt(story, options(), start + travel + 1e-6);
      expect(camera.pitch).toBe(55);
      for (const point of race.points) {
        const [x, y] = perspective(camera, point, STORY_SIZE);
        expect(x).toBeGreaterThanOrEqual(89.9);
        expect(x).toBeLessThanOrEqual(990.1);
        expect(y).toBeGreaterThanOrEqual(329.9);
        expect(y).toBeLessThanOrEqual(1330.1);
      }
    });
  });

  test("never jumps, from the opening to the ending", () => {
    for (const chosen of [options(3), options(5.5), options(3, "route")]) {
      let before: Camera | null = null;
      for (const { camera } of samples(far, chosen)) {
        if (before) {
          expect(Math.abs(Math.log(camera.scale / before.scale))).toBeLessThan(0.3);
          expect(Math.hypot(camera.x - before.x, camera.y - before.y) * Math.min(camera.scale, before.scale)).toBeLessThan(200);
          expect(Math.abs(camera.pitch - before.pitch)).toBeLessThan(1);
        }
        before = camera;
      }
    }
  });

  test("stays finite for two Races at one venue and a route that goes nowhere", () => {
    const still = build([row(course(BANGKOK), day(0)), row(course(BANGKOK), day(1)), row([BANGKOK, BANGKOK], day(2)), row([BANGKOK], day(3))])!;
    for (const race of still.races) expect(race.shares.every(Number.isFinite)).toBe(true);
    for (const chosen of [options(), options(5.5, "route")]) for (const { camera } of samples(still, chosen)) expect(finite(camera)).toBe(true);
    for (const route of layoutEnding(still, [90]).routes) expect(route.points.flat().every(Number.isFinite)).toBe(true);
    // Between two Races at one venue there is nowhere to go.
    const { start, travel } = at(1, 5.5);
    expect(racesAt(still, options(), start + travel / 2).camera.scale).toBeCloseTo(racesAt(still, options(), start).camera.scale, 0);
  });

  test("route only never tilts; the others tilt between Races and end flat", () => {
    for (const { camera } of samples(far, options(5.5, "route"))) expect(camera.pitch).toBe(0);
    for (const detail of ["full", "streets"] as const) {
      expect(racesAt(far, options(5.5, detail), 0).camera.pitch).toBe(0);
      expect(racesAt(far, options(5.5, detail), at(1, 5.5).start + 0.5).camera.pitch).toBe(55);
      expect(racesAt(far, options(5.5, detail), racesSeconds(far, options())).camera.pitch).toBe(0);
    }
  });
});

describe("what is on screen", () => {
  const story = storyOf(BANGKOK, CHIANG_MAI);
  const moment = (t: number) => racesAt(story, options(), t);
  const { start, travel, draw } = at(1, 5.5);

  test("the opening has no Race", () => {
    expect(moment(0)).toMatchObject({ race: null, done: 0, drawn: 0, captions: [] });
  });

  test("figures count up with the line and end exact", () => {
    const half = moment(start + travel + draw / 2);
    expect(half.drawn).toBeGreaterThan(0);
    expect(half.drawn).toBeLessThan(1);
    expect(half.captions[0]!.distanceMeters!).toBeLessThan(10_000);
    const whole = moment(start + travel + draw + 0.1);
    expect(whole).toMatchObject({ race: 1, done: 2, drawn: 1 });
    expect(whole.captions).toEqual([{ race: 1, alpha: 1, distanceMeters: 10_000, timerSeconds: 3000 }]);
  });

  test("one caption fades out before the next fades in", () => {
    expect(moment(start + 0.2).captions).toEqual([{ race: 0, alpha: expect.closeTo(0.5), distanceMeters: 10_000, timerSeconds: 3000 }]);
    expect(moment(start + travel * 0.5).captions).toEqual([]);
    expect(moment(start + travel * 0.6 + 0.25).captions).toMatchObject([{ race: 1, alpha: expect.closeTo(0.5), distanceMeters: 0 }]);
  });

  test("the last caption leaves as the camera does, and the ending counts from its arrival", () => {
    const endAt = at(2, 5.5).start;
    expect(moment(endAt + 0.2).captions).toMatchObject([{ race: 1, alpha: expect.closeTo(0.5) }]);
    expect(moment(endAt + 0.5)).toMatchObject({ captions: [], done: 2 });
    expect(moment(endAt + 0.5).ending).toBeLessThan(0);
    expect(moment(racesSeconds(story, options())).ending).toBeCloseTo(4.5);
  });
});

describe("the ending", () => {
  const boundsOf = (points: readonly (readonly [number, number])[]): Box => {
    const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
    return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
  };

  /** Every route and name inside the frame, routes clear of one another, names clear of routes and of one another. */
  function expectReadable(story: RacesStory) {
    const { routes, labels } = layoutEnding(story, story.provinces.map((province) => province.name.length * 22));
    expect(routes.map((route) => route.race)).toEqual(story.races.map((_, i) => i));
    expect(labels.map((label) => label.province)).toEqual([...story.provinces]);
    const drawn = routes.map((route) => boundsOf(route.points));
    for (const box of drawn) {
      expect(Math.max(box.width, box.height)).toBeGreaterThan(20);
      expect(box.x).toBeGreaterThanOrEqual(59.9);
      expect(box.x + box.width).toBeLessThanOrEqual(1020.1);
      expect(box.y).toBeGreaterThan(228);
      expect(box.y + box.height).toBeLessThan(1560);
    }
    drawn.forEach((box, i) => expect(drawn.slice(i + 1).some((other) => overlaps(box, other))).toBe(false));
    labels.forEach(({ box }, i) => {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(1080);
      expect(drawn.some((route) => overlaps(box, route))).toBe(false);
      expect(labels.slice(i + 1).some((other) => overlaps(box, other.box))).toBe(false);
    });
  }

  test("five provinces, two of them with two Races", () => {
    expectReadable(storyOf(BANGKOK, PATHUM_THANI, CHIANG_MAI, PHUKET, KHON_KAEN, BANGKOK, CHIANG_MAI));
  });

  test("neighbouring provinces alone, framed close", () => {
    expectReadable(storyOf(BANGKOK, PATHUM_THANI, BANGKOK));
  });

  test("twelve Races in one province, beside one far away", () => {
    expectReadable(storyOf(...Array<Place>(12).fill(BANGKOK), PHUKET));
  });

  test("twelve Races in one province alone", () => {
    expectReadable(storyOf(...Array<Place>(12).fill(BANGKOK)));
  });

  test("one Race", () => {
    expectReadable(storyOf(PHUKET));
  });
});

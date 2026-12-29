import { describe, expect, test } from "bun:test";
import { SEPARATE_CELLS, pickRoutes, type PickableRoute } from "./route-pick";

let n = 0;
const frameAt = (i: number) => ({ north: 14, south: 13.9, west: 100 + i, east: 100.1 + i });
const route = (localDate: string, distanceMeters: number, extra: Partial<PickableRoute> & { at?: number } = {}) => {
  const { at, ...rest } = extra;
  return { id: `r${n++}`, localDate, distanceMeters, runTypeName: null, frame: frameAt(at ?? n), ...rest };
};
const pick = (routes: ReturnType<typeof route>[], cells = 24) => pickRoutes(routes, cells).map((r) => r.id);

describe("pickRoutes", () => {
  test("cells per size", () => {
    expect(SEPARATE_CELLS).toEqual({ story: 24, portrait: 20, square: 16 });
    const many = Array.from({ length: 30 }, (_, i) => route("2026-01-01", 5000 + i * 1000, { at: i }));
    for (const cells of Object.values(SEPARATE_CELLS)) expect(pickRoutes(many, cells)).toHaveLength(cells);
  });

  test("races come before longer runs", () => {
    const long = route("2026-01-02", 30_000);
    const race = route("2026-01-03", 5000, { runTypeName: "Race" });
    expect(pick([long, race], 1)).toEqual([race.id]);
  });

  test("longest first, earlier date breaks ties", () => {
    const short = route("2026-01-01", 5000);
    const late = route("2026-01-09", 10_000);
    const early = route("2026-01-05", 10_000);
    const long = route("2026-01-07", 20_000);
    expect(pick([short, late, early, long], 3)).toEqual([early.id, long.id, late.id]);
    expect(pick([short, late, early, long], 2)).toEqual([early.id, long.id]);
  });

  test("a repeated loop collapses to the longest, earliest one", () => {
    const frame = frameAt(0);
    const a = route("2026-01-01", 10_000, { frame });
    const b = route("2026-01-08", 10_400, { frame: { ...frame, east: frame.east + 0.001 } });
    const c = route("2026-01-15", 10_200, { frame });
    expect(pick([a, b, c])).toEqual([b.id]);
  });

  test("a route in the same place but a very different distance is kept", () => {
    const frame = frameAt(0);
    const short = route("2026-01-01", 5000, { frame });
    const long = route("2026-01-02", 21_000, { frame });
    expect(pick([short, long])).toEqual([short.id, long.id]);
  });

  test("a different place at the same distance is kept", () => {
    const a = route("2026-01-01", 10_000, { at: 0 });
    const b = route("2026-01-02", 10_000, { at: 5 });
    expect(pick([a, b])).toHaveLength(2);
  });

  test("picks come back oldest first", () => {
    const a = route("2026-03-01", 30_000, { at: 0 });
    const b = route("2026-01-01", 20_000, { at: 3 });
    const c = route("2026-02-01", 10_000, { at: 6 });
    expect(pick([a, b, c])).toEqual([b.id, c.id, a.id]);
  });

  test("a route without a map frame repeats nothing", () => {
    const framed = route("2026-01-01", 10_000, { at: 0 });
    const bare = route("2026-01-02", 10_000, { frame: null });
    const other = route("2026-01-03", 10_000, { frame: null });
    expect(pick([framed, bare, other])).toEqual([framed.id, bare.id, other.id]);
  });

  test("fewer routes than cells returns all of them", () => {
    expect(pickRoutes([route("2026-01-01", 5000, { at: 0 }), route("2026-01-02", 6000, { at: 3 })], 24)).toHaveLength(2);
    expect(pickRoutes([], 24)).toEqual([]);
  });
});

import { describe, expect, test } from "bun:test";
import { archShift, atArch, createCourse, METRES_PER_DEGREE, paceNow, type Track } from "./course";
import type { Arch, RaceScene } from "./scenes/scene";
import { createStory, type Best, type StoryOptions } from "./story";
import { gapText, overtakeText, spanText } from "./words";

const LON = 100.9, LAT = 13.3, EAST = METRES_PER_DEGREE * Math.cos((LAT * Math.PI) / 180);
// The race passes the arch heading east; its x points south, to the right of someone looking back.
const arch: Arch = { origin: [LON, LAT], at: [0, 0], facing: Math.PI / 2, openings: [[-6.3, -0.6], [0.6, 6.3]] };
const rig = { height: 4, back: 20, y: 0.75, turn: 1 };
const scene: Pick<RaceScene, "spots" | "opening" | "finish"> = {
  spots: [{ km: 3.2, from: [LON + 1600 / EAST, LAT + 1600 / METRES_PER_DEGREE], text: "วัดกลางทาง", note: "ริมน้ำ", toward: [LON + 1650 / EAST, LAT + 1600 / METRES_PER_DEGREE], rig, slow: 0.9 }],
  opening: { rig, aside: 2.5 }, finish: { rig, aside: 3 },
};
const START = Date.UTC(2026, 11, 19, 21, 18, 0) / 1000;

/** A 2 x 2 km lap that starts `before` metres short of the arch, `south` metres to its side, and ends `after` metres past it. Slow to 4 km, then fast. */
function lap({ before = 0, after = 5, south = 3 } = {}): Track {
  const corners = [[-before, 0], [1600, 0], [1600, 2000], [-400, 2000], [-400, 0], [after, 0]] as const;
  const track: Track = { time: [], lon: [], lat: [], distance: [] };
  let covered = 0, second = 0;
  const push = (x: number, y: number) => {
    track.time.push(START + second++);
    track.lon.push(LON + x / EAST);
    track.lat.push(LAT + (y - south) / METRES_PER_DEGREE);
    track.distance.push(covered);
  };
  for (let i = 1; i < corners.length; i++) {
    const [ax, ay] = corners[i - 1]!, [bx, by] = corners[i]!, length = Math.hypot(bx - ax, by - ay);
    for (let done = 0; done < length;) {
      push(ax + ((bx - ax) * done) / length, ay + ((by - ay) * done) / length);
      const speed = covered < 4000 ? 2.4 : 3.2;
      done += speed;
      covered += speed;
    }
  }
  push(after, 0);
  return track;
}
const track = lap(), course = createCourse(track, track.time[0]!), elapsed = track.time.at(-1)! - track.time[0]!;
const tell = (options: Partial<StoryOptions> = {}, best: Best | null = null) => createStory(course, scene, { camera: "auto", rival: "average", seconds: 60, contrast: 2, ...options }, elapsed, best);
/** The same lap at an even pace, `factor` times as long. */
const bestOf = (factor: number): Best => ({ elapsedSeconds: elapsed * factor, seconds: [0, elapsed * factor], distance: [0, 8005] });

describe("a story", () => {
  for (const seconds of [30, 60, 120] as const) for (const camera of ["auto", "high"] as const) test(`${seconds} s with the ${camera} camera runs the whole race once, forwards`, () => {
    const story = tell({ seconds, camera });
    expect(story.seconds).toBe(seconds);
    let before = -Infinity, legs = -1;
    for (let second = 0; second <= seconds; second += 1 / 30) {
      const { unixSeconds, stride } = story.moment(second);
      expect(unixSeconds).toBeGreaterThanOrEqual(before);
      expect(stride).toBeGreaterThanOrEqual(legs);
      before = unixSeconds;
      legs = stride;
    }
    expect(story.moment(0).unixSeconds).toBe(track.time[0]!);
    expect(story.moment(seconds).unixSeconds).toBe(track.time.at(-1)!);
    expect(story.moment(seconds).card).toBe(true);
    // The arch is seen for a moment before the card covers the sky.
    const card = Array.from({ length: seconds * 30 }, (_, i) => i / 30).find((second) => story.moment(second).card)!;
    expect(story.moment(card - 0.9).unixSeconds).toBe(track.time.at(-1)!);
  });

  test("runs at true speed under the arch", () => {
    const story = tell();
    expect(story.moment(2).unixSeconds - track.time[0]!).toBeCloseTo(2, 6);
    expect(story.opening(story.moment(1))).toBe(true);
    expect(story.opening(story.moment(10))).toBe(false);
  });

  test("another length or camera finds the same place in the race again", () => {
    for (const options of [{ camera: "close" }, { seconds: 30 }, { seconds: 120, contrast: 1 }] as const) {
      const now = tell().moment(25).unixSeconds, other = tell(options);
      expect(other.moment(other.secondOf(now)).unixSeconds).toBeCloseTo(now, 0);
    }
  });

  test("whoever leads is drawn ahead, at every contrast", () => {
    for (const contrast of [1, 2, 3] as const) {
      const story = tell({ contrast });
      for (let second = 0; second <= 60; second += 0.25) {
        const { place } = story.moment(second), lead = story.lead(place);
        const own = track.distance[place[0]]! + (track.distance[place[0] + 1]! - track.distance[place[0]]!) * place[1];
        if (Math.abs(lead) > 1) expect(Math.sign(own - story.rivalDistance(place))).toBe(Math.sign(lead));
      }
    }
  });

  test("a slow first half is behind the average and the words say so", () => {
    const story = tell();
    expect(story.lead(story.moment(story.secondOf(track.time[1500]!)).place)).toBeLessThan(-60);
    expect(story.summary[1]).toMatch(/^เคยตามหลังเพซเฉลี่ย .+ แล้วไล่ทัน$/);
    expect(story.stops.map(({ text }) => text)).toContain("วัดกลางทาง");
  });

  test("a place the runner never passed is not shown", () => {
    const elsewhere = { ...scene, spots: [{ ...scene.spots[0]!, from: [LON - 0.05, LAT] as const }] };
    expect(createStory(course, elsewhere, tell().options, elapsed, null).stops.map(({ text }) => text)).not.toContain("วัดกลางทาง");
  });

  test("the card says how the run compares with the PB", () => {
    expect(tell({ rival: "best" }, bestOf(1.05)).summary[1]).toMatch(/^PB ใหม่! เร็วกว่าเดิม /);
    expect(tell({ rival: "best" }, bestOf(0.95)).summary[1]).toMatch(/^ช้ากว่า PB /);
    // Without a PB the average takes its place.
    expect(tell({ rival: "best" }).rivalName).toBe("เพซเฉลี่ย");
  });
});

describe("the arch", () => {
  test("a race recorded from the line to the line is left as it is", () => {
    expect(atArch(track, arch)).toEqual({ track, shift: 0 });
  });

  test("a watch started before the line and stopped after it is shown from arch to arch, with its own figures", () => {
    const long = lap({ before: 120, after: 90 }), { track: shown } = atArch(long, arch);
    const from = long.time.indexOf(shown.time[0]!);
    expect(Math.abs(shown.lon[0]! - LON) * EAST).toBeLessThan(3);
    expect((shown.lon.at(-1)! - LON) * EAST).toBeLessThan(14);
    expect(shown.distance[0]).toBe(long.distance[from]!);
    expect(createCourse(shown, long.time[0]!).recordedFrom).toBe(long.time[0]!);
  });

  test("moves as little as it must to let the runner through", () => {
    expect(archShift([3], arch.openings)).toBe(0);
    expect(archShift([0], arch.openings)).toBeCloseTo(1.4, 5);
    expect(archShift([8], arch.openings)).toBeCloseTo(2.5, 5);
    // Out through one gap, home through the other.
    const shift = archShift([-9, 1], arch.openings);
    for (const x of [-9, 1]) expect(arch.openings.some(([from, to]) => x - shift > from && x - shift < to)).toBe(true);
  });
});

test("the gap names what it is measured against", () => {
  expect(gapText(5, "เพซเฉลี่ย")).toBe("นำหน้าเพซเฉลี่ย 5 วิ");
  expect(gapText(-107, "เพซเฉลี่ย")).toBe("ตามหลังเพซเฉลี่ย 1:47 นาที");
  expect(gapText(0.2, "เพซเฉลี่ย")).toBe("เท่าเพซเฉลี่ย");
  expect(gapText(20, "PB")).toBe("นำหน้า PB 20 วิ");
  expect(overtakeText("PB")).toBe("แซง PB แล้ว");
  expect(spanText(3700)).toBe("1:01:40 ชม.");
});

test("pace is that of the last half minute", () => {
  expect(paceNow(course, track.time[600]!)).toBeCloseTo(1000 / 2.4, 0);
  expect(paceNow(course, track.time.at(-1)!)).toBeCloseTo(1000 / 3.2, -1);
});

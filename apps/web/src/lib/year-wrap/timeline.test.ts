import { describe, expect, test } from "bun:test";
import { CROSSFADE_SECONDS, frameAt, storyTimeline } from "./timeline";

const ordinary = { steps: 0 };
const interactive = (steps: number) => ({ steps });

describe("storyTimeline", () => {
  test("an empty story is empty", () => {
    expect(storyTimeline([])).toEqual({ entries: [], total: 0 });
  });

  test("an ordinary card starts the next at 5.7 s; an interactive card with N steps at 3(N+1)", () => {
    const { entries } = storyTimeline([ordinary, interactive(7), interactive(1), ordinary]);
    expect(entries.map((entry) => entry.start)).toEqual([0, 5.7, 5.7 + 24, 5.7 + 24 + 6]);
  });

  test("a 7-step shoe pack lasts 24 s plus the 0.3 s fade", () => {
    expect(storyTimeline([interactive(7)]).total).toBeCloseTo(24.3, 9);
  });

  test("a 20-card story is the exact sum minus the overlaps, with no cap", () => {
    const cards = Array.from({ length: 20 }, (_, i) => (i % 4 === 0 ? interactive(7) : ordinary));
    const sum = 5 * (24 + CROSSFADE_SECONDS) + 15 * 6;
    expect(storyTimeline(cards).total).toBeCloseTo(sum - 19 * CROSSFADE_SECONDS, 9);
  });
});

describe("frameAt", () => {
  const timeline = storyTimeline([ordinary, interactive(3), ordinary]);
  const [a, b] = timeline.entries;

  test("an ordinary card draws in for 2 s then holds fully visible until 5.7 s with no incoming card", () => {
    expect(frameAt(timeline, 0).from.frame).toEqual({ progress: 0, step: 0 });
    expect(frameAt(timeline, 1).from.frame.progress).toBeCloseTo(.5, 9);
    for (const t of [2, 3, 4.5, 5.69]) {
      const moment = frameAt(timeline, t);
      expect([moment.from.index, moment.from.frame, moment.to]).toEqual([0, { progress: 1, step: 0 }, null]);
    }
  });

  test("the fade runs 5.7 to 6 s over the finished outgoing card", () => {
    const start = frameAt(timeline, 5.7);
    expect([start.from.index, start.to?.index, start.alpha]).toEqual([0, 1, 0]);
    expect(start.from.frame).toEqual({ progress: 1, step: 0 });
    expect(frameAt(timeline, 5.85).alpha).toBeCloseTo(.5, 9);
    expect(frameAt(timeline, b!.start + CROSSFADE_SECONDS + .01).to).toBeNull();
  });

  test("interactive step k begins at 3k s, draws for 1 s and holds progress 1 for its last 2 s", () => {
    const solo = storyTimeline([interactive(3), ordinary]);
    for (const k of [0, 1, 2, 3]) {
      const at = (local: number) => frameAt(solo, 3 * k + local).from.frame;
      expect(at(0)).toEqual({ progress: 0, step: k });
      expect(at(.5).progress).toBeCloseTo(.5, 9);
      expect(at(1.01).progress).toBe(1);
      expect(at(2.99)).toEqual({ progress: 1, step: k });
    }
    expect(frameAt(solo, 11.99).from.frame).toEqual({ progress: 1, step: 3 });
  });

  test("no still frame is overlapped by a fade", () => {
    const stills = (card: { steps: number }) => (card.steps === 0 ? [[2, 5.7]] : Array.from({ length: card.steps + 1 }, (_, k) => [3 * k + 1, 3 * k + 3]));
    const t = storyTimeline([ordinary, interactive(2), ordinary]);
    for (const entry of t.entries) {
      for (const [from, to] of stills(entry)) {
        for (let local = from!; local < to!; local += .05) {
          const moment = frameAt(t, entry.start + local);
          const fading = moment.to !== null && (moment.from.index === entry.index || moment.to.index === entry.index);
          // the incoming card's first 0.3 s are its own draw-in, never a still
          if (fading) expect(moment.to!.index === entry.index && local < CROSSFADE_SECONDS).toBe(true);
          expect(moment.from.index === entry.index && moment.to !== null).toBe(false);
        }
      }
    }
  });

  test("the last frame is the last card finished, and out-of-range times clamp", () => {
    const end = frameAt(timeline, timeline.total);
    expect([end.from.index, end.to, end.from.frame]).toEqual([2, null, { progress: 1, step: 0 }]);
    expect(frameAt(timeline, timeline.total + 10)).toEqual(end);
    expect(frameAt(timeline, -5)).toEqual(frameAt(timeline, 0));
    expect(a!.start + a!.duration - CROSSFADE_SECONDS).toBe(b!.start);
  });
});

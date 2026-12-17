import { describe, expect, test } from "bun:test";
import { CROSSFADE_SECONDS, frameAt, MIN_CARD_SECONDS, storyTimeline, TOTAL_CAP_SECONDS } from "./timeline";

const ordinary = { steps: 0 };
const interactive = (steps: number) => ({ steps });

describe("storyTimeline", () => {
  test("an empty story is empty", () => {
    expect(storyTimeline([])).toEqual({ entries: [], total: 0 });
  });

  test("an ordinary card plays 4 s and an interactive card 6 to 8 s", () => {
    const { entries } = storyTimeline([ordinary, interactive(1), interactive(3), interactive(9)]);
    expect(entries.map((entry) => entry.duration)).toEqual([4, 6, 6, 8]);
  });

  test("consecutive cards overlap by one cross-fade, so the total is the sum minus the overlaps", () => {
    const timeline = storyTimeline([ordinary, ordinary, ordinary]);
    expect(timeline.entries.map((entry) => entry.start)).toEqual([0, 4 - CROSSFADE_SECONDS, 8 - 2 * CROSSFADE_SECONDS]);
    expect(timeline.total).toBeCloseTo(12 - 2 * CROSSFADE_SECONDS, 9);
  });

  test("a long story is compressed to the cap", () => {
    const timeline = storyTimeline(Array.from({ length: 24 }, () => ordinary));
    expect(timeline.total).toBeCloseTo(TOTAL_CAP_SECONDS, 6);
    for (const entry of timeline.entries) expect(entry.duration).toBeGreaterThanOrEqual(MIN_CARD_SECONDS);
  });

  test("a story under the cap is untouched", () => {
    const cards = [ordinary, interactive(2), ordinary, ordinary, interactive(4), ordinary, ordinary, ordinary, ordinary];
    expect(storyTimeline(cards).total).toBeLessThanOrEqual(TOTAL_CAP_SECONDS);
    expect(storyTimeline(cards).entries[0]!.duration).toBe(4);
  });

  test("compression never goes below the floor, even when that passes the cap", () => {
    const timeline = storyTimeline(Array.from({ length: 60 }, () => interactive(3)));
    for (const entry of timeline.entries) expect(entry.duration).toBe(MIN_CARD_SECONDS);
  });
});

describe("frameAt", () => {
  const timeline = storyTimeline([ordinary, interactive(3), ordinary]);
  const [a, b, c] = timeline.entries;

  test("an ordinary card draws in, then holds finished", () => {
    expect(frameAt(timeline, 0).from.frame).toEqual({ progress: 0, step: 0 });
    expect(frameAt(timeline, 1).from.frame.progress).toBeCloseTo(.5, 9);
    expect(frameAt(timeline, 2.5).from.frame).toEqual({ progress: 1, step: 0 });
    expect(frameAt(timeline, 2.5).to).toBeNull();
  });

  test("an interactive card walks its steps 0..N by itself on equal slots", () => {
    const slot = b!.duration / 4;
    // b's first CROSSFADE_SECONDS are the fade from a; b's own frame is `to` there.
    expect(frameAt(timeline, b!.start).to?.frame).toEqual({ progress: 0, step: 0 });
    expect([1, 2, 3].map((k) => frameAt(timeline, b!.start + k * slot + .01).from.frame.step)).toEqual([1, 2, 3]);
    expect(frameAt(timeline, b!.start + slot - .01).from.frame.step).toBe(0);
    expect(frameAt(timeline, b!.start + slot * 2 + .5).from.frame).toEqual({ progress: .5, step: 2 });
    expect(frameAt(timeline, b!.start + b!.duration - .1).from.frame).toEqual({ progress: 1, step: 3 });
  });

  test("the cross-fade window runs the incoming card's alpha 0 to 1 over 0.3 s and shows both frames", () => {
    expect(frameAt(timeline, a!.start + a!.duration - CROSSFADE_SECONDS - .01).to).toBeNull();
    const start = frameAt(timeline, b!.start);
    expect([start.from.index, start.to?.index, start.alpha]).toEqual([0, 1, 0]);
    expect(frameAt(timeline, b!.start + CROSSFADE_SECONDS / 2).alpha).toBeCloseTo(.5, 9);
    // The outgoing card holds its finished picture while it fades.
    expect(frameAt(timeline, b!.start + .1).from.frame).toEqual({ progress: 1, step: 0 });
    const after = frameAt(timeline, b!.start + CROSSFADE_SECONDS + .01);
    expect([after.from.index, after.to]).toEqual([1, null]);
  });

  test("the last frame is the last card finished, and out-of-range times clamp", () => {
    const end = frameAt(timeline, timeline.total);
    expect([end.from.index, end.to, end.from.frame]).toEqual([2, null, { progress: 1, step: 0 }]);
    expect(frameAt(timeline, timeline.total + 10)).toEqual(end);
    expect(frameAt(timeline, -5)).toEqual(frameAt(timeline, 0));
    expect(c!.start + c!.duration).toBe(timeline.total);
  });
});

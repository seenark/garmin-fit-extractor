import { describe, expect, test } from "bun:test";
import { AUTO_ADVANCE_MS, frameProgress, INITIAL_PLAYER, INTRO_MS, reducePlayer, segmentFill, type PlayerAction, type PlayerState } from "./player";

const run = (steps: number[], actions: PlayerAction[], from: PlayerState = INITIAL_PLAYER) => actions.reduce((state, action) => reducePlayer(state, action, steps), from);
const tick = (dt: number): PlayerAction => ({ type: "tick", dt });

describe("story player", () => {
  test("an ordinary card advances once it has been shown for 5 s", () => {
    const steps = [0, 0, 0];
    expect(run(steps, [tick(AUTO_ADVANCE_MS - 1)])).toMatchObject({ index: 0, elapsed: AUTO_ADVANCE_MS - 1 });
    expect(run(steps, [tick(AUTO_ADVANCE_MS - 1), tick(1)])).toEqual({ index: 1, step: 0, elapsed: 0, paused: false });
  });

  test("a pause holds the clock and the card; resume carries on from where it stopped", () => {
    const steps = [0, 0];
    const held = run(steps, [tick(3000), { type: "pause" }, tick(10_000)]);
    expect(held).toMatchObject({ index: 0, elapsed: 3000, paused: true });
    expect(run(steps, [{ type: "resume" }, tick(2000)], held).index).toBe(1);
  });

  test("the last card stays put and its clock stops", () => {
    const end = run([0, 0], [{ type: "next" }, tick(60_000)]);
    expect(end).toMatchObject({ index: 1, elapsed: AUTO_ADVANCE_MS });
    expect(run([0, 0], [{ type: "next" }, { type: "next" }]).index).toBe(1);
  });

  test("an interactive card never auto-advances; each tap is one step, the tap after the last step leaves", () => {
    const steps = [0, 2, 0];
    const onCard = run(steps, [{ type: "next" }]);
    expect(run(steps, [tick(60_000)], onCard)).toMatchObject({ index: 1, step: 0 });
    expect(run(steps, [{ type: "next" }], onCard)).toMatchObject({ index: 1, step: 1, elapsed: 0 });
    expect(run(steps, [{ type: "next" }, { type: "next" }], onCard)).toMatchObject({ index: 1, step: 2 });
    expect(run(steps, [{ type: "next" }, { type: "next" }, { type: "next" }], onCard)).toMatchObject({ index: 2, step: 0 });
  });

  test("previous steps back through an interactive card, then to the card before, and restarts the first", () => {
    const steps = [0, 2];
    const inside = run(steps, [{ type: "next" }, { type: "next" }, { type: "next" }]);
    expect(inside).toMatchObject({ index: 1, step: 2 });
    expect(run(steps, [{ type: "prev" }], inside)).toMatchObject({ index: 1, step: 1 });
    expect(run(steps, [{ type: "prev" }, { type: "prev" }, { type: "prev" }], inside)).toMatchObject({ index: 0, step: 0, elapsed: 0 });
    expect(run(steps, [tick(1500), { type: "prev" }])).toMatchObject({ index: 0, elapsed: 0 });
  });

  test("hiding cards under a running player clamps it to the last card", () => {
    expect(reducePlayer({ index: 5, step: 1, elapsed: 900, paused: false }, tick(16), [0, 0])).toMatchObject({ index: 1, step: 0 });
  });

  test("progress is the draw-in position of the card or step; segments fill by clock for ordinary cards and by steps for interactive ones", () => {
    const steps = [0, 2];
    expect(frameProgress({ ...INITIAL_PLAYER, elapsed: INTRO_MS / 2 }, steps)).toBe(.5);
    expect(frameProgress({ ...INITIAL_PLAYER, elapsed: AUTO_ADVANCE_MS }, steps)).toBe(1);
    const inside: PlayerState = { index: 1, step: 1, elapsed: 0, paused: false };
    expect(segmentFill(inside, 0, steps)).toBe(1);
    expect(segmentFill(inside, 1, steps)).toBeCloseTo(2 / 3);
    expect(segmentFill({ ...INITIAL_PLAYER, elapsed: 2500 }, 0, steps)).toBe(.5);
    expect(segmentFill(INITIAL_PLAYER, 1, steps)).toBe(0);
  });
});

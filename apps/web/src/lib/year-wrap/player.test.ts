import { describe, expect, test } from "bun:test";
import { AUTO_ADVANCE_MS, clockRuns, frameProgress, INITIAL_PLAYER, INTRO_MS, reducePlayer, segmentFill, STEP_MS, type PauseReason, type PlayerAction, type PlayerState } from "./player";

const RUNNING: PlayerState = { index: 0, step: 0, elapsed: 0, holds: [] };
const run = (steps: number[], actions: PlayerAction[], from: PlayerState = RUNNING) => actions.reduce((state, action) => reducePlayer(state, action, steps), from);
const tick = (dt: number): PlayerAction => ({ type: "tick", dt });
const pause = (reason: PauseReason): PlayerAction => ({ type: "pause", reason });
const resume = (reason: PauseReason): PlayerAction => ({ type: "resume", reason });

describe("story player", () => {
  test("an ordinary card advances once it has been shown for 5 s", () => {
    const steps = [0, 0, 0];
    expect(run(steps, [tick(AUTO_ADVANCE_MS - 1)])).toMatchObject({ index: 0, elapsed: AUTO_ADVANCE_MS - 1 });
    expect(run(steps, [tick(AUTO_ADVANCE_MS - 1), tick(1)])).toEqual({ index: 1, step: 0, elapsed: 0, holds: [] });
  });

  test("a pause holds the clock and the card; resume carries on from where it stopped", () => {
    const steps = [0, 0];
    const held = run(steps, [tick(3000), pause("hold"), tick(10_000)]);
    expect(held).toMatchObject({ index: 0, elapsed: 3000, holds: ["hold"] });
    expect(run(steps, [resume("hold"), tick(2000)], held).index).toBe(1);
  });

  test("a hold pauses at once and its release resumes from the same point without advancing", () => {
    const steps = [0, 0];
    const held = run(steps, [tick(2000), pause("hold")]);
    expect(held).toEqual({ index: 0, step: 0, elapsed: 2000, holds: ["hold"] });
    const released = run(steps, [tick(3000), resume("hold")], held);
    expect(released).toEqual({ index: 0, step: 0, elapsed: 2000, holds: [] });
    expect(run(steps, [tick(2999)], released).index).toBe(0);
    expect(run(steps, [tick(3000)], released).index).toBe(1);
  });

  test("a hold on an interactive card freezes its step clock", () => {
    const held = run([2], [{ type: "next" }, tick(400), pause("hold"), tick(5000), resume("hold")]);
    expect(held).toEqual({ index: 0, step: 1, elapsed: 400, holds: [] });
  });

  test("releasing one pause reason keeps the story held while another still holds", () => {
    const steps = [0, 0];
    const both = run(steps, [tick(1000), pause("video"), pause("hold"), resume("hold"), tick(10_000)]);
    expect(both).toMatchObject({ index: 0, elapsed: 1000, holds: ["video"] });
    expect(run(steps, [pause("sheet"), resume("video"), tick(10_000)], both)).toMatchObject({ elapsed: 1000, holds: ["sheet"] });
    expect(run(steps, [resume("sheet"), tick(1000)], run(steps, [pause("sheet")], RUNNING))).toMatchObject({ elapsed: 1000, holds: [] });
  });

  test("the story starts held until loading is released", () => {
    expect(run([0, 0], [tick(1000)], INITIAL_PLAYER).elapsed).toBe(0);
    expect(run([0, 0], [resume("loading"), tick(1000)], INITIAL_PLAYER).elapsed).toBe(1000);
  });

  test("the clock runs only while a tick could change something", () => {
    const steps = [0, 2, 0];
    expect(clockRuns(RUNNING, steps)).toBe(true);
    expect(clockRuns({ ...RUNNING, holds: ["sheet"] }, steps)).toBe(false);
    expect(clockRuns({ ...RUNNING, index: 1, elapsed: STEP_MS - 1 }, steps)).toBe(true);
    expect(clockRuns({ ...RUNNING, index: 1, elapsed: STEP_MS }, steps)).toBe(false);
    expect(clockRuns({ ...RUNNING, index: 2, elapsed: AUTO_ADVANCE_MS - 1 }, steps)).toBe(true);
    expect(clockRuns({ ...RUNNING, index: 2, elapsed: AUTO_ADVANCE_MS }, steps)).toBe(false);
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
    expect(reducePlayer({ index: 5, step: 1, elapsed: 900, holds: [] }, tick(16), [0, 0])).toMatchObject({ index: 1, step: 0 });
  });

  test("progress is the draw-in position of the card or step; segments fill by clock for ordinary cards and by steps for interactive ones", () => {
    const steps = [0, 2];
    expect(frameProgress({ ...INITIAL_PLAYER, elapsed: INTRO_MS / 2 }, steps)).toBe(.5);
    expect(frameProgress({ ...INITIAL_PLAYER, elapsed: AUTO_ADVANCE_MS }, steps)).toBe(1);
    const inside: PlayerState = { index: 1, step: 1, elapsed: 0, holds: [] };
    expect(segmentFill(inside, 0, steps)).toBe(1);
    expect(segmentFill(inside, 1, steps)).toBeCloseTo(2 / 3);
    expect(segmentFill({ ...INITIAL_PLAYER, elapsed: 2500 }, 0, steps)).toBe(.5);
    expect(segmentFill(INITIAL_PLAYER, 1, steps)).toBe(0);
  });
});

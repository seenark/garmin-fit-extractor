import { describe, expect, test } from "bun:test";
import { dragAxis, swipeStep } from "./calendar-swipe";

describe("dragAxis", () => {
  test("tiny movement is still a tap", () => expect(dragAxis(5, 3)).toBeNull());
  test("mostly sideways is a swipe", () => expect(dragAxis(-30, 10)).toBe("x"));
  test("mostly vertical or diagonal is left to page scroll", () => {
    expect(dragAxis(4, 40)).toBe("y");
    expect(dragAxis(30, 30)).toBe("y");
  });
});

describe("swipeStep", () => {
  test("finger left goes to the next day, right to the previous", () => {
    expect(swipeStep(-120, 390)).toBe(1);
    expect(swipeStep(120, 390)).toBe(-1);
  });
  test("short drags spring back", () => {
    expect(swipeStep(-40, 390)).toBe(0);
    expect(swipeStep(60, 390)).toBe(0);
  });
  test("wide cards need a proportionally longer drag", () => {
    expect(swipeStep(-100, 800)).toBe(0);
    expect(swipeStep(-170, 800)).toBe(1);
  });
});

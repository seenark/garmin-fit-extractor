import { describe, expect, test } from "bun:test";
import { dragAxis, pageTarget } from "./calendar-swipe";

describe("dragAxis", () => {
  test("movement under 10px is still a tap", () => {
    expect(dragAxis(9, 3)).toBeNull();
    expect(dragAxis(-9, -9)).toBeNull();
  });
  test("mostly sideways is a swipe", () => expect(dragAxis(-30, 10)).toBe("x"));
  test("mostly vertical is left to page scroll", () => {
    expect(dragAxis(4, 40)).toBe("y");
    expect(dragAxis(0, -12)).toBe("y");
  });
});

describe("pageTarget", () => {
  test("dragging past half a page settles on the neighbour, finger left goes forward", () => {
    expect(pageTarget(-250, 0, 390)).toBe(1);
    expect(pageTarget(250, 0, 390)).toBe(-1);
  });
  test("a short, slow drag springs back", () => {
    expect(pageTarget(-80, 0, 390)).toBe(0);
    expect(pageTarget(60, -10, 390)).toBe(0);
  });
  test("a quick flick that travels little still turns the page", () => {
    expect(pageTarget(-60, -2000, 390)).toBe(1);
    expect(pageTarget(60, 2000, 390)).toBe(-1);
  });
  test("never skips more than one page", () => {
    expect(pageTarget(-900, -9000, 390)).toBe(1);
    expect(pageTarget(900, 9000, 390)).toBe(-1);
  });
  test("a flick against the drag cancels it", () => expect(pageTarget(-150, 1500, 390)).toBe(0));
});

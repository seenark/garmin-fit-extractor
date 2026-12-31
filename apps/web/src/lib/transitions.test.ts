import { expect, test } from "bun:test";
import { directionBetween } from "./transitions";

test("transition direction follows navigation depth", () => {
  expect(directionBetween("/history", "/extractions/1")).toBe("forward");
  expect(directionBetween("/extractions/1", "/history")).toBe("back");
  expect(directionBetween("/extractions/1", "/extractions/1/share")).toBe("forward");
  expect(directionBetween("/", "/lt")).toBeNull();
  expect(directionBetween("/calendar", "/races")).toBeNull();
  expect(directionBetween("/races", "/races/1")).toBe("forward");
  expect(directionBetween("/races/moderate", "/races")).toBe("back");
  expect(directionBetween("/calendar", "/history")).toBeNull();
});

import { expect, test } from "bun:test";
import { backAction, resolveParentPath } from "./back";

test("back steps through history only when the previous entry is the parent", () => {
  expect(backAction("/history", "/history")).toBe("history");
  expect(backAction("/extractions/1", "/extractions/1")).toBe("history");
});

test("back replaces with the parent when the page was opened directly or from elsewhere", () => {
  expect(backAction(undefined, "/history")).toBe("replace");
  expect(backAction("/", "/history")).toBe("replace");
  expect(backAction("/extractions/2", "/extractions/1")).toBe("replace");
});

test("a parent pattern is filled from the route params", () => {
  expect(resolveParentPath("/extractions/$id", { id: "abc" })).toBe("/extractions/abc");
  expect(resolveParentPath("/shoes", { id: "abc" })).toBe("/shoes");
});

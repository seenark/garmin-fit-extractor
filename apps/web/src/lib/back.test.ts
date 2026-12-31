import { expect, test } from "bun:test";
import { backAction, eventParent, resolveParentPath } from "./back";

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

test("an event page leads back to whichever page linked to it", () => {
  const origins = [
    ["/races", "งานวิ่ง"],
    ["/calendar", "แผนซ้อม"],
    ["/", "วันนี้"],
    ["/extractions/abc", "กิจกรรมวิ่ง"],
    ["/cabinet/entries/abc", "การแข่งของฉัน"],
    ["/runners/abc/entries/def", "การแข่ง"],
    ["/races/moderate", "ดูแลงานวิ่ง"],
  ] as const;
  for (const [path, title] of origins) {
    const parent = eventParent(path);
    expect(parent).toMatchObject({ to: path, title });
    expect(backAction(path, resolveParentPath(parent.to, { id: "event" }))).toBe("history");
  }
});

test("an event page replaces itself with the Races page when nothing that links to it is behind", () => {
  for (const path of [undefined, "/extractions/abc/share", "/history", "/settings", "/cabinet", "/runners/abc", "/races/abc"]) {
    const parent = eventParent(path);
    expect(parent).toMatchObject({ to: "/races", title: "งานวิ่ง" });
    expect(backAction(path, parent.to)).toBe("replace");
  }
});

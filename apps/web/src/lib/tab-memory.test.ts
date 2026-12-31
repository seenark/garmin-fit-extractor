import { expect, test } from "bun:test";
import {
  EMPTY_TAB_MEMORY,
  parseTabMemory,
  remember,
  serializeTabMemory,
  tabOf,
  targetForTabTap,
} from "./tab-memory";

const at = (pathname: string, searchStr = "") => ({ pathname, searchStr });

test("tabOf maps every page to its owning tab", () => {
  expect(tabOf("/")).toBe("/");
  expect(tabOf("/history")).toBe("/history");
  expect(tabOf("/extractions/7")).toBe("/history");
  expect(tabOf("/extractions/7/share")).toBe("/history");
  expect(tabOf("/calendar")).toBe("/calendar");
  expect(tabOf("/races")).toBe("/races");
  expect(tabOf("/races/9")).toBe("/races");
  expect(tabOf("/races/moderate")).toBe("/races");
  expect(tabOf("/racesfoo")).toBeNull();
  expect(tabOf("/lt")).toBe("/lt");
  expect(tabOf("/lt/zones")).toBe("/lt");
  expect(tabOf("/shoes")).toBe("/shoes");
  expect(tabOf("/shoes/3")).toBe("/shoes");
  expect(tabOf("/settings")).toBeNull();
  expect(tabOf("/privacy")).toBeNull();
  expect(tabOf("/ltx")).toBeNull();
  expect(tabOf("/historyfoo")).toBeNull();
});

test("remember stores path and search under the owning tab", () => {
  const m = remember(EMPTY_TAB_MEMORY, at("/extractions/7", "?x=1"));
  expect(m).toEqual({ "/history": "/extractions/7?x=1" });
  expect(remember(m, at("/lt"))).toEqual({ "/history": "/extractions/7?x=1", "/lt": "/lt" });
});

test("remember overwrites the same tab and returns the same object when unchanged", () => {
  const m = remember(EMPTY_TAB_MEMORY, at("/history", "?page=2"));
  expect(remember(m, at("/extractions/9"))).toEqual({ "/history": "/extractions/9" });
  expect(remember(m, at("/history", "?page=2"))).toBe(m);
});

test("remember ignores pages outside every tab", () => {
  const m = remember(EMPTY_TAB_MEMORY, at("/shoes"));
  expect(remember(m, at("/settings"))).toBe(m);
  expect(remember(m, at("/privacy"))).toBe(m);
});

test("tapping another tab resumes its remembered href", () => {
  const m = remember(EMPTY_TAB_MEMORY, at("/extractions/7", "?a=b"));
  expect(targetForTabTap(m, at("/lt"), "/history")).toEqual({ kind: "navigate", href: "/extractions/7?a=b" });
});

test("tapping another tab with no memory opens its root", () => {
  expect(targetForTabTap(EMPTY_TAB_MEMORY, at("/"), "/shoes")).toEqual({ kind: "navigate", href: "/shoes" });
});

test("tapping a tab from outside any tab resumes it", () => {
  const m = remember(EMPTY_TAB_MEMORY, at("/shoes/3"));
  expect(targetForTabTap(m, at("/settings"), "/shoes")).toEqual({ kind: "navigate", href: "/shoes/3" });
});

test("tapping the current tab on a drill-down returns to its root", () => {
  expect(targetForTabTap(EMPTY_TAB_MEMORY, at("/extractions/7/share"), "/history")).toEqual({
    kind: "root",
    href: "/history",
  });
  expect(targetForTabTap(EMPTY_TAB_MEMORY, at("/lt/zones"), "/lt")).toEqual({ kind: "root", href: "/lt" });
});

test("tapping the current tab at its root scrolls to top, even with search params", () => {
  expect(targetForTabTap(EMPTY_TAB_MEMORY, at("/"), "/")).toEqual({ kind: "scrollTop" });
  expect(targetForTabTap(EMPTY_TAB_MEMORY, at("/history", "?page=2"), "/history")).toEqual({ kind: "scrollTop" });
});

test("re-tapping the plan away from today returns to today; at today it scrolls up", () => {
  expect(targetForTabTap(EMPTY_TAB_MEMORY, at("/calendar", "?date=2026-12-09"), "/calendar")).toEqual({ kind: "today" });
  expect(targetForTabTap(EMPTY_TAB_MEMORY, at("/calendar", "?date=2026-12-09&view=month"), "/calendar")).toEqual({ kind: "today" });
  expect(targetForTabTap(EMPTY_TAB_MEMORY, at("/calendar"), "/calendar")).toEqual({ kind: "scrollTop" });
});

test("the Races tab keeps its filtered list, resumes an event page and pops from it", () => {
  const list = remember(EMPTY_TAB_MEMORY, at("/races", "?q=run"));
  expect(targetForTabTap(list, at("/lt"), "/races")).toEqual({ kind: "navigate", href: "/races?q=run" });
  expect(targetForTabTap(list, at("/races", "?q=run"), "/races")).toEqual({ kind: "scrollTop" });
  expect(targetForTabTap(list, at("/races/9"), "/races")).toEqual({ kind: "root", href: "/races" });
  expect(parseTabMemory(serializeTabMemory(remember(list, at("/races/9"))))).toEqual({ "/races": "/races/9" });
});

test("memory survives a serialize and parse round trip", () => {
  const m = remember(remember(EMPTY_TAB_MEMORY, at("/extractions/7", "?a=1")), at("/lt/zones"));
  expect(parseTabMemory(serializeTabMemory(m))).toEqual(m);
});

test("parse tolerates bad data", () => {
  expect(parseTabMemory(null)).toEqual({});
  expect(parseTabMemory(undefined)).toEqual({});
  expect(parseTabMemory("")).toEqual({});
  expect(parseTabMemory("{nope")).toEqual({});
  expect(parseTabMemory("[1]")).toEqual({});
  expect(parseTabMemory("null")).toEqual({});
  expect(parseTabMemory('"x"')).toEqual({});
});

test("parse drops entries that are not valid hrefs for their tab", () => {
  const raw = JSON.stringify({
    "/history": "/extractions/7",
    "/lt": "/shoes/1",
    "/shoes": 5,
    "/calendar": "//evil.com",
    "/": "https://evil.com",
    "/unknown": "/x",
  });
  expect(parseTabMemory(raw)).toEqual({ "/history": "/extractions/7" });
});

import { expect, test } from "bun:test";
import { wrapShortcutYear } from "./model";

test("the Home shortcut shows from 1 December to 31 January and points at the year being wrapped", () => {
  expect(wrapShortcutYear("2026-12-01")).toBe(2026);
  expect(wrapShortcutYear("2026-12-31")).toBe(2026);
  expect(wrapShortcutYear("2027-01-01")).toBe(2026);
  expect(wrapShortcutYear("2027-01-31")).toBe(2026);
});

test("it is hidden on 30 November and 1 February", () => {
  expect(wrapShortcutYear("2026-11-30")).toBeNull();
  expect(wrapShortcutYear("2027-02-01")).toBeNull();
  expect(wrapShortcutYear("2026-06-15")).toBeNull();
});

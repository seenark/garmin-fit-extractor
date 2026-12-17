import { expect, test } from "bun:test";
import { wrapShortcutYear } from "./model";

test("the Home shortcut shows from 1 December through 15 January, pointing at the year being wrapped", () => {
  expect(wrapShortcutYear("2026-12-01")).toBe(2026);
  expect(wrapShortcutYear("2026-12-31")).toBe(2026);
  expect(wrapShortcutYear("2027-01-01")).toBe(2026);
  expect(wrapShortcutYear("2027-01-15")).toBe(2026);
});

test("it is hidden on 16 January and 30 November", () => {
  expect(wrapShortcutYear("2027-01-16")).toBeNull();
  expect(wrapShortcutYear("2026-11-30")).toBeNull();
});

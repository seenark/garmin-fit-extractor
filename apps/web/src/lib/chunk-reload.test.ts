import { describe, expect, test } from "bun:test";
import { CHUNK_RELOAD_GUARD_MS, shouldReload } from "./chunk-reload";

describe("chunk reload guard", () => {
  test("the first failure reloads", () => {
    expect(shouldReload(null, 1_000_000)).toBe(true);
  });

  test("a second failure inside the guard window does not reload again", () => {
    expect(shouldReload(1_000_000, 1_000_000 + CHUNK_RELOAD_GUARD_MS - 1)).toBe(false);
  });

  test("a failure after the guard window reloads again", () => {
    expect(shouldReload(1_000_000, 1_000_000 + CHUNK_RELOAD_GUARD_MS)).toBe(true);
  });
});

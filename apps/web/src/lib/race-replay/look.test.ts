import { afterEach, describe, expect, test } from "bun:test";
import { CLOTHES_SWATCHES, DEFAULT_LOOK, LOOK_KEY, loadLook, saveLook, SKIN_SWATCHES } from "./look";

// Bun has no localStorage; the tests stand one in.
const host = globalThis as { localStorage?: unknown };
const original = host.localStorage;
const use = (storage: unknown) => { host.localStorage = storage; };
const memory = (entries: Record<string, string> = {}) => ({ getItem: (key: string) => entries[key] ?? null, setItem: (key: string, value: string) => { entries[key] = value; } });
afterEach(() => use(original));

describe("runner look storage", () => {
  test("a saved look comes back", () => {
    use(memory());
    const look = { ...DEFAULT_LOOK, style: "cartoon" as const, head: "cap" as const, shirt: "#17171a" };
    saveLook(look);
    expect(loadLook()).toEqual(look);
  });
  test("broken fields fall back one by one", () => {
    use(memory({ [LOOK_KEY]: JSON.stringify({ style: "robot", head: "tied", skin: "red", shirt: 5, shoes: "#39c0c8" }) }));
    expect(loadLook()).toEqual({ ...DEFAULT_LOOK, head: "tied", shoes: "#39c0c8" });
  });
  test.each(["{", "null", "7"])("unusable value %s gives the defaults", (value) => {
    use(memory({ [LOOK_KEY]: value }));
    expect(loadLook()).toEqual(DEFAULT_LOOK);
  });
  test("blocked storage neither loads nor throws on save", () => {
    const blocked = () => { throw new Error("SecurityError"); };
    use({ getItem: blocked, setItem: blocked });
    expect(loadLook()).toEqual(DEFAULT_LOOK);
    expect(() => saveLook(DEFAULT_LOOK)).not.toThrow();
  });
  test("every default is a swatch the wardrobe can mark, and no two swatches share a name or colour", () => {
    for (const part of ["shirt", "shorts", "shoes"] as const) expect(CLOTHES_SWATCHES.map((s) => s.hex)).toContain(DEFAULT_LOOK[part]);
    expect(SKIN_SWATCHES.map((s) => s.hex)).toContain(DEFAULT_LOOK.skin);
    for (const list of [SKIN_SWATCHES, CLOTHES_SWATCHES]) {
      expect(new Set(list.map((s) => s.name)).size).toBe(list.length);
      expect(new Set(list.map((s) => s.hex)).size).toBe(list.length);
    }
  });
});

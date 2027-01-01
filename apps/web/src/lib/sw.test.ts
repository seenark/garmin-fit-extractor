import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");
const ORIGIN = "https://rg.test";

type Store = Map<string, Response>;
const keyOf = (k: unknown) => (typeof k === "string" ? k : (k as Request).url);

/** Loads sw.js against fakes and returns a way to fire fetch events at it. */
function boot(opts: { fetch: (req: Request) => Promise<Response>; failPut?: boolean }) {
  const stores = new Map<string, Store>();
  const open = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name)!;
    return {
      put: async (k: unknown, v: Response) => {
        if (opts.failPut) throw new Error("QuotaExceededError");
        store.set(keyOf(k), v);
      },
      match: async (k: unknown) => store.get(keyOf(k))?.clone(),
      keys: async () => [...store.keys()],
      delete: async (k: string) => store.delete(k),
    };
  };
  const caches = {
    open: async (name: string) => open(name),
    match: async (k: unknown, o?: { cacheName: string }) => stores.get(o?.cacheName ?? "")?.get(keyOf(k))?.clone(),
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  const handlers = new Map<string, (e: unknown) => void>();
  const self = {
    addEventListener: (type: string, fn: (e: unknown) => void) => handlers.set(type, fn),
    clients: { matchAll: async () => [], claim: async () => {} },
  };
  new Function("self", "caches", "fetch", "location", "Response", source)(
    self, caches, opts.fetch, { origin: ORIGIN }, Response,
  );
  return {
    stores,
    async get(path: string, mode = "cors") {
      const pending: Promise<unknown>[] = [];
      let answer: Promise<Response> | undefined;
      handlers.get("fetch")!({
        request: { method: "GET", url: ORIGIN + path, mode },
        respondWith: (p: Promise<Response>) => (answer = p),
        waitUntil: (p: Promise<unknown>) => pending.push(p),
      });
      if (!answer) throw new Error("not intercepted");
      const response = await answer;
      await Promise.all(pending);
      return response;
    },
  };
}

const me = (id: string) => new Response(JSON.stringify({ user: { id } }), { status: 200 });

describe("service worker", () => {
  test("a rejected cache.put still returns the original 200", async () => {
    const sw = boot({ fetch: async () => new Response("[]", { status: 200 }), failPut: true });
    const res = await sw.get("/api/v2/runs");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("[]");
    expect((await sw.get("/app.js")).status).toBe(200);
    expect((await sw.get("/", "navigate")).status).toBe(200);
  });

  test("answers are cached and replayed when the network fails", async () => {
    let online = true;
    const sw = boot({
      fetch: async () => {
        if (!online) throw new TypeError("offline");
        return new Response("[1]", { status: 200 });
      },
    });
    await sw.get("/api/v2/runs");
    online = false;
    expect(await (await sw.get("/api/v2/runs")).text()).toBe("[1]");
  });

  test("answers carrying real coordinates are left to the network", async () => {
    const sw = boot({ fetch: async () => new Response("{}", { status: 200 }) });
    for (const path of ["/api/v2/runs/a/map-frame", "/api/v2/runs/a/race-replay"]) {
      await expect(sw.get(path)).rejects.toThrow("not intercepted");
    }
  });

  test("responses over 2 MiB are not cached", async () => {
    const big = () => new Response("x", { status: 200, headers: { "content-length": String(2 * 1024 * 1024 + 1) } });
    const sw = boot({ fetch: async () => big() });
    expect((await sw.get("/api/v2/runs")).status).toBe(200);
    expect(sw.stores.get("rg-api")?.size ?? 0).toBe(0);
  });

  test("switching user clears the previous user's cached answers", async () => {
    let user = "a";
    let online = true;
    const sw = boot({
      fetch: async (req) => {
        if (!online) throw new TypeError("offline");
        return req.url.endsWith("/auth/me") ? me(user) : new Response("[a-data]", { status: 200 });
      },
    });
    await sw.get("/api/v1/auth/me");
    await sw.get("/api/v2/runs");
    expect(sw.stores.get("rg-api")!.has(`${ORIGIN}/api/v2/runs`)).toBe(true);

    user = "b";
    await sw.get("/api/v1/auth/me");
    const cache = sw.stores.get("rg-api")!;
    expect(cache.has(`${ORIGIN}/api/v2/runs`)).toBe(false);
    expect(await cache.get("/__rg_user")?.text()).toBe("b");

    online = false;
    expect((await sw.get("/api/v2/runs")).type).toBe("error");
  });
});

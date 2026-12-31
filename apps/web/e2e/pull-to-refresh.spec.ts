import { expect, test, type Page, type Route } from "@playwright/test";

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

const counts = { imported: 0, duplicate: 0, unsupported: 0, failed: 0 };
const job = { id: "j1", kind: "incremental", state: "succeeded", from: "2026-11-01", to: "2026-11-30", found: 0, counts, error: null, failures: [], skipped: [] };
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

interface Mocks { syncPosts: () => number; runsFetches: () => number }

/** Mocks the shell and Garmin endpoints and counts sync POSTs and run-list fetches. The page-open auto-sync is the first POST. */
async function mock(page: Page, nextIncrementalAt: string | null): Promise<Mocks> {
  let syncPosts = 0;
  let runsFetches = 0;
  const latest = { job, lastSuccessSyncAt: minutesAgo(12), nextIncrementalAt };
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: { user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/runs?*", route => { runsFetches += 1; return route.fulfill({ json: { items: [], total: 0, limit: 50, offset: 0 } }); });
  await page.route("**/api/v2/plan?*", route => route.fulfill({ json: { phases: [], runs: [], workouts: [], weeks: [] } }));
  await page.route("**/api/v2/race-entries", route => route.fulfill({ json: { entries: [] } }));
  await page.route("**/api/v2/race-events/next", route => route.fulfill({ json: { next: null } }));
  await page.route("**/api/v2/lt/**", route => route.fulfill({ json: route.request().url().endsWith("/current") ? { current: null, average: null } : { items: [] } }));
  await page.route("**/api/v2/garmin/connection", route => route.fulfill({ json: { status: "connected", keyExpiresOn: "2099-01-01", daysLeft: 400 } }));
  await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: latest }));
  await page.route("**/api/v2/garmin/sync", (route: Route) => { syncPosts += 1; return route.fulfill({ status: 202, json: job }); });
  return { syncPosts: () => syncPosts, runsFetches: () => runsFetches };
}

/** One finger down at the top of the page, dragged `distance` px down, then lifted. */
async function pull(page: Page, distance: number) {
  const cdp = await page.context().newCDPSession(page);
  const touch = (y: number) => ({ x: 200, y, id: 1 });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [touch(150)] });
  for (let step = 1; step <= 10; step++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [touch(150 + (distance * step) / 10)] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

/** A pull reads the sync state the button shows; before the connection and latest-sync answers arrive that state is "loading" and a pull only reloads. */
async function syncStateReady(page: Page, testId: string, kind: "ready" | "cooldown") {
  await expect(page.getByTestId(testId).first()).toHaveAttribute("data-state", kind);
}

for (const surface of [{ name: "Runs", path: "/history", sync: "runs-sync" }, { name: "Home", path: "/", sync: "dash-sync" }]) {
  test.describe(surface.name, () => {
    test("ready: a long pull starts one incremental sync and reloads the data", async ({ page }) => {
      const { syncPosts, runsFetches } = await mock(page, null);
      await page.goto(surface.path);
      await expect.poll(syncPosts).toBe(1);
      await expect.poll(runsFetches).toBeGreaterThan(0);
      await syncStateReady(page, surface.sync, "ready");
      const syncs = syncPosts();
      const fetches = runsFetches();
      await pull(page, 260);
      await expect.poll(syncPosts).toBe(syncs + 1);
      await expect.poll(runsFetches).toBeGreaterThan(fetches);
      await expect(page.locator(".ptr")).toHaveAttribute("data-phase", "settle");
    });

    test("cooldown: only reloads and says it just synced", async ({ page }) => {
      const { syncPosts, runsFetches } = await mock(page, new Date(Date.now() + 240_000).toISOString());
      await page.goto(surface.path);
      await expect.poll(runsFetches).toBeGreaterThan(0);
      await syncStateReady(page, surface.sync, "cooldown");
      const syncs = syncPosts();
      const fetches = runsFetches();
      await pull(page, 260);
      await expect(page.getByTestId("ptr-note")).toHaveText("ซิงก์แล้วเมื่อสักครู่");
      await expect.poll(runsFetches).toBeGreaterThan(fetches);
      expect(syncPosts()).toBe(syncs);
      await expect(page.getByTestId("ptr-note")).toHaveText("", { timeout: 5000 });
    });

    test("a short pull does nothing", async ({ page }) => {
      const { syncPosts, runsFetches } = await mock(page, null);
      await page.goto(surface.path);
      await expect.poll(syncPosts).toBe(1);
      await expect.poll(runsFetches).toBeGreaterThan(0);
      await syncStateReady(page, surface.sync, "ready");
      const fetches = runsFetches();
      await pull(page, 100);
      await page.waitForTimeout(600);
      expect(syncPosts()).toBe(1);
      expect(runsFetches()).toBe(fetches);
      await expect(page.locator(".ptr")).not.toHaveAttribute("data-live", "");
    });

    test("a pull while scrolled down does nothing", async ({ page }) => {
      const { syncPosts, runsFetches } = await mock(page, null);
      await page.goto(surface.path);
      await expect.poll(syncPosts).toBe(1);
      await expect.poll(runsFetches).toBeGreaterThan(0);
      await syncStateReady(page, surface.sync, "ready");
      await page.evaluate(() => {
        const spacer = document.createElement("div");
        spacer.style.height = "3000px";
        document.querySelector("main")!.append(spacer);
        window.scrollTo(0, 400);
      });
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
      const fetches = runsFetches();
      await pull(page, 260);
      await page.waitForTimeout(600);
      expect(syncPosts()).toBe(1);
      expect(runsFetches()).toBe(fetches);
    });
  });
}

test.describe("Home cards", () => {
  test("reload when a running sync finishes", async ({ page }) => {
    const { runsFetches } = await mock(page, null);
    let polls = 0;
    let fetchesWhenDone = -1;
    await page.route("**/api/v2/garmin/sync/latest", route => {
      polls += 1;
      if (polls === 3) fetchesWhenDone = runsFetches();
      return route.fulfill({ json: { job: polls < 3 ? { ...job, state: "running" } : job, lastSuccessSyncAt: minutesAgo(12), nextIncrementalAt: null } });
    });
    await page.goto("/");
    await expect.poll(() => fetchesWhenDone, { timeout: 15_000 }).toBeGreaterThan(0);
    await expect.poll(runsFetches).toBeGreaterThan(fetchesWhenDone);
  });

  test("a pull also reloads the LT card", async ({ page }) => {
    const { runsFetches } = await mock(page, null);
    let ltFetches = 0;
    await page.route("**/api/v2/lt/current", route => { ltFetches += 1; return route.fulfill({ json: { current: null, average: null } }); });
    await page.goto("/");
    await expect.poll(runsFetches).toBeGreaterThan(0);
    await syncStateReady(page, "dash-sync", "ready");
    await expect.poll(() => ltFetches).toBeGreaterThan(0);
    const before = ltFetches;
    await pull(page, 260);
    await expect.poll(() => ltFetches).toBeGreaterThan(before);
  });
});

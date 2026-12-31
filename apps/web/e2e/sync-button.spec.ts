import { expect, test, type Page, type Route } from "@playwright/test";

const pad = (n: number) => String(n).padStart(2, "0");
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const counts = { imported: 0, duplicate: 0, unsupported: 0, failed: 0 };
const job = (state: string) => ({ id: "j1", kind: "incremental", state, from: "2026-11-01", to: "2026-11-30", found: 0, counts, error: null, failures: [], skipped: [] });

interface Options {
  status?: string;
  latest?: { job: unknown; lastSuccessSyncAt: string | null; nextIncrementalAt: string | null };
  post?: (route: Route, count: number) => Promise<void> | void;
}
const idle = { job: null, lastSuccessSyncAt: null, nextIncrementalAt: null };

/** Mocks the shell and Garmin endpoints. Opening Runs or Home starts an auto-sync POST, which `post` answers (default: the latest job, like the server inside its 5-minute window). */
async function mock(page: Page, { status = "connected", latest = idle, post }: Options = {}) {
  let posts = 0;
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: { user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/runs?*", route => route.fulfill({ json: { items: [], total: 0, limit: 50, offset: 0 } }));
  await page.route("**/api/v2/plan?*", route => route.fulfill({ json: { phases: [], runs: [], workouts: [], weeks: [] } }));
  await page.route("**/api/v2/race-entries", route => route.fulfill({ json: { entries: [] } }));
  await page.route("**/api/v2/race-events/next", route => route.fulfill({ json: { next: null } }));
  await page.route("**/api/v2/lt/**", route => route.fulfill({ json: route.request().url().endsWith("/current") ? { current: null, average: null } : { items: [] } }));
  await page.route("**/api/v2/garmin/connection", route => route.fulfill({ json: { status, keyExpiresOn: "2099-01-01", daysLeft: 400 } }));
  await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: latest }));
  await page.route("**/api/v2/garmin/sync", route => {
    posts += 1;
    return post ? post(route, posts) : route.fulfill({ status: 202, json: latest.job ?? job("succeeded") });
  });
  return { posts: () => posts };
}

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const failAutoSync = (route: Route, count: number) => count === 1
  ? route.fulfill({ status: 500, json: { error: { code: "REQUEST_FAILED", message: "x" } } })
  : route.fulfill({ status: 202, json: job("running") });

for (const surface of [
  { name: "Runs", path: "/history", button: "runs-sync" },
  { name: "Home", path: "/", button: "dash-sync" },
]) {
  test.describe(surface.name, () => {
    test("not connected: Connect Garmin opens the Garmin sheet", async ({ page }) => {
      await mock(page, { status: "none" });
      await page.goto(surface.path);
      const button = page.getByTestId(surface.button);
      await expect(button).toContainText("เชื่อม Garmin");
      await expect(button).toBeEnabled();
      await button.click();
      await expect(page.getByTestId("garmin-sheet")).toBeVisible();
    });

    test("ready: shows the last sync age and starts a sync now", async ({ page }) => {
      const { posts } = await mock(page, { latest: { job: job("succeeded"), lastSuccessSyncAt: minutesAgo(12), nextIncrementalAt: null }, post: failAutoSync });
      await page.goto(surface.path);
      const button = page.getByTestId(surface.button);
      await expect.poll(posts).toBe(1);
      await expect(button).toContainText("ซิงก์ Garmin");
      await expect(page.getByTestId(`${surface.button}-last`)).toHaveText("ล่าสุด 12 นาทีที่แล้ว");
      await expect(button).toBeEnabled();
      await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: { job: job("running"), lastSuccessSyncAt: minutesAgo(12), nextIncrementalAt: null } }));
      await button.click();
      await expect.poll(posts).toBe(2);
      await expect(button).toContainText("กำลังซิงก์…");
    });

    test("running: busy and disabled", async ({ page }) => {
      await mock(page, { latest: { job: job("running"), lastSuccessSyncAt: minutesAgo(30), nextIncrementalAt: null } });
      await page.goto(surface.path);
      const button = page.getByTestId(surface.button);
      await expect(button).toContainText("กำลังซิงก์…");
      await expect(button).toHaveAttribute("aria-busy", "true");
      await expect(button).toBeDisabled();
    });

    test("cooldown: Backfill opens the backfill sheet with today selected", async ({ page }) => {
      await mock(page, { latest: { job: job("succeeded"), lastSuccessSyncAt: minutesAgo(1), nextIncrementalAt: new Date(Date.now() + 240_000).toISOString() } });
      await page.goto(surface.path);
      const button = page.getByTestId(surface.button);
      await expect(button).toContainText("ดึงย้อนหลัง");
      await expect(page.getByTestId(`${surface.button}-last`)).toHaveText("ซิงก์แล้วเมื่อสักครู่");
      await expect(button).toBeEnabled();
      await button.click();
      await expect(page.getByTestId("backfill-sheet")).toBeVisible();
      await expect(page.getByTestId(`backfill-day-${today()}`)).toHaveAttribute("aria-pressed", "true");
    });

    test("cooldown returns to ready when its time passes, without a reload", async ({ page }) => {
      const start = Date.parse("2026-12-03T10:00:00.000Z");
      await page.clock.install({ time: start });
      // Freeze the clock: on a slow runner, real time flowing during goto would push past the 5-minute cooldown early.
      await page.clock.pauseAt(start + 1_000);
      await mock(page, { latest: { job: job("succeeded"), lastSuccessSyncAt: new Date(start - 60_000).toISOString(), nextIncrementalAt: new Date(start + 300_000).toISOString() } });
      await page.goto(surface.path);
      const button = page.getByTestId(surface.button);
      await expect(button).toContainText("ดึงย้อนหลัง");
      await page.clock.fastForward(298_000);
      await expect(button).toContainText("ดึงย้อนหลัง");
      await page.clock.fastForward(2_000);
      await expect(button).toContainText("ซิงก์ Garmin");
      await expect(page.getByTestId(`${surface.button}-last`)).toHaveText("ล่าสุด 6 นาทีที่แล้ว");
    });

    test("expired key: the button points to key management", async ({ page }) => {
      await mock(page, { status: "expired", latest: { job: null, lastSuccessSyncAt: minutesAgo(5000), nextIncrementalAt: null } });
      await page.goto(surface.path);
      const button = page.getByTestId(surface.button);
      await expect(button).toBeEnabled();
      await button.click();
      await expect(page.getByTestId("garmin-sheet")).toBeVisible();
    });

    test("offline: disabled with the offline reason", async ({ page, context }) => {
      await mock(page, { latest: { job: job("succeeded"), lastSuccessSyncAt: minutesAgo(12), nextIncrementalAt: null }, post: failAutoSync });
      await page.goto(surface.path);
      const button = page.getByTestId(surface.button);
      await expect(button).toBeEnabled();
      await context.setOffline(true);
      await expect(button).toBeDisabled();
      await expect(button).toHaveAttribute("title", "ใช้ไม่ได้ขณะออฟไลน์");
    });
  });
}

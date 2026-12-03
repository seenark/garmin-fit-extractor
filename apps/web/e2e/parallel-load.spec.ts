import { expect, test, type Browser, type Page } from "@playwright/test";
import { appendFile, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { layoutShiftSources, newThrottledMobilePage, settledCls, signIn, useProductionBuild } from "./cls";

useProductionBuild();

const activityArchive = fileURLToPath(new URL("../../api/tests/fixtures/runs/garmin_mixed.zip", import.meta.url));
const BUDGET = 0.05;
const ME = "/api/v1/auth/me";
const HOME_DATA = ["/api/v2/runs?", "/api/v2/plan?", "/api/v2/lt/current", "/api/v2/garmin/connection", "/api/v2/garmin/sync/latest"];
const SETTINGS_DATA = ["/api/v2/settings/hr-zone-source", "/api/v2/settings/hr-zones"];

type Timing = { path: string; startedAt: number; finishedAt?: number };

interface ApiRecorder {
  timings: Timing[];
  start: () => void;
  table: () => string;
  me: () => Timing[];
}

/** Records when each /api request starts and finishes, in ms from the navigation start. */
function recordApi(page: Page): ApiRecorder {
  const timings: Timing[] = [];
  const origin = { at: 0 };
  const byRequest = new Map<unknown, Timing>();
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith("/api/")) return;
    const timing = { path: url.pathname + url.search, startedAt: Date.now() - origin.at };
    byRequest.set(request, timing);
    timings.push(timing);
  });
  page.on("requestfinished", (request) => {
    const timing = byRequest.get(request);
    if (timing) timing.finishedAt = Date.now() - origin.at;
  });
  return {
    timings,
    start: () => { origin.at = Date.now(); },
    table: () => timings.map((t) => `${String(t.startedAt).padStart(6)} → ${String(t.finishedAt ?? "?").padStart(6)}  ${t.path}`).join("\n"),
    me: () => timings.filter((t) => t.path === ME),
  };
}

async function report(label: string, table: string) {
  await appendFile(process.env.PARALLEL_LOAD_LOG ?? "/tmp/parallel-load.log", `## ${label}\n${table}\n\n`);
}

async function signedInState(browser: Browser, user: string, query = "") {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  await signIn(page, `${user}${query}`);
  await page.waitForLoadState("load");
  const state = await context.storageState();
  await context.close();
  return state;
}

function expectStartedBeforeMeFinished(rec: ApiRecorder, patterns: string[]) {
  const [me] = rec.me();
  expect(me?.finishedAt, "auth/me finished").toBeDefined();
  for (const pattern of patterns) {
    const hits = rec.timings.filter((t) => t.path.includes(pattern));
    expect(hits, `${pattern} requested exactly once\n${rec.table()}`).toHaveLength(1);
    expect(hits[0].startedAt, `${pattern} must start before auth/me completes\n${rec.table()}`).toBeLessThan(me.finishedAt!);
  }
}

test("signed-in home starts its data requests before the session check finishes", async ({ browser }) => {
  const state = await signedInState(browser, `pl-home-${Date.now()}`);
  const { context, page } = await newThrottledMobilePage(browser, state);
  const rec = recordApi(page);
  rec.start();
  await page.goto("/");
  await expect(page.getByTestId("dashboard")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("dash-garmin").getByRole("status")).toHaveCount(0, { timeout: 30_000 });
  await report("home signed-in", rec.table());
  expectStartedBeforeMeFinished(rec, HOME_DATA);
  expect(rec.me(), "auth/me asked once").toHaveLength(1);
  await context.close();
});

test("signed-out home asks only for the session and shows the landing page", async ({ browser }) => {
  const { context, page } = await newThrottledMobilePage(browser);
  const rec = recordApi(page);
  rec.start();
  await page.goto("/");
  await expect(page.getByTestId("landing-feature").first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await report("home signed-out", rec.table());
  expect(rec.timings.map((t) => t.path)).toEqual([ME]);
  await expect(page.getByTestId("dashboard")).toHaveCount(0);
  await context.close();
});

test("a stale signed-in hint never shows data to a signed-out visitor", async ({ browser }) => {
  const state = await signedInState(browser, `pl-stale-${Date.now()}`);
  // Keep the localStorage hint but drop the session cookie.
  const { context: staleContext, page: stalePage } = await newThrottledMobilePage(browser, { cookies: [], origins: state.origins });
  const rec = recordApi(stalePage);
  rec.start();
  await stalePage.goto("/");
  await expect(stalePage.getByTestId("landing-feature").first()).toBeVisible({ timeout: 30_000 });
  await stalePage.waitForTimeout(1500);
  await report("home stale hint, no session", rec.table());
  await expect(stalePage.getByTestId("dashboard")).toHaveCount(0);
  await expect(stalePage.getByTestId("dash-run-link")).toHaveCount(0);
  await staleContext.close();

  // The hint is dropped once the server says nobody is signed in, so the next load asks only for the session.
  const again = await newThrottledMobilePage(browser, { cookies: [], origins: state.origins });
  const second = recordApi(again.page);
  await again.page.goto("/");
  await again.page.goto("/");
  await expect(again.page.getByTestId("landing-feature").first()).toBeVisible({ timeout: 30_000 });
  second.timings.length = 0;
  await again.page.reload();
  await expect(again.page.getByTestId("landing-feature").first()).toBeVisible({ timeout: 30_000 });
  await again.page.waitForTimeout(1000);
  expect(second.timings.map((t) => t.path)).toEqual([ME]);
  await again.context.close();
});

test("a pending account still sees its status screen", async ({ browser }) => {
  const state = await signedInState(browser, `pl-pending-${Date.now()}`, "&status=Pending");
  const { context, page } = await newThrottledMobilePage(browser, state);
  await page.goto("/");
  await expect(page.getByTestId("account-status")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("dashboard")).toHaveCount(0);
  await context.close();
});

test("settings starts its data requests before the session check and does not shift", async ({ browser }) => {
  const state = await signedInState(browser, `pl-settings-${Date.now()}`);
  const { context, page } = await newThrottledMobilePage(browser, state);
  const rec = recordApi(page);
  rec.start();
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "ขอบเขต HR Zone" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("radio", { name: /ค่าจากนาฬิกา/ })).toBeEnabled({ timeout: 30_000 });
  const cls = await settledCls(page);
  await report("settings signed-in", `${rec.table()}\nCLS ${cls}`);
  expectStartedBeforeMeFinished(rec, SETTINGS_DATA);
  expect(rec.me(), "auth/me asked once").toHaveLength(1);
  expect(cls, JSON.stringify(await layoutShiftSources(page))).toBeLessThanOrEqual(BUDGET);
  await context.close();
});

// Route loaders of every match run together, so the Runs list and a run's detail already ask beside /auth/me.
test("history and run detail start their data requests before the session check finishes", async ({ browser }) => {
  const seed = await browser.newContext({ serviceWorkers: "block" });
  const seedPage = await seed.newPage();
  await signIn(seedPage, `pl-runs-${Date.now()}`);
  await seedPage.goto("/history");
  await seedPage.getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const sheet = seedPage.getByRole("dialog", { name: "เพิ่มไฟล์" });
  await sheet.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles([{ name: "activity.zip", mimeType: "application/zip", buffer: await readFile(activityArchive) }]);
  await sheet.getByTestId("add-files-submit").click();
  await expect(seedPage.getByTestId("batch-result").first()).toBeVisible();
  await seedPage.goto("/history");
  const href = await seedPage.locator("a.runs-row-link").first().getAttribute("href");
  const runId = new URL(href!, "http://x").pathname.split("/").pop()!;
  const state = await seed.storageState();
  await seed.close();

  const history = await newThrottledMobilePage(browser, state);
  const historyRec = recordApi(history.page);
  historyRec.start();
  await history.page.goto("/history?offset=0&order=desc");
  await expect(history.page.getByTestId("history-table")).toBeVisible({ timeout: 30_000 });
  await report("history signed-in", historyRec.table());
  expectStartedBeforeMeFinished(historyRec, ["/api/v2/runs?"]);
  await history.context.close();

  const detail = await newThrottledMobilePage(browser, state);
  const detailRec = recordApi(detail.page);
  detailRec.start();
  await detail.page.goto(`/extractions/${runId}`);
  await expect(detail.page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 30_000 });
  await report("run detail signed-in", detailRec.table());
  expectStartedBeforeMeFinished(detailRec, [`/api/v2/runs/${runId}`]);
  await detail.context.close();
});

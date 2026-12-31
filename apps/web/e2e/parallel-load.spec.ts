import { expect, test, type Browser, type Page } from "@playwright/test";
import { appendFile, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { layoutShiftSources, newThrottledMobilePage, settledCls, signIn, useProductionBuild } from "./cls";

useProductionBuild();

const activityArchive = fileURLToPath(new URL("../../api/tests/fixtures/runs/garmin_mixed.zip", import.meta.url));
const BUDGET = 0.05;
const ME = "/api/v1/auth/me";
const HOME_DATA = ["/api/v2/runs?", "/api/v2/plan?", "/api/v2/lt/current", "/api/v2/race-entries", "/api/v2/race-events/next", "/api/v2/garmin/connection", "/api/v2/garmin/sync/latest"];
const SETTINGS_DATA = ["/api/v2/settings/hr-zone-source", "/api/v2/settings/hr-zones"];

function recordApi(page: Page) {
  const paths: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/")) paths.push(url.pathname + url.search);
  });
  return paths;
}

async function report(label: string, table: string) {
  await appendFile(process.env.PARALLEL_LOAD_LOG ?? "/tmp/parallel-load.log", `## ${label}\n${table}\n\n`);
}

async function signedInState(browser: Browser, user: string, query = "") {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  await signIn(page, `${user}${query}`);
  // The app requests early only with this hint, which it writes after /auth/me answers; "load" can come first.
  await page.waitForFunction(() => localStorage.getItem("rg-session-hint") === "1");
  const state = await context.storageState();
  await context.close();
  return state;
}

/**
 * Opens `url` with the session check's answer held back until every data request has started.
 * A request that waits for the session never starts, so it is named as missing. No clocks are compared.
 */
async function gotoHoldingSessionCheck(page: Page, url: string, paths: string[], patterns: string[]) {
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  await page.route(`**${ME}`, async (route) => {
    await released;
    await route.continue();
  });
  try {
    // "commit", so that a page whose load waits for the session still fails below with the missing names.
    await page.goto(url, { waitUntil: "commit" });
    await expect
      .poll(() => patterns.filter((pattern) => !paths.some((path) => path.includes(pattern))), {
        message: "data requests that did not start while auth/me was held",
        timeout: 30_000,
        intervals: [50],
      })
      .toEqual([]);
  } finally {
    release();
  }
}

function expectRequestedOnce(paths: string[], patterns: string[]) {
  for (const pattern of patterns) {
    expect(paths.filter((path) => path === pattern || (pattern.endsWith("?") && path.includes(pattern))), `${pattern} requested exactly once\n${paths.join("\n")}`).toHaveLength(1);
  }
}

test("signed-in home starts its data requests before the session check finishes", async ({ browser }) => {
  const state = await signedInState(browser, `pl-home-${Date.now()}`);
  const { context, page } = await newThrottledMobilePage(browser, state);
  const paths = recordApi(page);
  await gotoHoldingSessionCheck(page, "/", paths, HOME_DATA);
  await expect(page.getByTestId("dashboard")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("dash-garmin").getByRole("status")).toHaveCount(0, { timeout: 30_000 });
  await report("home signed-in", paths.join("\n"));
  expectRequestedOnce(paths, HOME_DATA);
  expect(paths.filter((path) => path === ME), "auth/me asked once").toHaveLength(1);
  await context.close();
});

test("signed-out home asks only for the session and shows the landing page", async ({ browser }) => {
  const { context, page } = await newThrottledMobilePage(browser);
  const paths = recordApi(page);
  await page.goto("/");
  await expect(page.getByTestId("landing-feature").first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await report("home signed-out", paths.join("\n"));
  expect(paths).toEqual([ME]);
  await expect(page.getByTestId("dashboard")).toHaveCount(0);
  await context.close();
});

test("a stale signed-in hint never shows data to a signed-out visitor", async ({ browser }) => {
  const state = await signedInState(browser, `pl-stale-${Date.now()}`);
  // Keep the localStorage hint but drop the session cookie.
  const { context: staleContext, page: stalePage } = await newThrottledMobilePage(browser, { cookies: [], origins: state.origins });
  const paths = recordApi(stalePage);
  await stalePage.goto("/");
  await expect(stalePage.getByTestId("landing-feature").first()).toBeVisible({ timeout: 30_000 });
  await stalePage.waitForTimeout(1500);
  await report("home stale hint, no session", paths.join("\n"));
  await expect(stalePage.getByTestId("dashboard")).toHaveCount(0);
  await expect(stalePage.getByTestId("dash-run-link")).toHaveCount(0);
  await staleContext.close();

  // The hint is dropped once the server says nobody is signed in, so the next load asks only for the session.
  const again = await newThrottledMobilePage(browser, { cookies: [], origins: state.origins });
  const second = recordApi(again.page);
  await again.page.goto("/");
  await again.page.goto("/");
  await expect(again.page.getByTestId("landing-feature").first()).toBeVisible({ timeout: 30_000 });
  second.length = 0;
  await again.page.reload();
  await expect(again.page.getByTestId("landing-feature").first()).toBeVisible({ timeout: 30_000 });
  await again.page.waitForTimeout(1000);
  expect(second).toEqual([ME]);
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
  const paths = recordApi(page);
  await gotoHoldingSessionCheck(page, "/settings", paths, SETTINGS_DATA);
  await expect(page.getByRole("heading", { name: "ขอบเขต HR Zone" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("radio", { name: /ค่าจากนาฬิกา/ })).toBeEnabled({ timeout: 30_000 });
  const cls = await settledCls(page);
  await report("settings signed-in", `${paths.join("\n")}\nCLS ${cls}`);
  expectRequestedOnce(paths, SETTINGS_DATA);
  expect(paths.filter((path) => path === ME), "auth/me asked once").toHaveLength(1);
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
  const historyPaths = recordApi(history.page);
  await gotoHoldingSessionCheck(history.page, "/history?offset=0&order=desc", historyPaths, ["/api/v2/runs?"]);
  await expect(history.page.getByTestId("history-table")).toBeVisible({ timeout: 30_000 });
  await report("history signed-in", historyPaths.join("\n"));
  expectRequestedOnce(historyPaths, ["/api/v2/runs?"]);
  await history.context.close();

  const detail = await newThrottledMobilePage(browser, state);
  const detailPaths = recordApi(detail.page);
  await gotoHoldingSessionCheck(detail.page, `/extractions/${runId}`, detailPaths, [`/api/v2/runs/${runId}`]);
  await expect(detail.page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 30_000 });
  await report("run detail signed-in", detailPaths.join("\n"));
  expectRequestedOnce(detailPaths, [`/api/v2/runs/${runId}`]);
  await detail.context.close();
});

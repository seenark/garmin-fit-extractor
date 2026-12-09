import { expect, test, type Page } from "@playwright/test";

const TOTAL = 120;
const metrics = {
  distanceMeters: 8000, timerTimeSeconds: 2400, elapsedTimeSeconds: 2410, movingTimeSeconds: null, averageSpeedMps: 10 / 3,
  averagePaceSecondsPerKm: 300, averageHeartRateBpm: 150, averagePowerWatts: null, averageCadenceStepsPerMinute: 170,
};
const THAI_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
// Newest first: one run a day, going back from 8 Dec 2026, so the 120 runs span four months.
const newest = Array.from({ length: TOTAL }, (_, index) => ({
  id: `20000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
  startTime: new Date(Date.UTC(2026, 11, 8 - index, 5, 0)).toISOString(),
  endTime: new Date(Date.UTC(2026, 11, 8 - index, 5, 40)).toISOString(),
  summary: metrics,
  processing: { status: "ready", stale: false, updateFailed: false, errorCode: null },
  sourceUnavailable: false, revisionId: `revision-${index + 1}`, possibleDuplicate: false,
}));
const monthOf = (startTime: string) => { const date = new Date(startTime); return `${THAI_MONTHS[date.getMonth()]} ${date.getFullYear() + 543}`; };

test.use({ viewport: { width: 390, height: 844 } });

async function mockRuns(page: Page) {
  const requests: Array<{ offset: number; order: string }> = [];
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: {
    user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false,
  } }));
  await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  await page.route("**/api/v2/garmin/connection", route => route.fulfill({ json: { status: "connected", keyExpiresOn: "2099-01-01", daysLeft: 400 } }));
  await page.route("**/api/v2/runs?*", route => {
    const url = new URL(route.request().url());
    const offset = Number(url.searchParams.get("offset"));
    const order = url.searchParams.get("order") ?? "desc";
    requests.push({ offset, order });
    const all = order === "asc" ? [...newest].reverse() : newest;
    return route.fulfill({ json: { items: all.slice(offset, offset + 50), total: TOTAL, limit: 50, offset } });
  });
  await page.route(/\/api\/v2\/runs\/20000000-[0-9a-f-]+$/, route => {
    const id = route.request().url().split("/").pop();
    return route.fulfill({ json: { ...newest.find(run => run.id === id), view: null, analysis: null, localDate: null, matchedWorkout: null, routeShape: null } });
  });
  return requests;
}

const links = (page: Page) => page.getByTestId("history-table").getByRole("link");
async function loadMore(page: Page, count: number) {
  await page.getByTestId("runs-more").scrollIntoViewIfNeeded();
  await expect(links(page)).toHaveCount(count);
}

test("scrolling to the end appends the next page of 50 until every run is loaded", async ({ page }) => {
  const requests = await mockRuns(page);
  await page.goto("/history");
  await expect(links(page)).toHaveCount(50);
  await expect(page.getByTestId("runs-more")).not.toContainText("ครบทุกกิจกรรมแล้ว");
  await loadMore(page, 100);
  await loadMore(page, 120);
  await expect(page.getByTestId("runs-more")).toContainText("ครบทุกกิจกรรมแล้ว");
  expect(requests.filter(request => request.offset !== 0 || request.order !== "desc")).toEqual([{ offset: 50, order: "desc" }, { offset: 100, order: "desc" }]);
  await expect(page).toHaveURL(/\/history(\?order=desc)?$/);
});

test("every run sits under the Thai month and Buddhist year it started in", async ({ page }) => {
  await mockRuns(page);
  await page.goto("/history");
  await loadMore(page, 100);
  await loadMore(page, 120);
  const sections = page.getByTestId("runs-month");
  const count = await sections.count();
  expect(count).toBeGreaterThanOrEqual(4);
  const seen: string[] = [];
  for (let index = 0; index < count; index++) {
    const section = sections.nth(index);
    const label = (await section.getByRole("heading").textContent())!.trim();
    seen.push(label);
    const hrefs = await section.getByRole("link").evaluateAll(anchors => anchors.map(anchor => anchor.getAttribute("href")!));
    for (const href of hrefs) {
      const run = newest.find(candidate => href.includes(candidate.id))!;
      expect(monthOf(run.startTime)).toBe(label);
    }
  }
  expect(new Set(seen).size).toBe(seen.length);
  expect(seen[0]).toBe(monthOf(newest[0]!.startTime));
  expect(seen[0]).toMatch(/2569$/);
});

test("the month heading sticks under the nav bar while its runs scroll", async ({ page }) => {
  await mockRuns(page);
  await page.goto("/history");
  await expect(links(page)).toHaveCount(50);
  await page.evaluate(() => window.scrollTo({ top: 700, behavior: "instant" }));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(700);
  const navBottom = (await page.locator("header.nav-bar").boundingBox())!.y + (await page.locator("header.nav-bar").boundingBox())!.height;
  const tops = await page.locator(".runs-month-head").evaluateAll(heads => heads.map(head => head.getBoundingClientRect().top));
  expect(tops.some(top => Math.abs(top - navBottom) <= 1)).toBe(true);
});

test("the sort sheet switches the order and the URL keeps only order", async ({ page }) => {
  const requests = await mockRuns(page);
  await page.goto("/history?offset=50");
  await expect(links(page).first()).toHaveAttribute("href", new RegExp(`${newest[0]!.id}`));
  await page.getByTestId("runs-sort").click();
  const sheet = page.getByRole("dialog", { name: "เรียงลำดับ" });
  await expect(sheet.getByRole("radio", { name: "ใหม่สุดก่อน" })).toHaveAttribute("aria-checked", "true");
  await sheet.getByRole("radio", { name: "เก่าสุดก่อน" }).click();
  await expect(page).toHaveURL(/\/history\?order=asc$/);
  await expect(links(page).first()).toHaveAttribute("href", new RegExp(`${newest.at(-1)!.id}`));
  expect(requests.at(-1)).toEqual({ offset: 0, order: "asc" });
  await page.getByTestId("runs-sort").click();
  await expect(page.getByRole("radio", { name: "เก่าสุดก่อน" })).toHaveAttribute("aria-checked", "true");
});

test("back from a run returns to the same deep list and scroll position without reloading it", async ({ page }) => {
  const requests = await mockRuns(page);
  await page.goto("/history");
  await loadMore(page, 100);
  const row = links(page).nth(85);
  await row.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(3000);
  const href = (await row.getAttribute("href"))!;
  await row.click();
  await expect(page).toHaveURL(new RegExp(`${href.split("?")[0]}`));
  await page.getByRole("link", { name: "กลับไปประวัติ", exact: true }).click();
  await expect(page).toHaveURL(/\/history\?order=desc$/);
  await expect(links(page)).toHaveCount(100);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before - 4);
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - before)).toBeLessThanOrEqual(4);
  expect(requests.filter(request => request.offset === 50)).toHaveLength(1);
});

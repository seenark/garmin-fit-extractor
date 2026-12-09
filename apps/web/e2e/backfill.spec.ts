import { expect, test, type Page } from "@playwright/test";

const pad = (n: number) => String(n).padStart(2, "0");
const local = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plus = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
const counts = (imported: number, duplicate: number, unsupported: number, failed: number) => ({ imported, duplicate, unsupported, failed });

test.use({ viewport: { width: 390, height: 844 } });

/** Stateful stand-in for the sync API; the contract itself is covered by apps/api/tests/garmin_sync_http.rs. */
async function mockApp(page: Page, opts: { latestJob?: Record<string, unknown>; finishAs?: Record<string, unknown> } = {}) {
  const posts: Array<Record<string, unknown>> = [];
  let job: Record<string, unknown> | null = opts.latestJob ?? null;
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: { user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/garmin/connection", route => route.fulfill({ json: { status: "connected", keyExpiresOn: "2099-01-01", daysLeft: 400 } }));
  const yesterdayNoon = plus(-1); yesterdayNoon.setHours(12, 0, 0, 0);
  await page.route("**/api/v2/runs?*", route => route.fulfill({ json: { items: [{ id: "r1", startTime: yesterdayNoon.toISOString(), endTime: null, summary: {}, processing: {}, sourceUnavailable: false, revisionId: null }], total: 1, limit: 100, offset: 0 } }));
  await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: { lastSuccessSyncAt: null, job, nextIncrementalAt: null } }));
  await page.route("**/api/v2/garmin/sync", route => {
    const body = route.request().postDataJSON();
    if (body.kind === "incremental") return route.fulfill({ status: 202, json: job ?? { id: "x", kind: "incremental", state: "succeeded", from: "2026-01-01", to: "2026-01-02", found: 0, counts: counts(0, 0, 0, 0), error: null, failures: [], skipped: [] } });
    posts.push(body);
    job = { id: "job-1", kind: "backfill", state: "running", from: body.from, to: body.to, found: 0, counts: counts(0, 0, 0, 0), error: null, failures: [], skipped: [] };
    const started = job;
    if (opts.finishAs) job = { ...opts.finishAs, from: body.from, to: body.to };
    return route.fulfill({ status: 202, json: started });
  });
  await page.goto("/history");
  return posts;
}

async function openSheet(page: Page) {
  await page.getByRole("button", { name: "เพิ่ม", exact: true }).click();
  await page.getByRole("dialog", { name: "เพิ่ม", exact: true }).getByRole("button", { name: "ดึงย้อนหลังจาก Garmin" }).click();
  const sheet = page.getByTestId("backfill-sheet");
  await expect(sheet).toBeVisible();
  return sheet;
}

test("tapping a day starts a one-day backfill at once; days with runs have a dot; the strip ends today", async ({ page }) => {
  const posts = await mockApp(page);
  const sheet = await openSheet(page);
  const today = local(plus(0)), yesterday = local(plus(-1)), tomorrow = local(plus(1));
  const strip = sheet.getByTestId("backfill-strip");
  await expect(strip.getByTestId(`backfill-day-${today}`)).toBeInViewport();
  await expect(strip.getByTestId(`backfill-day-${tomorrow}`)).toHaveCount(0);
  await expect(strip.getByTestId(`backfill-day-${yesterday}`)).toHaveAccessibleName(/มีกิจกรรมวิ่งแล้ว/);
  await expect(strip.getByTestId(`backfill-day-${today}`)).not.toHaveAccessibleName(/มีกิจกรรมวิ่งแล้ว/);
  const box = await strip.getByTestId(`backfill-day-${yesterday}`).boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);

  const target = local(plus(-3));
  await strip.getByTestId(`backfill-day-${target}`).click();
  await expect.poll(() => posts).toEqual([{ kind: "backfill", from: target, to: target }]);
  await expect(sheet.getByTestId("backfill-progress")).toBeVisible();
  await expect(strip.getByTestId(`backfill-day-${target}`)).toHaveAttribute("aria-pressed", "true");
  await expect(strip.getByTestId(`backfill-day-${yesterday}`)).toBeDisabled();
});

test("the sheet keeps one height in both modes and dates use Buddhist years", async ({ page }) => {
  await mockApp(page);
  const sheet = await openSheet(page);
  const dialog = page.getByRole("dialog", { name: "ดึงย้อนหลัง" });
  const dayHeight = (await dialog.boundingBox())!.height;
  await sheet.getByRole("radio", { name: "ช่วงวันที่" }).click();
  await expect(sheet.getByTestId("backfill-calendar")).toBeVisible();
  expect((await dialog.boundingBox())!.height).toBeCloseTo(dayHeight, 0);
  const buddhistYear = new Date().getFullYear() + 543;
  await expect(sheet.getByTestId("backfill-calendar").locator("strong").first()).toContainText(String(buddhistYear));
  await sheet.getByRole("button", { name: /^\d+ วัน$/ }).first().click();
  await expect(sheet.getByTestId("backfill-range")).toContainText(String(buddhistYear));
  await expect(sheet.getByTestId("backfill-range")).not.toContainText(String(buddhistYear - 543));
});

test("range mode: preset, then two taps in either order, future days disabled", async ({ page }) => {
  const posts = await mockApp(page);
  const sheet = await openSheet(page);
  await sheet.getByRole("radio", { name: "ช่วงวันที่" }).click();
  const submit = sheet.getByTestId("backfill-range-submit");
  await expect(submit).toBeDisabled();

  await sheet.getByRole("button", { name: "7 วัน" }).click();
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect.poll(() => posts).toEqual([{ kind: "backfill", from: local(plus(-6)), to: local(plus(0)) }]);
});

test("range mode: second tap before the first swaps; tomorrow and next month are unavailable", async ({ page }) => {
  const posts = await mockApp(page);
  const sheet = await openSheet(page);
  await sheet.getByRole("radio", { name: "ช่วงวันที่" }).click();
  const tomorrow = plus(1);
  if (tomorrow.getMonth() === new Date().getMonth()) await expect(sheet.getByTestId(`backfill-cal-${local(tomorrow)}`)).toBeDisabled();
  await expect(sheet.getByRole("button", { name: "เดือนถัดไป" })).toBeDisabled();

  await sheet.getByRole("button", { name: "เดือนก่อนหน้า" }).click();
  const prev = new Date(); prev.setDate(1); prev.setMonth(prev.getMonth() - 1);
  const day = (n: number) => local(new Date(prev.getFullYear(), prev.getMonth(), n));
  await sheet.getByTestId(`backfill-cal-${day(10)}`).click();
  await sheet.getByTestId(`backfill-cal-${day(5)}`).click();
  await expect(sheet.getByTestId("backfill-range")).toContainText("6 วัน");
  await sheet.getByTestId("backfill-range-submit").click();
  await expect.poll(() => posts).toEqual([{ kind: "backfill", from: day(5), to: day(10) }]);
});

test("a running job shows progress; the finished one lists failures with Thai reasons", async ({ page }) => {
  const running = { id: "j", kind: "backfill", state: "running", from: "2026-11-01", to: "2026-11-01", found: 4, counts: counts(1, 1, 1, 0), error: null, failures: [], skipped: [] };
  await mockApp(page, { latestJob: running });
  const sheet = await openSheet(page);
  await expect(sheet.getByTestId("backfill-progress")).toContainText("พบ4");
  await expect(sheet.getByTestId(`backfill-day-${local(plus(0))}`)).toBeDisabled();
  await expect(sheet.getByTestId("backfill-failures")).toHaveCount(0);
});

test("a finished job lists failed items with Thai reasons", async ({ page }) => {
  const done = { id: "j", kind: "backfill", state: "partial", found: 4, counts: counts(1, 1, 1, 1), error: null, failures: [{ garminActivityId: 777, reason: "DOWNLOAD_EMPTY" }], skipped: [] };
  await mockApp(page, { finishAs: done });
  const sheet = await openSheet(page);
  await sheet.getByTestId(`backfill-day-${local(plus(-2))}`).click();
  await expect(sheet.getByTestId("backfill-failures")).toContainText("กิจกรรม 777 · Garmin ส่งไฟล์ว่างกลับมา");
  await expect(sheet.getByTestId("backfill-failures")).not.toContainText("DOWNLOAD_EMPTY");
});

test("offline disables every action with the reason", async ({ page, context }) => {
  await mockApp(page);
  const sheet = await openSheet(page);
  await expect(sheet.getByTestId(`backfill-day-${local(plus(0))}`)).toBeEnabled();
  await context.setOffline(true);
  await expect(sheet.getByTestId(`backfill-day-${local(plus(0))}`)).toBeDisabled();
  await expect(sheet.getByTestId("backfill-status")).toContainText("ใช้ไม่ได้ขณะออฟไลน์");
  await sheet.getByRole("radio", { name: "ช่วงวันที่" }).click();
  await expect(sheet.getByRole("button", { name: "30 วัน" })).toBeDisabled();
  await expect(sheet.getByTestId("backfill-range-submit")).toHaveAttribute("title", "ใช้ไม่ได้ขณะออฟไลน์");
});

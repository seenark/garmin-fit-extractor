import { expect, test, type Page } from "@playwright/test";

const counts = (imported: number, duplicate: number, unsupported: number, failed: number) => ({ imported, duplicate, unsupported, failed });
const job = (over: Record<string, unknown>) => ({
  id: "job-1", kind: "incremental", state: "running", from: "2026-11-01", to: "2026-11-30", found: 0,
  counts: counts(0, 0, 0, 0), error: null, failures: [], skipped: [], ...over,
});

async function mockShell(page: Page) {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: {
    user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false,
  } }));
  await page.route("**/api/v2/runs?*", route => route.fulfill({ json: { items: [], total: 0, limit: 50, offset: 0 } }));
  await page.route("**/api/v2/garmin/connection", route => route.fulfill({ json: { status: "connected", keyExpiresOn: "2099-01-01", daysLeft: 400 } }));
}

// Stateful stand-in for the sync API; its contract is covered by apps/api/tests/garmin_sync_http.rs.
// Like the server, it answers a web incremental sync within 5 minutes of the last one with the latest job (not recorded as a POST).
function mockSync(page: Page, initial: { job: Record<string, unknown> | null; lastSuccessSyncAt: string | null }) {
  const state = { ...initial };
  const posts: Array<Record<string, unknown>> = [];
  let startedAt = initial.job ? Date.now() : 0;
  // Time-based, not poll-counted: the header, the sheet and Home each poll, so a counter finishes the job too fast to observe "running".
  void page.route("**/api/v2/garmin/sync/latest", route => {
    if (state.job?.state === "running" && Date.now() - startedAt >= 1200) {
      state.job = { ...state.job, state: "succeeded", found: 3, counts: counts(2, 0, 1, 0) };
      state.lastSuccessSyncAt = new Date().toISOString();
    }
    return route.fulfill({ json: { ...state, nextIncrementalAt: null } });
  });
  void page.route("**/api/v2/garmin/sync", route => {
    const body = route.request().postDataJSON();
    if (body.kind === "incremental" && !body.from && state.job && Date.now() - startedAt < 300_000) return route.fulfill({ status: 202, json: state.job });
    posts.push(body);
    startedAt = Date.now();
    state.job = job({ kind: body.kind });
    return route.fulfill({ status: 202, json: state.job });
  });
  return posts;
}

test("opening Runs continues from the last sync by itself; the header shows progress and the last-synced time", async ({ page }) => {
  await mockShell(page);
  const posts = mockSync(page, { job: null, lastSuccessSyncAt: new Date(Date.now() - 3 * 3600_000).toISOString() });
  await page.goto("/history");
  const sync = page.getByTestId("runs-sync");
  await expect(sync).toContainText("กำลังซิงก์");
  await expect(sync).toBeDisabled();
  expect(posts).toEqual([{ kind: "incremental" }]);
  await expect(page.getByTestId("runs-sync-last")).toHaveText("ล่าสุด เมื่อสักครู่");
  await expect(sync).toBeEnabled();
});

test("a never-synced connected user syncs incrementally without a range or the sheet, then sees Import Result counts and backfill", async ({ page }) => {
  await mockShell(page);
  const posts = mockSync(page, { job: null, lastSuccessSyncAt: null });
  await page.goto("/history");
  await page.getByTestId("runs-sync").click();
  await expect(page.getByTestId("garmin-sheet")).toHaveCount(0);
  expect(posts).toEqual([{ kind: "incremental" }]);
  await expect(page.getByTestId("runs-sync-last")).toHaveText("ล่าสุด เมื่อสักครู่");
  await page.getByRole("button", { name: "เพิ่ม", exact: true }).click();
  await page.getByRole("menuitem", { name: "ดึงย้อนหลังจาก Garmin" }).click();
  const panel = page.getByTestId("garmin-sheet").getByTestId("garmin-sync");
  await expect(panel.getByText("เลือกช่วงวันที่ที่ต้องการดึงครั้งแรก")).toHaveCount(0);
  await expect(panel.getByTestId("garmin-sync-status")).toContainText("ดึงเสร็จแล้ว");
  await expect(panel.getByTestId("garmin-sync-status")).toContainText("นำเข้า 2 · ซ้ำ 0 · ไม่รองรับ 1 · ไม่สำเร็จ 0");

  await panel.getByText("ดึงย้อนหลังเป็นช่วงวันที่").click();
  await panel.getByLabel("ตั้งแต่วันที่").fill("2026-01-01");
  await panel.getByLabel("ถึงวันที่").fill("2026-03-11");
  await panel.getByRole("button", { name: "ดึงย้อนหลัง" }).click();
  await expect.poll(() => posts.length).toBe(2);
  expect(posts[1]).toEqual({ kind: "backfill", from: "2026-01-01", to: "2026-03-11" });
});

test("sync controls are disabled with a reason while offline", async ({ page, context }) => {
  await mockShell(page);
  mockSync(page, { job: null, lastSuccessSyncAt: "2026-11-30T10:00:00.000Z" });
  await page.goto("/history");
  const sync = page.getByTestId("runs-sync");
  await expect(sync).toBeEnabled();
  await page.getByRole("button", { name: "เพิ่ม", exact: true }).click();
  await page.getByRole("menuitem", { name: "ดึงย้อนหลังจาก Garmin" }).click();
  const panel = page.getByTestId("garmin-sheet").getByTestId("garmin-sync");
  await panel.getByText("ดึงย้อนหลังเป็นช่วงวันที่").click();
  await context.setOffline(true);
  await expect(sync).toBeDisabled();
  await expect(sync).toHaveAttribute("title", "ใช้ไม่ได้ขณะออฟไลน์");
  await expect(panel.getByRole("button", { name: "ดึงจาก Garmin" })).toBeDisabled();
  await expect(panel.getByRole("button", { name: "ดึงย้อนหลัง" })).toBeDisabled();
});

test("a partial sync lists each failed activity with a Thai reason and says pressing the button retries", async ({ page }) => {
  await mockShell(page);
  mockSync(page, { lastSuccessSyncAt: "2026-11-29T10:00:00.000Z", job: job({
    id: "job-9", state: "partial", from: "2026-11-29", to: "2026-11-30", found: 3, counts: counts(0, 1, 0, 2),
    failures: [
      { garminActivityId: 1111, reason: "DOWNLOAD_HTTP_403" },
      { garminActivityId: 2222, reason: "SOMETHING_NEW" },
    ],
    skipped: [{ garminActivityId: 3333, reason: "NOT_RUNNING_TYPE:cycling" }],
  }) });
  await page.goto("/history");
  await page.getByRole("button", { name: "เพิ่ม", exact: true }).click();
  await page.getByRole("menuitem", { name: "ดึงย้อนหลังจาก Garmin" }).click();
  const failures = page.getByTestId("garmin-sync-failures");
  await expect(failures).toContainText("กิจกรรม 1111");
  await expect(failures).toContainText("Garmin ปฏิเสธการดาวน์โหลดไฟล์ (HTTP 403)");
  await expect(failures).toContainText("กิจกรรม 2222 · ระบบทำรายการนี้ไม่สำเร็จ");
  await expect(failures).not.toContainText("SOMETHING_NEW");
  await expect(failures).not.toContainText("DOWNLOAD_HTTP_403");
  await expect(page.getByTestId("garmin-sync-skipped")).toContainText("กิจกรรม 3333 · ไม่ใช่กิจกรรมวิ่ง (ประเภทใน Garmin: cycling)");
  await expect(failures).toContainText("กดปุ่มดึงจาก Garmin อีกครั้งเพื่อลองใหม่");
});

test("opening Runs starts one incremental sync by itself and shows no error when the server just returns the latest job", async ({ page }) => {
  await mockShell(page);
  const posts = mockSync(page, { job: null, lastSuccessSyncAt: new Date(Date.now() - 3600_000).toISOString() });
  await page.goto("/history");
  await expect.poll(() => posts.length).toBe(1);
  expect(posts).toEqual([{ kind: "incremental" }]);
  await expect(page.getByTestId("runs-sync-last")).toHaveText("ล่าสุด เมื่อสักครู่");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("opening Runs while offline does not start a sync", async ({ page }) => {
  await mockShell(page);
  const posts = mockSync(page, { job: null, lastSuccessSyncAt: new Date(Date.now() - 3600_000).toISOString() });
  await page.addInitScript(() => Object.defineProperty(navigator, "onLine", { get: () => false }));
  await page.goto("/history");
  await expect(page.getByTestId("runs-sync")).toBeVisible();
  await expect(page.getByTestId("runs-sync-last")).toBeVisible();
  expect(posts).toEqual([]);
});

import { expect, test } from "@playwright/test";

// Stateful stand-in for the sync API; its contract is covered by apps/api/tests/garmin_sync_http.rs.
test("first sync asks for a range, shows progress and Import Result counts, then continues without one", async ({ page }) => {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: {
    user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false,
  } }));
  await page.route("**/api/v2/garmin/connection", route => route.fulfill({ json: { status: "connected", keyExpiresOn: "2099-01-01", daysLeft: 400 } }));
  let job: Record<string, unknown> | null = null;
  let lastSuccessSyncAt: string | null = null;
  const posts: Array<Record<string, unknown>> = [];
  let polls = 0;
  await page.route("**/api/v2/garmin/sync/latest", route => {
    if (job?.state === "running" && ++polls >= 2) {
      job = { ...job, state: "succeeded", found: 3, counts: { imported: 2, duplicate: 0, unsupported: 1, failed: 0 } };
      lastSuccessSyncAt = "2026-11-30T10:00:00.000Z";
    }
    return route.fulfill({ json: { job, lastSuccessSyncAt } });
  });
  await page.route("**/api/v2/garmin/sync", route => {
    posts.push(route.request().postDataJSON());
    polls = 0;
    job = { id: "job-1", kind: "incremental", state: "running", from: "2026-11-01", to: "2026-11-30", found: 0, counts: { imported: 0, duplicate: 0, unsupported: 0, failed: 0 }, error: null };
    return route.fulfill({ status: 202, json: job });
  });

  await page.goto("/upload");
  const panel = page.getByTestId("garmin-sync");
  await expect(panel.getByText("เลือกช่วงวันที่ที่ต้องการดึงครั้งแรก")).toBeVisible();
  await panel.getByLabel("ตั้งแต่วันที่").fill("2026-11-01");
  await panel.getByLabel("ถึงวันที่").fill("2026-11-30");
  await panel.getByRole("button", { name: "ดึงจาก Garmin" }).click();
  await expect(page.getByTestId("garmin-sync-status")).toContainText("กำลังดึงจาก Garmin");
  expect(posts[0]).toEqual({ kind: "incremental", from: "2026-11-01", to: "2026-11-30" });

  await expect(page.getByTestId("garmin-sync-status")).toContainText("ดึงเสร็จแล้ว");
  await expect(page.getByTestId("garmin-sync-status")).toContainText("นำเข้า 2 · ซ้ำ 0 · ไม่รองรับ 1 · ไม่สำเร็จ 0");

  // After a success the button needs no range, and a backfill range stays available.
  await expect(panel.getByLabel("ตั้งแต่วันที่")).toBeHidden();
  await panel.getByRole("button", { name: "ดึงจาก Garmin" }).click();
  await expect.poll(() => posts.length).toBe(2);
  expect(posts[1]).toEqual({ kind: "incremental" });
  await expect(page.getByTestId("garmin-sync-status")).toContainText("ดึงเสร็จแล้ว");

  await panel.getByText("ดึงย้อนหลังเป็นช่วงวันที่").click();
  await panel.getByLabel("ตั้งแต่วันที่").fill("2026-01-01");
  await panel.getByLabel("ถึงวันที่").fill("2026-03-11");
  await panel.getByRole("button", { name: "ดึงย้อนหลัง" }).click();
  await expect.poll(() => posts.length).toBe(3);
  expect(posts[2]).toEqual({ kind: "backfill", from: "2026-01-01", to: "2026-03-11" });
});

test("start and backfill are disabled with a reason while offline", async ({ page, context }) => {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: {
    user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false,
  } }));
  await page.route("**/api/v2/garmin/connection", route => route.fulfill({ json: { status: "connected", keyExpiresOn: "2099-01-01", daysLeft: 400 } }));
  await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: { job: null, lastSuccessSyncAt: "2026-11-30T10:00:00.000Z" } }));
  await page.goto("/upload");
  const panel = page.getByTestId("garmin-sync");
  const start = panel.getByRole("button", { name: "ดึงจาก Garmin" });
  await expect(start).toBeEnabled();
  await context.setOffline(true);
  await expect(start).toBeDisabled();
  await expect(start).toHaveAttribute("title", "ใช้ไม่ได้ขณะออฟไลน์");
  await panel.getByText("ดึงย้อนหลังเป็นช่วงวันที่").click();
  await expect(panel.getByRole("button", { name: "ดึงย้อนหลัง" })).toBeDisabled();
});

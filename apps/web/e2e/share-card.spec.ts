import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { RunDetail } from "../src/lib/runs-types";

const activityArchive = fileURLToPath(new URL("../../api/tests/fixtures/runs/garmin_mixed.zip", import.meta.url));
const phone = { width: 390, height: 844 };
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

async function previewSize(page: Page) {
  const preview = page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" });
  await expect(preview).toBeVisible();
  return preview.evaluate((image: HTMLImageElement) => ({ width: image.naturalWidth, height: image.naturalHeight }));
}

test.describe("share page on a phone", () => {
  test.use({ viewport: phone });

  test("detail ⋯ menu opens the share page and downloads a 1080×1920 PNG", async ({ page, context }) => {
    await page.goto("/api/v1/auth/test-login?user=alice");
    await expect(page.getByRole("heading", { level: 1, name: "Runner’s Garage" })).toBeVisible();
    const imported = await context.request.post("/api/v2/runs/imports", {
      multipart: { files: { name: "activity.zip", mimeType: "application/zip", buffer: await readFile(activityArchive) } },
    });
    expect(imported.ok()).toBe(true);
    const activityId: string = (await imported.json()).items.find((item: { status: string }) => item.status === "imported").activityId;
    await expect.poll(async () => {
      const detail = await (await context.request.get(`/api/v2/runs/${activityId}`)).json();
      return detail.processing.status === "ready" && detail.view !== null;
    }, { timeout: 45_000 }).toBe(true);

    await page.goto(`/extractions/${activityId}`);
    await expect(page.getByTestId("run-share-card")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "ดาวน์โหลด PNG" })).toHaveCount(0);
    await page.getByRole("button", { name: "เมนูเพิ่มเติม" }).click();
    await expect(page.getByRole("menuitem", { name: "แชร์โซเชียล" })).toHaveCount(0);
    await page.getByRole("button", { name: "แชร์โซเชียล" }).click();

    await expect(page).toHaveURL(new RegExp(`/extractions/${activityId}/share`));
    expect(await previewSize(page)).toEqual({ width: 1080, height: 1920 });
    await expect(page.getByRole("radio", { name: "Glass" })).toBeChecked();
    await expect(page.getByRole("radio", { name: /Garage Blue/ })).toBeChecked();

    const before = await page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" }).getAttribute("src");
    await page.getByRole("button", { name: "ปรับแต่ง", exact: true }).click();
    await page.getByRole("dialog", { name: "ปรับแต่ง" }).getByRole("checkbox", { name: /Runner/ }).uncheck();
    await expect(page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" })).not.toHaveAttribute("src", before!);
    await page.getByRole("dialog", { name: "ปรับแต่ง" }).getByRole("button", { name: "เสร็จ" }).click();

    const downloadButton = page.getByRole("button", { name: "ดาวน์โหลด PNG", exact: true });
    await expect(downloadButton).toBeEnabled();
    const download = page.waitForEvent("download");
    await downloadButton.click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("run-card.png");
    const bytes = await readFile((await file.path())!);
    expect(Array.from(bytes.subarray(0, 8))).toEqual(PNG_SIGNATURE);
    expect(bytes.readUInt32BE(16)).toBe(1080);
    expect(bytes.readUInt32BE(20)).toBe(1920);
  });

  test("a newer revision does not change the card until the user asks", async ({ page }) => {
    const id = "55555555-5555-4555-8555-555555555555";
    const summary = { distanceMeters: 5000, timerTimeSeconds: 1500, elapsedTimeSeconds: 1560, movingTimeSeconds: null, averageSpeedMps: 3.3, averagePaceSecondsPerKm: 300, averageHeartRateBpm: 148, averagePowerWatts: null, averageCadenceStepsPerMinute: null };
    const run = (revisionId: string, distanceMeters: number): RunDetail => ({
      id, startTime: "2026-12-01T23:30:00Z", endTime: null, summary: { ...summary, distanceMeters }, sourceUnavailable: false, revisionId,
      processing: { status: "processing", stale: false, updateFailed: false, errorCode: null },
      localDate: "2026-12-02", matchedWorkout: null, routeShape: null,
      view: { laps: [], timerEvents: [], series: { gapSeconds: 5, originalCount: 0, lines: [] }, deviceReportedThresholds: [], warnings: [] },
    });
    let current = run("revision-one", 5000);
    await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
    await page.route("**/api/v2/runs/" + id, (route) => route.fulfill({ json: current }));
    await page.goto(`/extractions/${id}/share`);

    const preview = page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" });
    await expect(preview).toBeVisible();
    const pinnedSrc = await preview.getAttribute("src");
    expect(await previewSize(page)).toEqual({ width: 1080, height: 1920 });

    current = run("revision-two", 9000);
    await expect(page.getByText("มี revision ใหม่")).toBeVisible({ timeout: 15_000 });
    await expect(preview).toHaveAttribute("src", pinnedSrc!);
    await page.getByRole("button", { name: "ใช้ revision ล่าสุด" }).click();
    await expect(page.getByText("มี revision ใหม่")).toHaveCount(0);
    await expect(preview).not.toHaveAttribute("src", pinnedSrc!);
  });

  test("a run with no processed revision shows why there is no card", async ({ page }) => {
    const id = "66666666-6666-4666-8666-666666666666";
    await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
    await page.route("**/api/v2/runs/" + id, (route) => route.fulfill({ json: {
      id, startTime: null, endTime: null, sourceUnavailable: false, revisionId: null, view: null,
      summary: { distanceMeters: null, timerTimeSeconds: null, elapsedTimeSeconds: null, movingTimeSeconds: null, averageSpeedMps: null, averagePaceSecondsPerKm: null, averageHeartRateBpm: null, averagePowerWatts: null, averageCadenceStepsPerMinute: null },
      processing: { status: "queued", stale: false, updateFailed: false, errorCode: null }, localDate: null, matchedWorkout: null, routeShape: null,
    } }));
    await page.goto(`/extractions/${id}/share`);
    await expect(page.getByText("สร้างภาพได้เมื่อประมวลผลกิจกรรมนี้เสร็จ")).toBeVisible();
    await expect(page.getByRole("button", { name: "ดาวน์โหลด PNG" })).toHaveCount(0);
  });
});

import { expect, test } from "@playwright/test";
import type { RunDetail } from "../src/lib/runs-types";

declare global { interface Window { card?: string } }

const id = "77777777-7777-4777-8777-777777777777";
const run: RunDetail = {
  id, startTime: "2026-12-01T23:30:00Z", endTime: null, sourceUnavailable: false, revisionId: "revision-one",
  summary: { distanceMeters: 21_100, timerTimeSeconds: 6300, elapsedTimeSeconds: 6360, movingTimeSeconds: null, averageSpeedMps: 3.3, averagePaceSecondsPerKm: 300, averageHeartRateBpm: 148, averagePowerWatts: null, averageCadenceStepsPerMinute: null },
  processing: { status: "processing", stale: false, updateFailed: false, errorCode: null },
  localDate: "2026-12-02", matchedWorkout: { title: "Long Run", kind: "Run" }, routeShape: null,
  raceName: { name: "บางแสน 21", source: "event" },
  raceEvent: { id: "race-event", distanceMeters: 21_100, link: "confirmed" },
  view: { laps: [], timerEvents: [], series: { gapSeconds: 5, originalCount: 0, lines: [] }, deviceReportedThresholds: [], warnings: [] },
};

test("a Race's name is the card's title until the runner types one, and typing renames nothing", async ({ page }) => {
  // The card is rasterized from an SVG data URL; keep the last story-sized one to read what is drawn on it.
  await page.addInitScript(() => {
    const source = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!;
    Object.defineProperty(HTMLImageElement.prototype, "src", {
      ...source,
      set(value: string) {
        const svg = value.startsWith("data:image/svg+xml") ? decodeURIComponent(value.slice(value.indexOf(",") + 1)) : "";
        if (svg.includes('width="1080" height="1920"')) window.card = svg;
        source.set!.call(this, value);
      },
    });
  });
  const renames: string[] = [];
  page.on("request", (request) => { if (/\/api\/.*race-name/.test(request.url())) renames.push(request.method()); });
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route(`**/api/v2/runs/${id}`, (route) => route.fulfill({ json: run }));
  await page.goto(`/extractions/${id}/share`);
  const card = () => page.evaluate(() => window.card ?? "");

  await page.getByRole("tab", { name: "ชื่อ" }).click();
  const title = page.getByRole("textbox", { name: "ชื่อกิจกรรม" });
  await expect(title).toHaveAttribute("placeholder", "บางแสน 21");
  await expect(title).toHaveValue("");
  await expect.poll(card).toContain(">บางแสน 21<");

  await title.fill("ซ้อมเช้า");
  await expect.poll(card).toContain(">ซ้อมเช้า<");
  expect(await card()).not.toContain("บางแสน");

  await page.getByRole("button", { name: "ใช้ค่าเริ่มต้น" }).click();
  await expect(title).toHaveValue("");
  await expect.poll(card).toContain(">บางแสน 21<");
  expect(renames).toEqual([]);
});

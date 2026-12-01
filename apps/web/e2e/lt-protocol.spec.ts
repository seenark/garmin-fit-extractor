import { expect, test, type Page } from "@playwright/test";
import type { LtCurrentState, LtCurrentValue, LtTest } from "../src/lib/lt-api";

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const makeTest = (testedAt: string): LtTest => ({
  id: "t1", activityId: "11111111-1111-4111-8111-111111111111", testedAt, lthrBpm: 165, ltPaceSecondsPerKm: 312.5,
  window: { method: "manual-lap-20", startSeconds: 1500, endSeconds: 2700 }, movingSeconds: 1200, status: "ok", checks: [], note: null, confirmed: false,
});
const valueFor = (test: LtTest): LtCurrentValue => ({ source: "latest-test", lthrBpm: 165, ltPaceSecondsPerKm: 312.5, testedAt: test.testedAt, updatedAt: null, reason: null, note: null, activityIds: [test.activityId] });

async function mock(page: Page, tests: LtTest[], posts: Array<Record<string, unknown>> = []) {
  const state: LtCurrentState = { current: tests[0] ? valueFor(tests[0]) : null, average: null };
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/garmin/sync/latest", (route) => route.fulfill({ json: { latest: null } }));
  await page.route("**/api/v2/lt/tests", (route) => route.fulfill({ json: { items: tests } }));
  await page.route("**/api/v2/lt/current", (route) => route.fulfill({ json: state }));
  await page.route("**/api/v2/lt/zone-time*", (route) => route.fulfill({ status: 409, json: { error: { code: "LTHR_UNAVAILABLE", message: "x" } } }));
  await page.route("**/api/v2/plan?*", (route) => route.fulfill({ json: { workouts: [], phases: [], weeks: [], runs: [] } }));
  await page.route("**/api/v2/plan/workouts", async (route) => {
    posts.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({ json: { id: "w1", author: "User", matchedRunActivityId: null, matchSource: "None", matchedActivity: null, ...posts[posts.length - 1] } });
  });
}

test("protocol sections appear in order, benefits first, even before any test", async ({ page }) => {
  await mock(page, []);
  await page.goto("/lt");
  // The protocol renders after its data loads; read the headings only once the last section is there.
  await expect(page.getByRole("heading", { level: 2, name: /ค่าปัจจุบัน/ })).toBeVisible();
  const headings = await page.getByRole("heading", { level: 2 }).allTextContents();
  const order = ["คุณจะได้อะไรจากเทสต์นี้", "ที่มาที่ไป", "เช็กลิสต์ก่อนวิ่ง", "ตารางเวลาเทสต์", "ข้อควรระวัง", "เพิ่มเข้าแผนซ้อม", "ค่าปัจจุบัน"];
  const positions = order.map((title) => headings.findIndex((h) => h.includes(title)));
  expect(positions.every((p) => p >= 0)).toBe(true);
  expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  await expect(page.getByText("ไม่ใช้ลู่วิ่ง").first()).toBeVisible();
  await expect(page.getByRole("row", { name: /45:00–55:00.*คูลดาวน์ 10 นาที/ })).toBeVisible();
  await expect(page.getByText("ห้ามหยุดวิ่งใน 20 นาทีหลัง")).toBeVisible();
  await expect(page.getByTestId("lt-retest")).toHaveCount(0);
});

test("adding to the plan posts a run workout with the full steps", async ({ page }) => {
  const posts: Array<Record<string, unknown>> = [];
  await mock(page, [], posts);
  await page.goto("/lt");
  await page.getByLabel("วันที่จะเทสต์").fill("2030-01-15");
  await page.getByRole("button", { name: "เพิ่มลงแผนซ้อม" }).click();
  await expect(page.getByRole("status").filter({ hasText: "เพิ่มลงแผนซ้อมวันที่" })).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ date: "2030-01-15", kind: "Run", title: "LT Test Run" });
  const notes = posts[0].notes as string;
  for (const text of ["15:00 กด Lap ครั้งที่ 1", "25:00 กด Lap ครั้งที่ 2", "45:00 กด Lap ครั้งที่ 3", "คูลดาวน์ 10 นาที", "55:00 กด Stop"]) expect(notes).toContain(text);
});

test("a test older than 6 weeks shows the retest notice, a fresh one does not", async ({ page }) => {
  await mock(page, [makeTest(daysAgo(50))]);
  await page.goto("/lt");
  await expect(page.getByTestId("lt-retest")).toContainText("ถึงเวลาเทสต์ใหม่");
  await expect(page.getByTestId("lt-current")).toContainText("165");

  await page.unroute("**/api/v2/lt/tests");
  await page.route("**/api/v2/lt/tests", (route) => route.fulfill({ json: { items: [makeTest(daysAgo(5))] } }));
  await page.goto("/lt");
  await expect(page.getByTestId("lt-current")).toContainText("165");
  await expect(page.getByTestId("lt-retest")).toHaveCount(0);
});

// The card is mounted on the dashboard (`/`) by the dashboard ticket.
test.describe("dashboard card", () => {
  test("invites a first test", async ({ page }) => {
    await mock(page, []);
    await page.goto("/");
    await expect(page.getByTestId("lt-card")).toContainText("รู้โซนของคุณใน 1 ชั่วโมง");
    await expect(page.getByTestId("lt-card").getByRole("link")).toHaveAttribute("href", "/lt");
  });

  test("shows the current value with its source", async ({ page }) => {
    await mock(page, [makeTest(daysAgo(5))]);
    await page.goto("/");
    await expect(page.getByTestId("lt-card")).toContainText("165");
    await expect(page.getByTestId("lt-card")).toContainText("คำนวณจาก run วันที่");
    await expect(page.getByTestId("lt-card")).not.toContainText("ถึงเวลาเทสต์ใหม่");
  });

  test("asks for a retest after 6 weeks", async ({ page }) => {
    await mock(page, [makeTest(daysAgo(50))]);
    await page.goto("/");
    await expect(page.getByTestId("lt-card")).toContainText("ถึงเวลาเทสต์ใหม่");
  });
});

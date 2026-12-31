import { expect, test, type Page } from "@playwright/test";
import type { LtCurrentState, LtCurrentValue, LtTest } from "../src/lib/lt-api";

const window = { method: "manual-lap-20" as const, startSeconds: 1500, endSeconds: 2700 };
const base = { window, movingSeconds: 1200, status: "ok" as const, checks: [], note: null, confirmed: false };
const newer: LtTest = { ...base, id: "t2", activityId: "22222222-2222-4222-8222-222222222222", testedAt: "2026-11-28T06:00:00Z", lthrBpm: 165, ltPaceSecondsPerKm: 312.5 };
const older: LtTest = { ...base, id: "t1", activityId: "11111111-1111-4111-8111-111111111111", testedAt: "2026-11-20T06:00:00Z", lthrBpm: 155, ltPaceSecondsPerKm: 330 };
const latest: LtCurrentValue = { source: "latest-test", lthrBpm: 165, ltPaceSecondsPerKm: 312.5, testedAt: newer.testedAt, updatedAt: null, reason: null, note: null, activityIds: [newer.activityId] };
const average: LtCurrentValue = { source: "average-of-two", lthrBpm: 160, ltPaceSecondsPerKm: 321.25, testedAt: newer.testedAt, updatedAt: "2026-12-01T00:00:00Z", reason: null, note: null, activityIds: [newer.activityId, older.activityId] };

async function mock(page: Page, state: { value: LtCurrentState; puts: unknown[] }) {
  await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: { user: { id: "u", email: "u@example.test", displayName: "U", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/garmin/sync/latest", (route) => route.fulfill({ json: { latest: null } }));
  await page.route("**/api/v2/plan?*", (route) => route.fulfill({ json: { workouts: [], phases: [], weeks: [], runs: [] } }));
  await page.route("**/api/v2/race-entries", (route) => route.fulfill({ json: { entries: [] } }));
  await page.route("**/api/v2/race-events/next", (route) => route.fulfill({ json: { next: null } }));
  await page.route("**/api/v2/lt/tests", (route) => route.fulfill({ json: { items: [newer, older] } }));
  await page.route("**/api/v2/lt/current", (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON() as { source: string; lthrBpm?: number };
      state.puts.push(body);
      state.value = body.source === "average" ? { current: average, average: null }
        : body.source === "manual" ? { current: { ...latest, source: "manual", lthrBpm: body.lthrBpm ?? null, ltPaceSecondsPerKm: null, testedAt: null, updatedAt: "2026-12-01T00:00:00Z", activityIds: [] }, average: state.value.average }
        : { current: latest, average: state.value.average };
    }
    return route.fulfill({ json: state.value });
  });
}

test("two tests within 14 days offer the average, and choosing it is recorded", async ({ page }) => {
  const state = { value: { current: latest, average: { ...average, updatedAt: null } }, puts: [] as unknown[] };
  await mock(page, state);
  await page.goto("/lt");
  await expect(page.getByTestId("lt-source")).toContainText("คำนวณจาก run วันที่");
  await expect(page.getByTestId("lt-average")).toContainText("160");
  await page.getByRole("button", { name: "ใช้ค่าเฉลี่ยนี้" }).click();
  await expect(page.getByTestId("lt-source")).toContainText("เฉลี่ยจาก 2 เทสต์");
  await expect(page.getByTestId("lt-current")).toContainText("5:21");
  expect(state.puts).toEqual([{ source: "average" }]);
  await expect(page.getByRole("button", { name: "ใช้ค่าเฉลี่ยนี้" })).toHaveCount(0);

  await page.getByRole("button", { name: "ใช้ค่านี้" }).click();
  await expect(page.getByTestId("lt-source")).toContainText("คำนวณจาก run วันที่");
});

test("a typed value is labelled กรอกเอง", async ({ page }) => {
  const state = { value: { current: latest, average: null } as LtCurrentState, puts: [] as unknown[] };
  await mock(page, state);
  await page.goto("/lt");
  await page.getByRole("button", { name: /กรอกค่าเอง/ }).click();
  const sheet = page.getByRole("dialog", { name: "กรอกค่าเอง" });
  await sheet.getByLabel(/^LTHR/).fill("170");
  await sheet.getByRole("button", { name: "บันทึกค่าที่กรอก" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId("lt-source")).toContainText("กรอกเอง");
  await expect(page.getByTestId("lt-current")).toContainText("170");
  expect(state.puts).toEqual([{ source: "manual", lthrBpm: 170 }]);
});

test("value with note: the note shows on the current card, in history and on the dashboard", async ({ page }) => {
  const note = "ผลนี้ถูกเก็บไว้แม้มีการหยุดพัก";
  const state = { value: { current: { ...latest, note }, average: null } as LtCurrentState, puts: [] as unknown[] };
  await mock(page, state);
  await page.route("**/api/v2/lt/tests", (route) => route.fulfill({ json: { items: [{ ...newer, note }, older] } }));
  await page.goto("/lt");
  await expect(page.getByTestId("lt-note")).toContainText(note);
  await expect(page.locator(".lt-history li").first()).toContainText(note);
  await expect(page.locator(".lt-history li").nth(1)).not.toContainText(note);
  await page.goto("/");
  await expect(page.getByTestId("lt-card")).toContainText(note);
});

test("an AI-set value is labelled ตั้งค่าโดย AI on the page and the dashboard", async ({ page }) => {
  const ai: LtCurrentValue = { ...latest, source: "ai", testedAt: null, updatedAt: "2026-12-01T00:00:00Z", reason: "จากแผนซ้อม", activityIds: [] };
  await mock(page, { value: { current: ai, average: null }, puts: [] });
  await page.goto("/lt");
  await expect(page.getByTestId("lt-source")).toContainText("ตั้งค่าโดย AI");
  await page.goto("/");
  await expect(page.getByTestId("lt-card")).toContainText("ตั้งค่าโดย AI");
});

test("page order: current value, zones, actions, then history last", async ({ page }) => {
  await mock(page, { value: { current: latest, average: null }, puts: [] });
  await page.route("**/api/v2/lt/zone-time*", (route) => route.fulfill({ status: 409, json: { error: { code: "LTHR_UNAVAILABLE", message: "x" } } }));
  await page.goto("/lt");
  await expect(page.getByTestId("lt-current")).toContainText("165");
  const headings = await page.getByRole("heading", { level: 2 }).allTextContents();
  const at = (text: string) => headings.findIndex((h) => h.includes(text));
  expect(at("โซนของคุณ")).toBeGreaterThanOrEqual(0);
  expect(at("เทสต์และค่า LT")).toBeGreaterThan(at("โซนของคุณ"));
  expect(at("ประวัติเทสต์")).toBe(headings.length - 1);
  expect(at("ประวัติเทสต์")).toBeGreaterThan(at("เทสต์และค่า LT"));
});

test("deleting a test asks in the confirm dialog first and keeps the test on cancel", async ({ page }) => {
  const state = { value: { current: latest, average: null } as LtCurrentState, puts: [] as unknown[] };
  let items = [newer, older];
  const deletes: string[] = [];
  await mock(page, state);
  await page.route("**/api/v2/lt/tests", (route) => route.fulfill({ json: { items } }));
  await page.route("**/api/v2/lt/tests/*", (route) => {
    deletes.push(route.request().url().split("/").pop()!);
    items = items.slice(1);
    return route.fulfill({ status: 204 });
  });
  await page.goto("/lt");
  await page.getByRole("button", { name: "ลบเทสต์" }).first().click();
  const dialog = page.getByTestId("confirm-delete");
  await expect(dialog).toContainText("run ของคุณจะไม่ถูกลบ");
  await dialog.getByRole("button", { name: "ยกเลิก" }).click();
  await expect(page.locator(".lt-history li")).toHaveCount(2);
  expect(deletes).toEqual([]);
  await page.getByRole("button", { name: "ลบเทสต์" }).first().click();
  await page.getByTestId("confirm-delete").getByRole("button", { name: "ลบเทสต์" }).click();
  await expect(page.locator(".lt-history li")).toHaveCount(1);
  expect(deletes).toEqual([newer.activityId]);
});

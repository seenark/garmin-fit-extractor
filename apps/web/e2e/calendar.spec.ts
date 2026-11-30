import { expect, test } from "@playwright/test";

type Workout = Record<string, unknown> & { id: string; date: string };

test("create, edit and delete a planned workout through the calendar dialog", async ({ page }) => {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: {
    user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false,
  } }));
  // Stateful stand-in for the plan API; its contract is covered by apps/api/tests/plan_http.rs.
  const workouts = new Map<string, Workout>();
  let next = 1;
  await page.route("**/api/v2/plan**", async route => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const id = pathname.split("/").at(-1)!;
    if (pathname === "/api/v2/plan") return route.fulfill({ json: { workouts: [...workouts.values()], phases: [
      { id: "phase-1", name: "ทดสอบ", startDate: "2026-12-07", endDate: "2026-12-13", notes: null, author: "User" },
    ], weeks: [], runs: [] } });
    if (request.method() === "DELETE") { workouts.delete(id); return route.fulfill({ status: 204 }); }
    const saved = { ...request.postDataJSON(), id: request.method() === "POST" ? `w-${next++}` : id, author: "User", matchedRunActivityId: null, matchSource: "None" };
    workouts.set(saved.id, saved);
    return route.fulfill({ status: request.method() === "POST" ? 201 : 200, json: saved });
  });

  await page.goto("/calendar?month=2026-12");
  await expect(page.getByRole("columnheader").first()).toHaveText("จ");
  await expect(page.getByRole("button", { name: "ช่วงฝึก ทดสอบ" }).first()).toBeVisible();

  await page.getByRole("button", { name: "เพิ่มรายการวันที่ 2026-12-02" }).click();
  await page.getByLabel("ช่วงเวลา").fill("เช้ามืด");
  await page.getByLabel("ชื่อรายการ").fill("Easy 30 นาที");
  await page.getByLabel("เป้าหมาย (นาที)").fill("30");
  await page.getByLabel("ความหนัก").fill("Z2");
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();

  const cell = page.locator('[data-date="2026-12-02"]');
  const item = cell.getByRole("button", { name: /Easy 30 นาที/ });
  await expect(item).toBeVisible();
  await expect(item).toContainText("ผู้ใช้");
  await expect(item).toContainText("เช้ามืด");
  expect(workouts.get("w-1")).toMatchObject({ targetDurationSeconds: 1800, intensity: "Z2", kind: "Run" });

  await item.click();
  await page.getByLabel("ชื่อรายการ").fill("Easy 40 นาที");
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(cell.getByRole("button", { name: /Easy 40 นาที/ })).toBeVisible();
  await expect(cell.getByRole("button", { name: /Easy 30 นาที/ })).toHaveCount(0);

  await cell.getByRole("button", { name: /Easy 40 นาที/ }).click();
  await page.getByRole("dialog", { name: "แก้ไขรายการ" }).getByRole("button", { name: "ลบ", exact: true }).click();
  await page.getByRole("button", { name: "ลบรายการ" }).click();
  await expect(cell.getByRole("button", { name: /Easy 40/ })).toHaveCount(0);
  expect(workouts.size).toBe(0);
});

test("strength workout toggles done from the calendar and a run shows its match", async ({ page }) => {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: {
    user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false,
  } }));
  // Stand-in for the plan API; matching itself is covered by apps/api/tests/plan_match_http.rs.
  const base = { date: "2026-12-02", slot: null, targetDurationSeconds: null, targetDistanceMeters: null, intensity: null, notes: null, author: "User", matchSource: "None" };
  const strength = { ...base, id: "s", kind: "Strength", title: "เวทขา", completedManually: false, matchedRunActivityId: null, matchedActivity: null };
  const run = { ...base, id: "r", kind: "Run", title: "Easy", completedManually: false, matchSource: "Auto", matchedRunActivityId: "a1",
    matchedActivity: { id: "a1", startTime: "2026-12-02T06:00:00Z", distanceMeters: 5000, timerTimeSeconds: 1800 } };
  const unmatchedRun = { id: "a2", localDate: "2026-12-03", startTime: "2026-12-03T06:00:00Z", distanceMeters: 8000, timerTimeSeconds: 2700, matchedWorkoutId: null };
  const plan = { ...base, id: "r2", kind: "Run", title: "Tempo", date: "2026-12-03", completedManually: false, matchedRunActivityId: null, matchedActivity: null };
  await page.route("**/api/v2/plan**", async route => {
    const request = route.request();
    if (request.method() === "PUT") {
      Object.assign(strength, request.postDataJSON());
      return route.fulfill({ json: strength });
    }
    return route.fulfill({ json: { workouts: [strength, run, plan], phases: [], weeks: [], runs: [{ id: "a1", localDate: "2026-12-02", startTime: "2026-12-02T06:00:00Z", distanceMeters: 5000, timerTimeSeconds: 1800, matchedWorkoutId: "r" }, unmatchedRun] } });
  });

  await page.goto("/calendar?month=2026-12");
  const day = page.locator('[data-date="2026-12-02"]');
  await expect(day.getByText("ทำแล้ว · 5.00 กม. · เวลาจับ 30 นาที")).toBeVisible();
  // A matched run shows once (in its workout); an unmatched run is its own chip linking to the activity.
  await expect(day.locator(".calendar-run")).toHaveCount(0);
  const chip = page.locator('[data-date="2026-12-03"]').getByRole("link", { name: /8.00 กม. · เวลาจับ 45 นาที/ });
  await expect(chip).toHaveAttribute("href", /\/extractions\/a2/);
  await expect(page.locator('[data-date="2026-12-03"]').getByText("ยังไม่ได้ทำ")).toBeVisible();
  const toggle = day.getByRole("checkbox", { name: "ทำแล้ว" });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  expect(strength.completedManually).toBe(true);
});

test("weekly plan vs actual bars render and toggle between distance and time", async ({ page }) => {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: {
    user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false,
  } }));
  // Stand-in for the plan API; the sums themselves are covered by apps/api/tests/plan_weekly_http.rs.
  const week = (weekStart: string, plannedRuns: number, plannedKm: number, plannedMin: number, actualKm: number, actualMin: number) => ({
    weekStart, plannedRuns, plannedDistanceMeters: plannedKm * 1000, plannedDurationSeconds: plannedMin * 60,
    actualRuns: actualKm > 0 ? 1 : 0, actualDistanceMeters: actualKm * 1000, actualTimerTimeSeconds: actualMin * 60,
  });
  await page.route("**/api/v2/plan**", route => route.fulfill({ json: { workouts: [], phases: [], runs: [], weeks: [
    week("2026-11-30", 2, 15, 90, 12, 70), week("2026-12-07", 0, 0, 0, 8, 50), week("2026-12-14", 1, 10, 0, 0, 0),
    week("2026-12-21", 0, 0, 0, 0, 0), week("2026-12-28", 0, 0, 0, 0, 0),
  ] } }));

  await page.goto("/calendar?month=2026-12");
  const chart = page.getByRole("region", { name: "แผนเทียบที่ทำจริงรายสัปดาห์" });
  const values = chart.locator(".weekly-plan-values li");
  await expect(chart.locator("svg rect").first()).toBeVisible();
  await expect(values.nth(0)).toContainText("แผน 15.0 กม.");
  await expect(values.nth(0)).toContainText("ทำจริง 12.0 กม.");
  await expect(values.nth(1)).toContainText("ไม่มีแผน");
  await expect(values.nth(1)).toContainText("ทำจริง 8.0 กม.");

  await chart.getByRole("button", { name: "เวลาจับ (นาที)" }).click();
  await expect(chart.getByRole("button", { name: "เวลาจับ (นาที)" })).toHaveAttribute("aria-pressed", "true");
  await expect(chart.locator(".weekly-plan-chart")).toHaveAttribute("data-metric", "time");
  await expect(values.nth(0)).toContainText("แผน 90 นาที");
  await expect(values.nth(0)).toContainText("ทำจริง 70 นาที");
  await expect(values.nth(1)).toContainText("ทำจริง 50 นาที");
});

test("overview shows the last 8 weeks of plan vs actual bars", async ({ page }) => {
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: {
    user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false,
  } }));
  let requested = "";
  await page.route("**/api/v2/plan?*", route => {
    requested = route.request().url();
    const start = new Date(Date.UTC(2026, 0, 5));
    const weeks = Array.from({ length: 8 }, (_, i) => ({
      weekStart: new Date(start.getTime() + i * 7 * 86_400_000).toISOString().slice(0, 10),
      plannedRuns: 1, plannedDistanceMeters: 10_000, plannedDurationSeconds: 3600,
      actualRuns: 1, actualDistanceMeters: 8000, actualTimerTimeSeconds: 2700,
    }));
    return route.fulfill({ json: { workouts: [], phases: [], weeks, runs: [] } });
  });

  await page.goto("/");
  const chart = page.getByRole("region", { name: "แผนเทียบที่ทำจริงรายสัปดาห์" });
  await expect(chart.locator(".weekly-plan-values li")).toHaveCount(8);
  const { searchParams } = new URL(requested);
  const days = (new Date(`${searchParams.get("to")}T00:00:00Z`).getTime() - new Date(`${searchParams.get("from")}T00:00:00Z`).getTime()) / 86_400_000;
  expect(days).toBe(8 * 7 - 1);
});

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
    ] } });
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

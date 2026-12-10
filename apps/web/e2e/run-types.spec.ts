import { expect, test, type Page } from "@playwright/test";

// API contract: apps/api/tests/run_types_http.rs. Here the run-types and plan endpoints are stateful stand-ins.
type Type = { id: string; name: string; position: number; pattern: string; color: string };

async function mock(page: Page) {
  await page.clock.setFixedTime(new Date("2026-12-02T10:00:00"));
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: { user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  const types = new Map<string, Type>(["Easy", "Tempo"].map((name, i) => [`t${i}`, { id: `t${i}`, name, position: i + 1, pattern: "hills", color: "sage" }]));
  const saved: Record<string, unknown>[] = [];
  let next = 10;
  await page.route("**/api/v2/run-types**", async route => {
    const request = route.request();
    const id = new URL(request.url()).pathname.split("/").at(-1)!;
    if (request.method() === "GET") return route.fulfill({ json: { items: [...types.values()] } });
    if (request.method() === "DELETE") { types.delete(id); return route.fulfill({ status: 204 }); }
    const body = request.postDataJSON() as { name?: string; pattern?: string; color?: string };
    const row = request.method() === "POST"
      ? { id: `t${next++}`, name: body.name!, position: types.size + 1, pattern: body.pattern ?? "peaks", color: body.color ?? "sky" }
      : { ...types.get(id)!, ...body };
    types.set(row.id, row);
    return route.fulfill({ status: request.method() === "POST" ? 201 : 200, json: row });
  });
  await page.route("**/api/v2/plan**", async route => {
    const request = route.request();
    if (new URL(request.url()).pathname === "/api/v2/plan") {
      return route.fulfill({ json: { workouts: [], phases: [], weeks: [], runs: [], hrZones: { source: "unknown", boundariesBpm: null } } });
    }
    const body = request.postDataJSON();
    saved.push(body);
    return route.fulfill({ status: 201, json: { ...body, id: "w1", author: "User", matchedRunActivityId: null, matchSource: "None", matchedActivity: null, runTypeName: null } });
  });
  return { types, saved };
}

test("adding a type inline in the workout form selects it and saves its id", async ({ page }) => {
  const { saved } = await mock(page);
  await page.goto("/calendar");
  await page.getByRole("button", { name: "เพิ่ม", exact: true }).click();
  await page.getByRole("button", { name: "เพิ่มรายการซ้อม" }).click();
  const sheet = page.getByTestId("plan-sheet");
  await sheet.getByLabel("ชื่อรายการ").fill("วิ่งเร็ว");
  const select = sheet.getByLabel("ประเภทการวิ่ง");
  await expect(select.locator("option")).toHaveText(["ไม่ระบุ", "Easy", "Tempo", "+ เพิ่มประเภท"]);
  await select.selectOption({ label: "+ เพิ่มประเภท" });
  await sheet.getByLabel("ชื่อประเภทใหม่").fill("Fartlek");
  await sheet.getByRole("button", { name: "เพิ่ม", exact: true }).click();
  await expect(select).toHaveValue("t10");
  await sheet.getByRole("button", { name: "บันทึก" }).click();
  await expect.poll(() => saved[0]?.runTypeId).toBe("t10");
});

test("the manage sheet renames and deletes types", async ({ page }) => {
  const { types } = await mock(page);
  await page.goto("/calendar");
  await page.getByRole("button", { name: "เพิ่ม", exact: true }).click();
  await page.getByRole("button", { name: "จัดการประเภท" }).click();
  const sheet = page.getByTestId("run-types-sheet");
  const input = sheet.getByLabel("ชื่อประเภท Tempo");
  await input.fill("Threshold");
  await sheet.getByRole("button", { name: "บันทึกชื่อ" }).nth(1).click();
  await expect.poll(() => types.get("t1")?.name).toBe("Threshold");
  await sheet.getByRole("button", { name: "ลบประเภท Easy" }).click();
  const confirm = page.getByTestId("confirm-delete");
  await expect(confirm).toContainText("รองเท้าเริ่มต้น");
  await confirm.getByRole("button", { name: "ลบประเภท" }).click();
  await expect(sheet.getByLabel("ชื่อประเภท Easy")).toHaveCount(0);
  expect(types.has("t0")).toBe(false);
});

test("choosing a pattern and colour previews the icon and persists after reload", async ({ page }) => {
  const { types } = await mock(page);
  await page.goto("/calendar");
  await page.getByRole("button", { name: "เพิ่ม", exact: true }).click();
  await page.getByRole("button", { name: "จัดการประเภท" }).click();
  const sheet = page.getByTestId("run-types-sheet");
  await sheet.getByRole("button", { name: "ลายและสี Tempo" }).click();
  const editor = sheet.getByTestId("run-type-style-editor");
  const preview = editor.getByTestId("run-type-preview");
  await expect(preview).toHaveAttribute("data-pattern", "hills");
  await editor.getByRole("button", { name: "ภูเขา" }).click();
  await editor.getByRole("button", { name: "สี clay" }).click();
  await expect(preview).toHaveAttribute("data-pattern", "peaks");
  await expect(preview.locator("path").first()).toHaveAttribute("fill", "var(--rt-layer)");
  await expect.poll(() => preview.evaluate(el => getComputedStyle(el).getPropertyValue("--rt-layer").trim())).toBe("#e9a98a");
  await editor.getByRole("button", { name: "บันทึกลายและสี" }).click();
  await expect.poll(() => types.get("t1")).toMatchObject({ pattern: "peaks", color: "clay" });

  await page.reload();
  await page.getByRole("button", { name: "เพิ่ม", exact: true }).click();
  await page.getByRole("button", { name: "จัดการประเภท" }).click();
  await page.getByTestId("run-types-sheet").getByRole("button", { name: "ลายและสี Tempo" }).click();
  await expect(page.getByTestId("run-type-preview")).toHaveAttribute("data-pattern", "peaks");
  await expect(page.getByRole("button", { name: "สี clay" })).toHaveAttribute("aria-pressed", "true");
});

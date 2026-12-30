import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 } });

// "Today" is fixed to Wednesday 2026-12-02 so the week 30 Nov – 6 Dec is the default view.
const NOW = new Date("2026-12-02T10:00:00");
type Workout = Record<string, unknown> & { id: string; date: string };

const base = { slot: null, purpose: null, targetDurationSeconds: null, targetDistanceMeters: null, intensity: null, notes: null, author: "User", completedManually: false, matchedRunActivityId: null, matchSource: "None", matchedActivity: null };
const seed = (): Workout[] => [
  { ...base, id: "rest", date: "2026-11-30", kind: "Rest", title: "พักเต็มวัน" },
  { ...base, id: "easy", date: "2026-12-01", kind: "Run", title: "Easy 6 กม.", purpose: "สร้างฐานแอโรบิก", targetDistanceMeters: 6000, intensity: "Z2", notes: "วิ่งสบาย ๆ",
    matchSource: "Auto", matchedRunActivityId: "a1", matchedActivity: { id: "a1", startTime: "2026-12-01T06:00:00Z", distanceMeters: 6100, timerTimeSeconds: 2100 } },
  { ...base, id: "tempo", date: "2026-12-02", kind: "Run", slot: "เช้า", title: "Tempo 4 รอบ", purpose: "เพิ่มความอึดที่เพซเร็ว", targetDistanceMeters: 8000, targetDurationSeconds: 3000, intensity: "Z3-Z4", notes: "วอร์มอัพ 10 นาที\n\nวิ่ง 4 รอบ\nคูลดาวน์ 5 นาที" },
  { ...base, id: "legs", date: "2026-12-02", kind: "Strength", slot: "เย็น", title: "เวทขา", targetDurationSeconds: 1800 },
  { ...base, id: "lt", date: "2026-12-05", kind: "Run", title: "LT Test Run", intensity: "หนักแต่คุมได้", targetDurationSeconds: 3300 },
  { ...base, id: "next", date: "2026-12-07", kind: "Run", title: "Easy สัปดาห์หน้า", targetDistanceMeters: 5000, intensity: "Z1" },
];
const runs = [
  { id: "a1", localDate: "2026-12-01", startTime: "2026-12-01T06:00:00Z", distanceMeters: 6100, timerTimeSeconds: 2100, matchedWorkoutId: "easy" },
  { id: "a2", localDate: "2026-12-03", startTime: "2026-12-03T06:00:00Z", distanceMeters: 8000, timerTimeSeconds: 2700, matchedWorkoutId: null },
];

// Stateful stand-in for the plan API; its contract is covered by apps/api/tests/plan_http.rs and runs_hr_zones_http.rs.
type Phase = { id: string; name: string; startDate: string; endDate: string; notes: string | null; author: string };
const seedPhases = () => new Map<string, Phase>([["phase-1", { id: "phase-1", name: "สร้างฐาน", startDate: "2026-11-30", endDate: "2026-12-06", notes: null, author: "User" }]]);
async function mock(page: Page, workouts = new Map(seed().map(w => [w.id, w])), phases = seedPhases()) {
  await page.clock.setFixedTime(NOW);
  await page.route("**/api/v1/auth/me", route => route.fulfill({ json: { user: { id: "runner", email: "runner@example.test", displayName: "Runner", status: "Approved" }, isAdmin: false } }));
  await page.route("**/api/v2/garmin/sync/latest", route => route.fulfill({ json: { lastSuccessSyncAt: null, job: null, nextIncrementalAt: null } }));
  await page.route("**/api/v2/garmin/sync", route => route.fulfill({ json: { id: "j", kind: "incremental", state: "succeeded", from: "2026-12-01", to: "2026-12-02", found: 0, counts: { imported: 0, duplicate: 0, unsupported: 0, failed: 0 }, error: null, failures: [], skipped: [] } }));
  await page.route("**/api/v2/race-events?*", route => route.fulfill({ json: { events: [] } }));
  let next = 1;
  await page.route("**/api/v2/plan**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const id = url.pathname.split("/").at(-1)!;
    if (url.pathname === "/api/v2/plan") {
      const [from, to] = [url.searchParams.get("from")!, url.searchParams.get("to")!];
      const inRange = (d: string) => d >= from && d <= to;
      return route.fulfill({ json: {
        workouts: [...workouts.values()].filter(w => inRange(w.date)),
        phases: [...phases.values()].filter(p => p.startDate <= to && p.endDate >= from),
        weeks: Array.from({ length: Math.round((Date.parse(to) - Date.parse(from)) / 604_800_000) + 1 }, (_, i) => new Date(Date.parse(from) + i * 604_800_000).toISOString().slice(0, 10))
          .map(weekStart => weekStart === "2026-11-30"
            ? { weekStart, plannedRuns: 3, plannedDistanceMeters: 20000, plannedDurationSeconds: 0, actualRuns: 2, actualDistanceMeters: 14100, actualTimerTimeSeconds: 4800 }
            : { weekStart, plannedRuns: 0, plannedDistanceMeters: 0, plannedDurationSeconds: 0, actualRuns: 0, actualDistanceMeters: 0, actualTimerTimeSeconds: 0 }),
        runs: runs.filter(r => inRange(r.localDate)),
        hrZones: { source: "device", boundariesBpm: [120, 136, 151, 166, 181, 202] },
      } });
    }
    const store: Map<string, Record<string, unknown>> = url.pathname.includes("/phases") ? phases : workouts;
    if (request.method() === "DELETE") { store.delete(id); return route.fulfill({ status: 204 }); }
    const body = request.postDataJSON();
    const saved = request.method() === "POST"
      ? { ...(store === phases ? { author: "User" } : base), ...body, id: `${store === phases ? "p" : "w"}-${next++}` }
      : { ...store.get(id), ...body, id };
    store.set(saved.id, saved);
    return route.fulfill({ status: request.method() === "POST" ? 201 : 200, json: saved });
  });
  return workouts;
}

const strip = (page: Page) => page.getByRole("group", { name: "สัปดาห์นี้" });
const dayButton = (page: Page, label: RegExp) => page.locator(".cal-week[data-current]").getByRole("button", { name: label });
const rows = (page: Page) => page.getByTestId("cal-row");
const row = (page: Page, name: RegExp) => rows(page).filter({ hasText: name });
const dayTitle = (page: Page) => page.getByRole("heading", { level: 2 });
const monthGrid = (page: Page) => page.getByRole("region", { name: /^ปฏิทิน/ });

test("opens on today's week: big month title, week range, done and planned dots, the week total and the day's rows", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("ธันวาคม 2569");
  await expect(page.getByText("30 พ.ย. – 6 ธ.ค. 2569")).toBeVisible();
  const km = page.locator(".cal-sum-line");
  await expect(km).toContainText("14.1");
  await expect(km).toContainText("/ 20.0 กม.");
  await expect(km).toContainText("ช่วงสร้างฐาน");
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "71");
  await expect(dayTitle(page)).toContainText("พุธ 2 ธันวาคม 2569");

  const days = page.locator(".cal-week[data-current] [data-cal-day]");
  await expect(days).toHaveCount(7);
  await expect(days.first()).toHaveAccessibleName(/^จันทร์ 30 พฤศจิกายน 2569, พัก 1/);
  await expect(days.nth(2)).toHaveAttribute("aria-current", "date");
  await expect(days.nth(2)).toHaveAccessibleName(/วิ่ง 1 เวท 1, เลือกอยู่/);
  await expect(days.nth(1)).toHaveAccessibleName(/ทำครบแล้ว/);
  // Done dots are filled, planned ones hollow; a rest day has no dot.
  await expect(days.nth(1).locator("i[data-done]")).toHaveCount(1);
  await expect(days.nth(2).locator("i")).toHaveCount(2);
  await expect(days.nth(2).locator("i[data-done]")).toHaveCount(0);
  await expect(days.first().locator("i")).toHaveCount(0);

  // Two slots stack with their kind; the intensity shows its heart-rate range.
  await expect(rows(page)).toHaveCount(2);
  await expect(row(page, /Tempo 4 รอบ/)).toContainText("เช้า · วิ่ง · 8 กม. · 50 นาที · Z3–Z4 (151–180 ครั้ง/นาที)");
  await expect(row(page, /เวทขา/)).toContainText("เย็น · เวท · 30 นาที");
});

test("tapping the strip changes the day and the URL; refresh and back keep the place", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar");
  await dayButton(page, /^อังคาร 1 ธันวาคม/).click();
  await expect(page).toHaveURL(/date=2026-12-01/);
  // A matched run is done: its row says what was run and opens the Run Activity.
  const easy = row(page, /Easy 6 กม\./);
  await expect(easy).toContainText("6.1 กม. · 35 นาที · เพซ 5:44 /กม.");
  await expect(easy.getByRole("link")).toHaveAttribute("href", /\/extractions\/a1/);

  await page.reload();
  await expect(dayTitle(page)).toContainText("อังคาร 1 ธันวาคม 2569");
  await expect(row(page, /Easy 6 กม\./)).toBeVisible();

  await dayButton(page, /^เสาร์ 5 ธันวาคม/).click();
  await expect(dayTitle(page)).toContainText("เสาร์ 5 ธันวาคม 2569");
  await page.goBack();
  await expect(dayTitle(page)).toContainText("อังคาร 1 ธันวาคม 2569");
});

test("วันนี้ comes back from another week", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar?date=2026-12-09");
  await expect(page.getByText("7–13 ธันวาคม 2569")).toBeVisible();
  await dayButton(page, /^จันทร์ 7 ธันวาคม/).click();
  await expect(row(page, /Easy สัปดาห์หน้า/)).toContainText("Z1");
  await page.getByRole("button", { name: "วันนี้", exact: true }).click();
  await expect(page).not.toHaveURL(/date=/);
  await expect(page.getByText("30 พ.ย. – 6 ธ.ค. 2569")).toBeVisible();
  await expect(dayTitle(page)).toContainText("พุธ 2 ธันวาคม 2569");
  await expect(row(page, /Tempo 4 รอบ/)).toBeVisible();
});

test("วันนี้ shows only away from today, in the nav bar; back and refresh keep the place", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar");
  const todayBtn = page.getByRole("button", { name: "วันนี้", exact: true });
  await expect(todayBtn).toHaveCount(0);
  await swipe(page, -300, { flick: true });
  await expect(page).toHaveURL(/date=2026-12-09/);
  await expect(todayBtn).toBeVisible();
  await page.reload();
  await expect(todayBtn).toBeVisible();
  await todayBtn.click();
  await expect(page).not.toHaveURL(/date=/);
  await expect(page.getByText("30 พ.ย. – 6 ธ.ค. 2569")).toBeVisible();
  await expect(todayBtn).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/date=2026-12-09/);
  await expect(todayBtn).toBeVisible();
});

test("re-tapping the plan tab away from today returns to today", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar?date=2026-12-09");
  await expect(page.getByText("7–13 ธันวาคม 2569")).toBeVisible();
  await page.locator("nav.tab-bar").getByRole("link", { name: "แผนซ้อม" }).click();
  await expect(page).not.toHaveURL(/date=/);
  await expect(page.getByText("30 พ.ย. – 6 ธ.ค. 2569")).toBeVisible();
  await expect(page.getByRole("button", { name: "วันนี้", exact: true })).toHaveCount(0);
});

test("rest day, free-text intensity, unplanned run and empty day", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar?date=2026-11-30");
  // A rest day with no purpose says the one fixed line; nothing else is made up.
  await expect(row(page, /พักเต็มวัน/)).toContainText("การพักก็คือการซ้อม");

  // Free text stays as written.
  await dayButton(page, /^เสาร์ 5 ธันวาคม/).click();
  await expect(row(page, /LT Test Run/)).toContainText("หนักแต่คุมได้");
  await expect(row(page, /LT Test Run/)).not.toContainText("ครั้ง/นาที");

  await dayButton(page, /^พฤหัสบดี 3 ธันวาคม/).click();
  const unplanned = row(page, /วิ่งนอกแผน/);
  await expect(unplanned).toContainText("8 กม. · 45 นาที");
  await expect(unplanned.getByRole("link")).toHaveAttribute("href", /\/extractions\/a2/);

  await dayButton(page, /^ศุกร์ 4 ธันวาคม/).click();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByText("ยังไม่ได้วางแผนวันนี้")).toBeVisible();
  await expect(page.getByRole("button", { name: "เพิ่มรายการ" })).toBeVisible();
});

test("strength toggles done from its tick and keeps its other fields", async ({ page }) => {
  const workouts = await mock(page);
  workouts.set("legs", { ...workouts.get("legs")!, purpose: "แข็งแรงขึ้น" });
  await page.goto("/calendar");
  const toggle = row(page, /เวทขา/).getByRole("checkbox", { name: /ทำเสร็จแล้ว/ });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  expect(workouts.get("legs")).toMatchObject({ completedManually: true, purpose: "แข็งแรงขึ้น", title: "เวทขา" });
});

test("add and edit a planned workout through the sheet", async ({ page }) => {
  const workouts = await mock(page);
  await page.goto("/calendar?date=2026-12-04");
  await page.getByRole("button", { name: "เพิ่มรายการ", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "เพิ่มรายการซ้อม" });
  await expect(sheet.getByLabel("วันที่")).toHaveValue("2026-12-04");
  await expect(sheet.getByText("เขียนบรรทัดละขั้นตอน")).toBeVisible();
  await sheet.getByLabel("ชื่อรายการ").fill("Easy 30 นาที");
  await sheet.getByLabel("เวลา (นาที)").fill("30");
  await sheet.getByLabel("ความหนัก").fill("Z2");
  await sheet.getByLabel("ทำไมต้องซ้อมอันนี้").fill("ฟื้นตัวหลังวันหนัก");
  await sheet.getByLabel("โน้ต").fill("ก้าวสั้น ๆ\nหายใจลึก");
  await sheet.getByText("เพิ่มเติม").click();
  await sheet.getByLabel("ช่วงเวลา").fill("เช้ามืด");
  await sheet.getByRole("button", { name: "บันทึก", exact: true }).click();

  const item = row(page, /Easy 30 นาที/);
  await expect(item).toContainText("เช้ามืด · วิ่ง · 30 นาที · Z2");
  expect(workouts.get("w-1")).toMatchObject({ date: "2026-12-04", targetDurationSeconds: 1800, intensity: "Z2", kind: "Run", purpose: "ฟื้นตัวหลังวันหนัก" });

  // A planned row opens the sheet; editing one field keeps every other one, purpose included.
  await item.getByRole("button").click();
  const edit = page.getByRole("dialog", { name: "แก้ไขรายการซ้อม" });
  await expect(edit.getByLabel("ทำไมต้องซ้อมอันนี้")).toHaveValue("ฟื้นตัวหลังวันหนัก");
  await edit.getByLabel("ชื่อรายการ").fill("Easy 40 นาที");
  await edit.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(row(page, /Easy 40 นาที/)).toBeVisible();
  await expect(row(page, /Easy 30 นาที/)).toHaveCount(0);
  expect(workouts.get("w-1")).toMatchObject({ title: "Easy 40 นาที", purpose: "ฟื้นตัวหลังวันหนัก", notes: "ก้าวสั้น ๆ\nหายใจลึก", slot: "เช้ามืด", intensity: "Z2", targetDurationSeconds: 1800 });
});

test("deleting a workout asks first and only removes it after confirming", async ({ page }) => {
  const workouts = await mock(page);
  await page.goto("/calendar");
  await row(page, /Tempo/).getByRole("button").click();
  await page.getByRole("dialog", { name: "แก้ไขรายการซ้อม" }).getByRole("button", { name: "ลบ", exact: true }).click();
  await page.getByRole("button", { name: "ยกเลิก" }).last().click();
  expect(workouts.has("tempo")).toBe(true);
  await page.getByRole("dialog", { name: "แก้ไขรายการซ้อม" }).getByRole("button", { name: "ลบ", exact: true }).click();
  await page.getByRole("button", { name: "ลบรายการ" }).click();
  await expect(row(page, /Tempo/)).toHaveCount(0);
  expect(workouts.has("tempo")).toBe(false);
});

test("+ opens an action sheet: add a workout on the selected day, add a training phase, manage types", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar?date=2026-12-04");
  const plus = page.getByRole("button", { name: "เพิ่ม", exact: true });
  await plus.click();
  const actions = page.getByRole("dialog", { name: "เพิ่ม", exact: true });
  await expect(actions.getByRole("button")).toHaveText(["ปิด", "เพิ่มรายการซ้อม", "เพิ่มช่วงฝึก", "เพิ่มงานวิ่ง", "จัดการประเภท"]);
  await actions.getByRole("button", { name: "เพิ่มรายการซ้อม" }).click();
  await expect(page.getByRole("dialog", { name: "เพิ่มรายการซ้อม" }).getByLabel("วันที่")).toHaveValue("2026-12-04");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await plus.click();
  await page.getByRole("dialog", { name: "เพิ่ม", exact: true }).getByRole("button", { name: "เพิ่มช่วงฝึก" }).click();
  await expect(page.getByRole("dialog", { name: "เพิ่มช่วงฝึก" }).getByLabel("เริ่ม")).toHaveValue("2026-12-04");
});

test("an AI workout carries an AI badge and its sheet says who made it", async ({ page }) => {
  const workouts = await mock(page);
  workouts.set("tempo", { ...workouts.get("tempo")!, author: "AI" });
  await page.goto("/calendar");
  const tempo = row(page, /Tempo 4 รอบ/);
  await expect(tempo.getByTestId("ai-badge")).toBeVisible();
  await expect(row(page, /เวทขา/).getByTestId("ai-badge")).toHaveCount(0);
  await tempo.getByRole("button").click();
  await expect(page.getByRole("dialog", { name: "แก้ไขรายการซ้อม" })).toContainText("สร้างโดย AI");
});

test("add, edit and delete a training phase from the month grid", async ({ page }) => {
  const phases = seedPhases();
  await mock(page, undefined, phases);
  await page.goto("/calendar?view=month");
  await page.getByRole("button", { name: "เพิ่ม", exact: true }).click();
  await page.getByRole("dialog", { name: "เพิ่ม", exact: true }).getByRole("button", { name: "เพิ่มช่วงฝึก" }).click();
  const add = page.getByRole("dialog", { name: "เพิ่มช่วงฝึก" });
  await add.getByLabel("ชื่อช่วงฝึก").fill("พีค");
  await add.getByLabel("เริ่ม").fill("2026-12-14");
  await add.getByLabel("สิ้นสุด").fill("2026-12-20");
  await add.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(monthGrid(page).locator("[data-cal-phase]").getByText("พีค")).toBeVisible();
  expect(phases.get("p-1")).toMatchObject({ name: "พีค", startDate: "2026-12-14", endDate: "2026-12-20" });

  await monthGrid(page).getByRole("button", { name: "แก้ไขช่วงฝึก สร้างฐาน" }).click();
  const edit = page.getByRole("dialog", { name: "แก้ไขช่วงฝึก" });
  await expect(edit.getByLabel("เริ่ม")).toHaveValue("2026-11-30");
  await edit.getByLabel("ชื่อช่วงฝึก").fill("สร้างฐานยาว");
  await edit.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(monthGrid(page).getByRole("button", { name: "แก้ไขช่วงฝึก สร้างฐานยาว" })).toBeVisible();
  expect(phases.get("phase-1")).toMatchObject({ name: "สร้างฐานยาว", startDate: "2026-11-30", endDate: "2026-12-06" });

  await monthGrid(page).getByRole("button", { name: "แก้ไขช่วงฝึก พีค" }).click();
  await page.getByRole("dialog", { name: "แก้ไขช่วงฝึก" }).getByRole("button", { name: "ลบ", exact: true }).click();
  await page.getByRole("button", { name: "ลบรายการ" }).click();
  await expect(monthGrid(page).getByRole("button", { name: "แก้ไขช่วงฝึก พีค" })).toHaveCount(0);
  expect(phases.has("p-1")).toBe(false);
  expect(phases.has("phase-1")).toBe(true);
});

test("offline disables every editing entry point", async ({ page, context }) => {
  await mock(page);
  await page.goto("/calendar");
  await expect(row(page, /เวทขา/)).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByTestId("offline-banner")).toBeVisible();
  for (const button of [page.getByRole("button", { name: "เพิ่มรายการ", exact: true }), page.getByRole("button", { name: "เพิ่ม", exact: true }), row(page, /เวทขา/).getByRole("checkbox")]) {
    await expect(button).toBeDisabled();
    await expect(button).toHaveAttribute("title", "ใช้ไม่ได้ขณะออฟไลน์");
  }
  // A row still opens its sheet to read, but saving is off.
  await row(page, /Tempo/).getByRole("button").click();
  await expect(page.getByRole("dialog", { name: "แก้ไขรายการซ้อม" }).getByRole("button", { name: "บันทึก", exact: true })).toBeDisabled();
  await context.setOffline(false);
});

test("offline disables editing a phase from the month grid", async ({ page, context }) => {
  await mock(page);
  await page.goto("/calendar?view=month");
  const name = monthGrid(page).getByRole("button", { name: "แก้ไขช่วงฝึก สร้างฐาน" });
  await expect(name).toBeEnabled();
  await context.setOffline(true);
  await expect(page.getByTestId("offline-banner")).toBeVisible();
  await expect(name).toBeDisabled();
  await expect(name).toHaveAttribute("title", "ใช้ไม่ได้ขณะออฟไลน์");
  await context.setOffline(false);
});

// ---- week swipe ----
// Drag on the strip as a thumb would: start over a day, move sideways by dx, rest a beat so the release carries no flick unless `flick`.
async function swipe(page: Page, dx: number, { flick = false, from = 5 }: { flick?: boolean; from?: number } = {}) {
  const box = (await page.locator(".cal-week[data-current] [data-cal-day]").nth(from).boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + 2, { steps: 6 });
  await page.mouse.move(x + dx, y + 4, { steps: 6 });
  if (!flick) await page.waitForTimeout(160);
  await page.mouse.up();
}

test("swiping the strip forward and back moves a week at a time and keeps the weekday", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar");
  await swipe(page, -260);
  await expect(page).toHaveURL(/date=2026-12-09/);
  await expect(page.getByText("7–13 ธันวาคม 2569")).toBeVisible();
  await expect(dayTitle(page)).toContainText("พุธ 9 ธันวาคม 2569");
  await expect(page.locator(".cal-week[data-current] [data-cal-day]").first()).toHaveAccessibleName(/^จันทร์ 7 ธันวาคม/);
  await swipe(page, 260);
  await expect(page).not.toHaveURL(/date=/);
  await swipe(page, 260);
  await expect(page).toHaveURL(/date=2026-11-25/);
  await expect(page.getByText("23–29 พฤศจิกายน 2569")).toBeVisible();
  await swipe(page, -260);
  await expect(page).not.toHaveURL(/date=/);
  await expect(page.getByText("30 พ.ย. – 6 ธ.ค. 2569")).toBeVisible();
});

test("a flick turns the week where the same drag with a rest before letting go does not", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar");
  // 150px is under half a week (390px) on its own; the finger's speed at release carries it over.
  await swipe(page, -150);
  await expect.poll(() => page.locator(".cal-weeks-track").evaluate(el => el.style.transform)).toContain("+ 0px");
  await expect(page).not.toHaveURL(/date=/);
  await swipe(page, -150, { flick: true });
  await expect(page).toHaveURL(/date=2026-12-09/);
});

test("letting go after a swipe does not pick the day under the finger", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar");
  // Pressed on Saturday and released over Saturday's neighbour after a short drag: nothing is selected, the strip springs back.
  await swipe(page, -45, { from: 5 });
  await expect(page).not.toHaveURL(/date=/);
  const days = page.locator(".cal-week[data-current] [data-cal-day]");
  await expect(days.nth(2)).toHaveAttribute("aria-pressed", "true");
  await expect(days.nth(5)).toHaveAttribute("aria-pressed", "false");
  await expect(dayTitle(page)).toContainText("พุธ 2 ธันวาคม 2569");
  // The strip is back in place and the next plain tap still selects.
  await expect.poll(() => page.locator(".cal-weeks-track").evaluate(el => el.style.transform)).toContain("+ 0px");
  await days.nth(5).click();
  await expect(page).toHaveURL(/date=2026-12-05/);
  // Even a full swipe that lands on another week selects exactly the same weekday, not the day it was released over.
  await swipe(page, -260, { from: 0 });
  await expect(page).toHaveURL(/date=2026-12-12/);
});

// ---- month view ----
test("the nav bar button opens a six-week Monday-first grid; tapping a day returns to that day's week", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar");
  await page.getByRole("button", { name: "ดูทั้งเดือน" }).click();
  await expect(page).toHaveURL(/view=month/);
  const grid = monthGrid(page);
  await expect(grid).toBeVisible();
  await expect(grid.locator("[data-cal-mday]")).toHaveCount(42);
  await expect(grid.locator("[data-cal-mday]").first()).toHaveAccessibleName(/^จันทร์ 30 พฤศจิกายน/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("ธันวาคม 2569");
  await expect(grid.locator("[data-cal-phase]").getByText("สร้างฐาน")).toBeVisible();
  await expect(grid.getByRole("button", { name: /^อังคาร 1 ธันวาคม/ }).locator("i[data-done]")).toHaveCount(1);
  await expect(page.locator(".weekly-plan")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  await grid.getByRole("button", { name: /^พฤหัสบดี 17 ธันวาคม/ }).click();
  await expect(page).toHaveURL(/date=2026-12-17/);
  await expect(page).not.toHaveURL(/view=/);
  await expect(page.getByText("14–20 ธันวาคม 2569")).toBeVisible();
  await expect(dayTitle(page)).toContainText("พฤหัสบดี 17 ธันวาคม 2569");
  await expect(strip(page)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/view=month/);
  await expect(monthGrid(page)).toBeVisible();
});

test("the arrows change the month and วันนี้ comes back; a neighbouring month's day opens its own week", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar?view=month");
  await page.getByRole("button", { name: "เดือนถัดไป" }).click();
  await expect(page).toHaveURL(/date=2027-01-01/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("มกราคม 2570");
  await expect(monthGrid(page).locator("[data-cal-mday]").first()).toHaveAccessibleName(/^จันทร์ 28 ธันวาคม 2569/);
  await page.getByRole("button", { name: "เดือนก่อนหน้า" }).click();
  await page.getByRole("button", { name: "เดือนก่อนหน้า" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("พฤศจิกายน 2569");
  await page.getByRole("button", { name: "วันนี้", exact: true }).click();
  await expect(page).not.toHaveURL(/date=/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("ธันวาคม 2569");
  await monthGrid(page).getByRole("button", { name: /^จันทร์ 30 พฤศจิกายน/ }).click();
  await expect(page).toHaveURL(/date=2026-11-30/);
  await expect(page.getByText("30 พ.ย. – 6 ธ.ค. 2569")).toBeVisible();
});

test("swiping the month grid changes the month", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar?view=month");
  const box = (await page.locator(".cal-mgrid").boundingBox())!;
  const y = box.y + 60;
  await page.mouse.move(box.x + box.width * 0.85, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.2, y + 2, { steps: 8 });
  await page.waitForTimeout(160);
  await page.mouse.up();
  await expect(page).toHaveURL(/date=2027-01-01/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("มกราคม 2570");
});

test("month view survives refresh", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar?date=2026-12-17&view=month");
  await page.reload();
  await expect(monthGrid(page)).toBeVisible();
  await expect(monthGrid(page).getByRole("button", { name: /^พฤหัสบดี 17 ธันวาคม.*เลือกอยู่/ })).toBeVisible();
});

for (const theme of ["light", "dark"]) {
  test(`calendar at 390 in ${theme}: week and month`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(t => localStorage.setItem("rg-theme", t), theme);
    await mock(page);
    await page.goto("/calendar");
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(row(page, /Tempo 4 รอบ/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: `test-results/calendar-week-${theme}-390.png`, fullPage: true });
    await page.getByRole("button", { name: "ดูทั้งเดือน" }).click();
    await expect(monthGrid(page)).toBeVisible();
    await expect(page.locator(".weekly-plan")).toBeVisible();
    await page.screenshot({ path: `test-results/calendar-month-${theme}-390.png`, fullPage: true });
    await page.goto("/calendar");
    await row(page, /Tempo/).getByRole("button").click();
    await expect(page.getByRole("dialog", { name: "แก้ไขรายการซ้อม" }).getByLabel("ชื่อรายการ")).toHaveValue("Tempo 4 รอบ");
    await page.screenshot({ path: `test-results/plan-sheet-${theme}-390.png` });
  });
}

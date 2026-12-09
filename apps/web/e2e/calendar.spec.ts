import { expect, test, type Page } from "@playwright/test";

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
        weeks: [{ weekStart: from, plannedRuns: 3, plannedDistanceMeters: 20000, plannedDurationSeconds: 0, actualRuns: 2, actualDistanceMeters: 14100, actualTimerTimeSeconds: 4800 }],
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

const dayButton = (page: Page, label: RegExp) => page.getByRole("group", { name: "สัปดาห์นี้" }).getByRole("button", { name: label });
const card = (page: Page, name: RegExp) => page.getByRole("article", { name });

test("opens on today's week with markers and the selected day's card", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("30 พ.ย. – 6 ธ.ค. 2569");
  await expect(page.getByText("วิ่งไป 14.1 จาก 20.0 กม.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 2 })).toContainText("พุธ 2 ธันวาคม 2569");
  const strip = page.getByRole("group", { name: "สัปดาห์นี้" }).getByRole("button");
  await expect(strip).toHaveCount(7);
  await expect(strip.first()).toHaveAccessibleName(/^จันทร์ 30 พฤศจิกายน 2569, พัก 1/);
  await expect(dayButton(page, /^พุธ 2 ธันวาคม/)).toHaveAttribute("aria-current", "date");
  await expect(dayButton(page, /^พุธ 2 ธันวาคม/)).toHaveAccessibleName(/วิ่ง 1 เวท 1, เลือกอยู่/);
  await expect(dayButton(page, /^อังคาร 1 ธันวาคม/)).toHaveAccessibleName(/ทำครบแล้ว/);

  // Two slots stack with their labels; purpose is under ทำไม, notes are numbered steps without blank lines.
  const tempo = card(page, /Tempo 4 รอบ/);
  await expect(card(page, /.+/)).toHaveCount(2);
  await expect(tempo).toContainText("วิ่ง · เช้า");
  await expect(card(page, /เวทขา/)).toContainText("เวท · เย็น");
  await expect(tempo.locator("section", { hasText: "ทำไม" })).toContainText("เพิ่มความอึดที่เพซเร็ว");
  await expect(tempo.getByRole("listitem")).toHaveText(["1วอร์มอัพ 10 นาที", "2วิ่ง 4 รอบ", "3คูลดาวน์ 5 นาที"]);
  await expect(tempo).toContainText("151–180 ครั้ง/นาที");
  await expect(tempo).toContainText("รู้สึกประมาณ เริ่มหอบ พูดได้เป็นวลี ไปจนถึง หนัก พูดได้ทีละคำ");
  await expect(tempo).toContainText("ความรู้สึกตอนวิ่ง");
  await expect(tempo.getByText("ทำแล้ว")).toHaveCount(0);
});

test("tapping the strip changes the day and the URL; refresh and back keep the place", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar");
  await dayButton(page, /^อังคาร 1 ธันวาคม/).click();
  await expect(page).toHaveURL(/date=2026-12-01/);
  const easy = card(page, /Easy 6 กม\./);
  await expect(easy).toContainText("ทำแล้ว");
  await expect(easy.locator("section", { hasText: "ทำไม" })).toContainText("สร้างฐานแอโรบิก");
  await expect(easy.locator("section", { hasText: "ผล" })).toContainText("6 กม.");
  await expect(easy.locator("section", { hasText: "ผล" })).toContainText("6.1 กม. · 35 นาที");
  await expect(easy.locator("section", { hasText: "ผล" })).toContainText("เพซเฉลี่ย 5:44 /กม.");
  await expect(easy).toContainText("136–150 ครั้ง/นาที");

  await page.reload();
  await expect(page.getByRole("heading", { level: 2 })).toContainText("อังคาร 1 ธันวาคม 2569");
  await expect(card(page, /Easy 6 กม\./)).toBeVisible();

  await dayButton(page, /^เสาร์ 5 ธันวาคม/).click();
  await expect(page.getByRole("heading", { level: 2 })).toContainText("เสาร์ 5 ธันวาคม 2569");
  await page.goBack();
  await expect(page.getByRole("heading", { level: 2 })).toContainText("อังคาร 1 ธันวาคม 2569");
});

test("‹ › move a week and วันนี้ comes back", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar");
  await page.getByRole("button", { name: "สัปดาห์ถัดไป" }).click();
  await expect(page).toHaveURL(/date=2026-12-09/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("7–13 ธันวาคม 2569");
  await dayButton(page, /^จันทร์ 7 ธันวาคม/).click();
  await expect(card(page, /Easy สัปดาห์หน้า/)).toContainText("Z1");
  await page.getByRole("button", { name: "สัปดาห์ก่อนหน้า" }).click();
  await page.getByRole("button", { name: "สัปดาห์ก่อนหน้า" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("23–29 พฤศจิกายน 2569");
  await page.getByRole("button", { name: "วันนี้", exact: true }).click();
  await expect(page).not.toHaveURL(/date=/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("30 พ.ย. – 6 ธ.ค. 2569");
  await expect(page.getByRole("heading", { level: 2 })).toContainText("พุธ 2 ธันวาคม 2569");
  await expect(card(page, /Tempo 4 รอบ/)).toBeVisible();
});

test("rest day, free-text intensity, unplanned run and empty day", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar?date=2026-11-30");
  // A rest day with no purpose says the one fixed line; nothing else is made up.
  await expect(card(page, /พักเต็มวัน/).locator("section", { hasText: "ทำไม" })).toContainText("การพักก็คือการซ้อม");

  // Free text stays as written with a general feel line, and no purpose means no ทำไม.
  await dayButton(page, /^เสาร์ 5 ธันวาคม/).click();
  const lt = card(page, /LT Test Run/);
  await expect(lt).toContainText("หนักแต่คุมได้");
  await expect(lt).toContainText("รู้สึกประมาณ");
  await expect(lt).not.toContainText("ครั้ง/นาที");
  await expect(lt.getByRole("heading", { name: "ทำไม" })).toHaveCount(0);

  await dayButton(page, /^พฤหัสบดี 3 ธันวาคม/).click();
  const unplanned = card(page, /วิ่งนอกแผน/);
  await expect(unplanned).toContainText("ทำแล้ว");
  await expect(unplanned).toContainText("8 กม. · 45 นาที");
  await expect(unplanned.getByRole("link", { name: "ดูรายละเอียดการวิ่ง" })).toHaveAttribute("href", /\/extractions\/a2/);

  await dayButton(page, /^ศุกร์ 4 ธันวาคม/).click();
  await expect(card(page, /วันที่ยังว่าง/)).toContainText("ยังไม่มีรายการซ้อม");
  await expect(page.getByRole("button", { name: "เพิ่มรายการ" })).toBeVisible();
});

test("strength toggles done and keeps its other fields", async ({ page }) => {
  const workouts = await mock(page);
  workouts.set("legs", { ...workouts.get("legs")!, purpose: "แข็งแรงขึ้น" });
  await page.goto("/calendar");
  const legs = card(page, /เวทขา/);
  const toggle = legs.getByRole("button", { name: "ทำเสร็จแล้ว" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(legs).toContainText("ทำแล้ว · 30 นาที");
  expect(workouts.get("legs")).toMatchObject({ completedManually: true, purpose: "แข็งแรงขึ้น", title: "เวทขา" });
});

test("add and edit a planned workout through the sheet; purpose and notes show as ทำไม and numbered steps", async ({ page }) => {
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

  const item = card(page, /Easy 30 นาที/);
  await expect(item).toContainText("วิ่ง · เช้ามืด");
  await expect(item).toContainText("30 นาที");
  await expect(item.locator("section", { hasText: "ทำไม" })).toContainText("ฟื้นตัวหลังวันหนัก");
  await expect(item.getByRole("listitem")).toHaveText(["1ก้าวสั้น ๆ", "2หายใจลึก"]);
  expect(workouts.get("w-1")).toMatchObject({ date: "2026-12-04", targetDurationSeconds: 1800, intensity: "Z2", kind: "Run", purpose: "ฟื้นตัวหลังวันหนัก" });

  // Editing one field keeps every other one, purpose included.
  await item.getByRole("button", { name: /แก้ไข/ }).click();
  const edit = page.getByRole("dialog", { name: "แก้ไขรายการซ้อม" });
  await expect(edit.getByLabel("ทำไมต้องซ้อมอันนี้")).toHaveValue("ฟื้นตัวหลังวันหนัก");
  await edit.getByLabel("ชื่อรายการ").fill("Easy 40 นาที");
  await edit.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(card(page, /Easy 40 นาที/)).toBeVisible();
  await expect(card(page, /Easy 30 นาที/)).toHaveCount(0);
  expect(workouts.get("w-1")).toMatchObject({ title: "Easy 40 นาที", purpose: "ฟื้นตัวหลังวันหนัก", notes: "ก้าวสั้น ๆ\nหายใจลึก", slot: "เช้ามืด", intensity: "Z2", targetDurationSeconds: 1800 });
});

test("deleting a workout asks first and only removes it after confirming", async ({ page }) => {
  const workouts = await mock(page);
  await page.goto("/calendar");
  await card(page, /Tempo/).getByRole("button", { name: /แก้ไข/ }).click();
  await page.getByRole("dialog", { name: "แก้ไขรายการซ้อม" }).getByRole("button", { name: "ลบ", exact: true }).click();
  await page.getByRole("button", { name: "ยกเลิก" }).last().click();
  expect(workouts.has("tempo")).toBe(true);
  await page.getByRole("dialog", { name: "แก้ไขรายการซ้อม" }).getByRole("button", { name: "ลบ", exact: true }).click();
  await page.getByRole("button", { name: "ลบรายการ" }).click();
  await expect(card(page, /Tempo/)).toHaveCount(0);
  expect(workouts.has("tempo")).toBe(false);
});

test("the + menu adds a workout on the selected day or a training phase", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar?date=2026-12-04");
  const plus = page.getByRole("button", { name: "เพิ่ม", exact: true });
  await plus.click();
  await expect(plus).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".cal-menu").getByRole("button")).toHaveText(["เพิ่มรายการซ้อม", "เพิ่มช่วงฝึก", "จัดการประเภท"]);
  // + again closes the menu (it must not close on press and reopen on click).
  await plus.click();
  await expect(plus).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".cal-menu")).toHaveCount(0);
  await plus.click();
  await page.locator(".cal-menu").getByRole("button", { name: "เพิ่มรายการซ้อม" }).click();
  await expect(page.getByRole("dialog", { name: "เพิ่มรายการซ้อม" }).getByLabel("วันที่")).toHaveValue("2026-12-04");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "เพิ่ม", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "เพิ่ม", exact: true }).click();
  await page.locator(".cal-menu").getByRole("button", { name: "เพิ่มช่วงฝึก" }).click();
  await expect(page.getByRole("dialog", { name: "เพิ่มช่วงฝึก" }).getByLabel("เริ่ม")).toHaveValue("2026-12-04");
});

test("an AI workout carries an AI badge and its card says who made it", async ({ page }) => {
  const workouts = await mock(page);
  workouts.set("tempo", { ...workouts.get("tempo")!, author: "AI" });
  await page.goto("/calendar");
  const tempo = card(page, /Tempo 4 รอบ/);
  await expect(tempo).toHaveAccessibleName(/สร้างโดย AI/);
  await expect(tempo.getByTestId("ai-badge")).toBeVisible();
  await expect(card(page, /เวทขา/).getByTestId("ai-badge")).toHaveCount(0);
  await tempo.getByRole("button", { name: /แก้ไข/ }).click();
  await expect(page.getByRole("dialog", { name: "แก้ไขรายการซ้อม" })).toContainText("สร้างโดย AI");
});

test("add, edit and delete a training phase from the month grid", async ({ page }) => {
  const phases = seedPhases();
  await mock(page, undefined, phases);
  await page.goto("/calendar?view=month");
  await page.getByRole("button", { name: "เพิ่ม", exact: true }).click();
  await page.locator(".cal-menu").getByRole("button", { name: "เพิ่มช่วงฝึก" }).click();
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
  await expect(card(page, /เวทขา/)).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByTestId("offline-banner")).toBeVisible();
  for (const button of [page.getByRole("button", { name: "เพิ่มรายการ", exact: true }), page.getByRole("button", { name: "เพิ่ม", exact: true }), card(page, /เวทขา/).getByRole("button", { name: "ทำเสร็จแล้ว" }), card(page, /Tempo/).getByRole("button", { name: /แก้ไข/ })]) {
    await expect(button).toBeDisabled();
    await expect(button).toHaveAttribute("title", "ใช้ไม่ได้ขณะออฟไลน์");
  }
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

for (const theme of ["latte", "mocha"]) {
  for (const width of [390, 1280]) {
    test(`plan sheet at ${width} in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.addInitScript(t => localStorage.setItem("rg-theme", t), theme);
      await mock(page);
      await page.goto("/calendar");
      await card(page, /Tempo/).getByRole("button", { name: /แก้ไข/ }).click();
      const sheet = page.getByRole("dialog", { name: "แก้ไขรายการซ้อม" });
      await expect(sheet.getByLabel("ชื่อรายการ")).toHaveValue("Tempo 4 รอบ");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: `test-results/plan-sheet-${theme}-${width}.png` });
    });
  }
}

for (const theme of ["latte", "mocha"]) {
  for (const vp of [{ name: "phone", width: 390, height: 844 }, { name: "desktop", width: 1280, height: 900 }]) {
    test(`calendar at ${vp.name} in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.addInitScript(t => localStorage.setItem("rg-theme", t), theme);
      await mock(page);
      await page.goto("/calendar");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(card(page, /Tempo 4 รอบ/)).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: `test-results/calendar-${theme}-${vp.width}.png`, fullPage: true });
    });
  }
}

// Drag on the card with the pointer, as a thumb would: sideways by dx, with a little vertical drift.
async function swipe(page: Page, dx: number, dy = 6) {
  const box = (await page.locator(".cal-track").boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + 40;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}

test("swiping the card moves to the next and previous day and the URL follows", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar");
  await swipe(page, -150);
  await expect(page).toHaveURL(/date=2026-12-03/);
  await expect(page.getByRole("heading", { level: 2 })).toContainText("พฤหัสบดี 3 ธันวาคม 2569");
  await expect(dayButton(page, /^พฤหัสบดี 3 ธันวาคม/)).toHaveAttribute("aria-pressed", "true");
  await swipe(page, 150);
  await expect(page.getByRole("heading", { level: 2 })).toContainText("พุธ 2 ธันวาคม 2569");
  await swipe(page, 150);
  await expect(page).toHaveURL(/date=2026-12-01/);
  await expect(card(page, /Easy 6 กม\./)).toBeVisible();
});

test("a short drag springs back to the same day", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar");
  await expect(card(page, /Tempo 4 รอบ/)).toBeVisible();
  await swipe(page, -30);
  await expect(page).not.toHaveURL(/date=/);
  await expect(page.getByRole("heading", { level: 2 })).toContainText("พุธ 2 ธันวาคม 2569");
  await expect.poll(() => page.locator("[data-cal-current]").evaluate(el => getComputedStyle(el).transform)).toBe("none");
});

test("swiping past the end of the week opens the next week", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar?date=2026-12-06");
  await swipe(page, -150);
  await expect(page).toHaveURL(/date=2026-12-07/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("7–13 ธันวาคม 2569");
  await expect(card(page, /Easy สัปดาห์หน้า/)).toBeVisible();
});

test("the card slides in from the right for a later day while the track keeps its height", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mock(page);
  await page.goto("/calendar");
  await expect(card(page, /Tempo 4 รอบ/)).toBeVisible();
  await page.waitForTimeout(300);
  // Sample the track height and the incoming card's offset on every frame.
  await page.evaluate(() => {
    const w = window as unknown as { __frames: { h: number; x: number }[] };
    w.__frames = [];
    const track = document.querySelector<HTMLElement>(".cal-track")!;
    const tick = () => {
      const cur = document.querySelector<HTMLElement>("[data-cal-current]")!;
      w.__frames.push({ h: track.offsetHeight, x: cur.getBoundingClientRect().left - track.getBoundingClientRect().left });
      if (w.__frames.length < 120) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await dayButton(page, /^เสาร์ 5 ธันวาคม/).click();
  await page.waitForTimeout(100);
  await page.screenshot({ path: "test-results/calendar-slide-mid.png" });
  await expect(card(page, /LT Test Run/)).toBeVisible();
  await expect.poll(() => page.locator(".cal-track").evaluate(el => el.getAttribute("style") ?? "")).not.toContain("height");
  const frames = await page.evaluate(() => (window as unknown as { __frames: { h: number; x: number }[] }).__frames);
  const sliding = frames.filter(f => f.x > 1);
  expect(sliding.length).toBeGreaterThan(2);
  const lastSlide = frames.lastIndexOf(sliding.at(-1)!);
  expect(frames.slice(0, lastSlide + 1).every(f => f.h === frames[0].h)).toBe(true);
});

test("with reduced motion the day changes with a crossfade and no sideways movement", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mock(page);
  await page.goto("/calendar");
  await expect(card(page, /Tempo 4 รอบ/)).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as { __sideways: boolean };
    w.__sideways = false;
    const tick = () => {
      for (const a of document.querySelector(".cal-track")!.getAnimations({ subtree: true })) {
        if ((a.effect as KeyframeEffect).getKeyframes().some(k => k.transform && k.transform !== "none")) w.__sideways = true;
      }
      for (const el of document.querySelectorAll<HTMLElement>(".cal-panel")) if (getComputedStyle(el).transform !== "none") w.__sideways = true;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await dayButton(page, /^อังคาร 1 ธันวาคม/).click();
  await expect(card(page, /Easy 6 กม\./)).toContainText("ทำแล้ว");
  await swipe(page, -150);
  await expect(page).not.toHaveURL(/date=/);
  await expect(card(page, /Tempo 4 รอบ/)).toBeVisible();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as unknown as { __sideways: boolean }).__sideways)).toBe(false);
});

// ---- month view ----
const monthGrid = (page: Page) => page.getByRole("region", { name: /^ปฏิทิน/ });
const monthDay = (page: Page, label: RegExp) => monthGrid(page).getByRole("button", { name: label });
const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test("ดูทั้งเดือน opens a Monday-first grid with the phase band and the weekly chart; ดูทีละสัปดาห์ goes back", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mock(page);
  await page.goto("/calendar");
  // At phone width the week title stays on one line.
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveText("30 พ.ย. – 6 ธ.ค. 2569");
  expect(await title.evaluate(el => el.getBoundingClientRect().height < 2 * parseFloat(getComputedStyle(el).fontSize))).toBe(true);
  await page.getByRole("button", { name: "ดูทั้งเดือน" }).click();
  await expect(page).toHaveURL(/view=month/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("ธันวาคม 2569");
  const cells = monthGrid(page).locator("[data-cal-mday]");
  await expect(cells).toHaveCount(35);
  await expect(cells.first()).toHaveAccessibleName(/^จันทร์ 30 พฤศจิกายน 2569/);
  await expect(cells.last()).toHaveAccessibleName(/^อาทิตย์ 3 มกราคม 2570/);
  await expect(monthDay(page, /^พุธ 2 ธันวาคม/)).toHaveAccessibleName(/วันนี้, วิ่ง 1 เวท 1, เลือกอยู่/);
  await expect(monthDay(page, /^อังคาร 1 ธันวาคม/)).toHaveAccessibleName(/ทำครบแล้ว/);
  await expect(monthDay(page, /^พุธ 2 ธันวาคม/)).toHaveAttribute("aria-current", "date");
  await expect(monthGrid(page).getByText("สร้างฐาน")).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "แผนเทียบที่ทำจริงรายสัปดาห์" })).toBeVisible();
  await expect(page.getByText("ทำแล้ว 1 จาก 5 รายการ")).toBeVisible();
  expect(await noHorizontalScroll(page)).toBe(true);

  await page.getByRole("button", { name: "ดูทีละสัปดาห์" }).click();
  await expect(page).not.toHaveURL(/view=month/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("30 พ.ย. – 6 ธ.ค. 2569");
  await expect(card(page, /Tempo 4 รอบ/)).toBeVisible();
  await expect(monthGrid(page)).toHaveCount(0);
});

test("‹ › change the month and วันนี้ comes back", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar?view=month");
  await page.getByRole("button", { name: "เดือนถัดไป" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("มกราคม 2570");
  await expect(page).toHaveURL(/date=2027-01-01/);
  await expect(monthDay(page, /^จันทร์ 28 ธันวาคม/)).toBeVisible();
  await page.getByRole("button", { name: "เดือนก่อนหน้า" }).click();
  await page.getByRole("button", { name: "เดือนก่อนหน้า" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("พฤศจิกายน 2569");
  await page.getByRole("button", { name: "วันนี้", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("ธันวาคม 2569");
  await expect(page).toHaveURL(/view=month/);
  await expect(page).not.toHaveURL(/date=/);
});

test("swiping the month grid changes the month", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar?view=month");
  await expect(monthGrid(page).getByText("สร้างฐาน")).toBeVisible();
  const box = (await monthGrid(page).locator(".cal-mgrid").boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + 30];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 80, y + 4, { steps: 4 });
  await page.mouse.move(x - 160, y + 6, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("มกราคม 2570");
  await expect(page).toHaveURL(/date=2027-01-01/);
});

test("tapping a day lands on that day's week with the day selected", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar?view=month");
  await monthDay(page, /^เสาร์ 5 ธันวาคม/).click();
  await expect(page).toHaveURL(/date=2026-12-05/);
  await expect(page).not.toHaveURL(/view=/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("30 พ.ย. – 6 ธ.ค. 2569");
  await expect(page.getByRole("heading", { level: 2 })).toContainText("เสาร์ 5 ธันวาคม 2569");
  await expect(dayButton(page, /^เสาร์ 5 ธันวาคม/)).toHaveAttribute("aria-pressed", "true");
  await expect(card(page, /LT Test Run/)).toBeVisible();
  await expect(monthGrid(page)).toHaveCount(0);
});

test("tapping a day from the neighbouring month opens its own week", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar?view=month");
  await monthDay(page, /^อาทิตย์ 3 มกราคม/).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("28 ธ.ค. – 3 ม.ค. 2570");
  await expect(page.getByRole("heading", { level: 2 })).toContainText("อาทิตย์ 3 มกราคม 2570");
});

test("month view survives refresh and the browser back button", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar");
  await page.getByRole("button", { name: "ดูทั้งเดือน" }).click();
  await page.getByRole("button", { name: "เดือนถัดไป" }).click();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("มกราคม 2570");
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("ธันวาคม 2569");
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("30 พ.ย. – 6 ธ.ค. 2569");
  await expect(card(page, /Tempo 4 รอบ/)).toBeVisible();
});

test("Back right after tapping a month day leaves the month grid visible", async ({ page }) => {
  await mock(page);
  await page.goto("/calendar?view=month");
  await expect(monthGrid(page).getByText("สร้างฐาน")).toBeVisible();
  await monthDay(page, /^พฤหัสบดี 3 ธันวาคม/).click();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("ธันวาคม 2569");
  // A morph that was cut short must not leave its fill-forwards state hiding the grid.
  await page.waitForTimeout(400);
  const opacities = await page.evaluate(() => [...document.querySelectorAll("[data-cal-mrow], .cal-mweekdays")].map(el => getComputedStyle(el).opacity));
  expect(opacities.length).toBeGreaterThan(0);
  expect(opacities.every(o => o === "1")).toBe(true);
  await expect(monthDay(page, /^พฤหัสบดี 3 ธันวาคม/)).toBeVisible();
});

test("with reduced motion the month and week crossfade without moving", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mock(page);
  await page.goto("/calendar?view=month");
  await expect(monthGrid(page).getByText("สร้างฐาน")).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as { __moved: boolean };
    w.__moved = false;
    const tick = () => {
      // Button press feedback (a CSS transition on :active) is not the calendar moving; only animations count.
      for (const a of document.getAnimations()) {
        if (a instanceof CSSTransition) continue;
        if ((a.effect as KeyframeEffect).getKeyframes().some(k => k.transform && k.transform !== "none")) w.__moved = true;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await monthDay(page, /^พฤหัสบดี 3 ธันวาคม/).click();
  await expect(page.getByRole("heading", { level: 2 })).toContainText("พฤหัสบดี 3 ธันวาคม 2569");
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as unknown as { __moved: boolean }).__moved)).toBe(false);
});

for (const theme of ["latte", "mocha"]) {
  for (const vp of [{ name: "phone", width: 390, height: 844 }, { name: "desktop", width: 1280, height: 900 }]) {
    test(`month view at ${vp.name} in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.addInitScript(t => localStorage.setItem("rg-theme", t), theme);
      await mock(page);
      await page.goto("/calendar?view=month");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(monthGrid(page).getByText("สร้างฐาน")).toBeVisible();
      await expect(page.getByRole("heading", { level: 2, name: "แผนเทียบที่ทำจริงรายสัปดาห์" })).toBeVisible();
      expect(await noHorizontalScroll(page)).toBe(true);
      await page.screenshot({ path: `test-results/month-${theme}-${vp.width}.png`, fullPage: true });
    });
  }
}

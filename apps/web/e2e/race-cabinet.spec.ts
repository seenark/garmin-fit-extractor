import { expect, test, type Page } from "@playwright/test";
import { raceToday } from "../src/lib/races/dates";
import { signIn } from "./cls";

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function addEvent(page: Page, name: string, date: string, meters: number) {
  const response = await page.request.post("/api/v2/race-events", {
    data: { name, firstDate: date, lastDate: date, province: "TH-20", distances: [{ meters }] },
  });
  expect(response.status()).toBe(201);
  const event: { id: string; distances: { id: string }[] } = await response.json();
  return event;
}

async function enter(page: Page, event: { id: string; distances: { id: string }[] }) {
  const response = await page.request.post("/api/v2/race-entries", { data: { eventId: event.id, distanceId: event.distances[0]!.id } });
  expect(response.status()).toBe(201);
  const entry: { id: string } = await response.json();
  return entry.id;
}

test("entering an upcoming race shows the days remaining", async ({ page }) => {
  const id = unique();
  const name = `งานหน้า ${id}`;
  await signIn(page, `race-upcoming-${id}`);
  // Far enough ahead that it never shows up on a calendar another spec is looking at.
  const event = await addEvent(page, name, raceToday(new Date(Date.now() + 200 * 86_400_000)), 10_000);

  await page.goto(`/races/${event.id}`);
  await page.getByRole("button", { name: "ลงแข่งงานนี้" }).click();
  await expect(page).toHaveURL(/\/cabinet\/entries\//);
  await expect(page.getByTestId("entry-page").locator("dl")).toContainText("อีก 200 วัน");

  await page.goto("/cabinet");
  const row = page.getByTestId("cabinet-upcoming").getByTestId("race-entry-row").filter({ hasText: name });
  await expect(row).toContainText("อีก 200 วัน");
  await expect(page.getByTestId("cabinet-past")).toHaveCount(0);
});

test("old races without a run: a result makes a PB, a DNF earns no medal", async ({ page }) => {
  const id = unique();
  const finished = `สิบโลเก่า ${id}`;
  const stopped = `ฮาล์ฟไม่จบ ${id}`;
  await signIn(page, `race-result-${id}`);
  const ten = await enter(page, await addEvent(page, finished, "2019-03-10", 10_000));
  const half = await enter(page, await addEvent(page, stopped, "2019-04-14", 21_100));
  const entryPage = page.getByTestId("entry-page");
  const fact = (label: string) => entryPage.locator("dl > div").filter({ hasText: label });

  await page.goto(`/cabinet/entries/${ten}`);
  await expect(entryPage.getByRole("link", { name: "ดูกิจกรรมวิ่ง" })).toHaveCount(0);
  await entryPage.getByRole("button", { name: "แก้ไขผล" }).click();
  const sheet = page.getByTestId("entry-sheet");
  await sheet.getByRole("combobox", { name: /^ผล/ }).selectOption("finished");
  await sheet.getByLabel("เวลาทางการ").fill("45:09");
  await sheet.getByLabel("อันดับรวม").fill("120");
  await sheet.getByLabel("อันดับตามเพศ").fill("31");
  await sheet.getByLabel("อันดับกลุ่มอายุ").fill("7");
  await sheet.getByRole("button", { name: "บันทึก" }).click();
  await expect(sheet).toBeHidden();
  await expect(fact("เวลา")).toContainText("45:09");
  await expect(fact("อันดับรวม")).toContainText("120");
  await expect(fact("อันดับตามเพศ")).toContainText("31");
  await expect(fact("อันดับกลุ่มอายุ")).toContainText("7");

  await page.goto(`/cabinet/entries/${half}`);
  await entryPage.getByRole("group", { name: "บันทึกผล" }).getByRole("button", { name: "DNF · ไม่จบ" }).click();
  await expect(fact("ผล")).toContainText("DNF");
  await expect(entryPage.getByRole("img", { name: /^เหรียญ/ })).toHaveCount(0);

  await page.goto("/cabinet");
  const past = page.getByTestId("cabinet-past").getByTestId("race-entry-row");
  const medal = past.filter({ hasText: finished });
  await expect(medal.getByRole("img", { name: "เหรียญ 10K" })).toBeVisible();
  await expect(medal).toContainText("45:09");
  await expect(medal).toContainText("PB");
  const dnf = past.filter({ hasText: stopped });
  await expect(dnf).toContainText("DNF · ไม่จบการแข่ง");
  await expect(dnf.getByRole("img", { name: /^เหรียญ/ })).toHaveCount(0);
  const pbs = page.getByTestId("cabinet-pbs").getByRole("listitem");
  await expect(pbs).toHaveCount(1);
  await expect(pbs).toContainText("10K");
  await expect(pbs).toContainText("45:09");
});

test("deleting an entry names how many files go with it", async ({ page }) => {
  const id = unique();
  const name = `งานจะลบ ${id}`;
  await signIn(page, `race-delete-${id}`);
  const entry = await enter(page, await addEvent(page, name, "2019-05-12", 10_000));
  const urls: string[] = [];
  for (const file of ["a.pdf", "b.pdf"]) {
    const response = await page.request.post(`/api/v2/race-entries/${entry}/files`, {
      multipart: { file: { name: file, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF\n") } },
    });
    expect(response.status()).toBe(201);
    const stored: { url: string } = await response.json();
    urls.push(stored.url);
  }

  await page.goto(`/cabinet/entries/${entry}`);
  await page.getByRole("button", { name: "ลบการแข่งนี้" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("ไฟล์ 2 ไฟล์");
  await dialog.getByRole("button", { name: "ยกเลิก" }).click();
  await expect(page.getByTestId("race-file")).toHaveCount(2);

  await page.getByRole("button", { name: "ลบการแข่งนี้" }).click();
  await dialog.getByRole("button", { name: "ลบการแข่ง", exact: true }).click();
  await expect(page).toHaveURL(/\/cabinet$/);
  await expect(page.getByTestId("cabinet-empty")).toBeVisible();
  for (const url of urls) expect((await page.request.get(url)).status()).toBe(404);
});

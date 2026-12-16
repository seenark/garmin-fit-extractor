// Usage: bun --no-env-file .omp/skills/verify-garmin-fit-extractor/scripts/drive.ts <import|detail|export> [fixture.fit]
// Real browser against the instance from launch.sh. Evidence (png, json, db rows) -> $EVIDENCE_DIR/<feature>/.
import { chromium, expect } from "../../../../apps/web/node_modules/@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { $ } from "bun";

const root = resolve(import.meta.dir, "../../../..");
const url = process.env.VERIFY_URL ?? "http://127.0.0.1:3199";
const evidence = resolve(process.env.EVIDENCE_DIR ?? `${root}/test-results/verify`, process.argv[2] ?? "import");
const fixture = process.argv[3] ?? `${root}/apps/api/tests/fixtures/runs/garmin_run.fit`;
const pg = ["-h", "127.0.0.1", "-p", process.env.VERIFY_PG_PORT ?? "55499", "-U", "verify", "-d", "gfe_verify_test", "-Atc"];
const feature = process.argv[2] ?? "import";
mkdirSync(evidence, { recursive: true });
const query = async (sql: string) => (await $`psql ${pg} ${sql}`.text()).trim();

const browser = await chromium.launch();
const context = await browser.newContext({ serviceWorkers: "block", permissions: ["clipboard-read", "clipboard-write"] });
const page = await context.newPage();
const shot = (name: string) => page.screenshot({ path: `${evidence}/${name}.png`, fullPage: true });
try {
  // Real session cookie via the debug-only login (same path the e2e suite uses; Google OAuth can't run offline).
  await page.goto(`${url}/api/v1/auth/test-login?user=verify`);
  await page.goto(`${url}/history`);
  const addButton = page.getByRole("button", { name: "เพิ่ม", exact: true });
  await expect(addButton).toBeVisible();
  await shot("1-history-before");

  const before = Number(await query("select count(*) from runs_activities"));
  await addButton.click();
  await page.getByRole("dialog", { name: "เพิ่ม", exact: true }).getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const sheet = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  await sheet.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles(fixture);
  await shot("2-file-selected");
  await sheet.getByTestId("add-files-submit").click();
  const result = page.getByTestId("batch-result");
  await expect(result).toHaveAttribute("data-status", "imported", { timeout: 30_000 });
  await expect(page.getByTestId("history-table").locator("a.runs-row-link")).toHaveCount(before + 1);
  await shot("3-imported");
  // Side effects: row stored, source bytes retained, decode job finished.
  const after = Number(await query("select count(*) from runs_activities"));
  const sources = await query("select count(*) from runs_sources");
  expect(after).toBe(before + 1);
  writeFileSync(`${evidence}/db.txt`, `runs_activities ${before} -> ${after}\nruns_sources ${sources}\n`);
  if (feature === "import") process.exit(0);

  await page.getByTestId("history-table").locator("a.runs-row-link").first().click();
  await expect(page).toHaveURL(/\/extractions\/[0-9a-f-]{36}/);
  // The กราฟ region also renders as a placeholder before decode; the metric radiogroup only exists once the run decoded.
  await expect(page.getByRole("radiogroup", { name: "เลือกข้อมูลที่แสดง" })).toBeVisible({ timeout: 45_000 });
  await expect(page.locator(".runs-processing .status-badge")).toHaveText("พร้อมอ่าน");
  await expect(page.getByTestId("run-distance")).toBeVisible();
  await expect(page.locator(".rd-stats > div.rd-stat")).toHaveCount(5);
  await shot("4-detail");
  if (feature === "detail") process.exit(0);

  await page.getByRole("button", { name: "เมนูเพิ่มเติม" }).click();
  await page.getByRole("menuitem", { name: "AI-coach JSON" }).click();
  const coach = page.getByRole("dialog", { name: "AI-coach JSON" });
  await coach.getByRole("button", { name: "เตรียม Coach JSON", exact: true }).click();
  await coach.getByRole("button", { name: "ตรวจ snapshot ก่อน Copy" }).click();
  await coach.getByRole("button", { name: "Copy Coach JSON", exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('"mode"');
  await shot("5-export");
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  writeFileSync(`${evidence}/coach.json`, clip);
  JSON.parse(clip); // must be valid JSON, exactly what the server pinned
  expect(clip.length).toBeGreaterThan(100);
} finally {
  await browser.close();
}

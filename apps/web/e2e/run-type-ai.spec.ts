import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { signIn } from "./cls";

const activityArchive = fileURLToPath(new URL("../../api/tests/fixtures/runs/garmin_mixed.zip", import.meta.url));
const sql = (statement: string) => execFileSync("psql", [process.env.DATABASE_URL!, "-Atc", statement]).toString();

test("an AI-set Run Type shows the AI badge until the runner confirms it", async ({ page }) => {
  await signIn(page, `run-type-ai-${Date.now()}`);
  await page.goto("/history");
  await page.getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const files = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  await files.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles([{ name: "activity.zip", mimeType: "application/zip", buffer: await readFile(activityArchive) }]);
  await files.getByTestId("add-files-submit").click();
  await expect(page.getByTestId("batch-result").first()).toBeVisible();
  await page.goto("/history");
  await page.locator(".runs-row-link").first().click();
  const activityId = page.url().split("/").pop()!.split("?")[0];
  const cell = page.getByTestId("run-type-cell");
  await expect(cell).toContainText("เลือกประเภท");

  // What set_run_types stores: the run's own Run Type with source ai (the Rust MCP test covers the tool itself).
  const types = await page.request.get("/api/v2/run-types");
  expect(types.ok()).toBe(true);
  expect(sql(`UPDATE runs_activities SET run_type_id=(SELECT t.id FROM run_types t WHERE t.owner_id=runs_activities.owner_id AND t.name='Tempo'), run_type_source='ai' WHERE id='${activityId}'`)).toContain("UPDATE 1");
  await page.reload();
  const source = page.getByTestId("run-type-source");
  await expect(cell).toContainText("Tempo");
  await expect(source).toContainText("AI ตั้งให้");
  await expect(source.locator(".rd-ai-badge")).toHaveText("AI");

  // The runner keeps Tempo through the sheet: the value stays, the source becomes the runner's and the badge goes.
  await cell.click();
  await page.getByTestId("run-type-picker").getByRole("button", { name: "Tempo" }).click();
  await expect(source).toContainText("คุณตั้งเอง");
  await expect(page.locator(".rd-ai-badge")).toHaveCount(0);
  await expect(cell).toContainText("Tempo");
  expect(sql(`SELECT run_type_source FROM runs_activities WHERE id='${activityId}'`).trim()).toBe("user");
});

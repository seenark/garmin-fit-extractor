import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { signIn } from "./cls";

const fixture = (name: string) => fileURLToPath(new URL(`../../api/tests/fixtures/runs/${name}`, import.meta.url));

async function json(page: Page, method: "get" | "post" | "put", url: string, data?: unknown) {
  const response = await page.request[method](url, data === undefined ? {} : { data });
  expect(response.ok(), `${method} ${url}: ${await response.text()}`).toBe(true);
  return response.json();
}

test("every place that shows a run draws its icon from the Run Type, and a treadmill run shows the full pattern", async ({ page }) => {
  await signIn(page, `run-icon-${Date.now()}`);
  await page.goto("/history");
  await page.getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const sheet = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  await sheet.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles(await Promise.all(["garmin_run.fit", "garmin_treadmill.fit"].map(async name => ({ name, mimeType: "application/octet-stream", buffer: await readFile(fixture(name)) }))));
  await sheet.getByTestId("add-files-submit").click();
  await expect(page.getByTestId("batch-result").first()).toBeVisible();

  // The fixtures have no GPS, so give one run an outline the way the processing job would; the other stays a no-GPS run.
  await expect.poll(async () => (await json(page, "get", "/api/v2/runs")).items.length, { timeout: 30_000 }).toBe(2);
  const [outdoor, treadmill]: { id: string }[] = (await json(page, "get", "/api/v2/runs")).items;
  const sql = (statement: string) => execFileSync("psql", [process.env.DATABASE_URL!, "-Atc", statement]).toString().trim();
  // Publishing writes icon_route, so wait until no job is left for these runs before overwriting it.
  await expect.poll(() => sql("SELECT count(*) FROM runs_jobs WHERE status IN ('queued','processing')"), { timeout: 30_000 }).toBe("0");
  sql(`UPDATE runs_activities SET icon_route='[[0.05,0.9],[0.2,0.5],[0.5,0.1],[0.8,0.4],[0.95,0.95]]'::jsonb WHERE id='${outdoor!.id}'`);

  // Without a Run Type: neutral pattern, the outdoor run still draws its route.
  await page.goto("/history");
  await expect(page.getByTestId("run-icon")).toHaveCount(2);
  await expect(page.locator(`a[href*="${outdoor!.id}"] [data-testid="run-icon"]`)).toHaveAttribute("data-route", "line");
  await expect(page.locator(`a[href*="${treadmill!.id}"] [data-testid="run-icon"]`)).toHaveAttribute("data-route", "none");
  await expect(page.getByTestId("run-icon").first()).toHaveAttribute("data-pattern", "hills");

  // Give both runs a Run Type and restyle it.
  const easy = (await json(page, "get", "/api/v2/run-types")).items.find((t: { name: string }) => t.name === "Easy");
  for (const run of [outdoor!, treadmill!]) await json(page, "put", `/api/v2/runs/${run.id}/run-type`, { runTypeId: easy.id });
  await json(page, "put", `/api/v2/run-types/${easy.id}`, { pattern: "peaks", color: "plum" });

  const icon = (scope: ReturnType<Page["locator"]>) => scope.getByTestId("run-icon");
  await page.goto("/history");
  await expect(icon(page.locator(`a[href*="${outdoor!.id}"]`))).toHaveAttribute("data-pattern", "peaks");
  await expect(icon(page.locator(`a[href*="${outdoor!.id}"]`))).toHaveAttribute("style", /#e6e1ef/);
  await expect(icon(page.locator(`a[href*="${outdoor!.id}"]`))).toHaveAttribute("data-route", "line");
  await expect(icon(page.locator(`a[href*="${treadmill!.id}"]`))).toHaveAttribute("data-route", "none");

  await page.goto("/");
  await expect(icon(page.getByTestId("dash-run-link").first())).toHaveAttribute("data-pattern", "peaks");

  await page.goto(`/extractions/${treadmill!.id}`);
  const header = icon(page.locator(".titlewrap"));
  await expect(header).toHaveAttribute("data-route", "none");
  await expect(header).toHaveAttribute("data-pattern", "peaks");

  // Unassigned shoes list, then a shoe's own run list.
  await page.goto("/shoes/unassigned");
  await expect(icon(page.getByTestId("unassigned-row").first())).toHaveAttribute("data-pattern", "peaks");
  const shoe = await json(page, "post", "/api/v2/shoes", { brand: "Test", model: "Icon", nickname: null, size: null, startingDistanceMeters: 0 });
  await json(page, "put", `/api/v2/runs/${outdoor!.id}/shoes`, { usages: [{ shoeId: shoe.id }] });
  await page.goto(`/shoes/${shoe.id}`);
  await expect(icon(page.getByTestId("shoe-activities"))).toHaveAttribute("data-route", "line");

  // Changing the Run Type's pattern or colour changes the icon everywhere.
  await json(page, "put", `/api/v2/run-types/${easy.id}`, { pattern: "waves", color: "clay" });
  await page.goto("/history");
  await expect(icon(page.locator(`a[href*="${outdoor!.id}"]`))).toHaveAttribute("data-pattern", "waves");
  await expect(icon(page.locator(`a[href*="${outdoor!.id}"]`))).toHaveAttribute("style", /#f4e4d8/);
});

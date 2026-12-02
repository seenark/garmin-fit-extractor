import { expect, test } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import type { RunDetail } from "../src/lib/runs-types";

const archive = "/Volumes/HadesGodBlue/CodeSook/garmin-fit-extractor/sample-sources/garmin-zips/25218858504.zip";
test.use({ viewport: { width: 390, height: 844 } });

test("visual", async ({ page, context }) => {
  test.setTimeout(300_000);
  await page.goto("/api/v1/auth/test-login?user=visual");
  const imported = await context.request.post("/api/v2/runs/imports", { multipart: { files: { name: "a.zip", mimeType: "application/zip", buffer: await readFile(archive) } } });
  const body: { items: { status: string; activityId: string | null }[] } = await imported.json();
  const id = body.items.find((item) => item.status === "imported")?.activityId;
  await expect.poll(async () => {
    const detail: RunDetail = await (await context.request.get(`/api/v2/runs/${id}`)).json();
    return detail.processing.status === "ready" && detail.processing.historyStatus !== "pending";
  }, { timeout: 280_000 }).toBe(true);
  await page.goto(`/extractions/${id}/share`);
  const preview = page.getByRole("img", { name: "ภาพตัวอย่างการ์ดแชร์" });
  await expect(preview).toBeVisible();
  await page.screenshot({ path: "/tmp/vis-screen.png", fullPage: true });
  for (const theme of [/Garage Blue/, /Dracula/]) {
    await page.getByRole("radio", { name: theme }).click();
    for (const size of [/9:16/, /4:5/, /1:1/]) {
      await page.getByRole("radio", { name: size }).click();
      await expect(page.getByRole("button", { name: "ดาวน์โหลด PNG" })).toBeEnabled();
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: "ดาวน์โหลด PNG" }).click();
      await writeFile(`/tmp/vis-${String(theme).replace(/\W/g, "")}-${String(size).replace(/\W/g, "")}.png`, await readFile((await (await download).path())!));
    }
  }
});

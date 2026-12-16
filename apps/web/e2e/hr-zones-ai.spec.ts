import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { signIn } from "./cls";

const sql = (statement: string) => execFileSync("psql", [process.env.DATABASE_URL!, "-Atc", statement]).toString();

test("AI-set HR Zone edges show who set them until the runner saves their own", async ({ page }) => {
  await signIn(page, `hr-zones-ai-${Date.now()}`);
  await page.goto("/settings");
  const edges = page.getByRole("textbox", { name: /ขอบเขต \(bpm/ });
  const save = page.getByRole("button", { name: "บันทึก", exact: true });
  const label = page.getByTestId("hr-zones-ai");

  await edges.fill("120, 136, 151, 166, 181, 202");
  await save.click();
  await expect(page.getByRole("status")).toContainText("บันทึกแล้ว");
  await expect(label).toHaveCount(0);

  const me = await (await page.request.get("/api/v1/auth/me")).json();
  expect(sql(`UPDATE user_hr_zones SET set_by='ai', reason='Coach set from LT test' WHERE owner_id='${me.user.id}'`)).toContain("UPDATE 1");
  await page.reload();
  await expect(label).toContainText("ตั้งโดย AI: Coach set from LT test");
  await expect(label.locator(".rd-ai-badge")).toHaveText("AI");

  await edges.fill("125, 140, 155, 170, 185, 200");
  await save.click();
  await expect(page.getByRole("status")).toContainText("บันทึกแล้ว");
  await expect(label).toHaveCount(0);
  expect(sql(`SELECT set_by FROM user_hr_zones WHERE owner_id='${me.user.id}'`).trim()).toBe("user");
});

import { expect, test } from "@playwright/test";

// Credentials match ADMIN_USERNAME / ADMIN_PASSWORD_HASH in scripts/e2e.ts (test-only, not a secret).
const username = "e2e-admin";
const password = "e2e-admin-password";

test("admin signs in, approves a pending user, and that user can use the API at once", async ({ page, playwright, baseURL }) => {
  const slug = `pending-${Date.now()}`;
  const runner = await playwright.request.newContext({ baseURL });
  // Test-auth login (GARMIN_FIT_TEST_AUTH=true) creates a Pending user and a session cookie in `runner`.
  await runner.get(`/api/v1/auth/test-login?user=${slug}&status=Pending`, { maxRedirects: 0 });
  expect((await runner.get("/api/v2/runs")).status()).toBe(403);

  await page.goto("/admin/");
  await page.getByLabel("ชื่อผู้ใช้").fill(username);
  await page.getByLabel("รหัสผ่าน").fill("wrong-password");
  await page.getByRole("button", { name: "เข้าสู่ระบบ" }).click();
  await expect(page.getByRole("alert")).toHaveText("ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง");

  await page.getByLabel("รหัสผ่าน").fill(password);
  await page.getByRole("button", { name: "เข้าสู่ระบบ" }).click();
  const row = page.getByTestId("user-row").filter({ hasText: `${slug}@example.test` });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "อนุมัติ" }).click();
  await expect(row).toBeHidden();

  expect((await runner.get("/api/v2/runs")).status()).toBe(200);
  await page.getByRole("tab", { name: "ผู้ใช้ทั้งหมด" }).click();
  await page.getByLabel("สถานะ").selectOption("Approved");
  await expect(page.getByTestId("user-row").filter({ hasText: `${slug}@example.test` })).toContainText("อนุมัติแล้ว");

  await page.getByRole("button", { name: "ออกจากระบบ" }).click();
  await expect(page.getByRole("heading", { name: "เข้าสู่ระบบผู้ดูแล" })).toBeVisible();
  await runner.dispose();
});

test("admin suspends, reactivates and deletes a user behind a typed-email confirmation, all in the audit log", async ({ page, playwright, baseURL }) => {
  const slug = `lifecycle-${Date.now()}`;
  const email = `${slug}@example.test`;
  const runner = await playwright.request.newContext({ baseURL });
  await runner.get(`/api/v1/auth/test-login?user=${slug}&status=Approved`, { maxRedirects: 0 });
  expect((await runner.get("/api/v2/runs")).status()).toBe(200);

  await page.goto("/admin/");
  await page.getByLabel("ชื่อผู้ใช้").fill(username);
  await page.getByLabel("รหัสผ่าน").fill(password);
  await page.getByRole("button", { name: "เข้าสู่ระบบ" }).click();
  await page.getByRole("tab", { name: "ผู้ใช้ทั้งหมด" }).click();
  const row = page.getByTestId("user-row").filter({ hasText: email });

  await row.getByRole("button", { name: "ระงับ" }).click();
  await expect(row.getByRole("button", { name: "เปิดใช้ใหม่" })).toBeVisible();
  expect((await runner.get("/api/v2/runs")).status()).toBe(401);
  await row.getByRole("button", { name: "เปิดใช้ใหม่" }).click();
  await expect(row).toContainText("อนุมัติแล้ว");

  await row.getByRole("button", { name: "ลบ account" }).click();
  const dialog = page.getByRole("dialog");
  const confirm = dialog.getByRole("button", { name: "ลบถาวร" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("พิมพ์อีเมลเพื่อยืนยัน").fill("someone-else@example.test");
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("พิมพ์อีเมลเพื่อยืนยัน").fill(email.toUpperCase());
  await confirm.click();
  await expect(row).toBeHidden();

  await page.getByRole("tab", { name: "บันทึกการเปลี่ยนแปลง" }).click();
  const entries = page.getByTestId("audit-row").filter({ hasText: email });
  await expect(entries).toHaveCount(3);
  await expect(entries.first()).toContainText("ลบ account แล้ว");
  await runner.dispose();
});

test("the admin app ships its own manifest scoped to /admin/", async ({ request }) => {
  const manifest = await (await request.get("/admin/manifest.webmanifest")).json();
  expect(manifest).toMatchObject({ id: "/admin/", scope: "/admin/", start_url: "/admin/" });
  for (const icon of manifest.icons) expect((await request.get(icon.src)).ok()).toBe(true);
});

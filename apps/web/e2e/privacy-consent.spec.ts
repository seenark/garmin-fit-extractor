import { expect, test, type Page } from "@playwright/test";

const VERSION = "2026-12-31";
const user = (privacyConsentRequired: boolean) => ({ id: "r", email: "Runner@example.test", displayName: "Runner", status: "Approved", privacyVersion: privacyConsentRequired ? null : VERSION, privacyConsentRequired });

async function mockMe(page: Page, state: { me: ReturnType<typeof user> | null }) {
  await page.route("**/api/v1/auth/me", route => state.me
    ? route.fulfill({ json: { user: state.me } })
    : route.fulfill({ status: 401, json: { error: { code: "AUTH_REQUIRED", message: "x" } } }));
}
async function mockData(page: Page) {
  await page.route("**/api/v2/**", route => route.fulfill({ json: { items: [], total: 0, limit: 50, offset: 0, workouts: [], phases: [], weeks: [], runs: [], events: [], entries: [], boundariesBpm: null, source: "device", lthrBpm: null, lastSuccessSyncAt: null, job: null, status: "none", keyExpiresOn: null, daysLeft: null } }));
}

test("Google login stays disabled until the Privacy Policy is ticked, then carries the version", async ({ page }) => {
  await mockMe(page, { me: null });
  await page.goto("/sign-in");
  const login = page.getByRole("button", { name: "เข้าสู่ระบบด้วย Google" });
  await expect(login).toBeDisabled();
  const box = page.getByRole("checkbox", { name: /นโยบายความเป็นส่วนตัว/ });
  await expect(page.getByRole("link", { name: "นโยบายความเป็นส่วนตัว" })).toHaveAttribute("href", "/privacy");
  await box.check();
  await expect(login).toBeEnabled();
  await box.uncheck();
  await expect(login).toBeDisabled();
  await box.check();
  await page.route("**/api/v1/auth/login*", route => route.fulfill({ status: 200, body: "" }));
  const request = page.waitForRequest("**/api/v1/auth/login*");
  await login.click();
  expect(new URL((await request).url()).searchParams.get("consent")).toBe(VERSION);
});

test("the landing CTA leads to the sign-in screen, not straight to Google", async ({ page }) => {
  await mockMe(page, { me: null });
  await page.goto("/");
  await page.getByTestId("landing-cta-top").click();
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(page.getByRole("button", { name: "เข้าสู่ระบบด้วย Google" })).toBeDisabled();
});

test("the Privacy Policy is public and complete", async ({ page }) => {
  await mockMe(page, { me: null });
  await page.goto("/privacy");
  const policy = page.getByTestId("privacy-policy");
  await expect(policy.getByRole("heading", { level: 1 })).toHaveText("นโยบายความเป็นส่วนตัว");
  for (const heading of ["ผู้ควบคุมข้อมูลและการติดต่อ", "ข้อมูลที่เก็บ", "วัตถุประสงค์และฐานทางกฎหมาย", "การเปิดเผยต่อบุคคลที่สาม", "ระยะเวลาเก็บ", "สิทธิของเจ้าของข้อมูลตาม PDPA", "การรักษาความปลอดภัย", "การเปลี่ยนแปลงนโยบาย", "วันที่มีผล"]) {
    await expect(policy.getByRole("heading", { name: new RegExp(heading) })).toBeVisible();
  }
  await expect(policy).toContainText("atiwat.seenark.19@gmail.com");
  await expect(policy).toContainText("31 ธันวาคม 2569");
  for (const said of [
    "คลังงานวิ่งกลาง: นักวิ่งที่เข้าสู่ระบบและได้รับอนุมัติทุกคนเห็นงานที่คุณเพิ่มและรูปปกของงาน",
    "จุดนี้ไม่ถูกแสดงให้ใครเห็น",
    "ผู้อื่นยังอาจนำเข้ารันปลอมหลายจุดเพื่อประมาณจุดเริ่มของคุณได้",
    "ไฟล์การแข่งที่คุณแนบ ได้แก่ รูป certificate และเอกสาร",
    "เขาไม่เห็นอัตราการเต้นของหัวใจ GPS อีเมล ชื่อ Google หรือลิงก์ไปยังรันของคุณ",
    "ไฟล์การแข่ง และตู้เหรียญจะถูกลบทันที",
    "ชื่องานวิ่ง (Race Name) ที่คุณพิมพ์เป็นของคุณคนเดียว",
  ]) await expect(policy).toContainText(said);
});

test("the Privacy Policy goes back to Settings when opened from there, and Home when opened directly", async ({ page }) => {
  await mockMe(page, { me: user(false) });
  await mockData(page);
  await page.goto("/settings");
  await page.getByTestId("settings-privacy").click();
  await expect(page).toHaveURL(/\/privacy$/);
  const back = page.locator("header.nav-bar").getByRole("link", { name: "กลับไปตั้งค่า" });
  await back.click();
  await expect(page).toHaveURL(/\/settings$/);

  await page.goto("/privacy");
  await page.locator("header.nav-bar").getByRole("link", { name: "กลับหน้าหลัก" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("an account without current consent sees the consent screen, accepts, and reaches the app", async ({ page }) => {
  const state = { me: user(true) };
  await mockMe(page, state);
  await mockData(page);
  await page.route("**/api/v1/auth/privacy/accept", route => {
    expect(route.request().postDataJSON()).toEqual({ version: VERSION });
    state.me = user(false);
    return route.fulfill({ json: { user: state.me } });
  });
  await page.goto("/history");
  const screen = page.getByTestId("privacy-consent");
  await expect(screen).toBeVisible();
  await expect(page.locator(".landscape")).toHaveCount(1);
  await expect(page.getByRole("navigation", { name: "เมนูหลัก" })).toHaveCount(0);
  const accept = screen.getByRole("button", { name: "ยอมรับและใช้งานต่อ" });
  await expect(accept).toBeDisabled();
  await screen.getByRole("checkbox").check();
  await accept.click();
  await expect(screen).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "เมนูหลัก" })).toBeVisible();
});

test("deleting the account needs the typed email and returns to sign-in", async ({ page }) => {
  const state: { me: ReturnType<typeof user> | null } = { me: user(false) };
  await mockMe(page, state);
  await mockData(page);
  let sent: unknown = null;
  await page.route("**/api/v1/auth/account", route => {
    sent = route.request().postDataJSON();
    state.me = null;
    return route.fulfill({ status: 204 });
  });
  await page.goto("/settings");
  await expect(page.getByTestId("settings-privacy")).toHaveAttribute("href", "/privacy");
  await page.getByTestId("settings-delete-account").click();
  const dialog = page.getByTestId("confirm-delete");
  const confirm = dialog.getByRole("button", { name: "ลบบัญชีถาวร" });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("textbox").fill("  RUNNER@EXAMPLE.TEST ");
  await expect(confirm).toBeEnabled();
  await dialog.getByRole("textbox").fill("Runner@example.test");
  await confirm.click();
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(page.getByRole("button", { name: "เข้าสู่ระบบด้วย Google" })).toBeVisible();
  expect(sent).toEqual({ confirmEmail: "Runner@example.test" });
});

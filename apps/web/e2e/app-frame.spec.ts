import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { signIn } from "./cls";

const activityArchive = fileURLToPath(new URL("../../api/tests/fixtures/runs/garmin_mixed.zip", import.meta.url));

test.use({ viewport: { width: 390, height: 844 } });

/** A real account with one imported run and one shoe, so both drill-downs exist. */
async function seed(page: Page, user: string) {
  await signIn(page, `${user}-${Date.now()}`);
  await page.goto("/history");
  await page.getByRole("button", { name: "เพิ่มไฟล์" }).click();
  const sheet = page.getByRole("dialog", { name: "เพิ่มไฟล์" });
  await sheet.getByLabel("เลือกไฟล์ FIT หรือ ZIP").setInputFiles([{ name: "activity.zip", mimeType: "application/zip", buffer: await readFile(activityArchive) }]);
  await sheet.getByTestId("add-files-submit").click();
  await expect(page.getByTestId("batch-result").first()).toBeVisible();
  const created = await page.request.post("/api/v2/shoes", { data: { brand: "Asics", model: "Frame", nickname: null, size: null, startingDistanceMeters: 0 } });
  expect(created.ok()).toBe(true);
  const { id: shoeId } = await created.json() as { id: string };
  await page.goto("/history");
  const href = await page.locator('a[href*="/extractions/"]').first().getAttribute("href");
  return { runPath: href!, shoePath: `/shoes/${shoeId}` };
}

const backBox = async (page: Page) => {
  const link = page.locator(".nav-bar .navbar-back");
  await expect(link).toBeVisible();
  const box = (await link.boundingBox())!;
  return { x: box.x, y: box.y, width: box.width, height: box.height };
};

const tall = (page: Page) => page.evaluate(() => { document.body.style.minHeight = "4000px"; });
const scrollTo = (page: Page, top: number) => page.evaluate(y => window.scrollTo({ top: y, behavior: "instant" }), top);

test("the back button sits in the same place on every drill-down, scrolled or not, with and without a banner", async ({ page }) => {
  const { runPath, shoePath } = await seed(page, "frame-pos");
  const boxes: Array<{ label: string; x: number; y: number }> = [];
  for (const banner of [false, true]) {
    if (banner) await page.route("**/api/v2/garmin/connection", route => route.fulfill({ json: { status: "expiring", keyExpiresOn: "2099-01-01", daysLeft: 5 } }));
    for (const [name, path] of [["run", runPath], ["shoe", shoePath]] as const) {
      await page.goto(path);
      if (banner) await expect(page.getByTestId("garmin-banner")).toBeVisible();
      await tall(page);
      for (const top of [0, 600]) {
        await scrollTo(page, top);
        await page.waitForTimeout(150);
        const box = await backBox(page);
        boxes.push({ label: `${name} banner=${banner} scroll=${top}`, x: box.x, y: box.y });
      }
    }
  }
  for (const box of boxes) {
    expect(box.x, box.label).toBeCloseTo(boxes[0]!.x, 0);
    expect(box.y, box.label).toBeCloseTo(boxes[0]!.y, 0);
  }
  expect(boxes[0]!.y).toBeLessThan(48);
});

test("the back button does not move while the page pushes in", async ({ page }) => {
  const { runPath } = await seed(page, "frame-push");
  await page.goto("/history");
  await page.evaluate(() => {
    const w = window as unknown as { __back: string[] };
    w.__back = [];
    const tick = () => {
      const link = document.querySelector(".nav-bar .navbar-back");
      if (link) { const r = link.getBoundingClientRect(); w.__back.push(`${Math.round(r.x)},${Math.round(r.y)}`); }
      requestAnimationFrame(tick);
    };
    tick();
  });
  await page.locator(`a[href="${runPath}"]`).click();
  await expect(page.locator(".nav-bar .navbar-back")).toBeVisible();
  await page.waitForTimeout(900);
  const seen = await page.evaluate(() => [...new Set((window as unknown as { __back: string[] }).__back)]);
  expect(seen).toHaveLength(1);
});

test("back returns to the list at the scroll position it was left at", async ({ page }) => {
  const { runPath } = await seed(page, "frame-scroll");
  await page.goto("/history");
  // A run that finishes processing meanwhile loses a line, and the browser moves the scroll with the list.
  await expect(page.locator(`a[href="${runPath}"]`)).not.toContainText("ประมวลผล", { timeout: 30_000 });
  await tall(page);
  await scrollTo(page, 420);
  await page.evaluate(path => document.querySelector<HTMLAnchorElement>(`a[href="${path}"]`)!.click(), runPath);
  const detail = new URL(runPath, "http://x").pathname;
  await expect(page).toHaveURL(url => url.pathname === detail);
  await page.locator(".nav-bar .navbar-back").click();
  await expect(page).toHaveURL(/\/history/);
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(420);
  // It was a history step, not a new entry: forward is still the detail page.
  await page.goForward();
  await expect(page).toHaveURL(url => url.pathname === detail);
});

test("a drill-down opened directly goes back to its parent without adding history", async ({ page }) => {
  const { runPath, shoePath } = await seed(page, "frame-direct");
  for (const [path, parent, label] of [[runPath, /\/history/, "กลับไปประวัติ"], [shoePath, /\/shoes$/, "กลับไปรองเท้า"]] as const) {
    await page.goto(path);
    await expect(page.locator(".nav-bar .navbar-back")).toBeVisible();
    const length = await page.evaluate(() => history.length);
    await page.getByRole("link", { name: label, exact: true }).click();
    await expect(page).toHaveURL(parent);
    expect(await page.evaluate(() => history.length)).toBe(length);
  }
});

test("the back label is the parent's title and the control is a real link", async ({ page }) => {
  const { runPath, shoePath } = await seed(page, "frame-label");
  await page.goto(runPath);
  await expect(page.locator(".nav-bar .navbar-back")).toHaveText("Runs");
  await expect(page.locator(".nav-bar .navbar-back")).toHaveAttribute("href", /^\/history/);
  await page.goto(shoePath);
  await expect(page.locator(".nav-bar .navbar-back")).toHaveText("รองเท้า");
});

/** Records which view-transition animations ran and whether any of them moved the page. */
async function recordTransitions(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __vt: { types: string[] | null; moved: boolean; pageAnimations: number }[] };
    w.__vt = [];
    const original = document.startViewTransition.bind(document);
    document.startViewTransition = ((arg: { types?: string[] }) => {
      const transition = original(arg as never);
      const entry = { types: arg?.types ?? null, moved: false, pageAnimations: 0 };
      w.__vt.push(entry);
      void transition.ready.then(() => {
        for (const animation of document.getAnimations()) {
          const effect = animation.effect as KeyframeEffect | null;
          if (!effect?.pseudoElement?.includes("(page)")) continue;
          entry.pageAnimations++;
          if (effect.getKeyframes().some(frame => "transform" in frame || "translate" in frame)) entry.moved = true;
        }
      }, () => {});
      return transition;
    }) as typeof document.startViewTransition;
  });
}
const recorded = (page: Page) => page.evaluate(() => (window as unknown as { __vt: { types: string[] | null; moved: boolean; pageAnimations: number }[] }).__vt);

test("a push slides the page in", async ({ page }) => {
  await recordTransitions(page);
  const { runPath } = await seed(page, "frame-slide");
  await page.goto("/history");
  await page.locator(`a[href="${runPath}"]`).click();
  await expect(page.locator(".nav-bar .navbar-back")).toBeVisible();
  await expect.poll(async () => (await recorded(page)).at(-1)?.moved).toBe(true);
});

test("with reduced motion a push crossfades and nothing moves", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await recordTransitions(page);
  const { runPath } = await seed(page, "frame-reduced");
  await page.goto("/history");
  await page.locator(`a[href="${runPath}"]`).click();
  await expect(page.locator(".nav-bar .navbar-back")).toBeVisible();
  await expect.poll(async () => (await recorded(page)).at(-1)?.pageAnimations).toBeGreaterThan(0);
  const last = (await recorded(page)).at(-1)!;
  expect(last.types).toEqual(["reduce"]);
  expect(last.moved).toBe(false);
});

import { devices, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

/** The API-served production build (`vite build`); layout and chunk-loading behaviour only match real users there, not on the Vite dev server. */
export const prodBaseUrl = process.env.PLAYWRIGHT_PROD_URL;

/** Points every test in the calling file at the production build and skips them when the harness did not provide one. */
export function useProductionBuild() {
  test.use({ baseURL: prodBaseUrl });
  test.skip(!prodBaseUrl, "PLAYWRIGHT_PROD_URL is unset; run through scripts/e2e.ts so the production build is served.");
}

type StorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;

/** Slow-4G latency and bandwidth with a 4x slower CPU, the profile the layout-stability budgets are measured on. */
export async function newThrottledMobilePage(browser: Browser, storageState?: StorageState) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    userAgent: devices["Pixel 7"].userAgent,
    deviceScaleFactor: 2.625,
    isMobile: true,
    hasTouch: true,
    serviceWorkers: "block",
    storageState,
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await observeLayoutShifts(page);
  return { context, page };
}

type ShiftSource = { node: string; previous: string; current: string };
type ShiftLog = { __cls: number; __shifts: { value: number; at: number; sources: ShiftSource[] }[] };

/** Sums layout shifts the user did not cause, from the first paint on, and logs which elements moved. Install before navigating. */
export async function observeLayoutShifts(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as ShiftLog;
    w.__cls = 0;
    w.__shifts = [];
    const describe = (node: Node | null) => {
      const element = node instanceof Element ? node : node?.parentElement;
      return element ? `${element.tagName.toLowerCase()}${element.className && typeof element.className === "string" ? `.${element.className.trim().split(/\s+/).join(".")}` : ""}` : "?";
    };
    const box = (rect: DOMRectReadOnly) => `${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.width)}x${Math.round(rect.height)}`;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as unknown as { value: number; hadRecentInput: boolean; startTime: number; sources: { node: Node | null; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }[] }[]) {
        if (entry.hadRecentInput) continue;
        w.__cls += entry.value;
        w.__shifts.push({ value: entry.value, at: Math.round(entry.startTime), sources: entry.sources.map((s) => ({ node: describe(s.node), previous: box(s.previousRect), current: box(s.currentRect) })) });
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
}

/** CLS after the page has loaded and had time to settle late content such as fonts and API data. */
export async function settledCls(page: Page, settleMs = 2500) {
  await page.waitForLoadState("load");
  await page.waitForTimeout(settleMs);
  return page.evaluate(() => (window as unknown as ShiftLog).__cls);
}

/** The shifts behind the CLS number, for a failure message or a debugging run. */
export function layoutShiftSources(page: Page) {
  return page.evaluate(() => (window as unknown as ShiftLog).__shifts);
}

export async function signIn(page: Page, user: string) {
  await page.goto(`/api/v1/auth/test-login?user=${user}`);
}

// Signed-in check of a running app with the Test Account (ADR 0019): pages in a real browser, then MCP.
// Usage: TEST_ACCOUNT_COMMAND='<prints credentials>' bun --no-env-file scripts/check-app.ts --base-url URL
import { parseArgs, stripVTControlCharacters } from "node:util";
import { chromium, expect as baseExpect, type Browser, type Page } from "../apps/web/node_modules/@playwright/test";
import { formatNumber } from "../apps/web/src/lib/formatters";
import { datasetIsCurrent, loadTestData, withDataset, type Manifest } from "./test-data";

const expect = baseExpect.configure({ timeout: 30_000 });

const { values } = parseArgs({ options: { "base-url": { type: "string" } } });
const baseUrl = values["base-url"];
const command = process.env.TEST_ACCOUNT_COMMAND;
if (!baseUrl || !command) {
  console.error("Usage: TEST_ACCOUNT_COMMAND=... bun --no-env-file scripts/check-app.ts --base-url URL");
  process.exit(2);
}

/** Every session and token seen, so no failure reason can carry one. */
const secrets: string[] = [];
const redact = (text: string) => secrets.reduce((out, secret) => out.replaceAll(secret, "[redacted]"), text);
let current = "start";
const pageErrors: string[] = [];

async function step<T>(name: string, run: () => Promise<T>): Promise<T> {
  current = name;
  const result = await run();
  if (pageErrors.length) throw new Error("uncaught page error");
  console.log(`passed: ${name}`);
  return result;
}

// stdout holds the credentials: nothing from it may reach an error message.
async function access(reset = false): Promise<{ session: string; mcpToken: string }> {
  const child = Bun.spawn(["bash", "-c", reset ? `${command} --reset` : command!], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "inherit",
    timeout: 120_000,
  });
  const output = await new Response(child.stdout).text();
  const code = await child.exited;
  if (code !== 0) throw new Error(`the access command exited with ${code}`);
  let printed: { session?: unknown; mcpToken?: unknown } | null = null;
  try {
    printed = JSON.parse(output);
  } catch {}
  const { session, mcpToken } = printed ?? {};
  if (typeof session !== "string" || !session) throw new Error("the access command printed no session");
  secrets.push(session);
  if (typeof mcpToken !== "string" || !mcpToken) {
    throw new Error("the access command printed no MCP token (is GARMIN_FIT_APP_ORIGIN set?)");
  }
  secrets.push(mcpToken);
  return { session, mcpToken };
}

/** The dataset's runs, each with the id the account gave it. */
async function datasetRuns(session: string, manifest: Manifest) {
  // One page holds the whole dataset, newest first.
  const response = await fetch(new URL("/api/v2/runs?limit=100", baseUrl), {
    headers: { cookie: `garmin_fit_session=${session}` },
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`GET /api/v2/runs returned ${response.status}`);
  const { items } = (await response.json()) as { items: { id: string; startTime: string | null }[] };
  const ids = new Map(items.map((item) => [Date.parse(item.startTime ?? ""), item.id]));
  return manifest.runs.map((run) => {
    const id = ids.get(Date.parse(run.startTimeUtc));
    if (!id) throw new Error(`the account has no run for dataset case ${run.case} (${run.file})`);
    return { ...run, id };
  });
}

async function mcp(token: string, name: string, args: Record<string, unknown>): Promise<any> {
  const version = "2026-07-28";
  const response = await fetch(new URL("/mcp", baseUrl), {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": version,
      "Mcp-Method": "tools/call",
      "Mcp-Name": name,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name,
        arguments: args,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": version,
          "io.modelcontextprotocol/clientInfo": { name: "check-app", version: "1" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`MCP ${name} returned ${response.status}: ${redact(body).slice(0, 300)}`);
  const { result, error } = JSON.parse(body);
  if (!result || result.isError) {
    throw new Error(`MCP ${name} failed: ${redact(result?.content?.[0]?.text ?? error?.message ?? "no result").slice(0, 300)}`);
  }
  return result.structuredContent;
}

let browser: Browser | undefined;
try {
  let credentials = await step("get access", () => access());

  const referenceDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
  const { manifest, runs } = await step("dataset", async () => {
    if (!(await datasetIsCurrent({ baseUrl, session: credentials.session, referenceDate }))) {
      credentials = await access(true);
      await loadTestData({ baseUrl, session: credentials.session, referenceDate });
    }
    const manifest = await withDataset(referenceDate, async (manifest) => manifest);
    return { manifest, runs: await datasetRuns(credentials.session, manifest) };
  });
  const half = runs.find((run) => run.case === "half-marathon")!;
  const latest = runs.reduce((a, b) => (Date.parse(b.startTimeUtc) > Date.parse(a.startTimeUtc) ? b : a));

  let page!: Page;
  await step("Home", async () => {
    browser = await chromium.launch();
    // The phone viewport of apps/web/playwright.config.ts.
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 3,
      serviceWorkers: "block",
      timezoneId: "Asia/Bangkok",
    });
    await context.addCookies([{
      name: "garmin_fit_session",
      value: credentials.session,
      url: baseUrl,
      httpOnly: true,
      secure: new URL(baseUrl).protocol === "https:",
      sameSite: "Lax",
    }]);
    page = await context.newPage();
    page.setDefaultTimeout(30_000);
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(baseUrl);
    await expect(page.getByTestId("dash-latest-run").locator(`a[href*="/extractions/${latest.id}"]`))
      .toContainText((latest.distanceMeters / 1000).toFixed(2));
    const weekMeters = runs
      .filter((run) => run.startDateBangkok >= manifest.referenceWeekStart)
      .reduce((sum, run) => sum + run.distanceMeters, 0);
    const week = page.getByTestId("dash-week");
    await expect(week.locator(".dash-hero-km")).toContainText((weekMeters / 1000).toFixed(1));
    // The planned workout has a duration and no distance, and the run is shorter: time left, not over plan.
    await expect(week).toContainText(/จากแผน .+ เหลือ/);
  });

  await step("half marathon run page", async () => {
    await page.goto(new URL(`/extractions/${half.id}`, baseUrl).href);
    await expect(page.getByTestId("run-distance").locator(".rd-num")).toHaveText(formatNumber(half.distanceMeters / 1000));
    await expect(page.getByRole("radiogroup", { name: "เลือกข้อมูลที่แสดง" })).toBeVisible();
  });

  await step("Year Wrap", async () => {
    // The half marathon's year: in early January the new year may hold hardly any dataset run.
    const year = half.startDateBangkok.slice(0, 4);
    const meters = runs
      .filter((run) => run.startDateBangkok.startsWith(year))
      .reduce((sum, run) => sum + run.distanceMeters, 0);
    await page.goto(new URL("/calendar", baseUrl).href);
    await page.getByRole("button", { name: "สรุปทั้งปี", exact: true }).click();
    await page.getByRole("dialog", { name: "สรุปทั้งปี" }).getByRole("button", { name: year, exact: true }).click();
    await page.getByRole("link", { name: /^สตอรี่/ }).click();
    const story = page.getByTestId("wrap-story");
    for (const next of ["firstRun", "distance"]) {
      await page.getByTestId("wrap-tap-next").click();
      await expect(story).toHaveAttribute("data-card", next);
    }
    await expect(story.locator('[data-wrap="distance"]')).toContainText(formatNumber(Math.round(meters / 100) / 10));
  });

  await step("MCP list_activities", async () => {
    const day = half.startDateBangkok;
    const { activities } = await mcp(credentials.mcpToken, "list_activities", { from: day, to: day });
    const row = activities.find((activity: { id: string }) => activity.id === half.id);
    if (!row) throw new Error(`the half marathon is not listed for ${day}`);
    if (Math.abs(row.summary.distanceMeters - half.distanceMeters) >= 1) {
      throw new Error(`listed distance is ${row.summary.distanceMeters}, expected ${half.distanceMeters}`);
    }
  });

  await step("MCP get_activity", async () => {
    const [activity] = (await mcp(credentials.mcpToken, "get_activity", { activityId: half.id })).activities;
    if (activity.id !== half.id) throw new Error("returned another activity");
    if (Math.abs(activity.summary.distanceMeters - half.distanceMeters) >= 1) {
      throw new Error(`distance is ${activity.summary.distanceMeters}, expected ${half.distanceMeters}`);
    }
  });

  await step("MCP get_activity_samples", async () => {
    const { columns, rows } = await mcp(credentials.mcpToken, "get_activity_samples", {
      activityId: half.id, fromElapsed: 600, toElapsed: 660, resolutionSeconds: 1, metrics: ["hr"],
    });
    const hr = columns.indexOf("heartRateBpm");
    // The dataset records the half marathon once a second.
    if (rows.length < 60 || !rows.every((row: unknown[]) => typeof row[hr] === "number")) {
      throw new Error(`expected 60 rows with heart rate, got ${rows.length}`);
    }
  });
} catch (error) {
  // A page error explains a missing element better than the timeout does.
  const reason = pageErrors.length
    ? `uncaught page error: ${pageErrors.join("; ")}`
    : error instanceof Error ? error.message : String(error);
  console.error(`check failed at ${current}: ${stripVTControlCharacters(redact(reason))}`);
  process.exitCode = 1;
} finally {
  await browser?.close();
}

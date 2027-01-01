// Loads the synthetic test dataset into one account through the public HTTP API.
// Usage: TEST_DATA_SESSION=<session cookie value> bun --no-env-file scripts/test-data.ts --base-url URL [--reference-date YYYY-MM-DD]
// Race Events are shared with every account: on a server with real users, load into the Test Account only.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const generator = resolve(import.meta.dir, "../apps/api/tests/fixtures/runs/year_dataset.py");
// The server's limit for one import request.
const maxBatchFiles = 10;
const readyTimeoutMs = 10 * 60_000;

export type Manifest = {
  version: number;
  referenceDate: string;
  referenceWeekStart: string;
  runs: {
    file: string;
    case: string;
    startTimeUtc: string;
    startDateBangkok: string;
    distanceMeters: number;
    timerSeconds: number;
    hasGps: boolean;
  }[];
  /** Library events the race cases belong to; `runs` holds those cases. */
  raceEvents: {
    name: string;
    firstDate: string;
    lastDate: string;
    province: string;
    pin: { lat: number; lon: number };
    distances: { meters: number }[];
    runs: string[];
  }[];
  plannedWorkouts: { date: string; kind: string; title: string; targetDurationSeconds?: number }[];
};

type Target = { baseUrl: string; session: string; referenceDate: string };
type Activity = { id: string; startTime: string | null; processing: { status: string; historyStatus?: string } };
type ImportItem = { name: string; status: string; reason: string | null; activityId: string | null };

async function api<T>({ baseUrl, session }: Target, path: string, init: RequestInit = {}): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const headers = new Headers(init.headers);
    headers.set("cookie", `garmin_fit_session=${session}`);
    const response = await fetch(new URL(path, baseUrl), { ...init, headers, redirect: "error" });
    if (response.ok) return (await response.json()) as T;
    const body = await response.text();
    // One import is staged at a time across the whole server.
    if (attempt < 30 && body.includes("IMPORT_BUSY")) {
      await Bun.sleep(2000);
      continue;
    }
    throw new Error(`${init.method ?? "GET"} ${path} returned ${response.status}: ${body.slice(0, 500)}`);
  }
}

export async function withDataset<T>(referenceDate: string, use: (manifest: Manifest, directory: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), "test-data-"));
  try {
    const child = Bun.spawn(["python3", generator, "--reference-date", referenceDate, "--out", directory], {
      stdout: "inherit",
      stderr: "inherit",
    });
    if ((await child.exited) !== 0) throw new Error("The dataset generator failed.");
    return await use(await Bun.file(join(directory, "manifest.json")).json(), directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function activities(target: Target): Promise<Activity[]> {
  const all: Activity[] = [];
  for (;;) {
    const page = await api<{ items: Activity[]; total: number }>(target, `/api/v2/runs?limit=100&offset=${all.length}`);
    all.push(...page.items);
    if (page.items.length === 0 || all.length >= page.total) return all;
  }
}

async function hasWorkout(target: Target, { date, title }: Manifest["plannedWorkouts"][number]): Promise<boolean> {
  const plan = await api<{ workouts: { title: string }[] }>(target, `/api/v2/plan?from=${date}&to=${date}`);
  return plan.workouts.some((workout) => workout.title === title);
}

async function upload(target: Target, manifest: Manifest, directory: string): Promise<Record<string, string>> {
  const ids: Record<string, string> = {};
  for (let start = 0; start < manifest.runs.length; start += maxBatchFiles) {
    const form = new FormData();
    for (const { file } of manifest.runs.slice(start, start + maxBatchFiles)) {
      form.append("files", Bun.file(join(directory, file)), file);
    }
    const report = await api<{ items: ImportItem[] }>(target, "/api/v2/runs/imports", { method: "POST", body: form });
    const failed = report.items.filter((item) => !item.activityId || !["imported", "duplicate"].includes(item.status));
    if (failed.length) {
      throw new Error(`Import failed: ${failed.map((item) => `${item.name} (${item.reason ?? item.status})`).join(", ")}`);
    }
    for (const item of report.items) ids[item.name] = item.activityId!;
  }
  return ids;
}

async function waitUntilReady(target: Target, ids: Record<string, string>): Promise<void> {
  const deadline = Date.now() + readyTimeoutMs;
  for (;;) {
    const byId = new Map((await activities(target)).map((activity) => [activity.id, activity.processing]));
    const waiting: string[] = [];
    const failed: string[] = [];
    for (const [file, id] of Object.entries(ids)) {
      const processing = byId.get(id);
      if (processing?.status === "failed" || processing?.historyStatus === "failed") failed.push(file);
      else if (processing?.status !== "ready" || processing.historyStatus === "pending") waiting.push(file);
    }
    if (failed.length) throw new Error(`Processing failed: ${failed.join(", ")}`);
    if (!waiting.length) return;
    if (Date.now() > deadline) throw new Error(`Processing did not finish: ${waiting.join(", ")}`);
    await Bun.sleep(2000);
  }
}

const json = (method: string, body: unknown): RequestInit =>
  ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/**
 * Adds the dataset's Race Events once, marks their runs as Race, and confirms the half marathon when the app
 * chose its event, which gives the account one finished Race Entry. The other runs stay as matching left them.
 */
async function enterRaces(target: Target, manifest: Manifest, activityIds: Record<string, string>): Promise<void> {
  for (const { runs: _, ...event } of manifest.raceEvents) {
    const query = new URLSearchParams({ q: event.name, around: event.firstDate });
    const { events } = await api<{ events: { name: string; firstDate: string }[] }>(target, `/api/v2/race-events/search?${query}`);
    if (events.some((found) => found.name === event.name && found.firstDate === event.firstDate)) continue;
    await api(target, "/api/v2/race-events", json("POST", event));
  }

  const { items } = await api<{ items: { id: string; name: string }[] }>(target, "/api/v2/run-types");
  const race = items.find((type) => type.name.toLowerCase() === "race")
    ?? await api<{ id: string }>(target, "/api/v2/run-types", json("POST", { name: "Race" }));
  // The Race Replay run belongs to no library event; it is a Race all the same.
  const cases = new Set(["race-replay", ...manifest.raceEvents.flatMap((event) => event.runs)]);
  for (const run of manifest.runs.filter((run) => cases.has(run.case))) {
    const path = `/api/v2/runs/${activityIds[run.file]}`;
    const { runTypeId } = await api<{ runTypeId: string | null }>(target, path);
    if (runTypeId !== race.id) await api(target, `${path}/run-type`, json("PUT", { runTypeId: race.id }));
  }

  const half = manifest.runs.find((run) => run.case === "half-marathon")!;
  const path = `/api/v2/runs/${activityIds[half.file]}/race`;
  const found = await api<{ link: string | null; event: { id: string } | null; distanceId: string | null }>(target, path);
  if (found.link === "auto") {
    await api(target, path, json("PUT", { eventId: found.event!.id, distanceId: found.distanceId }));
  }
}

export async function loadTestData(target: Target): Promise<{ manifest: Manifest; activityIds: Record<string, string> }> {
  return withDataset(target.referenceDate, async (manifest, directory) => {
    const activityIds = await upload(target, manifest, directory);
    await waitUntilReady(target, activityIds);
    await enterRaces(target, manifest, activityIds);
    // Last on purpose: they mark a finished load for datasetIsCurrent.
    for (const workout of manifest.plannedWorkouts) {
      if (await hasWorkout(target, workout)) continue;
      await api(target, "/api/v2/plan/workouts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(workout),
      });
    }
    return { manifest, activityIds };
  });
}

/**
 * True when this week's dataset was loaded completely. A run that disappeared afterwards still counts as
 * current: that is a bug to report, not a reason to load again.
 */
export async function datasetIsCurrent(target: Target): Promise<boolean> {
  return withDataset(target.referenceDate, async (manifest) => {
    for (const workout of manifest.plannedWorkouts) {
      if (!(await hasWorkout(target, workout))) return false;
    }
    return true;
  });
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: { "base-url": { type: "string" }, "reference-date": { type: "string" } },
  });
  const baseUrl = values["base-url"];
  const session = process.env.TEST_DATA_SESSION;
  if (!baseUrl || !session) {
    console.error("Usage: TEST_DATA_SESSION=... bun --no-env-file scripts/test-data.ts --base-url URL [--reference-date YYYY-MM-DD]");
    process.exit(2);
  }
  const referenceDate =
    values["reference-date"] ?? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
  const { activityIds } = await loadTestData({ baseUrl, session, referenceDate });
  console.log(`Test data for ${referenceDate} is ready: ${Object.keys(activityIds).length} runs.`);
}

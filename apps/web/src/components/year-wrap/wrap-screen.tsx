import { useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError } from "../../lib/api";
import { todayIso } from "../../lib/calendar-model";
import { formatApiError } from "../../lib/copy";
import { previousPath } from "../../lib/nav-history";
import { listShoes } from "../../lib/shoes-api";
import type { SummaryRow } from "../../lib/summary-card/summary-api";
import type { WrapInput } from "../../lib/year-wrap/cards/contract";
import { buildStory } from "../../lib/year-wrap/cards/registry";
import { buildLines } from "../../lib/year-wrap/lines";
import { isUpToToday, yearFacts, type WrapShoe } from "../../lib/year-wrap/model";
import type { WrapOptions } from "../../lib/year-wrap/options";
import { loadWrapOptions, saveWrapOptions } from "../../lib/year-wrap/storage";
import { MAX_EARLIER_YEARS } from "../../lib/year-wrap/cards/time-machine";
import { getYearRows, listRunYears } from "../../lib/year-wrap/years";
import { useRouteMaps } from "../summary/use-summary-maps";
import { WrapSettings } from "./wrap-settings";
import { WrapStory } from "./wrap-story";
import { YearLines } from "./year-lines";

type Fetched = { key: string; rows: SummaryRow[]; previous: WrapInput["previousYears"]; shoes: WrapShoe[] | null } | { key: string; error: string };

/** Leaves the story: back when the app has an entry behind it, else to the calendar. */
function useCloseWrap() {
  const router = useRouter();
  return useCallback(() => {
    if (previousPath(router.history) !== undefined) router.history.back();
    else void router.navigate({ to: "/calendar", replace: true });
  }, [router]);
}

/** A full-screen message in the story's frame, with its close button. */
export function WrapMessage({ children, busy = false }: { children: ReactNode; busy?: boolean }) {
  const close = useCloseWrap();
  return <div className="wrap-story wrap-story-empty" data-testid="year-wrap-screen" aria-busy={busy}>
    <button type="button" className="wrap-icon wrap-empty-close" data-testid="wrap-close" aria-label="ปิด" onClick={close}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
    </button>
    <div className="wrap-empty">{children}</div>
  </div>;
}

/** Year Wrap for one calendar year: loads the year and plays its story, or Year Lines. */
export function WrapScreen({ year }: { year: number }) {
  const today = useMemo(() => todayIso(), []);
  const close = useCloseWrap();
  const [options, setOptions] = useState<WrapOptions>(loadWrapOptions);
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [fetched, setFetched] = useState<Fetched | null>(null);

  useEffect(() => saveWrapOptions(options), [options]);
  useEffect(() => () => photo?.close(), [photo]);

  const key = `${year}|${attempt}`;
  useEffect(() => {
    let active = true;
    // Up to four earlier years that hold runs; a failed list or year just leaves that comparison out.
    const previous = listRunYears().then(
      async (years) => (await Promise.all(years.filter((earlier) => earlier < year).sort((a, b) => b - a).slice(0, MAX_EARLIER_YEARS)
        .map((earlier) => getYearRows(earlier).then((rows) => ({ year: earlier, rows }), () => null))))
        .filter((entry) => entry !== null),
      () => [],
    );
    // A failed shoe list only leaves the shoe card out.
    const shoes = listShoes().then((list) => list.map(({ id, displayName, photoUrl }) => ({ id, displayName, photoUrl })), () => null);
    void Promise.all([getYearRows(year), previous, shoes]).then(
      ([rows, before, list]) => { if (active) setFetched({ key, rows, previous: before, shoes: list }); },
      (cause) => { if (active) setFetched({ key, error: cause instanceof ApiError ? formatApiError(cause) : "โหลดข้อมูลสรุปไม่สำเร็จ" }); },
    );
    return () => { active = false; };
  }, [key, year, today]);

  const current = fetched?.key === key ? fetched : null;
  const loaded = current && "rows" in current ? current : null;
  const input = useMemo<WrapInput | null>(() => loaded ? { year, today, rows: loaded.rows, previousYears: loaded.previous, shoes: loaded.shoes } : null, [loaded, year, today]);
  const cards = useMemo(() => input ? buildStory(input, { show: options.show }) : [], [input, options.show]);
  const lines = useMemo(() => input ? buildLines(input) : null, [input]);
  // A year with no drawable run plays the story; the stored format stays.
  const playsLines = options.format === "lines" && lines !== null;
  // The routes card's maps are made here, once, so neither the live story nor a PNG runs with maps missing.
  const routes = !playsLines && input && cards.some((card) => card.id === "routes") ? yearFacts(input).summary : null;
  const { maps, loading: mapsLoading } = useRouteMaps(routes, options.routeLayout, "story");
  const change = useCallback((patch: Partial<WrapOptions>) => setOptions((previous) => ({ ...previous, ...patch })), []);
  // Held here so that switching the format inside the sheet keeps it open over the other player.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const openSettings = () => setSettingsOpen(true);
  const settingsButton = useRef<HTMLButtonElement>(null);
  // The sheet returns focus to the button that opened it, which is gone once the format was switched.
  useEffect(() => {
    if (!settingsOpen) return;
    return () => { if (document.activeElement === document.body) settingsButton.current?.focus(); };
  }, [settingsOpen]);

  if (cards.length > 0) {
    return <>
      {playsLines
        ? <YearLines key={year} story={lines} options={options} settingsOpen={settingsOpen} settingsButton={settingsButton} onSettings={openSettings} onClose={close} />
        : <WrapStory key={year} year={year} upToToday={isUpToToday(year, today)} cards={cards} options={options} photo={photo} maps={maps} mapsLoading={mapsLoading} settingsOpen={settingsOpen} settingsButton={settingsButton} onSettings={openSettings} onClose={close} />}
      {settingsOpen ? <WrapSettings options={options} photo={photo} linesAvailable={lines !== null} onChange={change} onPhoto={setPhoto} onClose={() => setSettingsOpen(false)} /> : null}
    </>;
  }
  return <WrapMessage busy={!current}>{
    current && "error" in current ? <p role="alert">{current.error} <button type="button" className="quiet" onClick={() => setAttempt(attempt + 1)}>ลองอีกครั้ง</button></p>
      : loaded ? <p role="status">ไม่มีการวิ่งในปี {year}</p>
      : <p role="status">กำลังโหลดข้อมูลสรุป…</p>
  }</WrapMessage>;
}

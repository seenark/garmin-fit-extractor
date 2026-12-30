import { useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError } from "../../lib/api";
import { todayIso } from "../../lib/calendar-model";
import { formatApiError } from "../../lib/copy";
import { previousPath } from "../../lib/nav-history";
import { listShoes } from "../../lib/shoes-api";
import type { RaceName } from "../../lib/races/types";
import type { SummaryRow } from "../../lib/summary-card/summary-api";
import type { WrapInput } from "../../lib/year-wrap/cards/contract";
import { buildStory } from "../../lib/year-wrap/cards/registry";
import { buildClips, buildProvincesClip, buildRacesClip } from "../../lib/year-wrap/clips";
import { loadProvinces, type ProvinceMap } from "../../lib/year-wrap/provinces-map";
import { isUpToToday, yearFacts, type WrapShoe } from "../../lib/year-wrap/model";
import type { WrapFormat, WrapOptions } from "../../lib/year-wrap/options";
import { buildRaces } from "../../lib/year-wrap/races";
import { loadWrapOptions, saveWrapOptions } from "../../lib/year-wrap/storage";
import { MAX_EARLIER_YEARS } from "../../lib/year-wrap/cards/time-machine";
import { getYearRows, listRunYears } from "../../lib/year-wrap/years";
import { RaceEventChange } from "../races/run-race";
import { RaceNames, useRaceNames } from "./race-names";
import { useRouteMaps } from "../summary/use-summary-maps";
import { WrapChooser } from "./wrap-chooser";
import { WrapSettings } from "./wrap-settings";
import { WrapStory } from "./wrap-story";
import { YearClip } from "./year-clip";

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

/** Year Wrap for one calendar year: loads the year, then asks for a format until `format` names one. */
export function WrapScreen({ year, format }: { year: number; format: WrapFormat | undefined }) {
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

  // A saved Race Name or event changes only its own row: the year is not fetched again.
  const patchRow = useCallback((id: string, patch: Partial<SummaryRow>) => setFetched((previous) =>
    previous && "rows" in previous ? { ...previous, rows: previous.rows.map((row) => row.id === id ? { ...row, ...patch } : row) } : previous), []);
  const names = useRaceNames(useCallback((id: string, raceName: RaceName | null) => patchRow(id, { raceName }), [patchRow]));

  const current = fetched?.key === key ? fetched : null;
  const loaded = current && "rows" in current ? current : null;
  const input = useMemo<WrapInput | null>(() => loaded ? { year, today, rows: loaded.rows, previousYears: loaded.previous, shoes: loaded.shoes } : null, [loaded, year, today]);
  const cards = useMemo(() => input ? buildStory(input, { show: options.show }) : [], [input, options.show]);
  const [provinces, setProvinces] = useState<ProvinceMap | null>();
  // A flag, not `input`: a saved Race Name changes the rows and must not load the boundaries again.
  const inThailand = input ? input.rows.some(({ mapFrame }) => mapFrame.status === "available") : null;
  useEffect(() => {
    if (inThailand === null) return;
    let active = true;
    setProvinces(undefined);
    void (inThailand ? loadProvinces() : Promise.resolve(null)).catch(() => null).then((map) => { if (active) setProvinces(map); });
    return () => { active = false; };
  }, [inThailand]);
  const clips = useMemo(() => input ? buildClips(input) : [], [input]);
  const provincesClip = useMemo(() => input && provinces ? buildProvincesClip(input, provinces) : null, [input, provinces]);
  const racesClip = useMemo(() => input && provinces ? buildRacesClip(input, provinces) : null, [input, provinces]);
  const offered = useMemo(() => [...clips, provincesClip, racesClip].filter((each) => each !== null), [clips, provincesClip, racesClip]);
  const clip = offered.find(({ id }) => id === format);
  // The routes card's maps are made here, once, so neither the live story nor a PNG runs with maps missing.
  const routes = !clip && input && cards.some((card) => card.id === "routes") ? yearFacts(input).summary : null;
  const { maps, loading: mapsLoading } = useRouteMaps(routes, options.routeLayout, "story");
  const change = useCallback((patch: Partial<WrapOptions>) => setOptions((previous) => ({ ...previous, ...patch })), []);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const openSettings = () => setSettingsOpen(true);
  // Going back to the choice with the sheet open must not reopen it in the next player.
  useEffect(() => setSettingsOpen(false), [format]);
  const races = useMemo(() => settingsOpen && format === "races" && input && provinces ? buildRaces(input, provinces)?.races : undefined, [settingsOpen, format, input, provinces]);
  const drafts = [...names.drafts.values()];
  const naming = format !== "races" ? null : drafts.some(({ saving }) => saving) ? "saving" : drafts.some(({ error }) => error !== null) ? "failed" : null;

  if (cards.length > 0 && offered.length > 0 && !format) {
    return <WrapMessage><WrapChooser year={year} upToToday={isUpToToday(year, today)} summary={cards.at(-1)!} clips={offered} options={options} /></WrapMessage>;
  }
  if (cards.length > 0 && !((format === "provinces" || format === "races") && provinces === undefined)) {
    return <>
      {clip
        ? <YearClip key={`${clip.id}-${year}`} clip={clip} options={options} photo={photo} naming={naming} settingsOpen={settingsOpen} onSettings={openSettings} onClose={close} />
        : <WrapStory key={year} year={year} upToToday={isUpToToday(year, today)} cards={cards} options={options} photo={photo} maps={maps} mapsLoading={mapsLoading} settingsOpen={settingsOpen} onSettings={openSettings} onClose={close} />}
      {settingsOpen ? <WrapSettings options={options} photo={photo} format={clip?.id ?? "story"}
        races={clip && races ? { total: clip.seconds(options), names: <RaceNames races={races} names={names} event={(race) => <RaceEventChange run={race.id} date={race.localDate} meters={race.distanceMeters} province={race.province.iso}
          onChanged={(raceName, raceEvent) => patchRow(race.id, { raceName, raceEvent })} />} /> } : undefined} onChange={change} onPhoto={setPhoto} onClose={() => setSettingsOpen(false)} /> : null}
    </>;
  }
  return <WrapMessage busy={!current || cards.length > 0}>{
    current && "error" in current ? <p role="alert">{current.error} <button type="button" className="quiet" onClick={() => setAttempt(attempt + 1)}>ลองอีกครั้ง</button></p>
      : loaded && cards.length === 0 ? <p role="status">ไม่มีการวิ่งในปี {year}</p>
      : <p role="status">กำลังโหลดข้อมูลสรุป…</p>
  }</WrapMessage>;
}

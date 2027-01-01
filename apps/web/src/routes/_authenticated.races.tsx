import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "../cabinet.css";
import "../forms.css";
import "../races-page.css";
import { LargeTitle } from "../components/large-title";
import { NavBar } from "../components/nav-bar";
import { EventRow } from "../components/races/day-events";
import { EventSheet } from "../components/races/event-sheet";
import { areaLabel, ProvinceSheet } from "../components/races/province-sheet";
import { useOffline } from "../lib/offline";
import { raceFailure } from "../lib/races/cabinet";
import { dateRange } from "../lib/races/dates";
import {
  DISTANCE_GROUPS, peekRaceList, raceListKey, raceQuery, readMoreRaces, readRaceList, SEARCH_MAX, validateRacesSearch, wantsReread,
  type HeldRaceList, type RacesSearch,
} from "../lib/races/list-store";
import { raceSections } from "../lib/races/months";
import type { RaceListQuery } from "../lib/races/api";

const DEBOUNCE_MS = 250;
const LISTS = [[undefined, "กำลังจะมา"], ["past", "ผ่านมาแล้ว"]] as const;

export const Route = createFileRoute("/_authenticated/races")({
  validateSearch: validateRacesSearch,
  loaderDeps: ({ search }) => search,
  // Arriving from another page waits for the list, so a return paints it at full length and the scroll position holds.
  // A change of query on the page itself must not wait: the page reads it and keeps the controls live.
  loader: ({ deps, cause }) => (cause === "stay" ? undefined : readRaceList(raceQuery(deps)).then(() => {}, () => {})),
  // A kept match would render before the loader had read a changed list again.
  gcTime: 0,
  component: RacesPage,
});

interface Shown { key: string; past: boolean; filtered: boolean; searched: boolean; list: HeldRaceList }
const shownOf = (query: RaceListQuery, list: HeldRaceList): Shown =>
  ({ key: raceListKey(query), past: query.when === "past", filtered: query.provinces.length + query.groups.length > 0, searched: query.q !== "", list });

function RacesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const router = useRouter();
  const change = useCallback((next: Partial<RacesSearch>) => {
    void navigate({ search: (previous: RacesSearch) => ({ ...previous, ...next }), replace: true, resetScroll: false });
  }, [navigate]);

  const q = search.q ?? "";
  const [text, setText] = useState(q);
  const input = useRef<HTMLInputElement>(null);
  const sent = useRef(q);
  useEffect(() => {
    if (q === sent.current) return;
    sent.current = q;
    setText(q);
  }, [q]);
  useEffect(() => {
    if (text === sent.current) return;
    const timer = setTimeout(() => {
      // The runner already tapped through to another page, which is still loading: do not pull them back.
      if (router.latestLocation.pathname !== "/races") return;
      sent.current = text;
      change({ q: text || undefined });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, change, router]);

  const query = useMemo(() => raceQuery({ when: search.when, q: search.q, provinces: search.provinces, groups: search.groups }), [search.when, search.q, search.provinces, search.groups]);
  const key = raceListKey(query);
  const [shown, setShown] = useState<Shown | null>(() => {
    const held = peekRaceList(query);
    return held && shownOf(query, held);
  });
  const [busy, setBusy] = useState(shown === null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const load = useCallback(async (wanted: RaceListQuery, after?: HeldRaceList) => {
    const turn = ++latest.current;
    setBusy(true);
    setError(null);
    try {
      const list = await (after ? readMoreRaces(wanted, after) : readRaceList(wanted));
      if (turn !== latest.current) return;
      setShown(shownOf(wanted, list));
      if (!after && wantsReread(list)) {
        const again = await readRaceList(wanted, true).catch(() => list);
        if (turn !== latest.current) return;
        setShown(shownOf(wanted, again));
      }
    } catch (cause) {
      if (turn !== latest.current) return;
      setError(raceFailure(cause, "โหลดงานวิ่งไม่สำเร็จ ลองใหม่อีกครั้ง"));
    }
    setBusy(false);
  }, []);
  useEffect(() => { void load(query); }, [query, load]);

  const current = shown?.key === key ? shown : null;
  const past = query.when === "past";
  // While a new query loads the previous rows stay, but never those of the other list.
  const listed = current ?? (error || shown?.past !== past ? null : shown);
  const moreFrom = current?.list.nextCursor ? current.list : null;
  const more = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = more.current;
    if (!button || !moreFrom || busy || error) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      void load(query, moreFrom);
    }, { rootMargin: "400px" });
    observer.observe(button);
    return () => observer.disconnect();
  }, [moreFrom, busy, error, query, load]);

  const sections = useMemo(() => (listed ? raceSections(listed.list.events, listed.list.today, listed.past) : []), [listed?.list]);
  const count = current?.list.events.length ?? 0;
  const empty = current !== null && count === 0;
  const status = empty ? (current.filtered || current.searched ? "ไม่พบงานที่ตรงกับการค้นหา" : past ? "ยังไม่มีงานวิ่งที่ผ่านมาแล้ว" : "ยังไม่มีงานวิ่งที่กำลังจะมาถึง")
    : current ? (current.list.nextCursor ? `แสดง ${count} งานแรก` : `พบ ${count} งาน`)
      : busy ? "กำลังโหลด…" : "";

  const { offline, reason } = useOffline();
  const [adding, setAdding] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const toggleArea = (area: string) => {
    const next = query.provinces.includes(area) ? query.provinces.filter((other) => other !== area) : [...query.provinces, area];
    change({ provinces: next.join(",") || undefined });
  };
  const toggleGroup = (group: string) => {
    const next = DISTANCE_GROUPS.map(([value]) => value).filter((value) => (value === group) !== query.groups.includes(value));
    change({ groups: next.join(",") || undefined });
  };
  const filtering = query.provinces.length + query.groups.length > 0;
  // The pressed chip goes away, so focus moves to the control that stays.
  const chooser = useRef<HTMLButtonElement>(null);
  const clearFilters = () => { change({ provinces: undefined, groups: undefined }); chooser.current?.focus(); };
  const addButton = <button type="button" className="secondary races-action" disabled={offline} title={reason} onClick={() => setAdding(true)}>เพิ่มงานวิ่ง</button>;

  return <div className="page-stack races-page" data-testid="races">
    <NavBar title="งานวิ่ง" actions={<button type="button" className="quiet races-add" aria-label="เพิ่มงานวิ่ง" disabled={offline} title={reason} onClick={() => setAdding(true)}>+</button>} />
    <LargeTitle title="งานวิ่ง" />
    <div className="races-controls" role="search">
      <div className="segmented" role="radiogroup" aria-label="ช่วงเวลาของงาน">
        {LISTS.map(([when, label]) => <button key={label} type="button" role="radio" aria-checked={search.when === when} onClick={() => change({ when })}>{label}</button>)}
      </div>
      <div className="races-search">
        <input ref={input} className="field-control" type="search" aria-label="ค้นหางานวิ่ง" placeholder="ค้นหาชื่องาน" autoComplete="off" enterKeyHint="search" maxLength={SEARCH_MAX}
          value={text} onChange={(event) => setText(event.target.value)} />
        {text ? <button type="button" className="quiet races-clear" aria-label="ล้างคำค้น" onClick={() => { setText(""); input.current?.focus(); }}>×</button> : null}
      </div>
      <div className="races-groups" role="group" aria-label="กรองตามระยะ">
        {DISTANCE_GROUPS.map(([value, name, range]) => <button key={value} type="button" className="race-chip" aria-pressed={query.groups.includes(value)} onClick={() => toggleGroup(value)}>
          <b>{name}</b> <span className="race-chip-note">{range}</span>
        </button>)}
      </div>
      <div className="races-active" data-testid="race-filters">
        <button ref={chooser} type="button" className="race-chip" aria-haspopup="dialog" onClick={() => setChoosing(true)}>เลือกจังหวัด</button>
        {filtering ? <button type="button" className="quiet races-action" onClick={clearFilters}>ล้างตัวกรอง</button> : null}
        {query.provinces.map((area) => <button key={area} type="button" className="race-chip" data-near aria-label={`เอาตัวกรอง ${areaLabel(area)} ออก`} onClick={() => { toggleArea(area); chooser.current?.focus(); }}>{areaLabel(area)} ×</button>)}
        {DISTANCE_GROUPS.filter(([value]) => query.groups.includes(value)).map(([value, name]) =>
          <button key={value} type="button" className="race-chip" data-near aria-label={`เอาตัวกรอง ${name} ออก`} onClick={() => { toggleGroup(value); chooser.current?.focus(); }}>{name} ×</button>)}
      </div>
    </div>

    {sections.length ? <div className="races-list" aria-busy={busy}>
      {sections.map((section) => <section key={section.key} aria-labelledby={`races-${section.key}`}>
        <h2 id={`races-${section.key}`} className="races-month">{section.label}</h2>
        <ul className="race-rows">
          {section.events.map((event) => <li key={event.id}><EventRow event={event} dates={dateRange(event.firstDate, event.lastDate)} /></li>)}
        </ul>
      </section>)}
    </div> : null}
    {/* Always mounted, so a screen reader hears it change. */}
    <p role="status" className={empty || (busy && !listed) ? "race-note" : "visually-hidden"}>{status}</p>
    {empty ? <div className="race-actions">
      {current.filtered ? <button type="button" className="secondary races-action" onClick={clearFilters}>ล้างตัวกรอง</button> : null}
      {addButton}
    </div> : null}
    {error ? <div role="alert">
      <p className="error">{error}</p>
      {current ? null : <button type="button" className="secondary races-action" onClick={() => { void load(query); }}>ลองใหม่</button>}
    </div> : null}
    {moreFrom ? <button ref={more} type="button" className="secondary races-action" disabled={busy} onClick={() => { void load(query, moreFrom); }}>
      {busy ? "กำลังโหลด…" : error ? "ลองใหม่" : "โหลดเพิ่ม"}
    </button> : null}

    {choosing ? <ProvinceSheet frequent={shown?.list.frequentProvinces ?? []} chosen={query.provinces} onToggle={toggleArea} onClose={() => setChoosing(false)} /> : null}
    {adding ? <EventSheet event={null} preset={{}} onClose={() => setAdding(false)} onSaved={(event) => {
      setAdding(false);
      if (event) void navigate({ to: "/races/$id", params: { id: event.id } });
    }} /> : null}
  </div>;
}

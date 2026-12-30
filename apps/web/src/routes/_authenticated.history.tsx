import { Link, createFileRoute, useLocation } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AddFilesSheet } from "../components/add-files-sheet";
import { RunsDropZone } from "../components/runs-drop-zone";
import { HistoryTable } from "../components/history-table";
import { useAutoSync } from "../components/garmin-sync";
import { GarminInviteCard, RunsHeaderActions } from "../components/runs-header-actions";
import { PullToRefresh } from "../components/pull-to-refresh";
import { NavBar } from "../components/nav-bar";
import { LargeTitle } from "../components/large-title";
import { RunExportBar } from "../components/run-export-actions";
import { ApiError } from "../lib/api";
import { listRuns, validateHistorySearch } from "../lib/runs-api";
import { processingOffsets, RUNS_PAGE_SIZE } from "../lib/runs-list";
import type { RunOrder } from "../lib/runs-types";
import { formatApiError } from "../lib/copy";
import { useRunSelection, useRunsStore } from "../components/run-selection";
import "../runs.css";
import "../cabinet.css";

const firstPage = async (order: RunOrder) => ({ order, page: await listRuns({ limit: RUNS_PAGE_SIZE, offset: 0, order }) });

export const Route = createFileRoute("/_authenticated/history")({
  validateSearch: validateHistorySearch,
  loaderDeps: ({ search }) => ({ order: search.order }),
  loader: ({ deps }) => firstPage(deps.order),
  component: HistoryPage,
});

function HistoryPage() {
  const navigate = Route.useNavigate();
  const loader = Route.useLoaderData();
  // Links and the sort sheet follow the current URL; the list is the one the loader read, which can lag the URL during navigation.
  const { order } = validateHistorySearch(useLocation().search);
  const store = useRunsStore();
  // The loader's first page joins the runs this session already loaded; a back from a run's detail renders the deep list on its first frame.
  store.adopt(loader.order, loader.page);
  const list = useSyncExternalStore(store.subscribe, () => store.get(loader.order)!);

  const current = useRef({ order: loader.order, items: list.items });
  current.current = { order: loader.order, items: list.items };
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const inFlight = useRef<Promise<void> | null>(null);
  const loading = useRef(false);

  /** Re-reads the first page and every loaded page still holding a run in progress. */
  const refreshHistory = useCallback(async (): Promise<void> => {
    if (inFlight.current) { await inFlight.current; return; }
    const { order: at, items } = current.current;
    const request = (async () => {
      try {
        const offsets = new Set([0, ...processingOffsets(items)]);
        const pages = await Promise.all([...offsets].map(offset => listRuns({ limit: RUNS_PAGE_SIZE, offset, order: at })));
        for (const page of pages) { if (page.offset === 0) store.refresh(at, page); else store.patch(at, page); }
        setError(null);
      } catch (cause) {
        setError(cause instanceof ApiError ? formatApiError(cause) : "อัปเดตประวัติไม่สำเร็จ ข้อมูลและรายการที่เลือกยังอยู่ครบ");
      }
    })();
    inFlight.current = request;
    try { await request; }
    finally { if (inFlight.current === request) inFlight.current = null; }
  }, [store]);
  useAutoSync(() => { void refreshHistory(); });

  const loadMore = useCallback(async () => {
    const { order: at, items } = current.current;
    if (loading.current) return;
    loading.current = true; setLoadingMore(true); setLoadError(null);
    try { store.append(at, await listRuns({ limit: RUNS_PAGE_SIZE, offset: items.length, order: at })); }
    catch (cause) { setLoadError(cause instanceof ApiError ? formatApiError(cause) : "โหลดกิจกรรมเพิ่มไม่สำเร็จ"); }
    finally { loading.current = false; setLoadingMore(false); }
  }, [store]);

  const [addFilesOpen, setAddFilesOpen] = useState(false);
  const [selected, setSelected] = useRunSelection();
  // A kept selection reopens select mode when returning from a run.
  const [selectMode, setSelectMode] = useState(selected.size > 0);
  const processing = processingOffsets(list.items).length > 0;
  useEffect(() => {
    if (!processing) return;
    const timer = window.setInterval(() => { void refreshHistory(); }, 3000);
    return () => window.clearInterval(timer);
  }, [processing, refreshHistory]);
  const select = useCallback((id: string, checked: boolean) => {
    setSelected(previous => { const next = new Set(previous); if (checked) next.add(id); else next.delete(id); return next; });
  }, [setSelected]);
  const changed = useCallback(() => { void refreshHistory(); }, [refreshHistory]);
  function toggleSelectMode() {
    if (selectMode) setSelected(new Set());
    setSelectMode(!selectMode);
  }
  // Select mode swaps the shell tab bar for the export bar; the data attribute is the hook runs.css reads.
  useEffect(() => {
    if (!selectMode) return;
    document.documentElement.dataset.runsSelect = "";
    return () => { delete document.documentElement.dataset.runsSelect; };
  }, [selectMode]);
  const historyReady = list.items.every(item => !selected.has(item.id) || item.sourceUnavailable || !item.processing.historyStatus || item.processing.historyStatus === "ready");
  const leading = <button type="button" className="quiet runs-select-toggle" aria-pressed={selectMode} disabled={list.total === 0} onClick={toggleSelectMode}>{selectMode ? "เสร็จ" : "เลือก"}</button>;
  return <PullToRefresh reload={refreshHistory}><RunsDropZone><div className="page-stack runs-page">
    <NavBar title="Runs" leading={leading} actions={<>
      <Link className="cabinet-nav-link" to="/cabinet">ตู้เหรียญ</Link>
      <RunsHeaderActions order={order} onOrder={next => { void navigate({ to: "/history", search: { order: next } }); }} />
    </>} />
    <LargeTitle title="Runs" subtitle={`${list.total} กิจกรรม`} />
    <GarminInviteCard />
    {selectMode ? <div className="runs-selection">
      <span aria-live="polite">เลือก {selected.size} กิจกรรม</span>
      <button className="quiet" type="button" disabled={list.items.length === 0} onClick={() => setSelected(previous => new Set([...previous, ...list.items.map(item => item.id)]))}>เลือกที่โหลดแล้ว</button>
      <button className="quiet" type="button" disabled={selected.size === 0} onClick={() => setSelected(new Set())}>ล้างการเลือก</button>
    </div> : null}
    {error ? <div className="error" role="alert">{error}<button type="button" className="quiet" onClick={() => { void refreshHistory(); }}>ลองโหลดประวัติอีกครั้ง</button></div> : null}
    <HistoryTable list={list} order={order} selectMode={selectMode} selected={selected} onSelect={select} onLoadMore={() => { void loadMore(); }} loadingMore={loadingMore} loadError={loadError} onAddFiles={() => setAddFilesOpen(true)} onChanged={changed} />
    {selectMode ? <RunExportBar activityIds={[...selected]} historyReady={historyReady} /> : null}
  </div><AddFilesSheet open={addFilesOpen} onClose={() => setAddFilesOpen(false)} /></RunsDropZone></PullToRefresh>;
}

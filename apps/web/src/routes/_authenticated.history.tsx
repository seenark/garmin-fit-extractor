import { createFileRoute, useLocation } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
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
import type { RunOrder, RunPage } from "../lib/runs-types";
import { formatApiError } from "../lib/copy";
import { useRunSelection } from "../components/run-selection";
import "../runs.css";
interface HistorySearch { offset: number; order: RunOrder; }
function loadHistory(search: HistorySearch): Promise<RunPage> {
  return listRuns({ limit: 50, ...search });
}
type RefreshOwner = { loader: RunPage; search: HistorySearch; searchKey: string };
export const Route = createFileRoute("/_authenticated/history")({
  validateSearch: validateHistorySearch,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => loadHistory(deps),
  component: HistoryPage,
});
function HistoryPage() {
  const navigate = Route.useNavigate();
  const loader = Route.useLoaderData();
  // Use current URL state, not loader-match search which can lag during navigation.
  const search = validateHistorySearch(useLocation().search);
  const searchKey = `${search.offset}:${search.order}`;
  const activeOwner = useRef<RefreshOwner | null>(null);
  const inFlight = useRef<Promise<void> | null>(null);
  const [refreshed, setRefreshed] = useState<(RefreshOwner & { data: RunPage; error: string | null }) | null>(null);
  const currentRefresh = refreshed?.loader === loader && refreshed.searchKey === searchKey ? refreshed : null;
  const page = currentRefresh?.data ?? loader;
  useEffect(() => {
    activeOwner.current = { loader, search: { offset: search.offset, order: search.order }, searchKey };
    return () => { activeOwner.current = null; };
  }, [loader, search.offset, search.order, searchKey]);
  const refreshHistory = useCallback(async (): Promise<void> => {
    if (inFlight.current) { await inFlight.current; return; }
    const owner = activeOwner.current;
    if (!owner) return;
    const request = (async () => {
      try {
        const data = await loadHistory(owner.search);
        if (activeOwner.current === owner) setRefreshed({ ...owner, data, error: null });
      } catch (cause) {
        if (activeOwner.current === owner) setRefreshed(previous => ({
          ...owner,
          data: previous?.loader === owner.loader && previous.searchKey === owner.searchKey ? previous.data : owner.loader,
          error: cause instanceof ApiError ? formatApiError(cause) : "อัปเดตประวัติไม่สำเร็จ ข้อมูลและรายการที่เลือกยังอยู่ครบ",
        }));
      }
    })();
    inFlight.current = request;
    try { await request; }
    finally { if (inFlight.current === request) inFlight.current = null; }
  }, []);
  useAutoSync(() => { void refreshHistory(); });
  const [addFilesOpen, setAddFilesOpen] = useState(false);
  const [selected, setSelected] = useRunSelection();
  // A kept selection reopens select mode when returning from a run.
  const [selectMode, setSelectMode] = useState(selected.size > 0);
  const processing = page.items.some(item => item.processing.status === "queued" || item.processing.status === "processing" || item.processing.historyStatus === "pending");
  useEffect(() => {
    if (!processing) return;
    const timer = window.setInterval(() => { void refreshHistory(); }, 3000);
    return () => window.clearInterval(timer);
  }, [processing, refreshHistory]);
  function select(id: string, checked: boolean) {
    setSelected(previous => { const next = new Set(previous); if (checked) next.add(id); else next.delete(id); return next; });
  }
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
  const historyReady = page.items.every(item => !selected.has(item.id) || item.sourceUnavailable || !item.processing.historyStatus || item.processing.historyStatus === "ready");
  return <PullToRefresh reload={refreshHistory}><RunsDropZone><div className="page-stack runs-page">
    <NavBar title="Runs" leading={<button type="button" className="quiet runs-select-toggle" aria-pressed={selectMode} disabled={page.total === 0} onClick={toggleSelectMode}>{selectMode ? "เสร็จ" : "เลือก"}</button>} />
    <LargeTitle title="Runs" subtitle={`${page.total} กิจกรรม`} />
    <RunsHeaderActions />
    <GarminInviteCard />
    <div className="runs-toolbar">
      <label className="field-label" htmlFor="history-order"><span>เรียงลำดับ</span><select id="history-order" className="field-control" value={search.order} onChange={event => { void navigate({ to: "/history", search: { offset: 0, order: event.target.value === "asc" ? "asc" : "desc" } }); }}><option value="desc">กิจกรรมใหม่สุดก่อน</option><option value="asc">กิจกรรมเก่าสุดก่อน</option></select></label>
      {selectMode ? <div className="runs-selection">
        <span aria-live="polite">เลือก {selected.size} กิจกรรม</span>
        <button className="quiet" type="button" disabled={page.items.length === 0} onClick={() => setSelected(previous => new Set([...previous, ...page.items.map(item => item.id)]))}>เลือกหน้านี้</button>
        <button className="quiet" type="button" disabled={selected.size === 0} onClick={() => setSelected(new Set())}>ล้างการเลือก</button>
      </div> : null}
    </div>
    {currentRefresh?.error ? <div className="error" role="alert">{currentRefresh.error}<button type="button" className="secondary" onClick={() => { void refreshHistory(); }}>ลองโหลดประวัติอีกครั้ง</button></div> : null}
    <HistoryTable page={page} search={search} selectMode={selectMode} selected={selected} onSelect={select} onPageChange={offset => { void navigate({ to: "/history", search: { offset, order: search.order } }); }} onAddFiles={() => setAddFilesOpen(true)} />
    {selectMode ? <RunExportBar activityIds={[...selected]} historyReady={historyReady} /> : null}
  </div><AddFilesSheet open={addFilesOpen} onClose={() => setAddFilesOpen(false)} /></RunsDropZone></PullToRefresh>;
}

import { createFileRoute, useLocation, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import "../run-detail.css";
import { ConfirmDeleteDialog } from "../components/confirm-delete-dialog";
import { LtTestSheet } from "../components/lt-test-sheet";
import { NavBar } from "../components/nav-bar";
import { LargeTitle } from "../components/large-title";
import { ShareIconButton } from "../components/share-icon-button";
import { RunActionsMenu } from "../components/run-actions-menu";
import { RunCharts } from "../components/run-charts";
import { RunLapChart } from "../components/run-lap-chart";
import { HrZoneBar } from "../components/run-zone-charts";
import { Sheet } from "../components/sheet";
import { RunIcon } from "../components/run-icon";
import { RunExportActions } from "../components/run-export-actions";
import { RunProcessingStatus } from "../components/run-processing-status";
import { RunRaceSection } from "../components/races/run-race";
import { RunShoes } from "../components/run-shoes";
import { RunTypeCell } from "../components/run-type-cell";
import { ApiError } from "../lib/api";
import { isRaceRunType } from "../lib/emblem";
import { useOffline } from "../lib/offline";
import { deleteRun, getRun, reprocessRun, validateHistorySearch } from "../lib/runs-api";
import type { RunExportMode } from "../lib/runs-types";
import { formatApiError } from "../lib/copy";
import { formatDateTime } from "../lib/formatters";
import { limitationMessages } from "../lib/run-detail";
import { metricView, type ShareMetric } from "../lib/share-card/metrics";
export const Route = createFileRoute("/_authenticated/extractions/$id")({
  staticData: { parent: { to: "/history", title: "Runs", label: "กลับไปประวัติ" } },
  validateSearch: validateHistorySearch,
  loader: ({ params }) => getRun(params.id),
  component: ExtractionDetailPage,
});
function ExtractionDetailPage() {
  const detail = Route.useLoaderData();
  const search = validateHistorySearch(useLocation().search);
  const router = useRouter();
  const navigate = Route.useNavigate();
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [ltOpen, setLtOpen] = useState(false);
  const [exporting, setExporting] = useState<RunExportMode | null>(null);
  const { offline, reason } = useOffline();
  const [error, setError] = useState<string | null>(null);
  const processing = detail.processing.status === "queued" || detail.processing.status === "processing";
  useEffect(() => {
    if (!processing && detail.processing.historyStatus !== "pending") return;
    const timer = window.setInterval(() => { void router.invalidate(); }, 3000);
    return () => window.clearInterval(timer);
  }, [processing, detail.processing.historyStatus, router]);
  async function reprocess() {
    setBusy(true); setError(null);
    try { await reprocessRun(detail.id); await router.invalidate(); }
    catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : "ส่งงานประมวลผลใหม่ไม่สำเร็จ"); }
    finally { setBusy(false); }
  }
  async function confirmDelete() {
    setBusy(true); setError(null);
    try { await deleteRun(detail.id); await navigate({ to: "/history", search }); }
    catch (cause) { setConfirmingDelete(false); setError(cause instanceof ApiError ? formatApiError(cause) : "ลบกิจกรรมไม่สำเร็จ"); }
    finally { setBusy(false); }
  }
  const source = { summary: detail.summary, series: detail.view?.series.lines ?? [] };
  const stat = (metric: ShareMetric) => metricView(metric, source);
  const distance = stat("distance");
  const stats: { label: string; metric: ShareMetric; unit: string }[] = [
    { label: "Timer Time", metric: "timer", unit: "" },
    { label: "เพซเฉลี่ย", metric: "pace", unit: "/กม." },
    { label: "หัวใจเฉลี่ย", metric: "heartRate", unit: "bpm" },
    { label: "ความสูงที่ขึ้น", metric: "elevationGain", unit: "ม." },
    { label: "รอบขา", metric: "cadence", unit: "spm" },
  ];
  const limitations = limitationMessages(detail.fidelityWarnings, detail.view?.warnings);
  const reprocessBlocked = busy || offline || processing || detail.sourceUnavailable;
  const historyReady = detail.sourceUnavailable || !detail.processing.historyStatus || detail.processing.historyStatus === "ready";
  const name = detail.runType || "กิจกรรมวิ่ง";
  const menu = <RunActionsMenu items={[
    { key: "coach", label: "AI-coach JSON", onSelect: () => setExporting("coach") },
    { key: "full", label: "Full-data JSON", onSelect: () => setExporting("full") },
    { key: "lt", label: "ใช้ run นี้คำนวณ LT", onSelect: () => setLtOpen(true), disabled: !detail.revisionId || detail.sourceUnavailable || offline, title: reason },
    { key: "reprocess", label: busy ? "กำลังส่งงาน…" : "ประมวลผลใหม่", onSelect: () => { void reprocess(); }, disabled: reprocessBlocked, title: reason },
    { key: "delete", label: "ลบกิจกรรม", onSelect: () => setConfirmingDelete(true), disabled: busy || offline, title: reason, danger: true },
  ]} />;
  // Under the stats for a Race. Otherwise it is only a question that arrives late, so it goes last, where it moves nothing.
  const isRace = !!detail.runType && isRaceRunType(detail.runType);
  const raceSection = <RunRaceSection key={detail.id} detail={detail} />;
  return <div className="run-detail">
    <LargeTitle title={name} eyebrow={formatDateTime(detail.startTime)} trailing={<RunIcon run={detail} size="lg" />} />
    <NavBar title={name} parentSearch={search}
      actions={<>
        <ShareIconButton onClick={() => { void navigate({ to: "/extractions/$id/share", params: { id: detail.id }, search }); }} disabled={!detail.revisionId || detail.sourceUnavailable} title={detail.sourceUnavailable ? "กิจกรรมนี้ไม่มีข้อมูลต้นฉบับสำหรับสร้างภาพ" : !detail.revisionId ? "สร้างภาพได้เมื่อประมวลผลเสร็จ" : undefined} />
        {menu}
      </>} />
    <RunProcessingStatus processing={detail.processing} sourceUnavailable={detail.sourceUnavailable} />
    {error ? <p className="error" role="alert">{error}</p> : null}
    <p className="rd-big" data-testid="run-distance"><span className="rd-num">{distance.value}</span><span className="rd-unit">กม.</span></p>
    <div className="rd-stats">
      {stats.map(({ label, metric, unit }) => {
        const view = stat(metric);
        return <div key={metric} className="rd-stat"><span className="rd-stat-label">{label}</span><span className="rd-stat-value">{view.value}{unit ? <small>{unit}</small> : null}</span></div>;
      })}
      <RunShoes activityId={detail.id} usages={detail.shoeUsages ?? []} laps={detail.view?.laps} />
      {detail.sourceUnavailable ? null : <RunTypeCell activityId={detail.id} runType={detail.runType} runTypeId={detail.runTypeId} source={detail.runTypeSource} />}
    </div>
    {isRace ? raceSection : null}
    {detail.view ? <RunCharts key={`${detail.id}:${detail.revisionId}`} view={detail.view} /> : <section className="rd-section"><header className="rd-head"><h2>กราฟ</h2></header><p className="rd-note">{detail.sourceUnavailable ? "กิจกรรมนี้นำเข้าไว้ก่อนระบบปัจจุบัน และไม่มีข้อมูลรายจุดให้ทำกราฟ ระบบจึงไม่สร้างกราฟหรือเดาข้อมูลที่ขาด" : processing ? "กราฟจะแสดงเมื่อประมวลผลกิจกรรมนี้เสร็จ" : "ยังไม่มีข้อมูลสำหรับทำกราฟของกิจกรรมนี้"}</p></section>}
    {detail.view ? <RunLapChart laps={detail.view.laps} /> : null}
    {detail.view ? <HrZoneBar zones={detail.hrZones} /> : null}
    {limitations.length ? <section className="rd-section run-limitations" aria-labelledby="rd-limits-title"><header className="rd-head"><h2 id="rd-limits-title">ข้อจำกัดของข้อมูล</h2></header><ul className="rd-rows">{limitations.map((text) => <li key={text} className="rd-row"><span className="rd-row-body">{text}</span></li>)}</ul></section> : null}
    {isRace ? null : raceSection}
    {exporting ? <Sheet title={exporting === "coach" ? "AI-coach JSON" : "Full-data JSON"} testId="run-export-sheet" onClose={() => setExporting(null)}>
      <RunExportActions activityIds={[detail.id]} historyReady={historyReady} only={exporting} inSheet />
    </Sheet> : null}
    {ltOpen ? <LtTestSheet activityId={detail.id} onClose={() => setLtOpen(false)} /> : null}
    {confirmingDelete ? <ConfirmDeleteDialog title="ลบกิจกรรมนี้ไหม?" description="Original FIT, revisions และข้อมูลกิจกรรมนี้จะถูกลบอย่างถาวร" confirmLabel="ลบกิจกรรม" busy={busy} onConfirm={() => { void confirmDelete(); }} onCancel={() => setConfirmingDelete(false)} /> : null}
  </div>;
}

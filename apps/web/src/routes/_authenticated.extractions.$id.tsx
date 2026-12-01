import { Link, createFileRoute, useLocation, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import "../run-detail.css";
import { ConfirmDeleteDialog } from "../components/confirm-delete-dialog";
import { LtTestSheet } from "../components/lt-test-sheet";
import { RunActionsMenu } from "../components/run-actions-menu";
import { RunCharts } from "../components/run-charts";
import { RunLapChart } from "../components/run-lap-chart";
import { HrZoneBar } from "../components/run-zone-charts";
import { RunShareCard } from "../components/run-share-card";
import { RunExportActions } from "../components/run-export-actions";
import { RunProcessingStatus } from "../components/run-processing-status";
import { ApiError } from "../lib/api";
import { useOffline } from "../lib/offline";
import { deleteRun, getRun, reprocessRun, validateHistorySearch } from "../lib/runs-api";
import { formatApiError } from "../lib/copy";
import { formatDateTime, formatNumber } from "../lib/formatters";
import { formatRunShareMetric } from "../lib/run-share-card";
import { elevationGain, limitationMessages } from "../lib/run-detail";
export const Route = createFileRoute("/_authenticated/extractions/$id")({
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
  const elevation = detail.view ? elevationGain(detail.view.series.lines) : null;
  const metrics = [
    formatRunShareMetric("distance", detail.summary.distanceMeters),
    formatRunShareMetric("timer", detail.summary.timerTimeSeconds),
    formatRunShareMetric("pace", detail.summary.averagePaceSecondsPerKm),
    formatRunShareMetric("heartRate", detail.summary.averageHeartRateBpm),
    { label: "ความสูงที่ขึ้น · Elevation gain", value: elevation === null ? "—" : formatNumber(Math.round(elevation)), unit: "m" },
  ];
  const limitations = limitationMessages(detail.fidelityWarnings, detail.view?.warnings);
  const reprocessBlocked = busy || offline || processing || detail.sourceUnavailable;
  return <div className="page-stack run-detail">
    <header className="page-intro"><div><h1>กิจกรรมวิ่ง</h1><p className="page-lede">{formatDateTime(detail.startTime)}</p></div>
      <div className="run-detail-header-actions"><Link className="button quiet" to="/history" search={search}>กลับไปประวัติ</Link>
        <RunActionsMenu items={[
          { key: "lt", label: "ใช้ run นี้คำนวณ LT", onSelect: () => setLtOpen(true), disabled: !detail.revisionId || detail.sourceUnavailable || offline, title: reason },
          { key: "reprocess", label: busy ? "กำลังส่งงาน…" : "ประมวลผลใหม่", onSelect: () => { void reprocess(); }, disabled: reprocessBlocked, title: reason },
          { key: "delete", label: "ลบ", onSelect: () => setConfirmingDelete(true), disabled: busy || offline, title: reason, danger: true },
        ]} /></div>
    </header>
    <section className="card"><RunProcessingStatus processing={detail.processing} sourceUnavailable={detail.sourceUnavailable} />
      {error ? <p className="error" role="alert">{error}</p> : null}
      <dl className="runs-metrics">{metrics.map(metric => <div key={metric.label}><dt>{metric.label}</dt><dd>{metric.value} <span>{metric.unit}</span></dd></div>)}</dl>
    </section>
    {detail.view ? <RunCharts key={`${detail.id}:${detail.revisionId}`} view={detail.view} /> : <section className="card"><h2>ข้อมูลกราฟ</h2><p>{detail.sourceUnavailable ? "กิจกรรมนี้นำเข้าไว้ก่อนระบบปัจจุบัน และไม่มีข้อมูลรายจุดให้ทำกราฟ ระบบจึงไม่สร้างกราฟหรือเดาข้อมูลที่ขาด" : processing ? "กราฟจะแสดงเมื่อประมวลผลกิจกรรมนี้เสร็จ" : "ยังไม่มีข้อมูลสำหรับทำกราฟของกิจกรรมนี้"}</p></section>}
    {detail.view ? <RunLapChart laps={detail.view.laps} /> : null}
    {detail.view ? <HrZoneBar zones={detail.hrZones} /> : null}
    {limitations.length ? <section className="card run-limitations"><h2>ข้อจำกัดของข้อมูล</h2><ul>{limitations.map((text) => <li key={text}>{text}</li>)}</ul></section> : null}
    {detail.revisionId && !detail.sourceUnavailable ? <RunShareCard key={detail.id} run={{ revisionId: detail.revisionId, startTime: detail.startTime, summary: detail.summary }} /> : <section className="card"><h2>PNG</h2><p>สร้างภาพได้เมื่อประมวลผลกิจกรรมนี้เสร็จ ภาพจะใช้ข้อมูลชุดเดียวกับที่แสดงในหน้านี้</p></section>}
    <RunExportActions activityIds={[detail.id]} historyReady={detail.sourceUnavailable || !detail.processing.historyStatus || detail.processing.historyStatus === "ready"} />
    {ltOpen ? <LtTestSheet activityId={detail.id} onClose={() => setLtOpen(false)} /> : null}
    {confirmingDelete ? <ConfirmDeleteDialog title="ลบกิจกรรมนี้ไหม?" description="Original FIT, revisions และข้อมูลกิจกรรมนี้จะถูกลบอย่างถาวร" confirmLabel="ลบรายการ" busy={busy} onConfirm={() => { void confirmDelete(); }} onCancel={() => setConfirmingDelete(false)} /> : null}
  </div>;
}

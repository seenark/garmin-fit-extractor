import { Link, createFileRoute, useLocation, useRouter } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import "../run-detail.css";
import { ConfirmDeleteDialog } from "../components/confirm-delete-dialog";
import { LtTestSheet } from "../components/lt-test-sheet";
import { PageHeader } from "../components/page-header";
import { useSceneElevation } from "../components/scene";
import { ShareIconButton } from "../components/share-icon-button";
import { RunActionsMenu } from "../components/run-actions-menu";
import { RunCharts } from "../components/run-charts";
import { RunLapChart } from "../components/run-lap-chart";
import { HrZoneBar } from "../components/run-zone-charts";
import { RunExportActions } from "../components/run-export-actions";
import { RunProcessingStatus } from "../components/run-processing-status";
import { RunShoes } from "../components/run-shoes";
import { ApiError } from "../lib/api";
import { useOffline } from "../lib/offline";
import { deleteRun, getRun, reprocessRun, validateHistorySearch } from "../lib/runs-api";
import { formatApiError } from "../lib/copy";
import { formatDateTime } from "../lib/formatters";
import { limitationMessages } from "../lib/run-detail";
import type { RunView } from "../lib/runs-types";
import { metricView, type ShareMetric } from "../lib/share-card/metrics";
export const Route = createFileRoute("/_authenticated/extractions/$id")({
  validateSearch: validateHistorySearch,
  loader: ({ params }) => getRun(params.id),
  component: ExtractionDetailPage,
});
const SCENE_POINTS = 36;

/** The run's altitude, evenly downsampled for the hills scene. Null when the run recorded none. */
function elevationProfile(view: RunView | null): number[] | null {
  const altitudes = (view?.series.lines ?? []).flat().flatMap((p) => p.altitudeMeters !== null && Number.isFinite(p.altitudeMeters) ? [p.altitudeMeters] : []);
  if (altitudes.length < 2) return null;
  const count = Math.min(SCENE_POINTS, altitudes.length);
  return Array.from({ length: count }, (_, i) => altitudes[Math.round((i * (altitudes.length - 1)) / (count - 1))]);
}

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
  const profile = useMemo(() => elevationProfile(detail.view), [detail.view]);
  useSceneElevation(profile);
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
  const metricLabels: [ShareMetric, string][] = [["distance", "ระยะทาง · Distance"], ["timer", "เวลาจับเวลา · Timer time"], ["pace", "เพซเฉลี่ย · Average pace"], ["heartRate", "หัวใจเฉลี่ย · Average HR"], ["elevationGain", "ความสูงที่ขึ้น · Elevation gain"]];
  const metrics = metricLabels.map(([metric, label]) => ({ ...metricView(metric, source), label }));
  const limitations = limitationMessages(detail.fidelityWarnings, detail.view?.warnings);
  const reprocessBlocked = busy || offline || processing || detail.sourceUnavailable;
  const menu = <RunActionsMenu items={[
    { key: "lt", label: "ใช้ run นี้คำนวณ LT", onSelect: () => setLtOpen(true), disabled: !detail.revisionId || detail.sourceUnavailable || offline, title: reason },
    { key: "reprocess", label: busy ? "กำลังส่งงาน…" : "ประมวลผลใหม่", onSelect: () => { void reprocess(); }, disabled: reprocessBlocked, title: reason },
    { key: "delete", label: "ลบ", onSelect: () => setConfirmingDelete(true), disabled: busy || offline, title: reason, danger: true },
  ]} />;
  return <div className="page-stack run-detail">
    <PageHeader title="กิจกรรมวิ่ง" subtitle={formatDateTime(detail.startTime)}
      leading={<Link className="navbar-back" to="/history" search={search} aria-label="กลับไปประวัติ"><span aria-hidden="true">‹ Runs</span></Link>}
      actions={<>
        <ShareIconButton onClick={() => { void navigate({ to: "/extractions/$id/share", params: { id: detail.id }, search }); }} disabled={!detail.revisionId || detail.sourceUnavailable} title={detail.sourceUnavailable ? "กิจกรรมนี้ไม่มีข้อมูลต้นฉบับสำหรับสร้างภาพ" : !detail.revisionId ? "สร้างภาพได้เมื่อประมวลผลเสร็จ" : undefined} />
        {menu}
      </>} />
    <section className="run-summary" aria-label="สรุปกิจกรรม">
      <RunProcessingStatus processing={detail.processing} sourceUnavailable={detail.sourceUnavailable} />
      {error ? <p className="error" role="alert">{error}</p> : null}
      {detail.runType ? <p className="section-note" data-testid="run-type-label">ประเภท: {detail.runType}</p> : null}
      <dl className="runs-metrics">{metrics.map((metric, index) => <div key={metric.label} className={`card run-metric${index === 0 ? " run-metric-lead" : ""}`}><dt>{metric.label}</dt><dd>{metric.value} <span>{metric.unit}</span></dd></div>)}</dl>
    </section>
    {detail.view ? <RunCharts key={`${detail.id}:${detail.revisionId}`} view={detail.view} /> : <section className="card run-card"><h2>ข้อมูลกราฟ</h2><p>{detail.sourceUnavailable ? "กิจกรรมนี้นำเข้าไว้ก่อนระบบปัจจุบัน และไม่มีข้อมูลรายจุดให้ทำกราฟ ระบบจึงไม่สร้างกราฟหรือเดาข้อมูลที่ขาด" : processing ? "กราฟจะแสดงเมื่อประมวลผลกิจกรรมนี้เสร็จ" : "ยังไม่มีข้อมูลสำหรับทำกราฟของกิจกรรมนี้"}</p></section>}
    <RunShoes activityId={detail.id} usages={detail.shoeUsages ?? []} laps={detail.view?.laps} />
    {detail.view ? <RunLapChart laps={detail.view.laps} /> : null}
    {detail.view ? <HrZoneBar zones={detail.hrZones} /> : null}
    {limitations.length ? <section className="run-limitations"><h2 className="section-label">ข้อจำกัดของข้อมูล</h2><ul className="card card-list">{limitations.map((text) => <li key={text} className="list-row">{text}</li>)}</ul></section> : null}
    <RunExportActions activityIds={[detail.id]} historyReady={detail.sourceUnavailable || !detail.processing.historyStatus || detail.processing.historyStatus === "ready"} />
    {ltOpen ? <LtTestSheet activityId={detail.id} onClose={() => setLtOpen(false)} /> : null}
    {confirmingDelete ? <ConfirmDeleteDialog title="ลบกิจกรรมนี้ไหม?" description="Original FIT, revisions และข้อมูลกิจกรรมนี้จะถูกลบอย่างถาวร" confirmLabel="ลบรายการ" busy={busy} onConfirm={() => { void confirmDelete(); }} onCancel={() => setConfirmingDelete(false)} /> : null}
  </div>;
}

import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { Chevron } from "../components/chevron";
import { STATUS_LABEL } from "../components/garmin-connection";
import { useGarminConnection } from "../components/garmin-sync";
import { DeleteAccountDialog } from "../components/delete-account-dialog";
import { Sheet } from "../components/sheet";
import { AiGuide } from "../components/ai-guide";
import { useEffect, useState, type FormEvent } from "react";
import { ApiError } from "../lib/api";
import { openGarminSheet } from "../lib/garmin-api";
import { useSignOut } from "../lib/sign-out";
import { speculate } from "../lib/prefetch";
import { Route as RootRoute } from "./__root";
import { formatApiError } from "../lib/copy";
import { useOffline } from "../lib/offline";
import { setThemePreference, THEME_LABEL, THEME_PREFERENCES, useThemePreference } from "../lib/theme";
import "../garmin.css";
import "../lt-zones.css";
import "../settings.css";
import "../forms.css";
import { getHrZoneSource, getUserHrZones, parseHrEdges, saveHrZoneSource, saveUserHrZones, type HrZoneSource, type HrZoneSourceView } from "../lib/hr-zones-api";

export const Route = createFileRoute("/_authenticated/settings")({
  loader: ({ cause }) => { if (cause !== "stay") speculate(getHrZoneSource, getUserHrZones); },
  component: SettingsPage,
});

function SettingsPage() {
  const router = useRouter();
  // Back to where the sheet was opened from; a direct load has no in-app history, so it closes to Home.
  const close = () => {
    if (router.history.canGoBack()) router.history.back();
    else void router.navigate({ to: "/", replace: true });
  };
  return <Sheet title="ตั้งค่า" size="full" closeLabel="เสร็จ" onClose={close} testId="settings-sheet">
    <SettingsContent />
  </Sheet>;
}

function SettingsContent() {
  const [text, setText] = useState("");
  const { offline, reason } = useOffline();
  const [saved, setSaved] = useState<number[] | null>(null);
  const [provenance, setProvenance] = useState<{ setBy: "user" | "ai" | null; reason: string | null }>({ setBy: null, reason: null });
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<HrZoneSourceView | null>(null);
  const refreshSource = () => getHrZoneSource().then(setSource, () => setError("โหลดการตั้งค่าไม่สำเร็จ"));
  useEffect(() => { void refreshSource(); }, []);
  useEffect(() => { void getUserHrZones().then(({ boundariesBpm, setBy, reason }) => { setSaved(boundariesBpm); setProvenance({ setBy, reason }); setText(boundariesBpm?.join(", ") ?? ""); }, () => setError("โหลดการตั้งค่าไม่สำเร็จ")); }, []);
  async function save(edges: number[] | null) {
    setError(null); setMessage(null); setSaving(true);
    try { const result = await saveUserHrZones(edges); setSaved(result.boundariesBpm); setProvenance({ setBy: result.setBy, reason: result.reason }); setText(result.boundariesBpm?.join(", ") ?? ""); setMessage(edges ? "บันทึกแล้ว" : "ล้างแล้ว กลับไปใช้ขอบเขตจากนาฬิกา"); await refreshSource(); }
    catch (cause) { setError(cause instanceof ApiError ? formatApiError(cause) : "บันทึกไม่สำเร็จ"); }
    finally { setSaving(false); }
  }
  async function choose(next: HrZoneSource) {
    const previous = source;
    setError(null); setMessage(null);
    // Optimistic: a controlled radio must show the click at once; revert if the save fails.
    setSource((current) => current && { ...current, source: next });
    try { setSource(await saveHrZoneSource(next)); setMessage("บันทึกแล้ว"); }
    catch (cause) { setSource(previous); setError(cause instanceof ApiError ? formatApiError(cause) : "บันทึกไม่สำเร็จ"); }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const edges = parseHrEdges(text);
    if (!edges) { setError("ใส่ขอบเขต 2–8 ค่า เป็น bpm จำนวนเต็ม 30–240 เรียงจากน้อยไปมาก"); setMessage(null); return; }
    void save(edges);
  }
  return <>
    <AccountSection />
    <AppearanceSection />
    <GarminSection />
    <h2 className="section-label" id="hr-zones-title">ขอบเขต HR Zone</h2>
    <section className="card card-list settings-hr" aria-labelledby="hr-zones-title">
      <p className="settings-note">ถ้ากำหนดเอง จะใช้แทนค่าที่นาฬิกาบันทึกในไฟล์ FIT ทุกกิจกรรม ถ้าไม่ใส่ จะใช้ค่าจากนาฬิกา และถ้าไฟล์ไม่มี จะแสดงว่าไม่ทราบ</p>
      <fieldset className="hr-zone-source" disabled={offline || source === null} title={reason}>
        <legend>แหล่งโซนที่ใช้ในหน้า run</legend>
        {([["device", "ค่าจากนาฬิกา", null], ["custom", "กำหนดเอง", saved === null ? "บันทึกขอบเขตที่กำหนดเองด้านล่างก่อน จึงจะเลือกได้" : null], ["lthr", "ใช้โซนจาก LTHR", source?.lthrBpm == null ? "ยังไม่มี LTHR จากเทสต์ LT ทำเทสต์และบันทึกผลก่อน จึงจะเลือกได้" : `คำนวณจาก LTHR ${Math.round(source.lthrBpm)} bpm (ค่าประมาณจากสูตร)`]] as const).map(([value, label, hint]) => {
          const blocked = (value === "custom" && saved === null) || (value === "lthr" && source?.lthrBpm == null);
          return <label key={value} className="list-row"><span className="list-row-main"><span className="list-row-title">{label}</span>{hint ? <span className="list-row-sub">{hint}</span> : null}</span><input type="radio" name="hr-zone-source" value={value} checked={source?.source === value} disabled={blocked} onChange={() => void choose(value)} /></label>;
        })}
      </fieldset>
      <form className="settings-hr-form" onSubmit={submit}>
        <label>ขอบเขต (bpm คั่นด้วยจุลภาค) <input className="field-control" name="hr-edges" value={text} onChange={(event) => setText(event.target.value)} placeholder="120, 136, 151, 166, 181, 202" inputMode="numeric" /></label>
        <div className="actions">
          <button type="submit" disabled={offline || saving} title={reason} aria-busy={saving}>บันทึก</button>
          <button type="button" className="secondary" disabled={offline || saving || saved === null} title={reason} aria-busy={saving} onClick={() => { void save(null); }}>ล้างค่าที่กำหนดเอง</button>
        </div>
      </form>
      {provenance.setBy === "ai" ? <p className="settings-note settings-hr-ai" data-testid="hr-zones-ai"><b className="rd-ai-badge">AI</b> ตั้งโดย AI: {provenance.reason}</p> : null}
      <p className="settings-note">N ค่า = N−1 zone: zone k คือ ≥ ค่าที่ k และ &lt; ค่าถัดไป · ต่ำกว่าค่าแรกคือ “ต่ำกว่า Z1”</p>
      {message ? <p className="settings-note" role="status">{message}</p> : null}
      {error ? <p className="settings-note error" role="alert">{error}</p> : null}
    </section>
    <AiGuide />
  </>;
}

function AppearanceSection() {
  const preference = useThemePreference();
  return <section aria-labelledby="theme-title">
    <h2 className="section-label" id="theme-title">ธีม</h2>
    <div className="segmented" role="radiogroup" aria-labelledby="theme-title" data-testid="theme-control">
      {THEME_PREFERENCES.map((value) =>
        <button key={value} type="button" role="radio" aria-checked={preference === value} data-theme-choice={value} onClick={() => setThemePreference(value)}>{THEME_LABEL[value]}</button>)}
    </div>
  </section>;
}

function GarminSection() {
  const connection = useGarminConnection();
  const status = connection === null ? "กำลังโหลด…" : connection === "error" ? "โหลดสถานะไม่สำเร็จ"
    : connection.status === "connected" || connection.status === "expiring" ? `${STATUS_LABEL[connection.status]} · เหลือ ${connection.daysLeft} วัน` : STATUS_LABEL[connection.status];
  return <section aria-labelledby="garmin-title">
    <h2 className="section-label" id="garmin-title">Garmin</h2>
    <div className="card card-list">
      <button type="button" className="list-row" data-testid="settings-garmin" onClick={openGarminSheet}>
        <span className="list-row-main"><span className="list-row-title">จัดการ key และการซิงก์</span><span className="list-row-sub">{status}</span></span>
        <Chevron />
      </button>
    </div>
  </section>;
}

function AccountSection() {
  const { user } = RootRoute.useLoaderData();
  const { busy, signOut } = useSignOut();
  const [deleting, setDeleting] = useState(false);
  const initial = [...(user?.displayName ?? user?.email ?? "")][0]?.toUpperCase() ?? "";
  return <section aria-labelledby="account-title">
    <h2 className="section-label" id="account-title">บัญชี</h2>
    <div className="card card-list">
      <div className="list-row">
        <span className="settings-avatar" aria-hidden="true">{initial}</span>
        <span className="list-row-main">
          <span className="list-row-title" data-testid="account-name">{user ? user.displayName ?? user.email : ""}</span>
          {user?.displayName ? <span className="list-row-sub">{user.email}</span> : null}
        </span>
      </div>
      {user?.raceEditor ? <Link to="/races/moderate" className="list-row" data-testid="settings-race-editor"><span className="list-row-main"><span className="list-row-title">ดูแลงานวิ่ง</span><span className="list-row-sub">ข้อเสนอแก้ไขและงานที่ซ่อนไว้</span></span><Chevron /></Link> : null}
      <Link to="/privacy" className="list-row" data-testid="settings-privacy"><span className="list-row-main"><span className="list-row-title">นโยบายความเป็นส่วนตัว</span></span><Chevron /></Link>
      <button type="button" className="list-row settings-signout" disabled={busy} aria-busy={busy} onClick={() => void signOut()}>ออกจากระบบ</button>
      <button type="button" className="list-row settings-signout" data-testid="settings-delete-account" onClick={() => setDeleting(true)}>ลบบัญชี</button>
    </div>
    {deleting && user ? <DeleteAccountDialog email={user.email} onCancel={() => setDeleting(false)} /> : null}
  </section>;
}

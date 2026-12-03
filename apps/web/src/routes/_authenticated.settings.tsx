import { createFileRoute, useRouter } from "@tanstack/react-router";
import { AiGuide } from "../components/ai-guide";
import { useEffect, useState, type FormEvent } from "react";
import { ApiError, logout } from "../lib/api";
import { speculate } from "../lib/prefetch";
import { Route as RootRoute } from "./__root";
import { formatApiError } from "../lib/copy";
import { clearApiCache, useOffline } from "../lib/offline";
import { setTheme, useTheme, type Theme } from "../lib/theme";
import "../garmin.css";
import "../lt-zones.css";
import { getHrZoneSource, getUserHrZones, parseHrEdges, saveHrZoneSource, saveUserHrZones, type HrZoneSource, type HrZoneSourceView } from "../lib/hr-zones-api";

export const Route = createFileRoute("/_authenticated/settings")({
  loader: ({ cause }) => { if (cause !== "stay") speculate(getHrZoneSource, getUserHrZones); },
  component: SettingsPage,
});

function SettingsPage() {
  const [text, setText] = useState("");
  const { offline, reason } = useOffline();
  const [saved, setSaved] = useState<number[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<HrZoneSourceView | null>(null);
  const refreshSource = () => getHrZoneSource().then(setSource, () => setError("โหลดการตั้งค่าไม่สำเร็จ"));
  useEffect(() => { void refreshSource(); }, []);
  useEffect(() => { void getUserHrZones().then(({ boundariesBpm }) => { setSaved(boundariesBpm); setText(boundariesBpm?.join(", ") ?? ""); }, () => setError("โหลดการตั้งค่าไม่สำเร็จ")); }, []);
  async function save(edges: number[] | null) {
    setError(null); setMessage(null); setSaving(true);
    try { const result = await saveUserHrZones(edges); setSaved(result.boundariesBpm); setText(result.boundariesBpm?.join(", ") ?? ""); setMessage(edges ? "บันทึกแล้ว" : "ล้างแล้ว กลับไปใช้ขอบเขตจากนาฬิกา"); await refreshSource(); }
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
  return <div className="page-stack">
    <header className="page-intro"><div><h1>ตั้งค่า</h1></div></header>
    <AppearanceSection />
    <AccountSection />
    <section className="card" aria-labelledby="hr-zones-title">
      <h2 id="hr-zones-title">ขอบเขต HR Zone</h2>
      <p className="muted">ถ้ากำหนดเอง จะใช้แทนค่าที่นาฬิกาบันทึกในไฟล์ FIT ทุกกิจกรรม ถ้าไม่ใส่ จะใช้ค่าจากนาฬิกา และถ้าไฟล์ไม่มี จะแสดงว่าไม่ทราบ</p>
      <fieldset className="hr-zone-source" disabled={offline || source === null} title={reason}>
        <legend>แหล่งโซนที่ใช้ในหน้า run</legend>
        {([["device", "ค่าจากนาฬิกา", null], ["custom", "กำหนดเอง", saved === null ? "บันทึกขอบเขตที่กำหนดเองด้านล่างก่อน จึงจะเลือกได้" : null], ["lthr", "ใช้โซนจาก LTHR", source?.lthrBpm == null ? "ยังไม่มี LTHR จากเทสต์ LT ทำเทสต์และบันทึกผลก่อน จึงจะเลือกได้" : `คำนวณจาก LTHR ${Math.round(source.lthrBpm)} bpm (ค่าประมาณจากสูตร)`]] as const).map(([value, label, hint]) => {
          const blocked = (value === "custom" && saved === null) || (value === "lthr" && source?.lthrBpm == null);
          return <label key={value}><input type="radio" name="hr-zone-source" value={value} checked={source?.source === value} disabled={blocked} onChange={() => void choose(value)} /> {label}{hint ? <span className="muted"> · {hint}</span> : null}</label>;
        })}
      </fieldset>
      <form className="actions" onSubmit={submit}>
        <label>ขอบเขต (bpm คั่นด้วยจุลภาค) <input name="hr-edges" value={text} onChange={(event) => setText(event.target.value)} placeholder="120, 136, 151, 166, 181, 202" inputMode="numeric" /></label>
        <button type="submit" disabled={offline || saving} title={reason} aria-busy={saving}>บันทึก</button>
        <button type="button" className="secondary" disabled={offline || saving || saved === null} title={reason} aria-busy={saving} onClick={() => { void save(null); }}>ล้างค่าที่กำหนดเอง</button>
      </form>
      <p className="section-note">N ค่า = N−1 zone: zone k คือ ≥ ค่าที่ k และ &lt; ค่าถัดไป · ต่ำกว่าค่าแรกคือ “ต่ำกว่า Z1”</p>
      {message ? <p role="status">{message}</p> : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
    </section>
    <AiGuide />
  </div>;
}

const THEMES: ReadonlyArray<{ value: Theme; label: string }> = [{ value: "latte", label: "Latte (สว่าง)" }, { value: "mocha", label: "Mocha (มืด)" }];

function AppearanceSection() {
  const theme = useTheme();
  return <section className="card" aria-labelledby="theme-title">
    <h2 id="theme-title">ธีม</h2>
    <div className="settings-theme" role="group" aria-labelledby="theme-title">
      {THEMES.map(({ value, label }) => <button key={value} type="button" className={theme === value ? "primary" : "secondary"} aria-pressed={theme === value} data-testid={`theme-${value}`}
        onClick={() => setTheme(value)}>{label}</button>)}
    </div>
  </section>;
}

function AccountSection() {
  const router = useRouter();
  const { user } = RootRoute.useLoaderData();
  const name = user ? user.displayName ?? user.email : null;
  const [busy, setBusy] = useState(false);
  async function signOut() {
    setBusy(true);
    try { await logout(); await clearApiCache(); await router.invalidate(); }
    finally { setBusy(false); }
  }
  return <section className="card settings-account" aria-labelledby="account-title">
    <div>
      <h2 id="account-title">บัญชี</h2>
      {name ? <p className="muted" data-testid="account-name">{name}</p> : null}
    </div>
    <button type="button" className="secondary" disabled={busy} aria-busy={busy} onClick={() => void signOut()}>ออกจากระบบ</button>
  </section>;
}

import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { useOffline } from "../lib/offline";
import { createRunType, listRunTypes, type RunType } from "../lib/plan-api";
import { setRunType } from "../lib/runs-api";
import type { RunTypeSource } from "../lib/runs-types";
import { PatternTile } from "./pattern-tile";
import { Sheet } from "./sheet";

const SOURCE_TEXT: Record<RunTypeSource, string> = { user: "คุณตั้งเอง", ai: "AI ตั้งให้", plan: "จากแผนซ้อมที่จับคู่" };
const typeError = (cause: unknown) => cause instanceof ApiError ? formatApiError(cause) : "บันทึกประเภทไม่สำเร็จ ลองใหม่อีกครั้ง";

/** The Run Type cell of the run detail: the effective type with where it came from; a tap opens the picker sheet. */
export function RunTypeCell({ activityId, runType, runTypeId, source }: { activityId: string; runType: string | null | undefined; runTypeId: string | null | undefined; source: RunTypeSource | null | undefined }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="rd-stat rd-stat-wide" aria-haspopup="dialog" data-testid="run-type-cell" onClick={() => setOpen(true)}>
      <span className="rd-stat-label">ประเภท</span>
      <span className="rd-stat-text" data-empty={runType ? undefined : ""}>{runType || "เลือกประเภท"}
        {source ? <small className="rd-source" data-source={source} data-testid="run-type-source">{source === "ai" ? <b className="rd-ai-badge">AI</b> : null}{SOURCE_TEXT[source]}</small> : null}
      </span>
    </button>
    {open ? <Sheet title="ประเภทการวิ่ง" testId="run-type-picker" onClose={() => setOpen(false)}><RunTypePicker activityId={activityId} currentId={source === "plan" ? null : runTypeId ?? null} planName={source === "plan" ? runType ?? null : null} onDone={() => setOpen(false)} /></Sheet> : null}
  </>;
}

/** Pick an existing Run Type, create a new one, or clear the run's own choice so the matched workout decides again. */
function RunTypePicker({ activityId, currentId, planName, onDone }: { activityId: string; currentId: string | null; planName: string | null; onDone: () => void }) {
  const router = useRouter();
  const { offline, reason } = useOffline();
  const [types, setTypes] = useState<RunType[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { listRunTypes().then(setTypes, () => { setTypes([]); setError("โหลดประเภทไม่สำเร็จ"); }); }, []);
  const disabled = busy || offline;

  async function save(action: () => Promise<string | null>) {
    setBusy(true); setError(null);
    try { await setRunType(activityId, await action()); await router.invalidate(); onDone(); }
    catch (cause) { setError(typeError(cause)); setBusy(false); }
  }

  return <div className="run-type-picker">
    {error ? <p className="error" role="alert">{error}</p> : null}
    <ul className="rd-sheet-list" data-testid="run-type-options">
      {types?.map(t => <li key={t.id}>
        <button type="button" className="rd-type-option" aria-pressed={currentId === t.id} disabled={disabled} title={reason} onClick={() => void save(async () => t.id)}>
          <PatternTile pattern={t.pattern} color={t.color} size="sm" /><span>{t.name}</span>
        </button>
      </li>)}
    </ul>
    <form className="rd-type-new" onSubmit={event => { event.preventDefault(); const value = name.trim(); if (value) void save(async () => (await createRunType(value)).id); }}>
      <input aria-label="ชื่อประเภทใหม่" value={name} maxLength={50} placeholder="สร้างประเภทใหม่" disabled={disabled} onChange={event => setName(event.target.value)} />
      <button type="submit" className="secondary" disabled={disabled || !name.trim()} title={reason}>สร้างและใช้</button>
    </form>
    {currentId || planName ? <button type="button" className="secondary" disabled={disabled || !currentId} title={reason} onClick={() => void save(async () => null)}>{planName ? `ล้างค่าที่ตั้ง (ใช้ ${planName} ตามแผน)` : "ล้างค่าที่ตั้ง"}</button> : null}
  </div>;
}

// Record or correct the result of a Race Entry. Every field is optional.
import { useState, type FormEvent } from "react";
import "../../cabinet.css";
import { useOffline } from "../../lib/offline";
import { saveRaceEntry } from "../../lib/races/api";
import { parseRaceTime, raceFailure } from "../../lib/races/cabinet";
import { distanceLabel, raceTime } from "../../lib/races/format";
import type { RaceEntry, RaceStatus } from "../../lib/races/types";
import { Sheet } from "../sheet";

export const STATUS_LABEL: Record<RaceStatus, string> = { planned: "ยังไม่แข่ง / ไม่ระบุผล", finished: "จบการแข่ง", dnf: "DNF · ไม่จบ", dns: "DNS · ไม่ได้ลงวิ่ง" };

const RANKS = [["rankOverall", "อันดับรวม"], ["rankGender", "อันดับตามเพศ"], ["rankAgeGroup", "อันดับกลุ่มอายุ"]] as const;

export function EntrySheet({ entry, onClose, onSaved }: { entry: RaceEntry; onClose: () => void; onSaved: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { offline, reason } = useOffline();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const time = parseRaceTime(text("time"));
    if (time === undefined) { setError("ใส่เวลาเป็น ชั่วโมง:นาที:วินาที เช่น 1:45:09 หรือ 45:09"); return; }
    const number = (name: string) => (text(name) ? Number(text(name)) : null);
    setBusy(true); setError(null);
    try {
      await saveRaceEntry(entry.id, {
        status: text("status") as RaceStatus, distanceId: text("distanceId") || null, bib: text("bib") || null, officialTimeSeconds: time,
        rankOverall: number("rankOverall"), rankGender: number("rankGender"), rankAgeGroup: number("rankAgeGroup"),
      });
      onSaved();
    } catch (cause) {
      setError(raceFailure(cause));
      setBusy(false);
    }
  }

  return <Sheet title="ผลการแข่ง" onClose={onClose} testId="entry-sheet" closeButton={false}>
    <form className="plan-form" onSubmit={(event) => { void submit(event); }}>
      <label className="field-label">ผล
        <select name="status" defaultValue={entry.status}>
          {Object.entries(STATUS_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label className="field-label">ระยะ
        <select name="distanceId" defaultValue={entry.distance?.id ?? ""}>
          <option value="">ไม่ระบุ</option>
          {entry.event.distances.map((d) => <option key={d.id} value={d.id}>{[d.name, distanceLabel(d.meters)].filter(Boolean).join(" · ")}</option>)}
        </select>
      </label>
      <label className="field-label">เวลาทางการ (ไม่บังคับ)<input name="time" placeholder="1:45:09" autoComplete="off" defaultValue={entry.officialTimeSeconds === null ? "" : raceTime(entry.officialTimeSeconds)} /></label>
      <label className="field-label">เลข BIB (ไม่บังคับ)<input name="bib" maxLength={20} autoComplete="off" defaultValue={entry.bib ?? ""} /></label>
      {RANKS.map(([name, label]) => <label key={name} className="field-label">{label} (ไม่บังคับ)<input name={name} type="number" inputMode="numeric" min="1" step="1" defaultValue={entry[name] ?? ""} /></label>)}
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="dialog-actions">
        <button type="submit" disabled={busy || offline} title={reason} aria-busy={busy}>บันทึก</button>
        <button className="quiet" type="button" disabled={busy} onClick={onClose}>ยกเลิก</button>
      </div>
    </form>
  </Sheet>;
}

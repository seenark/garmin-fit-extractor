// Add a Race Event, edit one, or propose an edit. The first screen asks only what an event cannot do without.
import { useEffect, useRef, useState, type FormEvent } from "react";
import "../../forms.css";
import "../../races.css";
import { formatApiError } from "../../lib/copy";
import { useOffline } from "../../lib/offline";
import { addRaceEvent, changeRaceEvent, similarRaceEvents, uploadRaceImage } from "../../lib/races/api";
import { raceFailure } from "../../lib/races/cabinet";
import { dateRange } from "../../lib/races/dates";
import { isHeic, MAX_FILE_BYTES, toJpeg } from "../../lib/races/files";
import { areaName, distanceList, parsePin, type Pin } from "../../lib/races/format";
import { PROVINCES } from "../../lib/races/provinces";
import type { RaceEvent, RaceEventInput } from "../../lib/races/types";
import { Sheet } from "../sheet";
import { EventCover } from "./event-cover";
import { PinPicker } from "./pin-picker";

const ABROAD = "abroad";
const CHIPS = ["5", "10", "21.1", "42.195"];
const MAX_DISTANCES = 10;

interface DistanceRow { key: number; id?: string; km: string; name: string; startDate: string; startTime: string }
interface Form {
  name: string; firstDate: string; /** Empty for a one-day event. */ lastDate: string;
  /** A province code, ABROAD, or empty before the runner chooses. */ area: string;
  country: string; city: string; venue: string; surface: "" | "road" | "trail"; link: string; pin: string;
  distances: DistanceRow[];
}

let rowKey = 0;
const row = (km: string, rest: Partial<DistanceRow> = {}): DistanceRow => ({ key: ++rowKey, km, name: "", startDate: "", startTime: "", ...rest });

function formOf(values: Partial<RaceEventInput>): Form {
  const first = values.firstDate ?? "";
  return {
    name: values.name ?? "", firstDate: first, lastDate: values.lastDate && values.lastDate !== first ? values.lastDate : "",
    area: values.province ?? (values.country ? ABROAD : ""), country: values.country ?? "", city: values.city ?? "",
    venue: values.venue ?? "", surface: values.surface ?? "", link: values.link ?? "",
    pin: values.pin ? `${values.pin.lat}, ${values.pin.lon}` : "",
    distances: (values.distances ?? []).map((d) => row(String(d.meters / 1000), { id: d.id, name: d.name ?? "", startDate: d.startDate ?? "", startTime: d.startTime ?? "" })),
  };
}

const text = (value: string) => value.trim() || null;

function inputOf(form: Form, pin: Pin | null, coverId: string | null): RaceEventInput {
  const abroad = form.area === ABROAD;
  return {
    name: form.name.trim(), firstDate: form.firstDate, lastDate: form.lastDate || form.firstDate,
    province: abroad ? null : form.area || null, country: abroad ? text(form.country) : null, city: abroad ? text(form.city) : null,
    venue: text(form.venue), pin, surface: form.surface || null, link: text(form.link), coverId,
    distances: form.distances.map((d) => ({
      ...(d.id ? { id: d.id } : {}), meters: Math.round(Number(d.km) * 1000), name: text(d.name), startDate: d.startDate || null, startTime: d.startTime || null,
    })),
  };
}

const eventValues = (event: RaceEvent): Partial<RaceEventInput> => ({ ...event, coverId: event.cover?.id ?? null });

interface EventSheetProps {
  event: RaceEvent | null;
  preset: Partial<RaceEventInput>;
  onClose: () => void;
  /** The saved or chosen event; null when a proposal was sent instead. */
  onSaved: (event: RaceEvent | null) => void;
}

export function EventSheet({ event, preset, onClose, onSaved }: EventSheetProps) {
  const [form, setForm] = useState(() => formOf({ ...(event ? eventValues(event) : {}), ...preset }));
  // What the event says now, built the same way as what will be sent, so only real changes are sent.
  const [before] = useState(() => (event ? inputOf(formOf(eventValues(event)), event.pin, event.cover?.id ?? null) : null));
  const [coverId, setCoverId] = useState<string | null>(event?.cover?.id ?? null);
  const [picked, setPicked] = useState<{ blob: Blob; url: string } | null>(null);
  const [uploaded, setUploaded] = useState<{ id: string; url: string } | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [similar, setSimilar] = useState<{ key: string; events: RaceEvent[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const details = useRef<HTMLDetailsElement>(null);
  const { offline, reason } = useOffline();
  useEffect(() => () => { if (picked) URL.revokeObjectURL(picked.url); }, [picked]);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));
  const setRow = (key: number, change: Partial<DistanceRow>) => setForm((f) => ({ ...f, distances: f.distances.map((d) => (d.key === key ? { ...d, ...change } : d)) }));
  const removeRow = (key: number) => setForm((f) => ({ ...f, distances: f.distances.filter((d) => d.key !== key) }));

  async function pickCover(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (file.size > MAX_FILE_BYTES) { setError(formatApiError({ code: "RACE_FILE_TOO_LARGE", message: "" })); return; }
    try {
      const blob = isHeic(file) ? await toJpeg(file) : file;
      setPicked({ blob, url: URL.createObjectURL(blob) });
    } catch {
      setError("เบราว์เซอร์นี้เปิดรูปนี้ไม่ได้ เลือกรูป JPEG, PNG หรือ WebP");
    }
  }

  async function submit(submitted: FormEvent<HTMLFormElement>) {
    submitted.preventDefault();
    if (form.distances.length === 0) { setError("ใส่ระยะแข่งอย่างน้อย 1 ระยะ"); return; }
    const pin = form.pin.trim() ? parsePin(form.pin) : null;
    if (form.pin.trim() && !pin) {
      if (details.current) details.current.open = true;
      setError("อ่านพิกัดไม่ได้ พิมพ์เป็น 13.28, 100.91 หรือวางลิงก์เต็มจาก Google Maps (ลิงก์ย่อใช้ไม่ได้)");
      return;
    }
    setBusy(true); setError(null);
    try {
      let input = inputOf(form, pin, coverId);
      if (!event) {
        const key = JSON.stringify(input);
        if (similar?.key !== key) {
          const events = await similarRaceEvents(input);
          if (events.length) { setSimilar({ key, events }); setBusy(false); return; }
        }
      }
      if (picked) {
        const image = await uploadRaceImage(picked.blob);
        // Kept, so a save that fails after this does not upload the picture again.
        setUploaded(image); setCoverId(image.id); setPicked(null);
        input = { ...input, coverId: image.id };
      }
      if (!event) { onSaved(await addRaceEvent(input)); return; }
      const changes = Object.fromEntries(Object.entries(input).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before![key as keyof RaceEventInput]))) as Partial<RaceEventInput>;
      if (Object.keys(changes).length === 0) { onClose(); return; }
      const done = await changeRaceEvent(event.id, event.version, changes);
      onSaved(done.result === "applied" ? done.event : null);
    } catch (cause) {
      setError(raceFailure(cause));
      setBusy(false);
    }
  }

  const abroad = form.area === ABROAD;
  const keptUrl = [event?.cover, uploaded].find((image) => image && image.id === coverId)?.url ?? null;
  const coverUrl = picked?.url ?? keptUrl;
  const dated = form.distances.filter((d) => Number(d.km) > 0);
  const draft: RaceEvent = {
    id: event?.id ?? "new", name: form.name.trim() || "ชื่องานวิ่ง", firstDate: form.firstDate, lastDate: form.lastDate || form.firstDate,
    province: abroad ? null : form.area || null, country: form.country, city: form.city, venue: null, pin: null, surface: null, link: null, cover: null,
    version: 0, distances: dated.map((d) => ({ id: String(d.key), meters: Number(d.km) * 1000, name: null, startDate: null, startTime: null })),
  };

  return <Sheet title={event ? "แก้ไขงานวิ่ง" : "เพิ่มงานวิ่ง"} onClose={onClose} testId="event-sheet" closeButton={false}>
    {(close) => <form className="race-form" onSubmit={(e) => { void submit(e); }} onInvalidCapture={(e) => { if (details.current?.contains(e.target as Node)) details.current.open = true; }}>
      <label className="field-label">ชื่องาน<input className="field-control" required maxLength={100} value={form.name} onChange={(e) => set("name", e.target.value)} /></label>
      <label className="field-label">วันแข่ง<input className="field-control" type="date" required value={form.firstDate} onChange={(e) => set("firstDate", e.target.value)} /></label>
      <label className="field-label">จังหวัด
        <select className="field-control" required value={form.area} onChange={(e) => set("area", e.target.value)}>
          <option value="" disabled>เลือกจังหวัด</option>
          <option value={ABROAD}>ต่างประเทศ</option>
          {[...PROVINCES].sort((a, b) => a[1].localeCompare(b[1], "th")).map(([iso, name]) => <option key={iso} value={iso}>{name}</option>)}
        </select>
      </label>
      {abroad ? <div className="race-pair">
        <label className="field-label">ประเทศ<input className="field-control" required maxLength={100} value={form.country} onChange={(e) => set("country", e.target.value)} /></label>
        <label className="field-label">เมือง<input className="field-control" required maxLength={100} value={form.city} onChange={(e) => set("city", e.target.value)} /></label>
      </div> : null}

      <fieldset className="race-distances">
        <legend className="field-label">ระยะแข่ง</legend>
        <div className="race-chips">
          {CHIPS.map((km) => {
            const on = form.distances.find((d) => d.km === km);
            return <button key={km} type="button" className="race-chip" aria-pressed={Boolean(on)} disabled={!on && form.distances.length >= MAX_DISTANCES}
              onClick={() => (on ? removeRow(on.key) : set("distances", [...form.distances, row(km)]))}>{km} กม.</button>;
          })}
          <button type="button" className="race-chip" disabled={form.distances.length >= MAX_DISTANCES} onClick={() => set("distances", [...form.distances, row("")])}>ระยะอื่น</button>
        </div>
        {form.distances.map((d, i) => <div key={d.key} className="race-distance-row">
          <input className="field-control" type="number" inputMode="decimal" required min="0.5" max="500" step="any" aria-label={`ระยะที่ ${i + 1} (กม.)`} value={d.km} onChange={(e) => setRow(d.key, { km: e.target.value })} />
          <span aria-hidden="true">กม.</span>
          <button type="button" className="quiet" aria-label={`ลบระยะที่ ${i + 1}`} onClick={() => removeRow(d.key)}>ลบ</button>
        </div>)}
      </fieldset>

      <details ref={details} className="race-more">
        <summary>รายละเอียดเพิ่มเติม</summary>
        <div className="race-form">
          <label className="field-label">วันสุดท้าย (ถ้าจัดหลายวัน)<input className="field-control" type="date" min={form.firstDate || undefined} value={form.lastDate} onChange={(e) => set("lastDate", e.target.value)} /></label>
          <label className="field-label">สถานที่จัด<input className="field-control" maxLength={100} value={form.venue} onChange={(e) => set("venue", e.target.value)} placeholder="เช่น หาดบางแสน" /></label>
          <label className="field-label">พิกัดจุดปล่อยตัว<input className="field-control" value={form.pin} onChange={(e) => set("pin", e.target.value)} placeholder="13.28, 100.91 หรือลิงก์ Google Maps" /></label>
          {abroad ? null : mapOpen
            ? <PinPicker pin={parsePin(form.pin)} province={form.area} onPin={({ lat, lon }) => set("pin", `${lat.toFixed(5)}, ${lon.toFixed(5)}`)} />
            : <button type="button" className="secondary" disabled={offline} title={reason} onClick={() => setMapOpen(true)}>ปักหมุดบนแผนที่</button>}
          <label className="field-label">ประเภทเส้นทาง
            <select className="field-control" value={form.surface} onChange={(e) => set("surface", e.target.value as Form["surface"])}>
              <option value="">ไม่ระบุ</option><option value="road">ถนน</option><option value="trail">เทรล</option>
            </select>
          </label>
          <label className="field-label">ลิงก์งาน<input className="field-control" type="url" pattern="https?://.+" maxLength={500} value={form.link} onChange={(e) => set("link", e.target.value)} placeholder="https://" /></label>
          {dated.map((d) => <fieldset key={d.key} className="race-distances">
            <legend className="field-label">ระยะ {d.km} กม.</legend>
            <label className="field-label">ชื่อระยะ<input className="field-control" maxLength={50} value={d.name} onChange={(e) => setRow(d.key, { name: e.target.value })} /></label>
            <div className="race-pair">
              <label className="field-label">วันปล่อยตัว<input className="field-control" type="date" min={form.firstDate || undefined} max={form.lastDate || form.firstDate || undefined} value={d.startDate} onChange={(e) => setRow(d.key, { startDate: e.target.value })} /></label>
              <label className="field-label">เวลา<input className="field-control" type="time" value={d.startTime} onChange={(e) => setRow(d.key, { startTime: e.target.value })} /></label>
            </div>
          </fieldset>)}
          <div className="field-label">ภาพปก
            {draft.firstDate ? <EventCover event={draft} size="card" src={coverUrl} /> : null}
            <label className="file-picker">{coverUrl ? "เปลี่ยนภาพปก" : "เลือกภาพปก"}
              <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" disabled={busy || offline}
                onChange={(e) => { void pickCover(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            {coverUrl ? <button type="button" className="quiet" onClick={() => { setPicked(null); setCoverId(null); }}>ลบภาพปก</button> : null}
          </div>
        </div>
      </details>

      {similar && !event ? <section role="status" aria-label="งานที่คล้ายกัน">
        <h3 className="race-label">มีงานคล้ายกันอยู่แล้ว ใช่งานเดียวกันไหม</h3>
        <ul className="race-rows">{similar.events.map((e) => <li key={e.id} className="race-row">
          <span aria-hidden="true"><EventCover event={e} size="row" /></span>
          <span className="race-row-text">
            <span className="race-row-title">{e.name}</span>
            <span className="race-row-sub">{[dateRange(e.firstDate, e.lastDate), areaName(e), distanceList(e.distances)].filter(Boolean).join(" · ")}</span>
          </span>
          <button type="button" className="quiet" aria-label={`ใช้งาน ${e.name}`} onClick={() => onSaved(e)}>ใช้งานนี้</button>
        </li>)}</ul>
      </section> : null}
      {event ? <p className="race-note">ถ้ามีคนอื่นใช้งานนี้อยู่ การแก้ไขจะเป็นข้อเสนอให้ผู้ดูแลตรวจก่อน</p> : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="dialog-actions">
        <button type="submit" disabled={busy || offline} title={reason} aria-busy={busy}>{similar && !event ? "บันทึกเป็นงานใหม่" : "บันทึก"}</button>
        <button type="button" className="quiet" disabled={busy} onClick={close}>ยกเลิก</button>
      </div>
    </form>}
  </Sheet>;
}

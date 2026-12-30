import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import type { RaceEvent, RaceEventInput, RaceEventReview, RaceHistoryRow, RacePerson, RaceProposalReview } from "../../web/src/lib/races/types";
import provincesUrl from "../../web/src/lib/year-wrap/provinces.json?url";
import {
  AdminApiError,
  addEvent,
  changeEvent,
  decideProposal,
  deleteEvent,
  hideEvent,
  imageUrl,
  listProposals,
  mergeEvent,
  restoreEvent,
  reviewEvent,
  searchEvents,
  thaiError,
  uploadImage,
} from "./api";

type Province = { iso: string; name: string };
type Found = RaceEvent & { hidden: boolean };
type View = { kind: "list" } | { kind: "new" } | { kind: "event"; id: string };
type Fail = (failure: unknown) => void;

let provinceList: Promise<Province[]> | undefined;
/** Only the names and codes are used; the file also holds every boundary, so it is fetched, not bundled. */
function useProvinces(): Province[] {
  const [provinces, setProvinces] = useState<Province[]>([]);
  useEffect(() => {
    provinceList ??= fetch(provincesUrl)
      .then(async (response) => {
        // Our own build asset, written by scripts/build-provinces.ts.
        const file = (await response.json()) as { provinces: Province[] };
        return file.provinces.map(({ iso, name }) => ({ iso, name }));
      })
      .catch((failure: unknown) => {
        provinceList = undefined;
        throw failure;
      });
    provinceList.then(setProvinces, () => setProvinces([]));
  }, []);
  return provinces;
}

const day = (value: string) => new Date(`${value}T00:00:00`).toLocaleDateString("th-TH", { dateStyle: "medium" });
const dates = (first: string, last: string) => (first === last ? day(first) : `${day(first)} – ${day(last)}`);
const who = (person: RacePerson | null) => (person ? (person.displayName ? `${person.displayName} (${person.email})` : person.email) : null);
const kilometres = (meters: number) => `${Number((meters / 1000).toFixed(3))} กม.`;
const placeOf = (event: { province?: string | null; country?: string | null; city?: string | null }, provinces: Province[]) =>
  event.province ? (provinces.find((p) => p.iso === event.province)?.name ?? event.province) : [event.city, event.country].filter(Boolean).join(", ");

const fieldLabel: Record<string, string> = {
  name: "ชื่องาน",
  firstDate: "วันแรก",
  lastDate: "วันสุดท้าย",
  province: "จังหวัด",
  country: "ประเทศ",
  city: "เมือง",
  venue: "สถานที่",
  pin: "พิกัด",
  surface: "พื้นผิว",
  link: "ลิงก์",
  coverId: "ภาพปก",
  distances: "ระยะแข่ง",
};
const actionLabel: Record<RaceHistoryRow["action"], string> = {
  added: "เพิ่มงาน",
  edited: "แก้ไข",
  hidden: "ซ่อน",
  restored: "เลิกซ่อน",
  merged: "รวมงาน",
  reverted: "ย้อนเวอร์ชัน",
};

function Value({ field, value, provinces }: { field: string; value: unknown; provinces: Province[] }): ReactNode {
  if (value === null || value === undefined || value === "") return "—";
  if (field === "coverId") return <img className="cover" src={imageUrl(String(value))} alt="ภาพปก" />;
  if (field === "province") return placeOf({ province: String(value) }, provinces);
  if (field === "surface") return value === "trail" ? "เทรล" : "ถนน";
  if (field === "pin") {
    const pin = value as { lat: number; lon: number };
    return `${pin.lat}, ${pin.lon}`;
  }
  if (field === "distances") {
    return (value as RaceEventInput["distances"]).map((distance, index) => (
      <span key={distance.id ?? index} className="line">
        {[kilometres(distance.meters), distance.name, distance.startDate && day(distance.startDate), distance.startTime].filter(Boolean).join(" · ")}
      </span>
    ));
  }
  return String(value);
}

export function Races({ onExpired }: { onExpired: () => void }) {
  const [view, setView] = useState<View>({ kind: "list" });
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const provinces = useProvinces();
  const fail = useCallback<Fail>(
    (failure) => {
      if (failure instanceof AdminApiError && failure.status === 401) return onExpired();
      setError(thaiError(failure));
    },
    [onExpired],
  );
  const go = useCallback((next: View, message?: string) => {
    setError(undefined);
    setNotice(message);
    setView(next);
  }, []);
  const clear = useCallback(() => {
    setError(undefined);
    setNotice(undefined);
  }, []);

  return (
    <div className="races" data-testid="admin-races">
      {notice && <p role="status" className="card">{notice}</p>}
      {error && <p role="alert" className="error">{error}</p>}
      {view.kind === "list" && (
        <>
          <Proposals provinces={provinces} fail={fail} clear={clear} onOpen={(id) => go({ kind: "event", id })} />
          <EventSearch provinces={provinces} fail={fail} onOpen={(id) => go({ kind: "event", id })} onAdd={() => go({ kind: "new" })} />
        </>
      )}
      {view.kind === "new" && (
        <EventForm
          provinces={provinces}
          fail={fail}
          clear={clear}
          onCancel={() => go({ kind: "list" })}
          onSave={async (input) => {
            if (!window.confirm(`เพิ่มงาน “${input.name}” ?`)) return false;
            const event = await addEvent(input);
            go({ kind: "event", id: event.id }, "เพิ่มงานแล้ว");
            return true;
          }}
        />
      )}
      {view.kind === "event" && <EventDetail key={view.id} id={view.id} provinces={provinces} fail={fail} clear={clear} go={go} />}
    </div>
  );
}

function Proposals({ provinces, fail, clear, onOpen }: { provinces: Province[]; fail: Fail; clear: () => void; onOpen: (id: string) => void }) {
  const [proposals, setProposals] = useState<RaceProposalReview[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => listProposals().then(setProposals, fail), [fail]);
  useEffect(() => { void load(); }, [load]);

  async function decide(proposal: RaceProposalReview, decision: "approve" | "reject") {
    const verb = decision === "approve" ? (proposal.kind === "delete" ? "อนุมัติการลบ" : "อนุมัติการแก้ไข") : "ปฏิเสธข้อเสนอของ";
    if (!window.confirm(`${verb}งาน “${proposal.event.name}” ?`)) return;
    setBusy(true);
    clear();
    try {
      await decideProposal(proposal.id, decision);
    } catch (failure) {
      fail(failure);
    }
    await load();
    setBusy(false);
  }

  return (
    <section>
      <h1>ข้อเสนอรอตัดสิน</h1>
      {proposals === null ? (
        <p className="muted">กำลังโหลด…</p>
      ) : proposals.length === 0 ? (
        <p className="card muted">ไม่มีข้อเสนอที่รอตัดสิน</p>
      ) : (
        <ul className="rows">
          {proposals.map((proposal) => (
            <li key={proposal.id} className="card stack" data-testid="proposal-row">
              <strong>
                {proposal.kind === "delete" ? "ขอลบงาน: " : "ขอแก้ไข: "}
                {proposal.event.name}
              </strong>
              <span className="muted">
                {dates(proposal.event.firstDate, proposal.event.lastDate)} · {placeOf(proposal.event, provinces)}
              </span>
              <span className="muted">
                เสนอโดย {who(proposal.proposer) ?? "บัญชีที่ลบแล้ว"} เมื่อ {new Date(proposal.createdAt).toLocaleString("th-TH")}
              </span>
              {proposal.kind === "edit" && (
                <table className="changes">
                  <thead>
                    <tr><th scope="col">ข้อมูล</th><th scope="col">เดิม</th><th scope="col">ใหม่</th></tr>
                  </thead>
                  <tbody>
                    {Object.entries(proposal.changes).map(([field, change]) => (
                      <tr key={field}>
                        <th scope="row">{fieldLabel[field] ?? field}</th>
                        <td><Value field={field} value={change.from} provinces={provinces} /></td>
                        <td><Value field={field} value={change.to} provinces={provinces} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <div className="actions">
                <button type="button" disabled={busy} onClick={() => decide(proposal, "approve")}>อนุมัติ</button>
                <button type="button" className="danger" disabled={busy} onClick={() => decide(proposal, "reject")}>ปฏิเสธ</button>
                <button type="button" className="secondary" onClick={() => onOpen(proposal.event.id)}>ดูงาน</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function useEventSearch(fail: Fail) {
  const [found, setFound] = useState<Found[] | null>(null);
  const request = useRef(0);
  const search = useCallback(
    (q: string, hiddenOnly: boolean) => {
      const turn = ++request.current;
      return searchEvents(q, hiddenOnly).then(
        (events) => { if (turn === request.current) setFound(events); },
        fail,
      );
    },
    [fail],
  );
  return { found, search };
}

function EventList({ events, provinces, action }: { events: Found[]; provinces: Province[]; action: (event: Found) => ReactNode }) {
  if (events.length === 0) return <p className="card muted">ไม่พบงาน</p>;
  return (
    <ul className="rows">
      {events.map((event) => (
        <li key={event.id} className="card row" data-testid="event-row">
          <div className="who">
            <strong>{event.name}</strong>
            <span className="muted">{dates(event.firstDate, event.lastDate)} · {placeOf(event, provinces)}</span>
            <span className="muted">{event.distances.map((d) => kilometres(d.meters)).join(" · ")}</span>
          </div>
          {event.hidden && <span className="badge suspended">ซ่อนอยู่</span>}
          <div className="decide">{action(event)}</div>
        </li>
      ))}
    </ul>
  );
}

function EventSearch({ provinces, fail, onOpen, onAdd }: { provinces: Province[]; fail: Fail; onOpen: (id: string) => void; onAdd: () => void }) {
  const [q, setQ] = useState("");
  const [hiddenOnly, setHiddenOnly] = useState(false);
  const { found, search } = useEventSearch(fail);
  useEffect(() => { void search("", false); }, [search]);

  return (
    <section>
      <h1>งานวิ่ง</h1>
      <form className="search" onSubmit={(e) => { e.preventDefault(); void search(q, hiddenOnly); }}>
        <label>
          ชื่องาน
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <label className="check">
          <input type="checkbox" checked={hiddenOnly} onChange={(e) => { setHiddenOnly(e.target.checked); void search(q, e.target.checked); }} />
          เฉพาะงานที่ซ่อน
        </label>
        <button type="submit">ค้นหา</button>
        <button type="button" className="secondary" onClick={onAdd}>เพิ่มงาน</button>
      </form>
      {found === null ? (
        <p className="muted">กำลังโหลด…</p>
      ) : (
        <EventList
          events={found}
          provinces={provinces}
          action={(event) => <button type="button" className="secondary" onClick={() => onOpen(event.id)}>เปิด</button>}
        />
      )}
    </section>
  );
}

function EventDetail({ id, provinces, fail, clear, go }: { id: string; provinces: Province[]; fail: Fail; clear: () => void; go: (view: View, message?: string) => void }) {
  const [review, setReview] = useState<RaceEventReview | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => reviewEvent(id).then(setReview, fail), [id, fail]);
  useEffect(() => { void load(); }, [load]);
  const back = <button type="button" className="secondary" onClick={() => go({ kind: "list" })}>กลับไปรายการ</button>;

  if (!review) return <>{back}<p className="muted">กำลังโหลด…</p></>;
  const { event, hidden, adder, history } = review;

  async function act(question: string, action: () => Promise<unknown>) {
    if (!window.confirm(question)) return;
    setBusy(true);
    clear();
    try {
      await action();
    } catch (failure) {
      fail(failure);
    }
    await load();
    setBusy(false);
  }

  async function remove() {
    if (!window.confirm(`ลบงาน “${event.name}” ถาวร? กู้คืนไม่ได้`)) return;
    setBusy(true);
    clear();
    try {
      await deleteEvent(event.id);
      go({ kind: "list" }, "ลบงานแล้ว");
    } catch (failure) {
      fail(failure);
      setBusy(false);
    }
  }

  if (editing) {
    return (
      <EventForm
        event={event}
        provinces={provinces}
        fail={fail}
        clear={clear}
        onCancel={() => { clear(); setEditing(false); void load(); }}
        onSave={async (input, before) => {
          const changes = Object.fromEntries(
            Object.entries(input).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key as keyof RaceEventInput])),
          ) as Partial<RaceEventInput>;
          if (Object.keys(changes).length > 0) {
            if (!window.confirm(`บันทึกการแก้ไขงาน “${event.name}” ?`)) return false;
            await changeEvent(event.id, event.version, changes);
            await load();
          }
          setEditing(false);
          return true;
        }}
      />
    );
  }

  const fields: [string, unknown][] = [
    ["province", event.province],
    ["country", event.country],
    ["city", event.city],
    ["venue", event.venue],
    ["pin", event.pin],
    ["surface", event.surface],
    ["link", event.link],
    ["distances", event.distances],
  ];
  return (
    <>
      {back}
      <article className="card stack">
        <h1>{event.name}</h1>
        {hidden && <span className="badge suspended">ซ่อนอยู่</span>}
        {event.cover && <img className="cover" src={event.cover.url} alt="ภาพปก" />}
        <span>{dates(event.firstDate, event.lastDate)}</span>
        <dl>
          {fields.filter(([, value]) => value !== null).map(([field, value]) => (
            <div key={field}>
              <dt>{fieldLabel[field]}</dt>
              <dd><Value field={field} value={value} provinces={provinces} /></dd>
            </div>
          ))}
        </dl>
        <span className="muted">เพิ่มโดย {who(adder) ?? "ผู้ดูแลระบบหรือบัญชีที่ลบแล้ว"}</span>
        <div className="actions">
          <button type="button" disabled={busy} onClick={() => { clear(); setEditing(true); }}>แก้ไข</button>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => act(hidden ? `เลิกซ่อนงาน “${event.name}” ?` : `ซ่อนงาน “${event.name}” จากปฏิทินและการค้นหา?`, () => hideEvent(event.id, !hidden))}
          >
            {hidden ? "เลิกซ่อน" : "ซ่อน"}
          </button>
          <button type="button" className="danger" disabled={busy} onClick={remove}>ลบ</button>
        </div>
      </article>
      <Merge event={event} provinces={provinces} fail={fail} clear={clear} go={go} />
      <section>
        <h1>ประวัติ</h1>
        <ul className="rows">
          {history.map((row) => (
            <li key={row.id} className="card stack" data-testid="history-row">
              <strong>{actionLabel[row.action]}</strong>
              <span className="muted">
                {row.byAdmin ? "ผู้ดูแลระบบ" : (who(row.actor) ?? "บัญชีที่ลบแล้ว")} เมื่อ {new Date(row.at).toLocaleString("th-TH")}
              </span>
              <details>
                <summary>ข้อมูลในเวอร์ชันนี้</summary>
                <dl>
                  {Object.entries(row.snapshot).filter(([, value]) => value !== null).map(([field, value]) => (
                    <div key={field}>
                      <dt>{fieldLabel[field] ?? field}</dt>
                      <dd><Value field={field} value={value} provinces={provinces} /></dd>
                    </div>
                  ))}
                </dl>
              </details>
              <div className="actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => act(`ย้อนงาน “${event.name}” กลับไปเป็นเวอร์ชันเมื่อ ${new Date(row.at).toLocaleString("th-TH")} ?`, () => restoreEvent(event.id, row.id))}
                >
                  ย้อนกลับไปเวอร์ชันนี้
                </button>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function Merge({ event, provinces, fail, clear, go }: { event: RaceEvent; provinces: Province[]; fail: Fail; clear: () => void; go: (view: View, message?: string) => void }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const { found, search } = useEventSearch(fail);

  async function merge(into: Found) {
    if (!window.confirm(`รวม “${event.name}” เข้ากับ “${into.name}” (${dates(into.firstDate, into.lastDate)}) ? งาน “${event.name}” จะหายไป และย้อนไม่ได้`)) return;
    setBusy(true);
    clear();
    try {
      const merged = await mergeEvent(event.id, into.id);
      go(
        { kind: "event", id: merged.event.id },
        merged.conflicts ? `รวมงานแล้ว มีข้อมูลต่างกัน ${merged.conflicts} รายการ ใช้ค่าของงานที่เหลืออยู่` : "รวมงานแล้ว",
      );
    } catch (failure) {
      fail(failure);
      setBusy(false);
    }
  }

  return (
    <section>
      <h1>รวมงานซ้ำ</h1>
      <form className="search" onSubmit={(e) => { e.preventDefault(); void search(q, false); }}>
        <label>
          ค้นหางานที่จะเก็บไว้
          <input type="search" required value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <button type="submit" className="secondary">ค้นหา</button>
      </form>
      {found && (
        <EventList
          events={found.filter((other) => other.id !== event.id)}
          provinces={provinces}
          action={(into) => <button type="button" className="danger" disabled={busy} onClick={() => merge(into)}>รวมเข้างานนี้</button>}
        />
      )}
    </section>
  );
}

interface DistanceForm { key: number; id?: string; km: string; name: string; startDate: string; startTime: string }
interface Form {
  name: string;
  firstDate: string;
  lastDate: string;
  abroad: boolean;
  province: string;
  country: string;
  city: string;
  venue: string;
  lat: string;
  lon: string;
  surface: "" | "road" | "trail";
  link: string;
  coverId: string | null;
  distances: DistanceForm[];
}

let nextKey = 0;
const emptyDistance = (): DistanceForm => ({ key: ++nextKey, km: "", name: "", startDate: "", startTime: "" });
const toForm = (event?: RaceEvent): Form => ({
  name: event?.name ?? "",
  firstDate: event?.firstDate ?? "",
  lastDate: event?.lastDate ?? "",
  abroad: event ? event.province === null : false,
  province: event?.province ?? "",
  country: event?.country ?? "",
  city: event?.city ?? "",
  venue: event?.venue ?? "",
  lat: event?.pin ? String(event.pin.lat) : "",
  lon: event?.pin ? String(event.pin.lon) : "",
  surface: event?.surface ?? "",
  link: event?.link ?? "",
  coverId: event?.cover?.id ?? null,
  distances: event
    ? event.distances.map((d) => ({ key: ++nextKey, id: d.id, km: String(d.meters / 1000), name: d.name ?? "", startDate: d.startDate ?? "", startTime: d.startTime ?? "" }))
    : [emptyDistance()],
});
const toInput = (form: Form): RaceEventInput => ({
  name: form.name.trim(),
  firstDate: form.firstDate,
  lastDate: form.lastDate || form.firstDate,
  province: form.abroad ? null : form.province,
  country: form.abroad ? form.country.trim() : null,
  city: form.abroad ? form.city.trim() : null,
  venue: form.venue.trim() || null,
  pin: form.lat === "" ? null : { lat: Number(form.lat), lon: Number(form.lon) },
  surface: form.surface || null,
  link: form.link.trim() || null,
  coverId: form.coverId,
  distances: form.distances.map((d) => ({
    ...(d.id ? { id: d.id } : {}),
    meters: Math.round(Number(d.km) * 1000),
    name: d.name.trim() || null,
    startDate: d.startDate || null,
    startTime: d.startTime || null,
  })),
});

function EventForm({ event, provinces, fail, clear, onCancel, onSave }: {
  event?: RaceEvent;
  provinces: Province[];
  fail: Fail;
  clear: () => void;
  onCancel: () => void;
  /** False when the admin backed out of the confirmation: the form stays open. */
  onSave: (input: RaceEventInput, before: RaceEventInput) => Promise<boolean>;
}) {
  const [initial] = useState(() => toForm(event));
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((current) => ({ ...current, [key]: value }));
  const setDistance = (key: number, field: "km" | "name" | "startDate" | "startTime", value: string) =>
    setForm((current) => ({ ...current, distances: current.distances.map((d) => (d.key === key ? { ...d, [field]: value } : d)) }));

  async function submit(submitted: FormEvent) {
    submitted.preventDefault();
    setBusy(true);
    clear();
    try {
      // A saved form is unmounted by its caller.
      if (!(await onSave(toInput(form), toInput(initial)))) setBusy(false);
    } catch (failure) {
      fail(failure);
      setBusy(false);
    }
  }

  async function upload(file: File) {
    setBusy(true);
    clear();
    try {
      set("coverId", (await uploadImage(file)).id);
    } catch (failure) {
      fail(failure);
    }
    setBusy(false);
  }

  return (
    <form className="card stack" onSubmit={submit}>
      <h1>{event ? "แก้ไขงาน" : "เพิ่มงาน"}</h1>
      <label>
        ชื่องาน
        <input required maxLength={100} value={form.name} onChange={(e) => set("name", e.target.value)} />
      </label>
      <label>
        วันแรก
        <input type="date" required value={form.firstDate} onChange={(e) => set("firstDate", e.target.value)} />
      </label>
      <label>
        วันสุดท้าย (ว่างได้ถ้าจัดวันเดียว)
        <input type="date" min={form.firstDate} value={form.lastDate} onChange={(e) => set("lastDate", e.target.value)} />
      </label>
      <label className="check">
        <input type="checkbox" checked={form.abroad} onChange={(e) => set("abroad", e.target.checked)} />
        จัดต่างประเทศ
      </label>
      {form.abroad ? (
        <>
          <label>
            ประเทศ
            <input required value={form.country} onChange={(e) => set("country", e.target.value)} />
          </label>
          <label>
            เมือง
            <input required value={form.city} onChange={(e) => set("city", e.target.value)} />
          </label>
        </>
      ) : (
        <label>
          จังหวัด
          <select required value={provinces.length ? form.province : ""} onChange={(e) => set("province", e.target.value)}>
            <option value="">เลือกจังหวัด</option>
            {provinces.map((p) => <option key={p.iso} value={p.iso}>{p.name}</option>)}
          </select>
        </label>
      )}
      <label>
        สถานที่
        <input value={form.venue} onChange={(e) => set("venue", e.target.value)} />
      </label>
      <div className="pair">
        <label>
          ละติจูดจุดปล่อยตัว
          <input type="number" step="any" min={-90} max={90} required={form.lon !== ""} value={form.lat} onChange={(e) => set("lat", e.target.value)} />
        </label>
        <label>
          ลองจิจูด
          <input type="number" step="any" min={-180} max={180} required={form.lat !== ""} value={form.lon} onChange={(e) => set("lon", e.target.value)} />
        </label>
      </div>
      <label>
        พื้นผิว
        <select value={form.surface} onChange={(e) => set("surface", e.target.value as Form["surface"])}>
          <option value="">ไม่ระบุ</option>
          <option value="road">ถนน</option>
          <option value="trail">เทรล</option>
        </select>
      </label>
      <label>
        ลิงก์งาน
        <input type="url" maxLength={500} value={form.link} onChange={(e) => set("link", e.target.value)} />
      </label>
      {form.coverId && <img className="cover" src={imageUrl(form.coverId)} alt="ภาพปก" />}
      <label>
        ภาพปก
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void upload(file);
          }}
        />
      </label>
      {form.coverId && (
        <button type="button" className="secondary" onClick={() => { if (window.confirm("เอาภาพปกออก?")) set("coverId", null); }}>
          เอาภาพปกออก
        </button>
      )}
      {form.distances.map((distance, index) => (
        <fieldset key={distance.key}>
          <legend>ระยะที่ {index + 1}</legend>
          <div className="pair">
            <label>
              กม.
              <input type="number" step="any" min={0.5} max={500} required value={distance.km} onChange={(e) => setDistance(distance.key, "km", e.target.value)} />
            </label>
            <label>
              ชื่อระยะ
              <input maxLength={50} value={distance.name} onChange={(e) => setDistance(distance.key, "name", e.target.value)} />
            </label>
            <label>
              วันปล่อยตัว
              <input type="date" min={form.firstDate} max={form.lastDate || form.firstDate} value={distance.startDate} onChange={(e) => setDistance(distance.key, "startDate", e.target.value)} />
            </label>
            <label>
              เวลาปล่อยตัว
              <input type="time" value={distance.startTime} onChange={(e) => setDistance(distance.key, "startTime", e.target.value)} />
            </label>
          </div>
          {form.distances.length > 1 && (
            <button type="button" className="danger" onClick={() => { if (window.confirm(`เอาระยะที่ ${index + 1} ออก?`)) set("distances", form.distances.filter((d) => d.key !== distance.key)); }}>
              เอาระยะนี้ออก
            </button>
          )}
        </fieldset>
      ))}
      {form.distances.length < 10 && (
        <button type="button" className="secondary" onClick={() => set("distances", [...form.distances, emptyDistance()])}>เพิ่มระยะ</button>
      )}
      <div className="actions">
        <button type="button" className="secondary" onClick={onCancel}>ยกเลิก</button>
        <button type="submit" aria-busy={busy} disabled={busy}>บันทึก</button>
      </div>
    </form>
  );
}

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ApiError } from "../../lib/api";
import { formatApiError } from "../../lib/copy";
import { formatKm } from "../../lib/formatters";
import { setRaceName } from "../../lib/runs-api";
import type { RaceName } from "../../lib/races/types";
import { thaiDate } from "../../lib/year-wrap/cards/copy";
import { cleanRaceName } from "../../lib/year-wrap/options";
import type { Race } from "../../lib/year-wrap/races";

/** What the runner typed for a Race while it differs from, or is on its way to, their account. */
interface Draft { text: string; saving: boolean; error: string | null }

export interface RaceNameDrafts {
  drafts: ReadonlyMap<string, Draft>;
  edit: (id: string, text: string) => void;
  /** Saves the typed name when it says something new. `saved` is the Race's effective name. */
  commit: (id: string, saved: RaceName | null) => void;
}

/** The runner's own typed name, which is all the field holds: an event's name is not theirs to edit. */
const ownName = (raceName: RaceName | null) => raceName?.source === "own" ? raceName.name : "";

/** Lives above the settings sheet, so closing it loses neither a save in flight nor a failed one. */
export function useRaceNames(onSaved: (id: string, raceName: RaceName | null) => void): RaceNameDrafts {
  const [drafts, setDrafts] = useState<ReadonlyMap<string, Draft>>(new Map());
  const latest = useRef(drafts);
  /** The value each Race with a request running should end up with. */
  const wanted = useRef(new Map<string, string | null>());

  const put = (id: string, draft: Draft | null) => {
    const next = new Map(latest.current);
    if (draft) next.set(id, draft); else next.delete(id);
    latest.current = next;
    setDrafts(next);
  };

  // One request at a time per Race: two could reach the server out of order and leave the older name there.
  async function save(id: string, name: string | null) {
    const running = wanted.current.has(id);
    wanted.current.set(id, name);
    put(id, { text: latest.current.get(id)?.text ?? name ?? "", saving: true, error: null });
    if (running) return;
    for (;;) {
      const sent = wanted.current.get(id) ?? null;
      let error: string | null = null;
      try {
        onSaved(id, await setRaceName(id, sent));
      } catch (cause) {
        error = formatApiError(cause instanceof ApiError ? cause : null);
      }
      if (wanted.current.get(id) !== sent) continue;
      wanted.current.delete(id);
      const text = latest.current.get(id)?.text ?? "";
      // Typing that went on after the save started stays in the field.
      put(id, error !== null || cleanRaceName(text).trim() !== (sent ?? "") ? { text, saving: false, error } : null);
      return;
    }
  }

  return {
    drafts,
    edit: (id, text) => put(id, { saving: false, error: null, ...latest.current.get(id), text }),
    commit: (id, saved) => {
      const draft = latest.current.get(id);
      if (!draft) return;
      const name = cleanRaceName(draft.text).trim();
      const pending = wanted.current.has(id);
      if (name === (pending ? wanted.current.get(id) ?? "" : ownName(saved))) {
        if (!pending) put(id, null);
        return;
      }
      void save(id, name || null);
    },
  };
}

export function RaceNames({ races, names, event }: { races: readonly Race[]; names: RaceNameDrafts; event: (race: Race) => ReactNode }) {
  const id = useId();
  return <section className="share-section" aria-labelledby={id}>
    <h3 id={id}>ชื่อสนาม</h3>
    {races.map((race) => <RaceNameInput key={race.id} run={race.id} raceName={race.raceName} names={names} placeholder="ชื่อที่ใช้เฉพาะคุณ"
      label={[thaiDate(race.localDate), race.province.name, race.distanceMeters === null ? null : `${formatKm(race.distanceMeters)} km`].filter(Boolean).join(" · ")}>
      {event(race)}
    </RaceNameInput>)}
  </section>;
}

export function RaceNameInput({ run, label, placeholder, raceName, names, disabled, children }: {
  run: string; label: string; placeholder: string; raceName: RaceName | null; names: RaceNameDrafts; disabled?: boolean; children?: ReactNode;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const draft = names.drafts.get(run);
  const commit = () => names.commit(run, raceName);
  // Closing the sheet removes the field without a blur.
  const leave = useRef(commit);
  leave.current = commit;
  useEffect(() => () => leave.current(), []);

  return <div className="race-name">
    <div className="race-name-head">
      <label htmlFor={id}>{label}</label>
      <span className="race-name-status" role="status">{draft?.saving ? "กำลังบันทึก…" : ""}</span>
    </div>
    {children}
    <input ref={input} id={id} className="wrap-text" type="text" enterKeyHint="done" autoComplete="off" placeholder={placeholder} disabled={disabled}
      value={draft ? draft.text : ownName(raceName)}
      // Text still being composed is left uncut, or the composition would break; it is cleaned once composed.
      onChange={(event) => names.edit(run, (event.nativeEvent as InputEvent).isComposing ? event.currentTarget.value : cleanRaceName(event.currentTarget.value))}
      onCompositionEnd={(event) => names.edit(run, cleanRaceName(event.currentTarget.value))}
      onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) commit(); }}
      // Moving on to the retry button must not send first and take the button away.
      onBlur={(event) => { if (!retry.current || event.relatedTarget !== retry.current) commit(); }} />
    {draft?.error ? <div className="race-name-error">
      <p role="alert">{draft.error}</p>
      <button ref={retry} type="button" className="quiet" onClick={() => { input.current?.focus(); commit(); }}>ลองอีกครั้ง</button>
    </div> : null}
  </div>;
}

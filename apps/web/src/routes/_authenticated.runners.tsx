import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import "../forms.css";
import "../runners.css";
import { LargeTitle } from "../components/large-title";
import { NavBar } from "../components/nav-bar";
import { RunnerRow } from "../components/races/runner-row";
import { ApiError } from "../lib/api";
import { formatApiError } from "../lib/copy";
import { listCabinets } from "../lib/races/api";
import type { CabinetRow } from "../lib/races/types";

const DEBOUNCE_MS = 250;

export const Route = createFileRoute("/_authenticated/runners")({
  validateSearch: (search: Record<string, unknown>): { q?: string } => ({
    q: typeof search.q === "string" && search.q ? search.q : undefined,
  }),
  staticData: { parent: { to: "/cabinet", title: "ตู้เหรียญ", label: "กลับไปตู้เหรียญ" } },
  component: RunnersPage,
});

interface Results { term: string; rows: CabinetRow[]; cursor: string | null }

function RunnersPage() {
  const q = Route.useSearch().q ?? "";
  const navigate = Route.useNavigate();
  const [text, setText] = useState(q);
  const input = useRef<HTMLInputElement>(null);
  // The last query this page put in the URL, so its own navigation never overwrites newer typing.
  const sent = useRef(q);
  useEffect(() => {
    if (q === sent.current) return;
    sent.current = q;
    setText(q);
  }, [q]);
  useEffect(() => {
    if (text === sent.current) return;
    const timer = setTimeout(() => {
      sent.current = text;
      void navigate({ search: { q: text || undefined }, replace: true, resetScroll: false });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, navigate]);

  const length = Array.from(q.trim()).length;
  const term = length >= 2 ? q.trim() : "";

  const [results, setResults] = useState<Results | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const load = useCallback(async (wanted: string, after: Results | null) => {
    const turn = ++latest.current;
    setBusy(true);
    setError(null);
    try {
      const page = await listCabinets(wanted, after?.cursor);
      // A newer request has replaced this one: drop the stale answer.
      if (turn !== latest.current) return;
      setResults({ term: wanted, rows: after ? [...after.rows, ...page.cabinets] : page.cabinets, cursor: page.nextCursor });
    } catch (cause) {
      if (turn !== latest.current) return;
      setError(cause instanceof ApiError ? formatApiError(cause) : "โหลดรายชื่อนักวิ่งไม่สำเร็จ ลองใหม่อีกครั้ง");
    }
    setBusy(false);
  }, []);
  useEffect(() => { void load(term, null); }, [term, load]);

  const current = results?.term === term ? results : null;
  const moreFrom = current?.cursor ? current : null;
  const more = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = more.current;
    // After a failure only the button loads again, so a broken request is not repeated on every scroll.
    if (!button || !moreFrom || busy || error) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      void load(term, moreFrom);
    }, { rootMargin: "400px" });
    observer.observe(button);
    return () => observer.disconnect();
  }, [moreFrom, busy, error, term, load]);

  return <div className="page-stack runners-page" data-testid="runners">
    <NavBar title="นักวิ่ง" />
    <LargeTitle title="นักวิ่ง" trailing={null} />
    <div className="runner-search">
      <label className="field-label" htmlFor="runner-search">ค้นหานักวิ่ง</label>
      <input ref={input} id="runner-search" className="field-control" type="search" placeholder="ชื่อนักวิ่ง" autoComplete="off" enterKeyHint="search"
        value={text} onChange={(event) => setText(event.target.value)} />
      {text ? <button type="button" className="quiet runner-clear" aria-label="ล้างคำค้น" onClick={() => { setText(""); input.current?.focus(); }}>×</button> : null}
    </div>
    {length === 1 ? <p className="runner-sub">พิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นหา</p> : null}
    {error ? <div role="alert">
      <p className="error">{error}</p>
      {current ? null : <button type="button" className="secondary" onClick={() => { void load(term, null); }}>ลองใหม่</button>}
    </div> : null}
    {results === null ? (busy ? <p className="runner-sub" role="status">กำลังโหลด…</p> : null)
      : results.rows.length === 0 ? <p className="runner-sub" role="status">{results.term ? "ไม่พบนักวิ่งชื่อนี้" : "ยังไม่มีตู้เหรียญให้ดู"}</p>
        : <ul className="runner-list" aria-busy={busy}>
          {results.rows.map((runner) => <RunnerRow key={runner.id} runner={runner} />)}
        </ul>}
    {moreFrom ? <button ref={more} type="button" className="secondary runner-more" disabled={busy} onClick={() => { void load(term, moreFrom); }}>
      {busy ? "กำลังโหลด…" : "โหลดเพิ่ม"}
    </button> : null}
  </div>;
}

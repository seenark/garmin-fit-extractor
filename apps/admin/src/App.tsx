import { useCallback, useEffect, useState, type FormEvent } from "react";

import {
  AdminApiError,
  STATUSES,
  adminLogin,
  adminLogout,
  adminMe,
  auditLabel,
  decideUser,
  deleteUser,
  lifecycle,
  listAudit,
  listUsers,
  setRaceEditor,
  statusLabel,
  thaiError,
  type AdminUser,
  type AuditEntry,
  type UserStatus,
} from "./api";
import { Races } from "./races";

type Session = { state: "loading" } | { state: "out"; notice?: string } | { state: "in"; username: string };

export function App() {
  const [session, setSession] = useState<Session>({ state: "loading" });

  useEffect(() => {
    adminMe().then(
      ({ username }) => setSession({ state: "in", username }),
      (error) =>
        setSession({
          state: "out",
          notice: error instanceof AdminApiError && error.status === 503 ? thaiError(error) : undefined,
        }),
    );
  }, []);

  return (
    <main className="shell">
      <header className="top">
        <span className="brand">
          <span className="brand-mark" aria-hidden="true" />
          Runner’s Garage <b>Admin</b>
        </span>
        <span className="top-actions">
          <ThemeToggle />
          {session.state === "in" && (
            <button
              type="button"
              className="secondary"
              onClick={() => adminLogout().finally(() => setSession({ state: "out" }))}
            >
              ออกจากระบบ
            </button>
          )}
        </span>
      </header>
      {session.state === "loading" && <p className="muted">กำลังโหลด…</p>}
      {session.state === "out" && (
        <LoginForm notice={session.notice} onSignedIn={(username) => setSession({ state: "in", username })} />
      )}
      {session.state === "in" && (
        <Users username={session.username} onExpired={() => setSession({ state: "out" })} />
      )}
    </main>
  );
}

function ThemeToggle() {
  const [theme, setCurrent] = useState(() => document.documentElement.dataset.theme ?? "light");
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      className="secondary"
      data-testid="theme-toggle"
      aria-label={`สลับเป็นธีม${next === "dark" ? "มืด" : "สว่าง"}`}
      onClick={() => {
        document.documentElement.dataset.theme = next;
        try {
          localStorage.setItem("rg-theme", next);
        } catch {
          // Storage blocked: the choice still applies for this page view.
        }
        setCurrent(next);
      }}
    >
      {theme === "dark" ? "มืด" : "สว่าง"}
    </button>
  );
}

function LoginForm({ notice, onSignedIn }: { notice?: string; onSignedIn: (username: string) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | undefined>(notice);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await adminLogin(username, password);
      onSignedIn(username);
    } catch (failure) {
      setError(thaiError(failure));
      setPassword("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card login" onSubmit={submit}>
      <h1>เข้าสู่ระบบผู้ดูแล</h1>
      <label>
        ชื่อผู้ใช้
        <input autoComplete="username" required value={username} onChange={(e) => setUsername(e.target.value)} />
      </label>
      <label>
        รหัสผ่าน
        <input
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {error && <p role="alert" className="error">{error}</p>}
      <button type="submit" aria-busy={busy} disabled={busy}>เข้าสู่ระบบ</button>
    </form>
  );
}

// "Pending" tab is the approval queue; "all" lists everyone with an optional status filter.
type Tab = "pending" | "all" | "audit" | "races";

function Users({ username, onExpired }: { username: string; onExpired: () => void }) {
  const [tab, setTab] = useState<Tab>("pending");
  const [filter, setFilter] = useState<UserStatus | "">("");
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [error, setError] = useState<string>();
  const [acting, setActing] = useState<string>();
  const [deleting, setDeleting] = useState<AdminUser>();

  const status: UserStatus | undefined = tab === "pending" ? "Pending" : tab === "all" ? filter || undefined : undefined;
  const fail = useCallback(
    (failure: unknown) => {
      if (failure instanceof AdminApiError && failure.status === 401) return onExpired();
      setError(thaiError(failure));
    },
    [onExpired],
  );
  const load = useCallback(
    () => listUsers(status).then((rows) => { setUsers(rows); setError(undefined); }, fail),
    [status, fail],
  );
  useEffect(() => {
    if (tab === "audit" || tab === "races") return;
    setUsers(null);
    void load();
  }, [load, tab]);

  async function decide(user: AdminUser, decision: "approve" | "reject" | "suspend" | "reactivate") {
    setActing(user.id);
    try {
      await (decision === "suspend" || decision === "reactivate"
        ? lifecycle(user.id, decision)
        : decideUser(user.id, decision));
    } catch (failure) {
      fail(failure);
    }
    await load();
    setActing(undefined);
  }

  async function toggleRaceEditor(user: AdminUser) {
    const name = user.displayName ?? user.email;
    if (!window.confirm(user.raceEditor ? `ถอน ${name} จากผู้ดูแลงานวิ่ง?` : `ให้ ${name} เป็นผู้ดูแลงานวิ่ง?`)) return;
    setActing(user.id);
    try {
      await setRaceEditor(user.id, !user.raceEditor);
      await load();
    } catch (failure) {
      fail(failure);
    }
    setActing(undefined);
  }

  return (
    <section>
      <p className="muted">เข้าสู่ระบบเป็น {username}</p>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "pending"} className={tab === "pending" ? "" : "secondary"} onClick={() => setTab("pending")}>
          รออนุมัติ
        </button>
        <button role="tab" aria-selected={tab === "all"} className={tab === "all" ? "" : "secondary"} onClick={() => setTab("all")}>
          ผู้ใช้ทั้งหมด
        </button>
        <button role="tab" aria-selected={tab === "audit"} className={tab === "audit" ? "" : "secondary"} onClick={() => setTab("audit")}>
          บันทึกการเปลี่ยนแปลง
        </button>
        <button role="tab" aria-selected={tab === "races"} className={tab === "races" ? "" : "secondary"} onClick={() => setTab("races")}>
          งานวิ่ง
        </button>
        {tab === "all" && (
          <label className="filter">
            สถานะ
            <select value={filter} onChange={(e) => setFilter(e.target.value as UserStatus | "")}>
              <option value="">ทั้งหมด</option>
              {STATUSES.map((value) => (
                <option key={value} value={value}>{statusLabel[value]}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {error && <p role="alert" className="error">{error}</p>}
      {tab === "races" ? (
        <Races onExpired={onExpired} />
      ) : tab === "audit" ? (
        <AuditLog fail={fail} />
      ) : users === null ? (
        <p className="muted">กำลังโหลด…</p>
      ) : users.length === 0 ? (
        <p className="card muted">{tab === "pending" ? "ไม่มีผู้ใช้ที่รออนุมัติ" : "ไม่พบผู้ใช้"}</p>
      ) : (
        <ul className="rows">
          {users.map((user) => (
            <li key={user.id} className="card row" data-testid="user-row">
              <div className="who">
                <strong>{user.displayName ?? "(ไม่มีชื่อ)"}</strong>
                <span className="mono">{user.email}</span>
                <span className="muted">สมัครเมื่อ {new Date(user.createdAt).toLocaleString("th-TH")}</span>
              </div>
              <span className={`badge ${user.status.toLowerCase()}`}>{statusLabel[user.status]}</span>
              {user.status === "Pending" && (
                <div className="decide">
                  <button type="button" disabled={acting === user.id} onClick={() => decide(user, "approve")}>
                    อนุมัติ
                  </button>
                  <button type="button" className="danger" disabled={acting === user.id} onClick={() => decide(user, "reject")}>
                    ปฏิเสธ
                  </button>
                </div>
              )}
              {user.status === "Approved" && (
                <label className="check editor-switch">
                  <input type="checkbox" role="switch" checked={user.raceEditor} disabled={acting === user.id} onChange={() => toggleRaceEditor(user)} />
                  ผู้ดูแลงานวิ่ง
                </label>
              )}
              <div className="decide">
                {user.status === "Approved" && (
                  <button type="button" className="secondary" disabled={acting === user.id} onClick={() => decide(user, "suspend")}>
                    ระงับ
                  </button>
                )}
                {user.status === "Suspended" && (
                  <button type="button" disabled={acting === user.id} onClick={() => decide(user, "reactivate")}>
                    เปิดใช้ใหม่
                  </button>
                )}
                <button type="button" className="danger" disabled={acting === user.id} onClick={() => setDeleting(user)}>
                  ลบ account
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {deleting && (
        <DeleteDialog
          user={deleting}
          onClose={() => setDeleting(undefined)}
          onDeleted={() => { setDeleting(undefined); void load(); }}
          fail={fail}
        />
      )}
    </section>
  );
}

function DeleteDialog({ user, onClose, onDeleted, fail }: { user: AdminUser; onClose: () => void; onDeleted: () => void; fail: (failure: unknown) => void }) {
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await deleteUser(user.id, typed);
      onDeleted();
    } catch (failure) {
      if (failure instanceof AdminApiError && failure.status === 401) return fail(failure);
      setError(thaiError(failure));
      setBusy(false);
    }
  }

  return (
    <div className="scrim">
      <form className="card dialog" role="dialog" aria-modal="true" aria-labelledby="delete-title" onSubmit={submit}>
        <h1 id="delete-title">ลบ account</h1>
        <p>
          ลบ <span className="mono">{user.email}</span> พร้อมกิจกรรมวิ่ง ไฟล์ FIT ตารางซ้อม คีย์ Garmin เซสชัน และ token ทั้งหมด กู้คืนไม่ได้
        </p>
        <label>
          พิมพ์อีเมลเพื่อยืนยัน
          <input autoComplete="off" required value={typed} onChange={(e) => setTyped(e.target.value)} />
        </label>
        {error && <p role="alert" className="error">{error}</p>}
        <div className="decide">
          <button type="button" className="secondary" onClick={onClose}>ยกเลิก</button>
          <button type="submit" className="danger" aria-busy={busy} disabled={busy || typed.trim().toLowerCase() !== user.email.toLowerCase()}>
            ลบถาวร
          </button>
        </div>
      </form>
    </div>
  );
}

function AuditLog({ fail }: { fail: (failure: unknown) => void }) {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [next, setNext] = useState<string | null>();

  const load = useCallback(
    (before?: string) =>
      listAudit(before).then((page) => {
        setEntries((current) => (before ? [...(current ?? []), ...page.entries] : page.entries));
        setNext(page.nextBefore);
      }, fail),
    [fail],
  );
  useEffect(() => { void load(); }, [load]);

  if (entries === null) return <p className="muted">กำลังโหลด…</p>;
  if (entries.length === 0) return <p className="card muted">ยังไม่มีบันทึก</p>;
  return (
    <>
      <ul className="rows">
        {entries.map((entry) => (
          <li key={entry.id} className="card row" data-testid="audit-row">
            <div className="who">
              <span className="mono">{entry.userEmail}</span>
              <span>
                {auditLabel[entry.fromStatus] ?? entry.fromStatus} → <strong>{auditLabel[entry.toStatus] ?? entry.toStatus}</strong>
              </span>
              <span className="muted">
                โดย {entry.adminUsername} เมื่อ {new Date(entry.createdAt).toLocaleString("th-TH")}
              </span>
            </div>
          </li>
        ))}
      </ul>
      {next && (
        <button type="button" className="secondary" onClick={() => load(next)}>
          โหลดเพิ่ม
        </button>
      )}
    </>
  );
}

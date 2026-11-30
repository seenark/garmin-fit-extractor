import { useCallback, useEffect, useState, type FormEvent } from "react";

import {
  AdminApiError,
  STATUSES,
  adminLogin,
  adminLogout,
  adminMe,
  decideUser,
  listUsers,
  statusLabel,
  thaiError,
  type AdminUser,
  type UserStatus,
} from "./api";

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
  const [theme, setCurrent] = useState(() => document.documentElement.dataset.theme ?? "latte");
  const next = theme === "mocha" ? "latte" : "mocha";
  return (
    <button
      type="button"
      className="secondary"
      data-testid="theme-toggle"
      aria-label={`สลับเป็นธีม ${next === "mocha" ? "Mocha (มืด)" : "Latte (สว่าง)"}`}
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
      {theme === "mocha" ? "Mocha" : "Latte"}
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
type Tab = "pending" | "all";

function Users({ username, onExpired }: { username: string; onExpired: () => void }) {
  const [tab, setTab] = useState<Tab>("pending");
  const [filter, setFilter] = useState<UserStatus | "">("");
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [error, setError] = useState<string>();
  const [acting, setActing] = useState<string>();

  const status: UserStatus | undefined = tab === "pending" ? "Pending" : filter || undefined;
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
  useEffect(() => { setUsers(null); void load(); }, [load]);

  async function decide(user: AdminUser, decision: "approve" | "reject") {
    setActing(user.id);
    try {
      await decideUser(user.id, decision);
    } catch (failure) {
      fail(failure);
    }
    await load();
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
      {users === null ? (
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
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

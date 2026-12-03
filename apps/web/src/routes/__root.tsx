import {
  Link,
  Outlet,
  createRootRoute,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { ApiError, getCurrentUser, logout, startGoogleLogin } from "../lib/api";
import { GarminKeyBanner } from "../components/garmin-connection";
import { GarminSheet } from "../components/garmin-sheet";
import { HeroScene } from "../components/HeroScene";
import { formatApiError } from "../lib/copy";
import { OfflineBanner, clearApiCache } from "../lib/offline";
import { getGarminConnection } from "../lib/garmin-api";
import { settleSession, speculate } from "../lib/prefetch";
import { setTheme, useTheme, type Theme } from "../lib/theme";

type RootSearch = { authError?: "AUTH_FAILED" };

export const Route = createRootRoute({
  validateSearch: (search: Record<string, unknown>): RootSearch => ({
    authError:
      search.authError === "AUTH_FAILED" ? "AUTH_FAILED" : undefined,
  }),
  loader: async ({ cause }) => {
    // The banner in the shell needs the Garmin key status on every page; start it beside /auth/me, not after it.
    if (cause !== "stay") speculate(getGarminConnection);
    try {
      const me = await getCurrentUser();
      settleSession(me.user);
      return me;
    } catch (error) {
      if (error instanceof ApiError && error.code === "AUTH_REQUIRED") {
        settleSession(null);
        return { user: null };
      }
      throw error;
    }
  },
  component: RootLayout,
  errorComponent: ({ error }) => (
    <SiteShell user={null}>
      {error instanceof ApiError && error.code === "AUTH_REQUIRED" ? (
        <SignInScreen />
      ) : (
        <section className="card error-screen" role="alert">
          <h1>เกิดข้อผิดพลาด</h1>
          <p>
            {error instanceof ApiError
              ? formatApiError(error)
              : "โหลดหน้านี้ไม่สำเร็จ ลองใหม่อีกครั้ง"}
          </p>
          <Link className="button secondary" to="/">กลับหน้าหลัก</Link>
        </section>
      )}
    </SiteShell>
  ),
});

interface SignInScreenProps {
  authError?: boolean;
  eyebrow?: string;
  title?: string;
  description?: string;
}

export function SignInScreen({
  authError = false,
  eyebrow = "RUNS / ข้อมูลการวิ่ง",
  title = "เปิดข้อมูลวิ่งของคุณ",
  description = "เข้าสู่ระบบเพื่อเพิ่มข้อมูลวิ่งและกลับไปดูข้อมูลที่บันทึกไว้",
}: SignInScreenProps) {
  return (
    <div className="auth-shell">
      <div className="auth-gate">
        <div className="auth-context">
          <p className="auth-eyebrow">{eyebrow}</p>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
        <section className="card auth-card" aria-labelledby="auth-card-title">
          <div className="auth-card-brand">
            <img className="brand-mark" src="/favicon.svg" alt="" width="32" height="32" />
            <div>
              <p className="auth-brand-byline">by น้ำเน่ารันคลับ</p>
              <span className="auth-card-product">Runner’s Garage</span>
            </div>
          </div>
          <h2 id="auth-card-title">เข้าสู่ระบบเพื่อไปต่อ</h2>
          <p className="auth-card-description">ใช้ Google เพื่อเข้าถึงข้อมูล Runs ของคุณ</p>
          {authError ? (
            <p className="error" role="alert">
              <span>เข้าสู่ระบบด้วย Google ไม่สำเร็จ ลองใหม่อีกครั้ง</span>
            </p>
          ) : null}
          <div className="auth-actions">
            <button type="button" onClick={startGoogleLogin}>
              เข้าสู่ระบบด้วย Google
            </button>
            <Link className="button quiet" to="/">
              กลับหน้าหลัก
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}

function ThemeToggle() {
  const theme = useTheme();
  const next: Theme = theme === "mocha" ? "latte" : "mocha";
  return (
    <button
      className="quiet theme-toggle"
      type="button"
      data-testid="theme-toggle"
      aria-label={`สลับเป็นธีม ${next === "mocha" ? "Mocha (มืด)" : "Latte (สว่าง)"}`}
      onClick={() => {
        setTheme(next);
      }}
    >
      {theme === "mocha" ? "Mocha" : "Latte"}
    </button>
  );
}

type ShellUser = { displayName: string | null; email: string } | null;

const icon = (d: string) => (
  <svg className="nav-icon" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const ICON_HOME = icon("M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10");
const ICON_RUNS = icon("M4 19h16M6 15l4-4 3 3 5-6");
const ICON_PLAN = icon("M4 6h16v14H4zM4 10h16M8 3v4M16 3v4");
const ICON_LT = icon("M3 12h4l3-8 4 16 3-8h4");
const ICON_SETTINGS = icon("M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4");

function NavLabel({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <>
      {icon}
      <span>{label}</span>
    </>
  );
}

// Raw router pending, debounced: invisible under SHOW_AFTER_MS, then held for at least MIN_SHOWN_MS so it never flashes.
const SHOW_AFTER_MS = 150;
const MIN_SHOWN_MS = 300;
function useNavigationPending(): boolean {
  const pending = useRouterState({ select: s => s.status === "pending" || s.isLoading });
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (pending === shown) return;
    if (pending) {
      const timer = setTimeout(() => setShown(true), SHOW_AFTER_MS);
      return () => clearTimeout(timer);
    }
    const timer = setTimeout(() => setShown(false), MIN_SHOWN_MS - SHOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [pending, shown]);
  return shown;
}

// Hero scene (home only), header and page frame. Shared by the app and its error screens so both always carry the theme toggle.
function SiteShell({ user, children }: { user: ShellUser; children: ReactNode }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const pathname = useRouterState({ select: s => s.location.pathname });
  const isHome = pathname === "/";
  const navigating = useNavigationPending();
  // Runs also owns its detail pages. One flag per item, so every route has exactly one aria-current.
  const current = (active: boolean) => (active ? ({ "aria-current": "page" } as const) : {});
  const under = (prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);

  return (
    <>
    <div className="nav-progress" data-testid="nav-progress" role="progressbar" aria-label="กำลังโหลดหน้า" hidden={!navigating} />
    {isHome ? <HeroScene /> : null}
    <div className={isHome ? "shell has-scene" : "shell"}>
      <header className="site-header">
        <Link className="brand" to="/" aria-label="Runner’s Garage กลับหน้าหลัก">
          <img className="brand-mark" src="/favicon.svg" alt="" width="32" height="32" />
          <span className="brand-lockup">
            <span className="brand-text">Runner’s Garage</span>
            <span className="brand-byline">by น้ำเน่ารันคลับ</span>
          </span>
        </Link>
        {/* Top nav on desktop, fixed bottom tab bar on narrow screens. Add future items here. */}
        <nav aria-label="เมนูหลัก">
          <Link to="/" {...current(isHome)}>
            <NavLabel icon={ICON_HOME} label="Home" />
          </Link>
          <Link to="/history" search={{ offset: 0, order: "desc" }} {...current(under("/history") || under("/extractions"))}>
            <NavLabel icon={ICON_RUNS} label="Runs" />
          </Link>
          <Link to="/calendar" search={{}} {...current(under("/calendar"))}>
            <NavLabel icon={ICON_PLAN} label="แผนซ้อม" />
          </Link>
          <Link to="/lt" {...current(under("/lt"))}>
            <NavLabel icon={ICON_LT} label="LT" />
          </Link>
          <Link to="/settings" {...current(under("/settings"))}>
            <NavLabel icon={ICON_SETTINGS} label="ตั้งค่า" />
          </Link>
        </nav>
        <div className="account-area">
          <ThemeToggle />
          {user ? (
            <>
              <span className="account-name">{user.displayName ?? user.email}</span>
              <button
                className="quiet"
                type="button"
                disabled={busy}
                aria-busy={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await logout();
                    await clearApiCache();
                    await router.invalidate();
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                ออกจากระบบ
              </button>
            </>
          ) : (
            <button
              className="button secondary"
              type="button"
              onClick={startGoogleLogin}
            >
              เข้าสู่ระบบ
            </button>
          )}
        </div>
      </header>
      <main className="page" aria-busy={navigating}>
        <OfflineBanner />
        {user ? <><GarminKeyBanner /><GarminSheet /></> : null}
        {children}
      </main>
    </div>
    </>
  );
}

function RootLayout() {
  const { user } = Route.useLoaderData();
  return (
    <SiteShell user={user}>
      <Outlet />
    </SiteShell>
  );
}

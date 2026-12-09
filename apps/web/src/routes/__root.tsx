import {
  Link,
  Outlet,
  useRouter,
  createRootRoute,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { ApiError, getCurrentUser } from "../lib/api";
import "../paper.css";
import { GarminKeyBanner } from "../components/garmin-connection";
import { GarminSheet } from "../components/garmin-sheet";
import { Scene, type SceneKind } from "../components/scene";
import { SignInScreen } from "../components/sign-in-screen";
import type { UserStatus } from "../lib/api-types";
import { formatApiError } from "../lib/copy";
import { OfflineBanner } from "../lib/offline";
import { getGarminConnection } from "../lib/garmin-api";
import { settleSession, speculate } from "../lib/prefetch";
import { useSignOut } from "../lib/sign-out";
import { TAB_ROOTS } from "../lib/transitions";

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
  errorComponent: RootError,
});

// The root loader's user, when it succeeded: a child route that failed must not cost a signed-in user the tabs.
function RootError({ error }: { error: unknown }) {
  const loaded = useRouterState({
    select: s => (s.matches[0]?.loaderData as { user: ShellUser } | undefined)?.user ?? null,
  });
  const authRequired = error instanceof ApiError && error.code === "AUTH_REQUIRED";
  return (
    <SiteShell user={authRequired ? null : loaded} sceneless={!authRequired}>
      {authRequired ? (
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
  );
}

type ShellUser = { status: UserStatus; privacyConsentRequired: boolean } | null;

const icon = (d: string) => (
  <svg className="nav-icon" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const ICON_HOME = icon("M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10");
const ICON_RUNS = icon("M4 19h16M6 15l4-4 3 3 5-6");
const ICON_PLAN = icon("M4 6h16v14H4zM4 10h16M8 3v4M16 3v4");
const ICON_LT = icon("M3 12h4l3-8 4 16 3-8h4");
const ICON_SHOES = icon("M3 17h18v2H3zM4 17V8l5 3 4-2 4 3v5");
const ICON_GEAR = (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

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

// Which paper-cut scene a route wears. Tool surfaces (share), signed-out screens other than the landing page and accounts
// that are not Approved or still owe Privacy consent have none: the sign-in, account status and consent screens bring their own large scene.
function sceneFor(pathname: string, user: ShellUser): SceneKind | null {
  if (pathname === "/" && !user) return "landing";
  if (!user || user.status !== "Approved" || user.privacyConsentRequired) return null;
  if (pathname === "/") return "home";
  if (pathname === "/history") return "runs";
  if (pathname === "/calendar") return "plan";
  if (pathname === "/lt") return "lt";
  if (/^\/extractions\/[^/]+$/.test(pathname)) return "run-detail";
  return null;
}

const SHARE_PATH = /^\/extractions\/[^/]+\/share$/;

// Scene, header and page frame. Shared by the app and its error screens. Theme and sign-out live in Settings.
function SiteShell({ user, sceneless = false, children }: { user: ShellUser; sceneless?: boolean; children: ReactNode }) {
  const { busy, signOut } = useSignOut();
  const router = useRouter();
  const pathname = useRouterState({ select: s => s.location.pathname });
  const isHome = pathname === "/";
  const navigating = useNavigationPending();
  const scene = sceneless ? null : sceneFor(pathname, user);
  // Until the Privacy Policy is accepted the API refuses every data call, so the account gets no tabs, only sign out.
  const approved = user?.status === "Approved" && !user.privacyConsentRequired;
  // Runs also owns its detail pages. One flag per item, so every route has exactly one aria-current.
  const current = (active: boolean) => (active ? ({ "aria-current": "page" } as const) : {});
  const under = (prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);

  // The Share editor is a full-screen tool surface with its own back link: no header, tabs or banners behind it, so nothing hidden is focusable.
  if (SHARE_PATH.test(pathname)) return <main aria-busy={navigating}>{children}</main>;

  return (
    <>
    <div className="nav-progress" data-testid="nav-progress" role="progressbar" aria-label="กำลังโหลดหน้า" hidden={!navigating} />
    <div className="app-shell">
      <header className="site-header">
        <Link className="brand" to="/" aria-label="Runner’s Garage กลับหน้าหลัก">
          <img className="brand-mark" src="/favicon.png" alt="" width="32" height="32" />
          <span className="brand-lockup">
            <span className="brand-text">Runner’s Garage</span>
            <span className="brand-byline">by น้ำเน่ารันคลับ</span>
          </span>
        </Link>
        {/* Top bar on desktop, fixed bottom tab bar on narrow screens. Five destinations; Settings is the gear. Tabs lead only into the app, so signed-out visitors and accounts still waiting for approval get none. */}
        {approved ? (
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
            <Link to="/shoes" {...current(under("/shoes"))}>
              <NavLabel icon={ICON_SHOES} label="รองเท้า" />
            </Link>
          </nav>
        ) : null}
        <div className="account-area">
          {user ? (
            <>
              {/* Settings is out of reach until the account is approved, so a waiting or blocked account signs out here. */}
              {approved ? (
                /* Top bar item on desktop; a floating button at the top right of each tab page on a phone. */
                <Link className="gear" to="/settings" aria-label="ตั้งค่า" data-tab-root={TAB_ROOTS.has(pathname) || undefined} {...current(under("/settings"))}>
                  {ICON_GEAR}
                </Link>
              ) : (
                <button className="quiet" type="button" disabled={busy} aria-busy={busy} onClick={() => void signOut()}>
                  ออกจากระบบ
                </button>
              )}
            </>
          ) : (
            <button
              className="button secondary"
              type="button"
              onClick={() => void router.navigate({ to: "/sign-in", search: {} })}
            >
              เข้าสู่ระบบ
            </button>
          )}
        </div>
      </header>
      {scene ? <Scene kind={scene} /> : null}
      <div className="shell">
        <main className="page" aria-busy={navigating}>
          <div className="banner-stack">
            <OfflineBanner />
            {approved ? <GarminKeyBanner /> : null}
          </div>
          {approved ? <GarminSheet /> : null}
          {children}
        </main>
      </div>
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

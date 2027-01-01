import {
  Link,
  Outlet,
  useRouter,
  createRootRoute,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { ApiError, getCurrentUser } from "../lib/api";
import "../paper.css";
import { GarminKeyBanner } from "../components/garmin-connection";
import { GarminSheet } from "../components/garmin-sheet";
import { EdgeSwipeBack } from "../components/edge-swipe-back";
import { NavBarProvider } from "../components/nav-bar";
import { Landscape } from "../components/landscape";
import { SignInScreen } from "../components/sign-in-screen";
import type { UserStatus } from "../lib/api-types";
import { formatApiError } from "../lib/copy";
import { OfflineBanner } from "../lib/offline";
import { keepRaceListsFor } from "../lib/races/list-store";
import { getGarminConnection } from "../lib/garmin-api";
import { settleSession, speculate } from "../lib/prefetch";
import { useSignOut } from "../lib/sign-out";
import { PLAN_TODAY_EVENT, loadTabMemory, recordTabLocation, targetForTabTap, type TabRoot } from "../lib/tab-memory";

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
      keepRaceListsFor(me.user?.id ?? null);
      return me;
    } catch (error) {
      if (error instanceof ApiError && error.code === "AUTH_REQUIRED") {
        settleSession(null);
        keepRaceListsFor(null);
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
    <SiteShell user={authRequired ? null : loaded} bare={!authRequired}>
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
  <svg className="tab-icon" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const ICON_HOME = icon("M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10");
const ICON_RUNS = icon("M4 19h16M6 15l4-4 3 3 5-6");
const ICON_PLAN = icon("M4 6h16v14H4zM4 10h16M8 3v4M16 3v4");
const ICON_RACES = icon("M5 21V4M5 4h13l-3 4 3 4H5");
const ICON_LT = icon("M3 12h4l3-8 4 16 3-8h4");
const ICON_SHOES = icon("M3 17h18v2H3zM4 17V8l5 3 4-2 4 3v5");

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

const SHARE_PATH = /^\/extractions\/[^/]+\/(share|replay)$/;

// Nav bar, page and tab bar. Shared by the app and its error screens. Theme and sign-out live in Settings.
function SiteShell({ user, bare = false, children }: { user: ShellUser; bare?: boolean; children: ReactNode }) {
  const { busy, signOut } = useSignOut();
  const router = useRouter();
  const pathname = useRouterState({ select: s => s.location.pathname });
  const searchStr = useRouterState({ select: s => s.location.searchStr });
  useEffect(() => recordTabLocation({ pathname, searchStr }), [pathname, searchStr]);
  // Plain clicks resume the tab (or pop / scroll up); modified clicks keep the browser's own link behaviour.
  const onTabTap = (tab: TabRoot) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const target = targetForTabTap(loadTabMemory(), { pathname, searchStr }, tab);
    if (target.kind === "today") {
      window.dispatchEvent(new Event(PLAN_TODAY_EVENT));
    } else if (target.kind === "scrollTop") {
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: 0, behavior: reduced ? "instant" : "smooth" });
    } else {
      void router.navigate({ href: target.href });
    }
  };
  const isHome = pathname === "/";
  const navigating = useNavigationPending();
  // Only the signed-out landing page wears the paper-cut landscape; the sign-in, account status and consent screens bring their own.
  const landscape = !bare && pathname === "/" && !user;
  // Until the Privacy Policy is accepted the API refuses every data call, so the account gets no tabs, only sign out.
  const approved = user?.status === "Approved" && !user.privacyConsentRequired;
  // Runs also owns its detail pages. One flag per item, so every route has exactly one aria-current.
  const current = (active: boolean) => (active ? ({ "aria-current": "page" } as const) : {});
  const under = (prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);

  // The Share editor and the Race Replay are full-screen tool surfaces with their own back link: no header, tabs or banners behind it, so nothing hidden is focusable.
  if (SHARE_PATH.test(pathname)) return <main aria-busy={navigating}>{children}</main>;

  const signedOutAction = user ? (
    // Settings is out of reach until the account is approved, so a waiting or blocked account signs out here.
    approved ? null : (
      <button className="quiet" type="button" disabled={busy} aria-busy={busy} onClick={() => void signOut()}>
        ออกจากระบบ
      </button>
    )
  ) : (
    <button className="button secondary" type="button" onClick={() => void router.navigate({ to: "/sign-in", search: {} })}>
      เข้าสู่ระบบ
    </button>
  );

  return (
    <>
    <div className="nav-progress" data-testid="nav-progress" role="progressbar" aria-label="กำลังโหลดหน้า" hidden={!navigating} />
    <div className="app-shell">
      <NavBarProvider trailing={signedOutAction}>
        <EdgeSwipeBack />
        {landscape ? <Landscape /> : null}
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
        {/* Fixed bottom tab bar. Six destinations; Settings is the account button on each tab root. Tabs lead only into the app, so signed-out visitors and accounts still waiting for approval get none. */}
        {approved ? (
          <nav className="tab-bar" aria-label="เมนูหลัก">
            <Link to="/" {...current(isHome)} onClick={onTabTap("/")}>
              <NavLabel icon={ICON_HOME} label="Home" />
            </Link>
            <Link to="/history" search={{ order: "desc" }} {...current(under("/history") || under("/extractions"))} onClick={onTabTap("/history")}>
              <NavLabel icon={ICON_RUNS} label="Runs" />
            </Link>
            <Link to="/calendar" search={{}} {...current(under("/calendar"))} onClick={onTabTap("/calendar")}>
              <NavLabel icon={ICON_PLAN} label="แผนซ้อม" />
            </Link>
            <Link to="/races" search={{}} {...current(under("/races"))} onClick={onTabTap("/races")}>
              <NavLabel icon={ICON_RACES} label="งานวิ่ง" />
            </Link>
            <Link to="/lt" {...current(under("/lt"))} onClick={onTabTap("/lt")}>
              <NavLabel icon={ICON_LT} label="LT" />
            </Link>
            <Link to="/shoes" {...current(under("/shoes"))} onClick={onTabTap("/shoes")}>
              <NavLabel icon={ICON_SHOES} label="รองเท้า" />
            </Link>
          </nav>
        ) : null}
      </NavBarProvider>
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

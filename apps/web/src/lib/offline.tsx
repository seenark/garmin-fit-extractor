import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { onPreloadError } from "./chunk-reload";

const UPDATE_CHECK_MS = 60 * 60 * 1000;

export const OFFLINE_REASON = "ใช้ไม่ได้ขณะออฟไลน์";

interface OfflineState {
  /** True when the browser is offline or the last API answer came from the service worker cache. */
  offline: boolean;
  /** Tooltip for a control disabled because of `offline`; undefined while online. */
  reason: string | undefined;
  updateReady: boolean;
  reload: () => void;
}

const OfflineContext = createContext<OfflineState>({ offline: false, reason: undefined, updateReady: false, reload: () => {} });

/** The one place that decides whether mutating controls are usable. Disable with `disabled={offline}` and `title={reason}`. */
export const useOffline = () => useContext(OfflineContext);

/** Drop every cached API answer; called on logout so the next user never sees the previous user's data. */
export const clearApiCache = () => (typeof caches === "undefined" ? Promise.resolve() : caches.delete("rg-api").then(() => {}));

export function OfflineProvider({ children }: { children: ReactNode }) {
  const [online, setOnline] = useState(navigator.onLine);
  const [stale, setStale] = useState(false);
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const updating = useRef(false);

  useEffect(() => {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    const onMessage = (event: MessageEvent) => { if (event.data?.type === "rg-cache") setStale(event.data.stale); };
    let stopChecks = () => {};
    let unmounted = false;
    // A waiting worker with an existing controller is an update; the very first install has no controller.
    const watch = (registration: ServiceWorkerRegistration | undefined) => {
      // Playwright's blocked service workers resolve register() with undefined.
      if (!registration) return;
      if (registration.waiting && sw.controller) setWaiting(registration.waiting);
      registration.addEventListener("updatefound", () => {
        const next = registration.installing;
        next?.addEventListener("statechange", () => { if (next.state === "installed" && sw.controller) setWaiting(next); });
      });
      // An installed iOS PWA can stay open for days; the browser only checks for a new worker on navigation.
      const checkForUpdate = () => { if (document.visibilityState === "visible") registration.update().catch(() => {}); };
      const timer = window.setInterval(checkForUpdate, UPDATE_CHECK_MS);
      document.addEventListener("visibilitychange", checkForUpdate);
      stopChecks = () => { document.removeEventListener("visibilitychange", checkForUpdate); window.clearInterval(timer); };
    };
    // Reload only after the user accepted the update, not when the first install claims the page.
    const onControllerChange = () => { if (updating.current) window.location.reload(); };
    sw.addEventListener("message", onMessage);
    sw.addEventListener("controllerchange", onControllerChange);
    // A blocked or failed registration (tests, insecure origin) just means no offline support.
    sw.controller?.postMessage({ type: "rg-status" });
    sw.register("/sw.js", { scope: "/" }).then(r => { if (unmounted) return; watch(r); }, () => {});
    return () => {
      unmounted = true;
      stopChecks();
      sw.removeEventListener("message", onMessage);
      sw.removeEventListener("controllerchange", onControllerChange);
    };
  }, []);

  useEffect(() => {
    window.addEventListener("vite:preloadError", onPreloadError);
    return () => window.removeEventListener("vite:preloadError", onPreloadError);
  }, []);

  useEffect(() => {
    const up = () => { setOnline(true); void fetch("/api/v1/auth/me", { credentials: "same-origin" }).catch(() => {}); };
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, []);

  const offline = !online || stale;
  return <OfflineContext value={{
    offline, reason: offline ? OFFLINE_REASON : undefined, updateReady: waiting !== null,
    reload: () => { updating.current = true; waiting?.postMessage({ type: "SKIP_WAITING" }); },
  }}>{children}</OfflineContext>;
}

/** Offline notice and non-blocking update prompt, rendered once at the top of the page. */
export function OfflineBanner() {
  const { offline, updateReady, reload } = useOffline();
  return <>
    {offline ? <p className="offline-banner" role="status" data-testid="offline-banner">ออฟไลน์ — กำลังแสดงข้อมูลที่เก็บไว้</p> : null}
    {updateReady ? <p className="offline-banner" role="status" data-testid="update-banner">
      มีเวอร์ชันใหม่ <button type="button" className="quiet" onClick={reload}>โหลดใหม่</button>
    </p> : null}
  </>;
}

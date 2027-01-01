import type { AnyRouter, RouterHistory } from "@tanstack/react-router";

type Entry = { path: string; key: string };

// In-app history by entry index, so a page can tell which page sits behind it and where that page was scrolled.
// A direct load or refresh starts with nothing recorded: the entry before it is unknown, which is the "no in-app previous" case.
const entries = new Map<number, Entry>();
const scrolls = new Map<string, number>();
let current: Entry | null = null;
// The key of the page on screen. History has already moved when a navigation begins, so `current` then names the destination.
let shown: string | null = null;
let firstRenderDone = false;

const indexOf = (state: { __TSR_index: number }) => state.__TSR_index;

/**
 * Starts recording where each history entry is. Returns the unsubscribe.
 * Browsers deliver `scroll` a frame after the scroll happens, and both this module and the router's
 * scroll restoration learn the position only from that event. A navigation that starts before it fires
 * would leave the page unsaved and restore to the top, so the position is captured when the navigation begins.
 */
export function trackNavigation(router: AnyRouter): () => void {
  const history: RouterHistory = router.history;
  const record = (location: RouterHistory["location"]) => {
    current = { path: location.pathname, key: location.state.__TSR_key ?? String(indexOf(location.state)) };
    entries.set(indexOf(location.state), current);
  };
  const save = () => { if (shown) scrolls.set(shown, window.scrollY); };
  record(history.location);
  shown = current!.key;
  const stop = history.subscribe(({ location }) => record(location));
  const stopBefore = router.subscribe("onBeforeNavigate", () => {
    save();
    // The router snapshots only scroll targets it has seen scroll, at onBeforeLoad (right after this); announce the window so it is snapshotted now.
    document.dispatchEvent(new Event("scroll"));
  });
  const stopRendered = router.subscribe("onRendered", () => { shown = current!.key; });
  window.addEventListener("scroll", save, { passive: true });
  return () => { stop(); stopBefore(); stopRendered(); window.removeEventListener("scroll", save); };
}

/**
 * Whether the router may move the window when a render completes. It renders the first load a moment after it resolves
 * (longer on a slow device). A reader who scrolled in that gap, or tapped a run so a navigation is already pending, has not
 * been anywhere yet: resetting them to the top would erase the position before the navigation could snapshot it.
 * Every later render belongs to a navigation, which the router owns.
 */
export function mayRestoreScroll(): boolean {
  const first = !firstRenderDone;
  firstRenderDone = true;
  return !first || window.scrollY === 0;
}

/** Pathname of the entry before the current one, when this session saw it. */
export function previousPath(history: RouterHistory): string | undefined {
  const index = indexOf(history.location.state);
  return index > 0 ? entries.get(index - 1)?.path : undefined;
}

/** Where the page at a history entry was last scrolled to. */
export const scrollOf = (key: string | undefined): number => (key ? scrolls.get(key) ?? 0 : 0);

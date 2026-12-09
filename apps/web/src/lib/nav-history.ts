import type { RouterHistory } from "@tanstack/react-router";

type Entry = { path: string; key: string };

// In-app history by entry index, so a page can tell which page sits behind it and where that page was scrolled.
// A direct load or refresh starts with nothing recorded: the entry before it is unknown, which is the "no in-app previous" case.
const entries = new Map<number, Entry>();
const scrolls = new Map<string, number>();
let current: Entry | null = null;

const indexOf = (state: { __TSR_index: number }) => state.__TSR_index;

/** Starts recording where each history entry is. Returns the unsubscribe. */
export function trackNavigation(history: RouterHistory): () => void {
  const record = (location: RouterHistory["location"]) => {
    current = { path: location.pathname, key: location.state.__TSR_key ?? String(indexOf(location.state)) };
    entries.set(indexOf(location.state), current);
  };
  const onScroll = () => { if (current) scrolls.set(current.key, window.scrollY); };
  record(history.location);
  const stop = history.subscribe(({ location }) => record(location));
  window.addEventListener("scroll", onScroll, { passive: true });
  return () => { stop(); window.removeEventListener("scroll", onScroll); };
}

/** Pathname of the entry before the current one, when this session saw it. */
export function previousPath(history: RouterHistory): string | undefined {
  const index = indexOf(history.location.state);
  return index > 0 ? entries.get(index - 1)?.path : undefined;
}

/** Where the page at a history entry was last scrolled to. */
export const scrollOf = (key: string | undefined): number => (key ? scrolls.get(key) ?? 0 : 0);

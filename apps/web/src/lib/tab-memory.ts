export const TAB_ROOT_LIST = ["/", "/history", "/calendar", "/races", "/lt", "/shoes"] as const;

export type TabRoot = (typeof TAB_ROOT_LIST)[number];

export type TabLocation = { pathname: string; searchStr: string };

/** Last visited href per tab; a tab with no entry has not been left yet. */
export type TabMemory = Readonly<Partial<Record<TabRoot, string>>>;

export type TabTapTarget =
  | { kind: "navigate"; href: string }
  | { kind: "root"; href: string }
  | { kind: "today" }
  | { kind: "scrollTop" };

/** Fired on window when the plan tab is re-tapped away from today; the plan page answers by jumping to today. */
export const PLAN_TODAY_EVENT = "plan-today";

export const EMPTY_TAB_MEMORY: TabMemory = {};

export const TAB_MEMORY_STORAGE_KEY = "tab-memory";

/** Extraction detail and share pages are reached from History, so they belong to it. */
const OWNER_PREFIXES: readonly (readonly [string, TabRoot])[] = [
  ["/extractions", "/history"],
  ["/history", "/history"],
  ["/calendar", "/calendar"],
  ["/races", "/races"],
  ["/lt", "/lt"],
  ["/shoes", "/shoes"],
];

const isUnder = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);

/** The tab that owns a pathname, or null for pages like /settings that sit outside the tab bar. */
export function tabOf(pathname: string): TabRoot | null {
  if (pathname === "/") return "/";
  for (const [prefix, tab] of OWNER_PREFIXES) if (isUnder(pathname, prefix)) return tab;
  return null;
}

const hrefOf = ({ pathname, searchStr }: TabLocation) => `${pathname}${searchStr}`;

/** Record where the user is inside its tab. Locations outside every tab leave memory untouched. */
export function remember(memory: TabMemory, location: TabLocation): TabMemory {
  const tab = tabOf(location.pathname);
  if (!tab) return memory;
  const href = hrefOf(location);
  return memory[tab] === href ? memory : { ...memory, [tab]: href };
}

/** What a tab-bar tap should do: resume another tab, pop to the current tab's root, return the plan to today, or scroll to the top. */
export function targetForTabTap(memory: TabMemory, current: TabLocation, tab: TabRoot): TabTapTarget {
  if (tabOf(current.pathname) !== tab) return { kind: "navigate", href: memory[tab] ?? tab };
  if (tab === "/calendar" && current.pathname === tab) {
    return new URLSearchParams(current.searchStr).has("date") ? { kind: "today" } : { kind: "scrollTop" };
  }
  return current.pathname === tab ? { kind: "scrollTop" } : { kind: "root", href: tab };
}

export function serializeTabMemory(memory: TabMemory): string {
  return JSON.stringify(memory);
}

/** Tolerates missing, corrupt or tampered storage: anything unusable is dropped, never thrown. */
export function parseTabMemory(raw: string | null | undefined): TabMemory {
  if (!raw) return EMPTY_TAB_MEMORY;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return EMPTY_TAB_MEMORY;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return EMPTY_TAB_MEMORY;
  const entries = data as Record<string, unknown>;
  const memory: Partial<Record<TabRoot, string>> = {};
  for (const tab of TAB_ROOT_LIST) {
    const href = entries[tab];
    if (typeof href !== "string" || !href.startsWith("/") || href.startsWith("//")) continue;
    const path = href.split(/[?#]/, 1)[0] ?? "";
    if (tabOf(path) === tab) memory[tab] = href;
  }
  return memory;
}

/** sessionStorage is unavailable in some private modes; memory then lives only until reload. */
export function loadTabMemory(): TabMemory {
  try {
    return parseTabMemory(sessionStorage.getItem(TAB_MEMORY_STORAGE_KEY));
  } catch {
    return EMPTY_TAB_MEMORY;
  }
}

export function recordTabLocation(location: TabLocation): void {
  const before = loadTabMemory();
  const after = remember(before, location);
  if (after === before) return;
  try {
    sessionStorage.setItem(TAB_MEMORY_STORAGE_KEY, serializeTabMemory(after));
  } catch {
    // Remembering is best effort.
  }
}

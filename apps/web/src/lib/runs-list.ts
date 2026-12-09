import type { RunOrder, RunPage, RunSummary } from "./runs-types";

/** Runs the API returns per request; the list grows by this many each time. */
export const RUNS_PAGE_SIZE = 50;

/** The loaded prefix of one ordering: `items[i]` is the run at offset `i`, so every loaded page is contiguous from the top. */
export interface RunsList { items: readonly RunSummary[]; total: number }

const THAI_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"] as const;

export interface RunMonth { key: string; label: string; items: readonly RunSummary[] }

/** Thai month and Buddhist-era year, e.g. "ธันวาคม 2569". */
export function monthLabel(year: number, month: number): string {
  return `${THAI_MONTHS[month]} ${year + 543}`;
}

/** Consecutive runs of the same local month, in list order. A run without a start time forms its own group. */
export function groupByMonth(items: readonly RunSummary[]): RunMonth[] {
  const groups: RunMonth[] = [];
  let current: { key: string; label: string; items: RunSummary[] } | null = null;
  for (const run of items) {
    const date = run.startTime ? new Date(run.startTime) : null;
    const valid = date !== null && !Number.isNaN(date.getTime());
    const key = valid ? `${date.getFullYear()}-${date.getMonth()}` : "unknown";
    if (!current || current.key !== key) {
      current = { key, label: valid ? monthLabel(date.getFullYear(), date.getMonth()) : "ไม่ทราบวันที่", items: [] };
      groups.push(current);
    }
    current.items.push(run);
  }
  return groups;
}

/** Offsets of the pages that hold a run still being processed; these are the ones worth re-reading while it runs. */
export function processingOffsets(items: readonly RunSummary[]): number[] {
  const offsets = new Set<number>();
  items.forEach((run, index) => {
    const { status, historyStatus } = run.processing;
    if (status === "queued" || status === "processing" || historyStatus === "pending") offsets.add(Math.floor(index / RUNS_PAGE_SIZE) * RUNS_PAGE_SIZE);
  });
  return [...offsets];
}

function sameHead(list: RunsList, page: RunPage): boolean {
  return list.total === page.total && page.items.every((run, index) => list.items[index]?.id === run.id);
}

/**
 * The loaded runs of each ordering for one signed-in user, kept for the session so a run's detail page can go back to a deep list.
 * A fresh first page keeps the loaded tail only when the head still matches it; any other change (a run added, removed or moved) starts over from that page.
 */
export interface RunsStore {
  subscribe(listener: () => void): () => void;
  get(order: RunOrder): RunsList | undefined;
  /** Takes a loader's first page during render: idempotent for the same page object and silent, because render must not notify. */
  adopt(order: RunOrder, page: RunPage): RunsList;
  /** A fresh first page from a refresh. */
  refresh(order: RunOrder, page: RunPage): void;
  /** The page right after the loaded prefix. A page that no longer lines up (the list was reset meanwhile) is dropped. */
  append(order: RunOrder, page: RunPage): void;
  /** Replaces a loaded page in place (status changes of rows deep in the list). Dropped when the list changed shape. */
  patch(order: RunOrder, page: RunPage): void;
}

export function createRunsStore(): RunsStore {
  const lists = new Map<RunOrder, RunsList>();
  const listeners = new Set<() => void>();
  const adopted = new Map<RunOrder, RunPage>();
  const notify = () => listeners.forEach(listener => listener());

  function merge(order: RunOrder, page: RunPage): RunsList {
    const current = lists.get(order);
    const keep = current !== undefined && sameHead(current, page);
    const next: RunsList = { total: page.total, items: keep ? [...page.items, ...current.items.slice(page.items.length)] : page.items };
    lists.set(order, next);
    return next;
  }

  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    get(order: RunOrder): RunsList | undefined { return lists.get(order); },
    adopt(order: RunOrder, page: RunPage): RunsList {
      if (adopted.get(order) === page) return lists.get(order)!;
      adopted.set(order, page);
      return merge(order, page);
    },
    refresh(order: RunOrder, page: RunPage) { merge(order, page); notify(); },
    append(order: RunOrder, page: RunPage) {
      const current = lists.get(order);
      if (!current || page.offset !== current.items.length || page.total !== current.total) return;
      lists.set(order, { total: current.total, items: [...current.items, ...page.items] });
      notify();
    },
    patch(order: RunOrder, page: RunPage) {
      const current = lists.get(order);
      if (!current || page.total !== current.total || page.offset + page.items.length > current.items.length) return;
      const items = current.items.slice();
      items.splice(page.offset, page.items.length, ...page.items);
      lists.set(order, { total: current.total, items });
      notify();
    },
  };
}

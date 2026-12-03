import { useLayoutEffect, useRef, type CSSProperties } from "react";

const WIDE = "(min-width: 60rem)";
const key = (id: string) => `rg-height:${id}:${window.matchMedia(WIDE).matches ? "wide" : "narrow"}`;

const recall = (id: string) => {
  try {
    const height = Number(localStorage.getItem(key(id)));
    return height > 0 ? height : undefined;
  } catch {
    return undefined;
  }
};

/**
 * A box that loads data keeps the height it had last time, so the loading, failed and loaded states share one box.
 * The first visit falls back to the CSS default. Once `ready`, the measured height is stored for the next visit.
 */
export function useRememberedHeight<E extends HTMLElement>(id: string, ready: boolean) {
  const ref = useRef<E>(null);
  const remembered = useRef<number | undefined>(undefined);
  remembered.current ??= recall(id) ?? 0;
  useLayoutEffect(() => {
    if (!ready || !ref.current) return;
    const height = Math.round(ref.current.getBoundingClientRect().height);
    try { localStorage.setItem(key(id), String(height)); } catch { /* storage is optional */ }
  }, [id, ready]);
  // Only the loading/failed states borrow the remembered height; loaded content sizes itself, so the stored value can shrink.
  const style: CSSProperties | undefined = !ready && remembered.current ? { minBlockSize: `${remembered.current}px` } : undefined;
  return { ref, style };
}

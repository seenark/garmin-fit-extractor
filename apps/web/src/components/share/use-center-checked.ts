import { useLayoutEffect, useRef, type DependencyList } from "react";

/**
 * Scrolls a horizontal strip so its checked radio sits in the middle, leaving its neighbours in reach.
 * Jumps on first paint, glides after (unless the runner prefers reduced motion). Without a checked radio it returns to the start.
 */
export function useCenterChecked<T extends HTMLElement>(deps: DependencyList) {
  const strip = useRef<T>(null);
  const painted = useRef(false);
  useLayoutEffect(() => {
    const element = strip.current;
    if (!element) return;
    const checked = element.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]');
    let left = 0;
    if (checked) {
      const box = element.getBoundingClientRect(), item = checked.getBoundingClientRect();
      left = element.scrollLeft + item.left - box.left - (box.width - item.width) / 2;
    }
    const glide = painted.current && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollTo({ left, behavior: glide ? "smooth" : "auto" });
    painted.current = true;
  }, deps);
  return strip;
}

import { useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import "../edge-swipe.css";
import { skipTransitionFor } from "../lib/transitions";
import { releaseDecision, spring, VelocityTracker } from "../lib/motion";

const EDGE = 24;
const SLOP = 10;
const RESPONSE = 0.32;
/** How long the page waits for the route to change after the back action before it gives up and returns. */
const NAVIGATION_WAIT = 1500;

const shell = () => document.querySelector<HTMLElement>(".shell");
const backLink = () => document.querySelector<HTMLAnchorElement>(".nav-bar .navbar-back");
const sheetOpen = () => document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Page offset in px: the page follows the finger, the nav bar title crossfades to the parent's, and the edge casts a shadow. */
function paint(x: number, ghost: HTMLElement | null): void {
  const page = shell();
  if (!page) return;
  page.style.transform = x ? `translate3d(${x}px,0,0)` : "";
  document.documentElement.style.setProperty("--swipe", String(Math.min(1, x / (innerWidth / 2))));
  if (ghost) ghost.style.opacity = String(Math.min(1, x / (innerWidth / 2)));
}

function settle(): void {
  const page = shell();
  if (page) {
    page.style.transform = "";
    page.removeAttribute("data-swiping");
  }
  document.documentElement.style.removeProperty("--swipe");
  document.querySelector(".nav-bar")?.removeAttribute("data-swipe");
  document.querySelector(".swipe-ghost")?.remove();
}

/**
 * Swipe from the left edge to go back, on drill-down pages. A strip along the edge owns the gesture so vertical drags stay page scroll
 * (`touch-action: pan-y`). Back is performed by the nav bar's own back control, so the rule stays in one place.
 */
export function EdgeSwipeBack() {
  const pathname = useRouterState({ select: s => s.location.pathname });
  const drill = useRouterState({ select: s => s.matches.at(-1)?.staticData.parent !== undefined });
  const strip = useRef<HTMLDivElement>(null);
  const cancel = useRef<() => void>(() => {});

  // A new route replaces whatever the gesture left on the page.
  useEffect(() => {
    cancel.current();
    settle();
  }, [pathname]);

  useEffect(() => {
    const node = strip.current;
    if (!node) return;
    const tracker = new VelocityTracker();
    let id: number | null = null;
    let startX = 0;
    let startY = 0;
    let live = false;
    let x = 0;
    let ghost: HTMLElement | null = null;
    let stopSpring = () => {};
    let timer = 0;

    cancel.current = () => {
      stopSpring();
      clearTimeout(timer);
      id = null;
      live = false;
    };

    const begin = () => {
      live = true;
      const page = shell();
      const bar = document.querySelector<HTMLElement>(".nav-bar");
      page?.setAttribute("data-swiping", "");
      bar?.setAttribute("data-swipe", "");
      const label = backLink()?.querySelector("span")?.textContent;
      const slot = bar?.querySelector(".nav-title");
      if (slot && label) {
        ghost = document.createElement("span");
        ghost.className = "navbar-title swipe-ghost";
        ghost.setAttribute("aria-hidden", "true");
        ghost.textContent = label;
        slot.append(ghost);
      }
    };

    const finish = (commit: boolean, velocity: number) => {
      const go = () => {
        skipTransitionFor(NAVIGATION_WAIT);
        backLink()?.click();
        // The route change clears the page; if none comes, the page returns.
        timer = window.setTimeout(() => spring({ from: innerWidth, to: 0, response: RESPONSE, onUpdate: v => paint(v, ghost), onDone: () => settle() }), NAVIGATION_WAIT);
      };
      if (commit && reducedMotion()) {
        paint(0, ghost);
        settle();
        ghost = null;
        skipTransitionFor(NAVIGATION_WAIT);
        backLink()?.click();
        return;
      }
      stopSpring = spring({
        from: x,
        to: commit ? innerWidth : 0,
        velocity,
        damping: 1,
        response: RESPONSE,
        onUpdate: v => paint(v, ghost),
        onDone: commit ? go : () => { settle(); ghost = null; },
      });
    };

    const down = (event: PointerEvent) => {
      if (id !== null || event.button !== 0 || event.clientX > EDGE || sheetOpen() || !shell() || !backLink()) return;
      cancel.current();
      settle();
      ghost = null;
      id = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
      x = 0;
      tracker.reset();
      tracker.add(event.clientX, event.timeStamp);
      node.setPointerCapture(id);
    };
    const move = (event: PointerEvent) => {
      if (event.pointerId !== id) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (!live) {
        if (Math.hypot(dx, dy) < SLOP) return;
        if (dx <= 0 || Math.abs(dy) >= dx) { id = null; return; }
        begin();
      }
      tracker.add(event.clientX, event.timeStamp);
      x = Math.max(0, dx);
      paint(x, ghost);
    };
    const up = (event: PointerEvent) => {
      if (event.pointerId !== id) return;
      id = null;
      if (!live) return;
      live = false;
      tracker.add(event.clientX, event.timeStamp);
      const velocity = tracker.velocity();
      finish(releaseDecision({ position: x, velocity, size: innerWidth }) === "commit", velocity);
    };
    const abort = (event: PointerEvent) => {
      if (event.pointerId !== id) return;
      id = null;
      if (!live) return;
      live = false;
      finish(false, 0);
    };
    node.addEventListener("pointerdown", down);
    node.addEventListener("pointermove", move);
    node.addEventListener("pointerup", up);
    node.addEventListener("pointercancel", abort);
    return () => {
      cancel.current();
      settle();
      node.removeEventListener("pointerdown", down);
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerup", up);
      node.removeEventListener("pointercancel", abort);
    };
  }, [drill]);

  return drill ? <div ref={strip} className="edge-swipe" data-testid="edge-swipe" aria-hidden="true" /> : null;
}

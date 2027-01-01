import type { createRouter } from "@tanstack/react-router";
import { scrollOf } from "./nav-history";
import { springEasing } from "./spring-easing";

type ViewTransitionOptions = Exclude<NonNullable<Parameters<typeof createRouter>[0]["defaultViewTransition"]>, boolean>;

type Direction = "forward" | "back";

/** Pages move on a critically damped spring; the curve and its settle time are generated once and handed to the stylesheet. */
export function installPageEasing(): void {
  const { easing, duration } = springEasing(1, 0.38);
  document.documentElement.style.setProperty("--page-ease", easing);
  document.documentElement.style.setProperty("--page-duration", `${duration}ms`);
}

export const TAB_ROOTS = new Set(["/", "/history", "/calendar", "/races", "/lt", "/shoes"]);

/** Tab roots sit at depth 0; every other path is as deep as its segment count. */
function depth(pathname: string): number {
  return TAB_ROOTS.has(pathname) ? 0 : pathname.split("/").filter(Boolean).length;
}

/** Deeper pages slide in, shallower ones crossfade back; tab-to-tab switches are instant like an iOS tab bar. */
export function directionBetween(from: string, to: string): Direction | null {
  const delta = depth(to) - depth(from);
  return delta > 0 ? "forward" : delta < 0 ? "back" : null;
}

let skipUntil = 0;
/** A gesture that already moved the page (edge swipe back) asks that the navigation it triggers not animate again. */
export function skipTransitionFor(ms: number): void {
  skipUntil = performance.now() + ms;
}

/** The system's own back gesture has already moved the page (Safari's edge swipe): nothing animates again. */
export function skipAfterSystemGesture(): void {
  window.addEventListener("popstate", (event) => { if (event.hasUAVisualTransition) skipTransitionFor(1500); });
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The page snapshot is pinned to the viewport, so each side is shifted by where its page was scrolled. */
function pinScroll(from: number, to: number): void {
  const style = document.documentElement.style;
  style.setProperty("--vt-old-y", `${-from}px`);
  style.setProperty("--vt-new-y", `${-to}px`);
}

/** Settings is a sheet that animates itself, so opening or closing it must not also slide the page. */
const isSettings = (pathname: string) => pathname === "/settings" || pathname.startsWith("/settings/");

/**
 * TanStack calls this only after the next route's loaders resolved (inside `onReady`),
 * so the nav progress bar covers the wait and the animation never delays content.
 * Returning `false` commits the navigation without a view transition.
 */
export const pageTransition: ViewTransitionOptions = {
  types: ({ fromLocation, toLocation, pathChanged }) => {
    if (!fromLocation || !pathChanged) return false;
    if (performance.now() < skipUntil) return false;
    if (isSettings(fromLocation.pathname) || isSettings(toLocation.pathname)) return false;
    const direction = directionBetween(fromLocation.pathname, toLocation.pathname);
    if (!direction) return false;
    pinScroll(window.scrollY, direction === "back" ? scrollOf(toLocation.state.__TSR_key) : 0);
    // Going back nothing moves sideways, and reduced motion moves nothing at all: both crossfade.
    return [direction === "forward" && !reducedMotion() ? "forward" : "fade"];
  },
};

import type { createRouter } from "@tanstack/react-router";

type ViewTransitionOptions = Exclude<NonNullable<Parameters<typeof createRouter>[0]["defaultViewTransition"]>, boolean>;

type Direction = "forward" | "back";

export const TAB_ROOTS = new Set(["/", "/history", "/calendar", "/lt", "/shoes"]);

/** Tab roots sit at depth 0; every other path is as deep as its segment count. */
function depth(pathname: string): number {
  return TAB_ROOTS.has(pathname) ? 0 : pathname.split("/").filter(Boolean).length;
}

/** Deeper pages slide in, shallower ones slide back; tab-to-tab switches are instant like an iOS tab bar. */
export function directionBetween(from: string, to: string): Direction | null {
  const delta = depth(to) - depth(from);
  return delta > 0 ? "forward" : delta < 0 ? "back" : null;
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Settings is a sheet that animates itself, so opening or closing it must not also slide the page. */
const isSettings = (pathname: string) => pathname === "/settings" || pathname.startsWith("/settings/");

/**
 * TanStack calls this only after the next route's loaders resolved (inside `onReady`),
 * so the nav progress bar covers the wait and the animation never delays content.
 * Returning `false` commits the navigation without a view transition.
 */
export const pageTransition: ViewTransitionOptions = {
  types: ({ fromLocation, toLocation, pathChanged }) => {
    if (!fromLocation || !pathChanged || reducedMotion()) return false;
    if (isSettings(fromLocation.pathname) || isSettings(toLocation.pathname)) return false;
    const direction = directionBetween(fromLocation.pathname, toLocation.pathname);
    return direction ? [direction] : false;
  },
};

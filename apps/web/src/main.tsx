import { createRouter, RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";

import "@fontsource/kanit/500.css";
import "@fontsource/kanit/600.css";
import "@fontsource/kanit/700.css";
import "./index.css";
import "./transitions.css";
import "./press.css";
import type { ParentDecl } from "./lib/back";
import { mayRestoreScroll, trackNavigation } from "./lib/nav-history";
import { OfflineProvider } from "./lib/offline";
import { installPressFeedback } from "./lib/press";
import { initTheme } from "./lib/theme";
import { installPageEasing, pageTransition, skipAfterSystemGesture } from "./lib/transitions";
import { routeTree } from "./routeTree.gen";

const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  defaultViewTransition: pageTransition,
  scrollRestoration: mayRestoreScroll,
  // The page sets `scroll-behavior: smooth`; restoring or resetting must not animate, or a quick back tap lands mid-glide.
  scrollRestorationBehavior: "instant",
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
  /** A drill-down declares its parent here; the nav bar's back control reads it. Tab roots declare none. */
  interface StaticDataRouteOption {
    parent?: ParentDecl;
  }
}

installPressFeedback();
installPageEasing();
skipAfterSystemGesture();
trackNavigation(router);
initTheme();

const element = document.getElementById("app");
if (!element) throw new Error("The application root is missing.");

createRoot(element).render(<OfflineProvider><RouterProvider router={router} /></OfflineProvider>);

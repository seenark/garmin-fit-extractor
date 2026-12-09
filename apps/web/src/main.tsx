import { createRouter, RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";

import "./index.css";
import "./transitions.css";
import "./press.css";
import { OfflineProvider } from "./lib/offline";
import { installPressFeedback } from "./lib/press";
import { initTheme } from "./lib/theme";
import { pageTransition } from "./lib/transitions";
import { routeTree } from "./routeTree.gen";

const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  defaultViewTransition: pageTransition,
  scrollRestoration: true,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

installPressFeedback();
initTheme();

const element = document.getElementById("app");
if (!element) throw new Error("The application root is missing.");

createRoot(element).render(<OfflineProvider><RouterProvider router={router} /></OfflineProvider>);

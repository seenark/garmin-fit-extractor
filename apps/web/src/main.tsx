import { createRouter, RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";

import "./index.css";
import "./transitions.css";
import { OfflineProvider } from "./lib/offline";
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

const element = document.getElementById("app");
if (!element) throw new Error("The application root is missing.");

createRoot(element).render(<OfflineProvider><RouterProvider router={router} /></OfflineProvider>);

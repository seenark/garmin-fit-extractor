import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const apiProxyTarget = process.env.GARMIN_FIT_API_PROXY ?? "http://127.0.0.1:3000";

// Served by the API under /admin/ (static dir + "/admin"), so every asset URL carries that base.
export default defineConfig({
  base: "/admin/",
  plugins: [react()],
  server: {
    proxy: { "/api": apiProxyTarget },
  },
});

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const apiProxyTarget = process.env.GARMIN_FIT_API_PROXY ?? "http://127.0.0.1:3000";

// Hand-written public/sw.js (no workbox: ~100 lines vs a large dependency); the build only injects the hashed asset list.
function precache(): Plugin {
  let outDir = "dist";
  return {
    name: "rg-sw-precache",
    apply: "build",
    configResolved: config => { outDir = join(config.root, config.build.outDir); },
    async writeBundle(_, bundle) {
      // The map renderer is fetched when Map Context is first switched on; tiles never work offline, so it stays out of the shell.
      const isMapChunk = (name: string) => { const item = bundle[name]; return item?.type === "chunk" && item.moduleIds.some(id => /node_modules\/(maplibre-gl|pmtiles)\//.test(id)); };
      // Race Replay: three.js, the scenes and the figures come with the first replay a runner opens, and it needs a connection anyway.
      const isReplay = (name: string) => {
        const item = bundle[name];
        return item?.type === "chunk" ? item.moduleIds.some(id => /node_modules\/three\/|\/race-replay\/(stage|scenes\/[^/]+\/)/.test(id))
          : item?.originalFileNames.some(file => file.includes("lib/race-replay/")) ?? false;
      };
      // The province boundaries are fetched only by a year that may show them.
      const isProvinceData = (name: string) => /provinces-[^/]*\.json$/.test(name);
      const files = [...Object.keys(bundle).filter(name => !name.endsWith(".map") && !isMapChunk(name) && !isReplay(name) && !isProvinceData(name)).map(name => `/${name}`),
        "/favicon.png", "/favicon-32.png", "/icon-192.png", "/icon-512.png", "/maskable-512.png", "/apple-touch-icon.png", "/manifest.webmanifest"].sort();
      const build = createHash("sha256").update(files.join()).digest("hex").slice(0, 12);
      const path = join(outDir, "sw.js");
      const source = (await readFile(path, "utf8")).replace("/*__PRECACHE__*/[]", JSON.stringify(files)).replace('/*__BUILD__*/"dev"', JSON.stringify(build));
      await writeFile(path, source);
    },
  };
}

const ENTRY_LIMIT_BYTES = 210_000;

/** The entry script delays every first paint; importing a page's code from a route file quietly grows it. */
function entryBudget(): Plugin {
  return {
    name: "rg-entry-budget",
    apply: "build",
    // Not generateBundle: Vite adds its preload map to the entry after that hook.
    writeBundle(_, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type !== "chunk" || !item.isEntry) continue;
        const size = Buffer.byteLength(item.code);
        if (size > ENTRY_LIMIT_BYTES) this.error(`${item.fileName} is ${size} bytes; the entry script limit is ${ENTRY_LIMIT_BYTES} bytes.`);
      }
    },
  };
}

export default defineConfig({
  plugins: [tanstackRouter({ target: "react", autoCodeSplitting: true }), react(), precache(), entryBudget()],
  server: {
    allowedHosts: ["garmin2.codesook.dev"],
    proxy: {
      "/api": apiProxyTarget,
      "/healthz": apiProxyTarget,
      "/map": apiProxyTarget,
    },
  },
});

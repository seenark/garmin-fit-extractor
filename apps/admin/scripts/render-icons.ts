// Renders the PNG app icons from public/favicon.svg (light scheme) with Playwright's Chromium.
// Run: bun run icons   (from apps/admin). Same approach as apps/web/scripts/render-icons.ts.
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";

const source = readFileSync(new URL("../public/favicon.svg", import.meta.url), "utf8");
// Maskable/touch icons are full-bleed squares (the OS applies the mask); the art shrinks into the 80% safe zone.
const fullBleed = source
  .replace('rx="7"', 'rx="0"')
  .replace('<g id="runner"', '<g transform="translate(16 16) scale(.8) translate(-16 -16)"><g id="runner"')
  .replace("</svg>", "</g></svg>");

const icons: [file: string, size: number, svg: string][] = [
  ["icon-192.png", 192, source],
  ["icon-512.png", 512, source],
  ["maskable-512.png", 512, fullBleed],
  ["apple-touch-icon.png", 180, fullBleed],
];

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const page = await browser.newPage({ colorScheme: "light" });
for (const [file, size, svg] of icons) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
  );
  writeFileSync(new URL(`../public/${file}`, import.meta.url), await page.screenshot({ omitBackground: true }));
}
await browser.close();

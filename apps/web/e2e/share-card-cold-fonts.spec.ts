import { expect, test } from "@playwright/test";

// Only a page controlled by the PWA service worker loses the font race (as installed users see it); config blocks workers by default.
test.use({ serviceWorkers: "allow" });

test("the first Share Card PNG in a fresh page equals a warm render of the same input", async ({ page }) => {
  await page.goto("/");
  const renders = await page.evaluate(async () => {
    const { renderShareSvg } = await import("/src/lib/share-card/svg.ts");
    const { loadShareFonts } = await import("/src/lib/share-card/fonts.ts");
    const { loadShareStyle } = await import("/src/lib/share-card/styles/index.ts");
    const { shareSvgToPng } = await import("/src/lib/share-card/raster.ts");
    const { DEFAULT_SHARE_OPTIONS, SHARE_SIZES } = await import("/src/lib/share-card/options.ts");
    const context = await loadShareFonts();
    await loadShareStyle("glass");
    const input = {
      revisionId: "r", startTime: "2026-12-01T23:30:00Z", localDate: "2026-12-02",
      summary: { distanceMeters: 10240, timerTimeSeconds: 3735, elapsedTimeSeconds: 3800, movingTimeSeconds: null, averageSpeedMps: 2.74, averagePaceSecondsPerKm: 365, averageHeartRateBpm: 148, averagePowerWatts: null, averageCadenceStepsPerMinute: 172 },
      series: [], routeShape: null, matchedWorkout: { title: "Training Run", kind: "Run" },
    } as unknown as Parameters<typeof renderShareSvg>[0];
    const options = { ...DEFAULT_SHARE_OPTIONS, size: "story" as const };
    const { width, height } = SHARE_SIZES.story;
    const render = async () => {
      const blob = await shareSvgToPng(renderShareSvg(input, options, context), width, height, null);
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    };
    const first = await render();
    const second = await render();
    return { same: first.length === second.length && first.every((byte, index) => byte === second[index]), firstLength: first.length, secondLength: second.length };
  });
  expect(renders.same, `first PNG ${renders.firstLength} bytes vs warm PNG ${renders.secondLength} bytes`).toBe(true);
});

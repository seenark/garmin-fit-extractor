import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { RunIcon } from "./run-icon";

const html = (run: Parameters<typeof RunIcon>[0]["run"]) => renderToStaticMarkup(<RunIcon run={run} />);
const route: [number, number][] = [[0, 0], [0.5, 1], [1, 0.4]];

describe("RunIcon", () => {
  test("with a route it draws the line over the softened pattern, with a start dot", () => {
    const out = html({ runTypePattern: "waves", runTypeColor: "sky", iconRoute: route });
    expect(out).toContain('data-route="line"');
    expect(out).toContain('data-pattern="waves"');
    expect(out).toContain('fill-opacity="0.55"');
    expect(out).toContain("<circle");
  });

  test("without a route the pattern is drawn at full strength and no line", () => {
    const out = html({ runTypePattern: "waves", runTypeColor: "sky", iconRoute: null });
    expect(out).toContain('data-route="none"');
    expect(out).toContain('fill-opacity="0.75"');
    expect(out).not.toContain("stroke-width");
  });

  test("without a Run Type it wears the neutral pattern and paper, and carries both themes", () => {
    const out = html({ runTypePattern: null, runTypeColor: null, iconRoute: route });
    expect(out).toContain('data-pattern="hills"');
    expect(out).toContain("--rt-tile-light:#eee7d8");
    expect(out).toContain("--rt-tile-dark:#282521");
  });
});

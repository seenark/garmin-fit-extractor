import { describe, expect, test } from "bun:test";
import type { SummaryRow } from "../../summary-card/summary-api";
import type { WrapInput } from "./contract";
import { persona } from "./persona";

let seq = 0;
const type = (name: string) => ({ id: name.toLowerCase(), name, color: "#4caf50", pattern: "solid" });
const row = (distanceMeters: number, runType: string | null): SummaryRow => ({
  id: `r${seq++}`, localDate: "2025-03-01", legacy: false, distanceMeters, timerTimeSeconds: 1800, elevationGainMeters: null,
  runType: runType ? type(runType) : null, shoes: [], routeShape: null, mapFrame: { status: "unavailable", reason: "no_gps" },
});
const input = (rows: SummaryRow[]): WrapInput => ({ year: 2025, today: "2026-03-01", rows, previousYears: [], shoes: null });

describe("persona", () => {
  test("picks the Run Type with the largest share of the year's distance", () => {
    const data = persona.build(input([row(42000, "Long Run"), row(30000, "Easy"), row(28000, "Easy"), row(10000, "Tempo")]))!;
    expect(data.label).toBe("สายชิล");
    expect(data.reason).toBe("53% ของระยะทั้งปีเป็น Easy");
    expect(data.top.map((t) => t.name)).toEqual(["Easy", "Long Run", "Tempo"]);
  });

  test("a Long Run winner reads as the long-run persona with its share", () => {
    const data = persona.build(input([row(42000, "Long Run"), row(58000, null)]))!;
    expect(data.label).toBe("สายลองรัน");
    expect(data.reason).toBe("42% ของระยะทั้งปีเป็น Long Run");
  });

  test("typed runs under 30% of the year's distance skip the card", () => {
    expect(persona.build(input([row(29000, "Easy"), row(71000, null)]))).toBeNull();
    expect(persona.build(input([row(30000, "Easy"), row(70000, null)]))).not.toBeNull();
  });

  test("rows without a Run Type never produce a persona", () => {
    expect(persona.build(input([row(5000, null), row(8000, null)]))).toBeNull();
    expect(persona.build(input([]))).toBeNull();
  });

  test("Thai and unknown custom Run Types: known by name, otherwise a generic label", () => {
    expect(persona.build(input([row(10000, "วิ่งเบาๆ")]))!.label).toBe("สายชิล");
    const custom = persona.build(input([row(10000, "Trail Day")]))!;
    expect(custom.label).toBe("สาย Trail Day");
    expect(custom.reason).toBe("100% ของระยะทั้งปีเป็น Trail Day");
  });
});

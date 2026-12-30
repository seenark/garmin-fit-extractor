import { describe, expect, test } from "bun:test";

import { formatBytes, parseRaceTime, splitEntries, visibilitySentence } from "./cabinet";

describe("splitEntries", () => {
  test("a race today is still ahead until it has a result; a past one without a result is not", () => {
    const entry = (raceDate: string, status: "planned" | "finished" = "planned") => ({ raceDate, status });
    const { upcoming, past } = splitEntries(
      [entry("2027-03-01"), entry("2027-01-10"), entry("2027-01-09"), entry("2027-01-10", "finished")],
      "2027-01-10",
    );
    expect(upcoming.map((e) => e.raceDate)).toEqual(["2027-01-10", "2027-03-01"]);
    expect(past).toEqual([entry("2027-01-10", "finished"), entry("2027-01-09")]);
  });
});

describe("parseRaceTime", () => {
  test("reads hours or minutes first, tells blank from unreadable", () => {
    expect(parseRaceTime("1:45:09")).toBe(6309);
    expect(parseRaceTime(" 45:09 ")).toBe(2709);
    expect(parseRaceTime("105:00")).toBe(6300);
    expect(parseRaceTime("")).toBeNull();
    for (const bad of ["45", "1:75:00", "45:9", "0:00", "abc"]) expect(parseRaceTime(bad)).toBeUndefined();
  });
});

describe("formatBytes", () => {
  test("picks the unit a person would", () => {
    expect(formatBytes(0)).toBe("0 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(20 * 1024 * 1024)).toBe("20 MB");
    expect(formatBytes(2 * 1024 ** 3)).toBe("2 GB");
  });
});

describe("visibilitySentence", () => {
  const entry = { isPublic: true, showBib: false, showBeforeRace: false, bib: null, raceDate: "2027-02-01" };
  const cabinet = { name: "ต้น", isPublic: true };

  test("nobody sees an upcoming race unless the runner allows it", () => {
    expect(visibilitySentence(entry, cabinet, "2027-01-01")).toContain("หลังวันแข่ง");
    expect(visibilitySentence({ ...entry, showBeforeRace: true }, cabinet, "2027-01-01")).toContain("นักวิ่งที่เข้าสู่ระบบเห็น");
    expect(visibilitySentence(entry, cabinet, "2027-02-02")).toContain("นักวิ่งที่เข้าสู่ระบบเห็น");
  });

  test("the cabinet's name and switch come before the entry's", () => {
    expect(visibilitySentence(entry, { name: null, isPublic: true }, "2027-03-01")).toContain("ยังไม่มีชื่อ");
    expect(visibilitySentence(entry, { name: "ต้น", isPublic: false }, "2027-03-01")).toContain("private");
    expect(visibilitySentence({ ...entry, isPublic: false }, cabinet, "2027-03-01")).toContain("มีแต่คุณ");
  });
});

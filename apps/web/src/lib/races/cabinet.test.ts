import { describe, expect, test } from "bun:test";

import { formatBytes, nextRaceDays, parseRaceTime, splitEntries, visibilitySentence } from "./cabinet";
import type { NextRace, RaceEvent } from "./types";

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

describe("nextRaceDays", () => {
  const event = (firstDate: string, lastDate = firstDate): RaceEvent => ({
    id: "e", name: "งาน", firstDate, lastDate, province: "TH-20", country: null, city: null, venue: null, pin: null, surface: null, link: null, cover: null, version: 1, distances: [],
  });
  const anywhere = (firstDate: string, lastDate?: string): NextRace => ({ reason: "anywhere", event: event(firstDate, lastDate), entry: null });
  const entered = (raceDate: string, firstDate: string, lastDate?: string): NextRace => ({ reason: "entered", event: event(firstDate, lastDate), entry: { id: "r", raceDate } });

  test("a race not entered counts to its first day", () => {
    expect(nextRaceDays(anywhere("2027-01-10"), "2027-01-10")).toBe("วันนี้");
    expect(nextRaceDays(anywhere("2027-01-11"), "2027-01-10")).toBe("พรุ่งนี้");
    expect(nextRaceDays(anywhere("2027-01-22", "2027-01-23"), "2027-01-10")).toBe("อีก 12 วัน");
  });

  test("one that lasts several days is under way from its first day to its last", () => {
    for (const today of ["2027-01-10", "2027-01-11", "2027-01-12"]) expect(nextRaceDays(anywhere("2027-01-10", "2027-01-12"), today)).toBe("กำลังจัดอยู่");
  });

  test("an entered race counts to the runner's own day, and says so while the event is on", () => {
    const own = entered("2027-01-12", "2027-01-10", "2027-01-12");
    expect(nextRaceDays(own, "2027-01-08")).toBe("อีก 4 วัน");
    expect(nextRaceDays(own, "2027-01-10")).toBe("กำลังจัดอยู่ · แข่งอีก 2 วัน");
    expect(nextRaceDays(own, "2027-01-12")).toBe("กำลังจัดอยู่ · แข่งวันนี้");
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

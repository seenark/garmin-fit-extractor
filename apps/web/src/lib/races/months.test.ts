import { expect, test } from "bun:test";
import { raceSections } from "./months";
import type { ListedRaceEvent } from "./types";

const event = (id: string, firstDate: string, lastDate = firstDate, past = false): ListedRaceEvent => ({
  id, name: id, firstDate, lastDate, province: "TH-20", country: null, city: null, venue: null, pin: null,
  surface: null, link: null, cover: null, version: 1, distances: [], mine: false, past,
});
const read = (events: ListedRaceEvent[], today: string) => raceSections(events, today).map((s) => [s.label, s.events.map((e) => e.id)]);

test("events are headed by the month of their first day, with the Buddhist year", () => {
  expect(read([event("a", "2026-12-31"), event("b", "2027-01-02"), event("c", "2027-01-30", "2027-02-01"), event("d", "2028-01-05")], "2026-12-01")).toEqual([
    ["ธันวาคม 2569", ["a"]],
    ["มกราคม 2570", ["b", "c"]],
    ["มกราคม 2571", ["d"]],
  ]);
});

test("a race that began before today and is still on is under today's month", () => {
  expect(read([event("running", "2026-12-30", "2027-01-02"), event("next", "2027-01-09")], "2027-01-01")).toEqual([["มกราคม 2570", ["running", "next"]]]);
});

test("past events share one heading, whatever their months", () => {
  const events = [event("ahead", "2027-03-01"), event("late", "2026-05-01", "2026-05-01", true), event("early", "2025-02-01", "2025-02-01", true)];
  expect(read(events, "2027-01-01")).toEqual([["มีนาคม 2570", ["ahead"]], ["ผ่านมาแล้ว", ["late", "early"]]]);
});

test("the past list is headed by month, newest first, by the day each race ended", () => {
  const events = [event("over", "2026-03-31", "2026-04-02", true), event("april", "2026-04-01", "2026-04-01", true), event("older", "2025-04-05", "2025-04-05", true)];
  expect(raceSections(events, "2027-01-01", true).map((s) => [s.label, s.events.map((e) => e.id)])).toEqual([
    ["เมษายน 2569", ["over", "april"]],
    ["เมษายน 2568", ["older"]],
  ]);
});

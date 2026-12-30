import { describe, expect, test } from "bun:test";
import { coversDay, dateRange, daysUntil, raceToday } from "./dates";
import { distanceLabel, distanceList, distanceName, parsePin, placeName, raceTime } from "./format";

describe("dateRange", () => {
  test("says each month and year once", () => {
    expect(dateRange("2027-01-12", "2027-01-12")).toBe("12 ม.ค. 2570");
    expect(dateRange("2027-01-12", "2027-01-13")).toBe("12–13 ม.ค. 2570");
    expect(dateRange("2027-01-31", "2027-02-01")).toBe("31 ม.ค. – 1 ก.พ. 2570");
    expect(dateRange("2026-12-30", "2027-01-02")).toBe("30 ธ.ค. 2569 – 2 ม.ค. 2570");
  });
  test("an event runs on its first and last day", () => {
    const event = { firstDate: "2027-01-12", lastDate: "2027-01-13" };
    expect(["2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14"].map((day) => coversDay(event, day))).toEqual([false, true, true, false]);
  });
});

test("distances read in kilometres, shortest first", () => {
  expect(distanceLabel(21097)).toBe("21.1 กม.");
  expect(distanceList([{ meters: 42195 }, { meters: 5000 }, { meters: 10000 }])).toBe("5 · 10 · 42.2 กม.");
});

test("a place is a province at home and city with country abroad", () => {
  expect(placeName({ venue: "หาดบางแสน", province: "TH-20", city: null, country: null })).toBe("หาดบางแสน · ชลบุรี");
  expect(placeName({ venue: null, province: null, city: "Kyoto", country: "Japan" })).toBe("Kyoto, Japan");
});

describe("parsePin", () => {
  const pin = { lat: 13.2838, lon: 100.9155 };
  test.each([
    "13.2838, 100.9155",
    "13.2838 100.9155",
    "https://www.google.com/maps/@13.2838,100.9155,15z",
    "https://maps.google.com/?q=13.2838,100.9155",
    "https://www.google.com/maps/search/?api=1&query=13.2838%2C100.9155",
    // The marker wins over where the map happened to be scrolled to.
    "https://www.google.com/maps/place/Bangsaen/@13.3,100.9,12z/data=!4m6!3m5!8m2!3d13.2838!4d100.9155",
  ])("reads %s", (text) => expect(parsePin(text)).toEqual(pin));
  test.each(["", "บางแสน", "https://maps.app.goo.gl/AbCdEf", "99, 200"])("refuses %s", (text) => expect(parsePin(text)).toBeNull());
});

test("HALF and FULL cover the measured courses, and times read as a clock", () => {
  expect([21_097, 21_340, 42_195, 10_000].map(distanceName)).toEqual(["HALF", "21.3K", "FULL", "10K"]);
  expect([2709, 6309, 59.6].map(raceTime)).toEqual(["45:09", "1:45:09", "1:00"]);
});

test("days until a race count from today in Bangkok", () => {
  const today = raceToday(new Date("2026-12-31T18:00:00Z"));
  expect(today).toBe("2027-01-01");
  expect([daysUntil("2027-01-03", today), daysUntil("2026-12-31", today)]).toEqual([2, -1]);
});

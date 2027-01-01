import { expect, test } from "bun:test";
import { raceListKey, raceQuery, validateRacesSearch } from "./list-store";

test("the past list is asked for and held apart from what is ahead", () => {
  expect(validateRacesSearch({ when: "past" }).when).toBe("past");
  expect(validateRacesSearch({ when: "ahead" }).when).toBeUndefined();
  expect(raceListKey(raceQuery({ when: "past", q: "a" }))).not.toBe(raceListKey(raceQuery({ q: "a" })));
});

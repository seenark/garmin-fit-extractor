import { expect, test } from "bun:test";
import data from "../year-wrap/provinces.json";
import { PROVINCES } from "./provinces";

test("every province the server can answer has the name the boundary data gives it", () => {
  expect(PROVINCES.map(([iso, name]) => ({ iso, name }))).toEqual(data.provinces.map(({ iso, name }) => ({ iso, name })));
});

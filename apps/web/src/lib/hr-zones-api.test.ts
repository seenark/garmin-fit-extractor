import { expect, test } from "bun:test";
import { parseHrEdges } from "./hr-zones-api";

test("parseHrEdges accepts 2-8 ascending whole bpm values and rejects the rest", () => {
  expect(parseHrEdges("120, 136 151")).toEqual([120, 136, 151]);
  for (const bad of ["", "120", "150, 140", "10, 100", "120.5, 140", "a, b", "30,40,50,60,70,80,90,100,110"]) expect(parseHrEdges(bad)).toBeNull();
});

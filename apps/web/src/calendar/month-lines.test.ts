import { expect, it } from "vitest";
import { wrappingRows } from "./month-lines";

it("gives the longest visible name a spare line without displacing any other event", () => {
  const rows = [{ title: "Swim" }, { title: "Brightside design review" }];
  expect([...wrappingRows(rows, 2)]).toEqual([]);
  expect([...wrappingRows(rows, 3)]).toEqual([1]);
  expect(wrappingRows(rows, 4).size).toBe(2);
});

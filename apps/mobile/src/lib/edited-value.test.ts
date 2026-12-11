import { expect, it } from "vitest";
import { EditedValue } from "./edited-value";

it("plan 385 §5: a change merges into the value as it is now; one that finishes later applies only in its session (Astra's review, 3)", () => {
  const v = new EditedValue({ text: "", pictures: [] as string[] });
  const picture = v.later();
  expect(picture.live()).toBe(true);
  v.change({ text: "Ana" });
  // typed while the picture was being made: kept, the picture added to it
  expect(picture.apply((now) => ({ pictures: [...now.pictures, "a"] }))).toEqual({ text: "Ana", pictures: ["a"] });
  const afterTheirs = v.later();
  v.replace({ text: "Theirs", pictures: [] });
  expect(afterTheirs.live()).toBe(false);
  expect(afterTheirs.apply(() => ({ pictures: ["b"] }))).toBe(false);
  const afterClose = v.later();
  v.end();
  expect(afterClose.live()).toBe(false);
  expect(afterClose.apply(() => ({ pictures: ["c"] }))).toBe(false);
  expect(v.current).toEqual({ text: "Theirs", pictures: [] });
});

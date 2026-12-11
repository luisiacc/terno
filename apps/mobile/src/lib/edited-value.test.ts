import { expect, it } from "vitest";
import { EditedValue } from "./edited-value";

it("plan 385 §5: a change merges into the value as it is now; one that finishes later applies only in its session (Astra's review, 3)", () => {
  const v = new EditedValue({ text: "", pictures: [] as string[] });
  const picture = v.later();
  v.change({ text: "Ana" });
  // typed while the picture was being made: kept, the picture added to it
  expect(picture((now) => ({ pictures: [...now.pictures, "a"] }))).toEqual({ text: "Ana", pictures: ["a"] });
  const afterTheirs = v.later();
  v.replace({ text: "Theirs", pictures: [] });
  expect(afterTheirs(() => ({ pictures: ["b"] }))).toBe(false);
  const afterClose = v.later();
  v.end();
  expect(afterClose(() => ({ pictures: ["c"] }))).toBe(false);
  expect(v.current).toEqual({ text: "Theirs", pictures: [] });
});

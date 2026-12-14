// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from "vitest";
import { installInputWay, openedByKey } from "./input-way";

const key = (key: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
const press = () => window.dispatchEvent(new Event("pointerdown", { bubbles: true }));

describe("what opened a surface: a key or a pointer (plan 460)", () => {
  beforeAll(() => installInputWay(window));

  it("a key just now opened it; a pointer press after it didn't", () => {
    key("c");
    expect(openedByKey()).toBe(true);
    press();
    expect(openedByKey()).toBe(false);
    key("Enter");
    expect(openedByKey()).toBe(true);
  });

  it("a modifier alone (⌘ held for a click) isn't a key", () => {
    press();
    key("Meta");
    key("Shift");
    expect(openedByKey()).toBe(false);
  });

  it("a key long ago didn't open what arrives now (a notification, a mailto: link)", () => {
    key("e");
    expect(openedByKey(performance.now() + 5000)).toBe(false);
  });
});

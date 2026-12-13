import { describe, expect, it, vi } from "vitest";
import { readerExit } from "./reader-exit";

const nav = (over: { focused?: boolean; canGoBack?: boolean } = {}) => ({
  focused: vi.fn(() => over.focused ?? true),
  canGoBack: vi.fn(() => over.canGoBack ?? true),
  back: vi.fn(),
  home: vi.fn(),
  felt: vi.fn(),
});

describe("readerExit (plan 436)", () => {
  it("goes back once, whichever way asks second: Back then an act's leaving pops one screen", () => {
    const n = nav();
    const exit = readerExit(n);
    exit(true);
    exit(false);
    exit(true);
    expect(n.back).toHaveBeenCalledTimes(1);
  });

  it("feels only the person's own Back", () => {
    const byHand = nav();
    readerExit(byHand)(true);
    expect(byHand.felt).toHaveBeenCalledTimes(1);
    const left = nav();
    readerExit(left)(false);
    expect(left.felt).not.toHaveBeenCalled();
    expect(left.back).toHaveBeenCalledTimes(1);
  });

  it("does nothing from behind, and can still leave once in front", () => {
    let front = false;
    const n = { ...nav(), focused: () => front };
    const exit = readerExit(n);
    exit(true);
    expect(n.back).not.toHaveBeenCalled();
    front = true;
    exit(true);
    expect(n.back).toHaveBeenCalledTimes(1);
  });

  it("with nothing under it (a deep link) goes to Mail, unfelt", () => {
    const n = nav({ canGoBack: false });
    readerExit(n)(true);
    expect(n.home).toHaveBeenCalledTimes(1);
    expect(n.back).not.toHaveBeenCalled();
    expect(n.felt).not.toHaveBeenCalled();
  });
});

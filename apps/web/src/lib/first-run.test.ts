// @vitest-environment jsdom
/** Plan 297: Help → Show Setup Again… walks the setup as a preview and leaves the real setup, and the look, as they were. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const updateAppearance = vi.fn(async () => null);
const call = vi.fn(async (_method: string, patch: object) => ({ ...getApp().settings, ...patch }));
vi.mock("~/lib/appearance", () => ({ updateAppearance, reconcileSettings: (next: unknown) => next }));
vi.mock("~/rpc/connection", () => ({ client: { call, on: () => () => {} } }));

const { confirmsPurchase, moveSetup, passOffer, previewSetup, saveSetting, STEP_KEY, useSetup, WITHOUT_PRO_KEY } = await import("./first-run");
const { NO_ATTEMPT } = await import("./connect-attempt");
const { getApp, setApp } = await import("~/state/app");

const LOOK = { layout: "split", design: "lumen", theme: "system", lightTheme: "github-light", darkTheme: "github-dark" };

beforeEach(() => {
  localStorage.setItem(STEP_KEY, "done");
  useSetup.setState({ place: "done", open: false, attempt: NO_ATTEMPT, withoutPro: false, preview: false, restore: null });
  setApp({ settings: { ...LOOK, uiSounds: false, density: "comfortable" } as never });
  updateAppearance.mockClear();
  call.mockClear();
});

describe("the setup's preview", () => {
  it("starts at the first step, moves without saving, and its end puts the setup and the look back as they were", () => {
    previewSetup();
    expect(useSetup.getState()).toMatchObject({ preview: true, place: "welcome" });
    moveSetup("look");
    moveSetup("pro");
    expect(useSetup.getState().place).toBe("pro");
    expect(localStorage.getItem(STEP_KEY)).toBe("done");
    moveSetup("done");
    expect(useSetup.getState()).toMatchObject({ preview: false, place: "done" });
    expect(localStorage.getItem(STEP_KEY)).toBe("done");
    // the Codex code review #3: the styles and colors picked in it don't stay
    expect(updateAppearance).toHaveBeenCalledWith(LOOK);
    expect(call).not.toHaveBeenCalled();
  });

  it("plan 501: click sounds turned on in it go off again with it", async () => {
    previewSetup();
    await saveSetting({ uiSounds: true });
    expect(getApp().settings!.uiSounds).toBe(true);
    moveSetup("done");
    expect(call).toHaveBeenLastCalledWith("settings.update", { uiSounds: false });
    expect(updateAppearance).toHaveBeenCalledWith(LOOK);
  });

  it("never reaches the account step: that ends it (the Codex code review #2)", () => {
    previewSetup();
    moveSetup("account");
    expect(useSetup.getState()).toMatchObject({ preview: false, place: "done" });
    expect(localStorage.getItem(STEP_KEY)).toBe("done");
  });

  it("doesn't open over the real setup, or twice (the Codex code review #4, #5, #8)", () => {
    useSetup.setState({ open: true, place: "look" });
    previewSetup();
    expect(useSetup.getState()).toMatchObject({ preview: false, place: "look" });
    useSetup.setState({ open: false, place: "done" });
    previewSetup();
    moveSetup("look");
    previewSetup();
    expect(useSetup.getState().place).toBe("look");
  });

  it("another window's setup doesn't move a preview", () => {
    previewSetup();
    localStorage.setItem(STEP_KEY, "account");
    window.dispatchEvent(new StorageEvent("storage", { key: STEP_KEY }));
    expect(useSetup.getState().place).toBe("welcome");
  });
});

describe("plan 501: the steps", () => {
  it("a step kept by an older Terno (its first, \"layout\") is the first one now", async () => {
    localStorage.setItem(STEP_KEY, "layout");
    window.dispatchEvent(new StorageEvent("storage", { key: STEP_KEY }));
    expect(useSetup.getState().place).toBe("welcome");
  });

  it("a setting that can't be saved stays as it was", async () => {
    call.mockRejectedValueOnce(new Error("no"));
    await saveSetting({ uiSounds: true });
    expect(getApp().settings!.uiSounds).toBe(false);
  });
});

describe("plan 498: whether the setup ends by confirming a purchase", () => {
  const plan = (claim?: "none" | "pending" | "paid") => ({ purchase: claim && { claim } }) as never;
  it("a paid one always; an open checkout, unless the offer was passed over after it", () => {
    expect([confirmsPurchase(plan("paid"), false), confirmsPurchase(plan("paid"), true)]).toEqual([true, true]);
    expect([confirmsPurchase(plan("pending"), false), confirmsPurchase(plan("pending"), true)]).toEqual([true, false]);
    expect([confirmsPurchase(plan("none"), false), confirmsPurchase(plan(), false)]).toEqual([false, false]);
    // Codex's second review: the month's checkout left open, the year's paid and Pro started: its welcome, not Start Pro
    expect(confirmsPurchase({ purchase: { claim: "pending", welcome: 1 } } as never, false)).toBe(false);
  });

  it("the answer is kept beside the step, reaches the other windows, and goes with the setup", () => {
    useSetup.setState({ place: "pro" });
    passOffer(true);
    expect([useSetup.getState().withoutPro, localStorage.getItem(WITHOUT_PRO_KEY)]).toEqual([true, "1"]);
    // Get Pro in another window
    localStorage.removeItem(WITHOUT_PRO_KEY);
    window.dispatchEvent(new StorageEvent("storage", { key: WITHOUT_PRO_KEY }));
    expect(useSetup.getState().withoutPro).toBe(false);
    passOffer(true);
    moveSetup("done");
    expect([useSetup.getState().withoutPro, localStorage.getItem(WITHOUT_PRO_KEY)]).toEqual([false, null]);
  });

  it("a preview's answer is nobody's", () => {
    previewSetup();
    passOffer(true);
    expect([useSetup.getState().withoutPro, localStorage.getItem(WITHOUT_PRO_KEY)]).toEqual([false, null]);
  });
});

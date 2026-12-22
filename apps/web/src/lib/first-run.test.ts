// @vitest-environment jsdom
/** Plan 297: Help → Show Setup Again… walks the setup as a preview and leaves the real setup, and the look, as they were. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const updateAppearance = vi.fn(async () => null);
const call = vi.fn(async (_method: string, patch: object) => ({ ...getApp().settings, ...patch }));
vi.mock("~/lib/appearance", () => ({ updateAppearance, reconcileSettings: (next: unknown) => next }));
let offered = true;
vi.mock("~/lib/ai", () => ({ todayOffered: () => offered }));
vi.mock("~/rpc/connection", () => ({ client: { call, on: () => () => {} } }));

const { beginOpening, confirmsPurchase, BOUGHT_KEY, endOpening, landAfterPurchase, leaveOffer, moveSetup, noteCheckout, passOffer, previewSetup, setClickSounds, STEP_KEY, useSetup, WITHOUT_PRO_KEY } = await import("./first-run");
const { NO_ATTEMPT } = await import("./connect-attempt");
const { getApp, setApp } = await import("~/state/app");

const LOOK = { layout: "split", design: "lumen", theme: "system", lightTheme: "github-light", darkTheme: "github-dark" };

beforeEach(() => {
  localStorage.setItem(STEP_KEY, "done");
  useSetup.setState({ place: "done", opening: false, open: false, attempt: NO_ATTEMPT, withoutPro: false, preview: false, restore: null });
  setApp({ settings: { ...LOOK, uiSounds: false, density: "comfortable" } as never });
  updateAppearance.mockClear();
  call.mockClear();
});

describe("plan 541: the opening", () => {
  it("begun, setup has begun: stored at once, so a reload or another window doesn't see it again; its end asks for nothing more", () => {
    localStorage.removeItem(STEP_KEY);
    useSetup.setState({ place: "welcome", opening: true });
    beginOpening();
    expect(localStorage.getItem(STEP_KEY)).toBe("welcome");
    expect(useSetup.getState().opening).toBe(true);
    endOpening();
    expect(useSetup.getState().opening).toBe(false);
    // seen in another window: not here
    useSetup.setState({ opening: true });
    window.dispatchEvent(new StorageEvent("storage", { key: STEP_KEY }));
    expect(useSetup.getState()).toMatchObject({ opening: false, place: "welcome" });
  });

  it("the setup's preview shows it too, and stores nothing", () => {
    previewSetup();
    expect(useSetup.getState().opening).toBe(true);
    endOpening();
    expect(useSetup.getState()).toMatchObject({ opening: false, preview: true });
    expect(localStorage.getItem(STEP_KEY)).toBe("done");
  });
});

describe("a build that doesn't sell Pro", () => {
  it("goes on from Pro's steps; a preview shows them, and ended on one of them it leaves the real setup done (Codex code review of plan 541, #4)", () => {
    useSetup.setState({ place: "matters" });
    leaveOffer(true);
    expect(useSetup.getState().place).toBe("matters");
    leaveOffer(false);
    expect(useSetup.getState().place).toBe("look");

    moveSetup("done");
    previewSetup();
    moveSetup("matters");
    leaveOffer(false);
    expect(useSetup.getState().place).toBe("matters");
    moveSetup("done");
    leaveOffer(false);
    expect(useSetup.getState().place).toBe("done");
    expect(localStorage.getItem(STEP_KEY)).toBe("done");
  });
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

  it("plan 501: click sounds turned on in it are its own: never saved, gone with it (Codex's code review: a reload kept them)", () => {
    previewSetup();
    expect(useSetup.getState().sounds).toBe(false);
    setClickSounds(true);
    expect(useSetup.getState().sounds).toBe(true);
    moveSetup("done");
    expect(useSetup.getState().sounds).toBeNull();
    expect(call).not.toHaveBeenCalled();
    expect(getApp().settings!.uiSounds).toBe(false);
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

  it("click sounds are saved as Settings saves them; one that can't be stays as it was", async () => {
    call.mockRejectedValueOnce(new Error("no"));
    setClickSounds(true);
    await vi.waitFor(() => expect(call).toHaveBeenCalledWith("settings.update", { uiSounds: true }));
    expect(getApp().settings!.uiSounds).toBe(false);
    setClickSounds(true);
    await vi.waitFor(() => expect(getApp().settings!.uiSounds).toBe(true));
  });
});

describe("plan 501: where Terno opens after Pro started (Codex's code review #2, #4, #5)", () => {
  const land = async (firstScreen: "inbox" | "whatMatters" | null) => {
    setApp({ settings: { ...getApp().settings!, firstScreen }, today: false });
    await landAfterPurchase();
    return [getApp().settings!.firstScreen, getApp().today];
  };
  beforeEach(() => {
    localStorage.removeItem(BOUGHT_KEY);
    offered = true;
  });

  it("bought from setup, however late it's paid: on What matters, unless it was answered; once", async () => {
    useSetup.setState({ open: true, place: "pro" });
    noteCheckout();
    moveSetup("done");
    useSetup.setState({ open: false });
    // another opened from Settings since: either may be the one that's paid
    noteCheckout();
    // a checkout open and unpaid decides nothing
    expect(call).not.toHaveBeenCalled();
    expect(await land(null)).toEqual(["whatMatters", true]);
    expect(await land(null)).toEqual([null, false]);
    localStorage.setItem(BOUGHT_KEY, "1");
    expect(await land("inbox")).toEqual(["inbox", false]);
  });

  it("bought anywhere else, Settings over the setup too: nothing moves, nothing is answered", async () => {
    noteCheckout();
    useSetup.setState({ open: true, place: "look" });
    setApp({ dialog: "settings" });
    noteCheckout();
    useSetup.setState({ open: false });
    setApp({ dialog: null });
    expect(await land(null)).toEqual([null, false]);
    // answered already: where they are stays
    localStorage.setItem(BOUGHT_KEY, "1");
    expect(await land("whatMatters")).toEqual(["whatMatters", false]);
    // a preview of setup sells nothing
    previewSetup();
    noteCheckout();
    expect(localStorage.getItem(BOUGHT_KEY)).toBeNull();
  });

  it("with What matters not offered (AI off), the answer is kept and the Inbox stays", async () => {
    localStorage.setItem(BOUGHT_KEY, "1");
    offered = false;
    expect(await land(null)).toEqual(["whatMatters", false]);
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

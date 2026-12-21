// @vitest-environment jsdom
/** Plan 297: the sidebar's Pro box: shown only where the offer applies, gone for good once dismissed, in every window. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
const call = vi.fn(async () => ({ ok: true }));
vi.mock("~/rpc/connection", () => ({ client: { call, on: () => () => {}, connectionVersion: 1 } }));
const openSettings = vi.fn();
vi.mock("~/lib/settings-place", async (orig) => ({ ...(await orig<object>()), openSettings }));

const { ProOfferCard, ProUpgradePrompt } = await import("./pro-offer-card");
const { PRO_BOX_KEY, useProBox } = await import("~/lib/pro-offer");
const { useApp } = await import("~/state/app");
const { PRO_BOX_MESSAGE_KEY, ROTATE_AFTER_MS, resetProBoxRotation } = await import("~/lib/pro-box-rotation");

const host = document.createElement("div");
document.body.append(host);
// plan 432: the footer's first control, where focus falls when a card goes
const footer = document.createElement("button");
footer.dataset.testid = "open-ask";
document.body.append(footer);
const root = createRoot(host);
const card = () => host.querySelector<HTMLElement>("[data-testid=pro-offer]");
const OWNER = { email: "ana@example.com" } as never;
const PRO = { id: "pro", rank: 10, name: null, tagline: null, benefits: null, monthly: { amount: 15, currency: "USD" }, yearly: null };
const PLUS = { id: "pro_plus", rank: 20, name: "Pro+", tagline: "For heavy use", benefits: ["Four times the AI"], monthly: { amount: 30, currency: "USD" }, yearly: { amount: 288, currency: "USD" } };
const OFFER = { plan: { tier: "free" as const }, offer: { available: true, tiers: [PRO], revision: 1 } };

async function show(state: Record<string, unknown> = {}) {
  await act(async () => {
    useApp.setState({ plan: OFFER, owner: OWNER, demo: false, devAi: null, settings: { devAi: false } as never, ...state });
    root.render(<ProOfferCard />);
  });
}

beforeEach(() => {
  localStorage.clear();
  useProBox.setState({ dismissed: false });
  resetProBoxRotation();
  call.mockClear();
});

describe("ProOfferCard", () => {
  it("plan 505: not shown while AI is hidden, and there again once it isn't", async () => {
    await show({ settings: { devAi: false, hideAi: true, ai: { hidden: true } } as never });
    expect(card()).toBeNull();
    await show();
    expect(card()).not.toBeNull();
  });

  it("says what Pro does and offers it; plan 348: Get Pro opens Pro's offer in its own dialog, never a checkout", async () => {
    openSettings.mockClear();
    await show();
    expect(shown()!.textContent).toBe("Only see what matters.Pro shows you the emails that actually need your attention, and when.");
    const get = host.querySelector<HTMLButtonElement>("[data-testid=pro-offer-get]")!;
    // the owner (2026-12-01): no price on the box's button
    expect(get.textContent).toBe("Get Pro");
    await act(async () => get.click());
    expect(useApp.getState().dialog).toBe("proOffer");
    expect(openSettings).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalledWith("plan.checkout", expect.anything());
    useApp.setState({ dialog: null });
  });

  it("plan 348 (the Codex critique #1–3): a purchase under way is My Account's, which carries it on", async () => {
    for (const purchase of [
      { claim: "pending", account: null, signInAgain: false, aiConsent: false },
      { claim: "none", account: "ana@example.com", signInAgain: true, aiConsent: false },
    ]) {
      openSettings.mockClear();
      await show({ plan: { ...OFFER, purchase }, dialog: null });
      await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=pro-offer-get]")!.click());
      expect(openSettings, JSON.stringify(purchase)).toHaveBeenCalledWith("account");
      expect(useApp.getState().dialog).toBeNull();
    }
    // paid and starting: no box at all (the offer's rule), so nothing to open
    await show({ plan: { ...OFFER, purchase: { claim: "paid", account: "ana@example.com", signInAgain: false, aiConsent: false } } });
    expect(card()).toBeNull();
  });

  it("plan 307 (Codex review #1): a checkout for another interval asked while one opens waits for it, then opens its own", async () => {
    const { checkout } = await import("~/lib/pro-offer");
    let release!: () => void;
    call.mockImplementationOnce(() => new Promise((r) => (release = () => r({ ok: true }))));
    const yearly = checkout("year");
    const monthly = checkout("month");
    await act(async () => {});
    expect(call.mock.calls).toEqual([["plan.checkout", { interval: "year" }]]);
    release();
    await act(async () => {
      await yearly;
      await monthly;
    });
    expect(call.mock.calls).toEqual([
      ["plan.checkout", { interval: "year" }],
      ["plan.checkout", { interval: "month" }],
    ]);
  });

  it("plan 307, 348: with a yearly price too, the dialog is where the two are chosen", async () => {
    openSettings.mockClear();
    await show({ plan: { ...OFFER, offer: { ...OFFER.offer, tiers: [{ ...PRO, yearly: { amount: 144, currency: "USD" } }] } }, dialog: null });
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=pro-offer-get]")!.click());
    expect(useApp.getState().dialog).toBe("proOffer");
    expect(openSettings).not.toHaveBeenCalled();
    useApp.setState({ dialog: null });
  });

  it("isn't there with no offer, on Pro, under Dev mode's Pro AI or in a demo", async () => {
    for (const state of [
      { plan: { ...OFFER, offer: { available: false, tiers: [], revision: null } } },
      // plan 308: a catalog with nothing on sale
      { plan: { ...OFFER, offer: { available: true, tiers: [], revision: 2 } } },
      { plan: { ...OFFER, plan: { tier: "pro", renews: true, periodEnd: null, tierId: "pro", name: null, interval: "month" } } },
      { devAi: { anthropic: true, openai: false, jev: false }, settings: { devAi: true } },
      { demo: true },
      // plan 347: a dev demo's stand-in sells a simulated Pro, from My Account only
      { demo: true, plan: { ...OFFER, offer: { ...OFFER.offer, standIn: true } } },
    ]) {
      await show(state);
      expect(card(), JSON.stringify(state)).toBeNull();
    }
  });

  it("dismissed, it goes at once and stays gone; focus that was in it moves to the footer (plan 432: Ask)", async () => {
    await show();
    const close = host.querySelector<HTMLButtonElement>("[data-testid=pro-offer-dismiss]")!;
    close.focus();
    await act(async () => close.click());
    expect(card()).toBeNull();
    expect(localStorage.getItem(PRO_BOX_KEY)).toBe("dismissed");
    expect(document.activeElement).toBe(footer);
  });

  it("plan 308, 348: with more than one plan sold, the dialog is where the plan is chosen, never a checkout", async () => {
    openSettings.mockClear();
    await show({ plan: { ...OFFER, offer: { available: true, tiers: [PRO, PLUS], revision: 4 } }, dialog: null });
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=pro-offer-get]")!.click());
    expect(useApp.getState().dialog).toBe("proOffer");
    expect(openSettings).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalledWith("plan.checkout", expect.anything());
    useApp.setState({ dialog: null });
  });

  it("plan 308: a checkout for another plan asked while one opens waits for it, then opens its own", async () => {
    const { checkout } = await import("~/lib/pro-offer");
    let release!: () => void;
    call.mockImplementationOnce(() => new Promise((r) => (release = () => r({ ok: true }))));
    const plus = checkout("month", "pro_plus");
    const pro = checkout("month", "pro");
    await act(async () => {});
    release();
    await act(async () => {
      await plus;
      await pro;
    });
    expect(call.mock.calls).toEqual([
      ["plan.checkout", { interval: "month", tier: "pro_plus" }],
      ["plan.checkout", { interval: "month", tier: "pro" }],
    ]);
  });

  it("another window's dismissal reaches this one", async () => {
    await show();
    await act(async () => {
      localStorage.setItem(PRO_BOX_KEY, "dismissed");
      window.dispatchEvent(new StorageEvent("storage", { key: PRO_BOX_KEY }));
    });
    expect(card()).toBeNull();
  });
});

describe("ProUpgradePrompt (plan 308)", () => {
  const SUB = { tier: "pro" as const, renews: true, periodEnd: null, tierId: "pro", name: null, interval: "month" as const };
  const prompt = () => host.querySelector<HTMLElement>("[data-testid=pro-upgrade-prompt]");
  async function showPrompt(plan: Record<string, unknown>, managed: { state: string; pausedUntil: number | null } = { state: "on", pausedUntil: null }) {
    await act(async () => {
      useApp.setState({ plan: { plan: SUB, offer: { available: true, tiers: [PRO, PLUS], revision: 4 }, ...plan } as never, owner: OWNER, demo: false, settings: { devAi: false, ai: { managed } } as never });
      root.render(<ProUpgradePrompt />);
    });
  }

  it("shows only when the server suggested it and a plan up is sold; See opens My Account; × dismisses it in the backend", async () => {
    await showPrompt({ upgrade: PLUS });
    expect(prompt()).toBeNull();
    await showPrompt({ suggestUpgrade: true });
    expect(prompt()).toBeNull();
    // the owner (2026-11-29): what stops when it runs out, and until when
    const renews = new Date(2026, 11, 1, 12).getTime();
    await showPrompt({ upgrade: PLUS, suggestUpgrade: true, aiRenews: renews });
    expect(prompt()!.textContent).toContain("You’ve used most of this month’s Terno AI");
    expect(prompt()!.textContent).toContain("When it runs out, What matters, follow-ups and the other AI features stop until December\u00a01. Pro+ gives you more.");
    openSettings.mockClear();
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=pro-upgrade-prompt-see]")!.click());
    expect(openSettings).toHaveBeenCalledWith("account");
    const close = host.querySelector<HTMLButtonElement>("[data-testid=pro-upgrade-prompt-dismiss]")!;
    close.focus();
    await act(async () => close.click());
    expect(call).toHaveBeenCalledWith("plan.dismissHint", {});
    expect(document.activeElement).toBe(footer);
  });

  it("the owner (2026-11-29): at the allowance it says AI is paused until the date, with or without a plan up, and hides until that pause ends", async () => {
    const until = Date.now() + 5 * 24 * 60 * 60_000;
    const date = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "long" }).format(until).replace(/ /g, "\u00a0");
    await showPrompt({}, { state: "paused", pausedUntil: until });
    expect(prompt()!.dataset.state).toBe("paused");
    expect(prompt()!.textContent).toContain(`Terno AI is paused until ${date}`);
    expect(prompt()!.textContent).toContain("What matters, follow-ups, summaries and Reply ready stop until then. Your mail is fine.");
    expect(host.querySelector("[data-testid=pro-upgrade-prompt-see]")).toBeNull();
    await showPrompt({ upgrade: PLUS }, { state: "paused", pausedUntil: until });
    expect(prompt()!.textContent).toContain("Pro+ gives you more.");
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=pro-upgrade-prompt-dismiss]")!.click());
    expect(prompt()).toBeNull();
    // another pause shows again
    await showPrompt({ upgrade: PLUS }, { state: "paused", pausedUntil: until + 30 * 24 * 60 * 60_000 });
    expect(prompt()!.dataset.state).toBe("paused");
  });
});

/** the message the card shows (the others sit invisible in the same cell, holding its height) */
function shown() {
  const all = [...host.querySelectorAll<HTMLElement>("[data-testid=pro-offer-message] > div")];
  const visible = all.filter((el) => !el.classList.contains("invisible"));
  expect(visible).toHaveLength(1);
  return visible[0];
}
const animated = () => shown()!.classList.contains("animate-in");
const stored = () => JSON.parse(localStorage.getItem(PRO_BOX_MESSAGE_KEY) ?? "null") as { id: string; seen: number } | null;
const MIN = 60_000;

describe("ProOfferCard's rotation (plan 334)", () => {
  let focused = true;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
    focused = true;
    vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
    host.removeAttribute("aria-hidden");
  });
  afterEach(async () => {
    await act(async () => root.render(<></>));
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const advance = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
  const focus = (on: boolean) =>
    act(async () => {
      focused = on;
      window.dispatchEvent(new Event(on ? "focus" : "blur"));
    });

  it("first shows “What matters”, without motion, and moves on after an hour seen, in view, with it", async () => {
    await show();
    expect(shown()!.textContent).toContain("Only see what matters.");
    expect(animated()).toBe(false);
    await advance(ROTATE_AFTER_MS - 1);
    expect(shown()!.textContent).toContain("Only see what matters.");
    await advance(1);
    expect(shown()!.textContent).toContain("Who’s waiting on you?");
    expect(animated()).toBe(true);
    expect(stored()).toEqual({ id: "waiting", seen: 0 });
  });

  it("counts only seen time: 59 minutes then away keeps it, and the last minute runs when the user is back", async () => {
    await show();
    await advance(59 * MIN);
    await focus(false);
    expect(stored()).toEqual({ id: "whatMatters", seen: 59 * MIN });
    // nothing runs while away
    expect(vi.getTimerCount()).toBe(0);
    await advance(5 * ROTATE_AFTER_MS);
    expect(shown()!.textContent).toContain("Only see what matters.");
    await focus(true);
    await advance(MIN - 1);
    expect(shown()!.textContent).toContain("Only see what matters.");
    await advance(1);
    expect(shown()!.textContent).toContain("Who’s waiting on you?");
    expect(animated()).toBe(true);
  });

  it("with the hour already banked, it changes the moment the card is seen again", async () => {
    localStorage.setItem(PRO_BOX_MESSAGE_KEY, JSON.stringify({ id: "replies", seen: ROTATE_AFTER_MS }));
    resetProBoxRotation();
    focused = false;
    await show();
    expect(shown()!.textContent).toContain("Your reply, drafted.");
    await focus(true);
    expect(shown()!.textContent).toContain("Did they ever reply?");
    expect(animated()).toBe(true);
  });

  it("a card covered by a page or dialog isn't seen: no time counts and no timer runs", async () => {
    await show();
    await advance(10 * MIN);
    await act(async () => host.setAttribute("aria-hidden", "true"));
    expect(stored()).toEqual({ id: "whatMatters", seen: 10 * MIN });
    expect(vi.getTimerCount()).toBe(0);
    await advance(3 * ROTATE_AFTER_MS);
    expect(shown()!.textContent).toContain("Only see what matters.");
    await act(async () => host.removeAttribute("aria-hidden"));
    await advance(50 * MIN);
    expect(shown()!.textContent).toContain("Who’s waiting on you?");
  });

  it("another window's rotation shows here without motion, and gets its own hour here", async () => {
    await show();
    await advance(20 * MIN);
    await act(async () => {
      localStorage.setItem(PRO_BOX_MESSAGE_KEY, JSON.stringify({ id: "followups", seen: 0 }));
      window.dispatchEvent(new StorageEvent("storage", { key: PRO_BOX_MESSAGE_KEY }));
    });
    expect(shown()!.textContent).toContain("Did they ever reply?");
    expect(animated()).toBe(false);
    // the 20 minutes were for the message no longer shown: they don't count for this one
    expect(stored()).toEqual({ id: "followups", seen: 0 });
    await advance(ROTATE_AFTER_MS - 1);
    expect(shown()!.textContent).toContain("Did they ever reply?");
    await advance(1);
    expect(shown()!.textContent).toContain("Newsletters, in brief.");
  });

  it("Codex review #2: progress banked by another window as this one takes focus brings the change forward", async () => {
    await show();
    await advance(MIN);
    // the window left behind banks 58 minutes of the same message
    await act(async () => {
      localStorage.setItem(PRO_BOX_MESSAGE_KEY, JSON.stringify({ id: "whatMatters", seen: 58 * MIN }));
      window.dispatchEvent(new StorageEvent("storage", { key: PRO_BOX_MESSAGE_KEY }));
    });
    // this window's minute goes on top of theirs, once, and the last minute is counted from there, not a new hour
    expect(stored()).toEqual({ id: "whatMatters", seen: 59 * MIN });
    await advance(MIN - 1);
    expect(shown()!.textContent).toContain("Only see what matters.");
    expect(stored()).toEqual({ id: "whatMatters", seen: 59 * MIN });
    await advance(1);
    expect(shown()!.textContent).toContain("Who’s waiting on you?");
  });

  it("Codex review #3: progress cleared elsewhere starts the hour again", async () => {
    localStorage.setItem(PRO_BOX_MESSAGE_KEY, JSON.stringify({ id: "whatMatters", seen: 59 * MIN }));
    resetProBoxRotation();
    await show();
    await act(async () => {
      localStorage.clear();
      window.dispatchEvent(new StorageEvent("storage", { key: null }));
    });
    await advance(2 * MIN);
    expect(shown()!.textContent).toContain("Only see what matters.");
    await advance(58 * MIN);
    expect(shown()!.textContent).toContain("Who’s waiting on you?");
  });

  it("Codex review #1: the timer reads focus itself, so an hour ending just as focus goes doesn't change it unseen", async () => {
    await show();
    await advance(59 * MIN);
    // focus is gone before the blur event is handled
    focused = false;
    await advance(MIN);
    expect(shown()!.textContent).toContain("Only see what matters.");
    expect(vi.getTimerCount()).toBe(0);
    expect(stored()).toEqual({ id: "whatMatters", seen: ROTATE_AFTER_MS });
    // it changes when the user is back
    await focus(true);
    expect(shown()!.textContent).toContain("Who’s waiting on you?");
  });

  it("Codex review #4: a card mounted under a page with the hour banked waits for the page to close", async () => {
    localStorage.setItem(PRO_BOX_MESSAGE_KEY, JSON.stringify({ id: "followups", seen: ROTATE_AFTER_MS }));
    resetProBoxRotation();
    host.setAttribute("aria-hidden", "true");
    await show();
    expect(shown()!.textContent).toContain("Did they ever reply?");
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => host.removeAttribute("aria-hidden"));
    expect(shown()!.textContent).toContain("Newsletters, in brief.");
  });

  it("Codex review #5: leaving the page banks the stretch so far", async () => {
    await show();
    await advance(30 * MIN);
    await act(async () => void window.dispatchEvent(new Event("pagehide")));
    expect(stored()).toEqual({ id: "whatMatters", seen: 30 * MIN });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("Codex review #6: a message this window turned to doesn't animate again when another window cycles back to it", async () => {
    await show();
    await advance(ROTATE_AFTER_MS);
    expect(animated()).toBe(true);
    await act(async () => {
      localStorage.setItem(PRO_BOX_MESSAGE_KEY, JSON.stringify({ id: "waiting", seen: 0 }));
      window.dispatchEvent(new StorageEvent("storage", { key: PRO_BOX_MESSAGE_KEY }));
    });
    expect(shown()!.textContent).toContain("Who’s waiting on you?");
    expect(animated()).toBe(false);
  });

  it("Codex review #7: a good read stays the fallback when storage fails later", async () => {
    localStorage.setItem(PRO_BOX_MESSAGE_KEY, JSON.stringify({ id: "followups", seen: 40 * MIN }));
    resetProBoxRotation();
    await show();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("gone");
    });
    await advance(20 * MIN);
    expect(shown()!.textContent).toContain("Newsletters, in brief.");
  });

  it("with storage refusing writes, it still rotates for the session", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    await show();
    await advance(ROTATE_AFTER_MS);
    expect(shown()!.textContent).toContain("Who’s waiting on you?");
    await advance(ROTATE_AFTER_MS);
    expect(shown()!.textContent).toContain("Your reply, drafted.");
  });

  const unread = (n: number) => act(async () => useApp.setState((s) => ({ counts: { ...s.counts, inboxUnread: n } })));

  it("with enough unread mail it leads with the user's own count, live, and gives way quietly when the pile is gone", async () => {
    await show({ counts: { inboxUnread: 47, inboxUnreadByAccount: {}, categoryUnread: {}, categoryTotal: {}, categorySuggestions: {} } });
    expect(shown()!.textContent).toBe("47 unread.Pro shows you the few that need you, and when.");
    await unread(1204);
    expect(shown()!.textContent).toContain("1,204 unread.");
    // 59 minutes on it, then read down to a handful while it's seen: the next message, without motion, with its own
    // hour (Codex: not the 59 minutes the count had)
    await advance(59 * MIN);
    await unread(5);
    expect(shown()!.textContent).toContain("Only see what matters.");
    expect(animated()).toBe(false);
    expect(stored()).toEqual({ id: "whatMatters", seen: 0 });
    await advance(ROTATE_AFTER_MS - 1);
    expect(shown()!.textContent).toContain("Only see what matters.");
    await advance(1);
    expect(shown()!.textContent).toContain("Who’s waiting on you?");
  });

  it("the rotation comes back to the count only while there's enough unread, and only at the hour", async () => {
    localStorage.setItem(PRO_BOX_MESSAGE_KEY, JSON.stringify({ id: "digest", seen: 59 * MIN }));
    resetProBoxRotation();
    await show({ counts: { inboxUnread: 3, inboxUnreadByAccount: {}, categoryUnread: {}, categoryTotal: {}, categorySuggestions: {} } });
    await advance(MIN);
    expect(shown()!.textContent).toContain("Only see what matters.");
    localStorage.setItem(PRO_BOX_MESSAGE_KEY, JSON.stringify({ id: "digest", seen: 58 * MIN }));
    await act(async () => void window.dispatchEvent(new StorageEvent("storage", { key: PRO_BOX_MESSAGE_KEY })));
    // the pile grows: the digest keeps its place until its hour is in (Codex: not the count a minute early)
    await unread(20);
    expect(shown()!.textContent).toContain("Newsletters, in brief.");
    await advance(2 * MIN - 1);
    expect(shown()!.textContent).toContain("Newsletters, in brief.");
    await advance(1);
    expect(shown()!.textContent).toContain("20 unread.");
    expect(animated()).toBe(true);
  });
});

import type { Account } from "@terno/core";
import { describe, expect, it, vi } from "vitest";
import type { PlanState } from "@terno/core";
import { afterIntro, CONNECT_IDLE, PREVIEW_WAY, WELCOME_WAY, connectChoice, connectFlow, connectFlowOf, offersPro, onboardingRecordOf, onboardingStart, PRO_STEP_BUILT, proStepNext, type ConnectState } from "./onboarding";
import { landsOnMail, type Connected } from "./sign-in";

vi.mock("../host/sign-in-sheet", () => ({ SIGN_IN_CLOSED: "mobile.signIn.closed" }));

describe("plan 386: the onboarding record", () => {
  it("reads what was written, and anything else as a phone that hasn't seen the intro", () => {
    expect(onboardingRecordOf(JSON.stringify({ introSeen: true }))).toEqual({ introSeen: true, mailShown: false, proHandedOff: false });
    expect(onboardingRecordOf(JSON.stringify({ introSeen: false, mailShown: true }))).toEqual({ introSeen: false, mailShown: true, proHandedOff: false });
    expect(onboardingRecordOf(JSON.stringify({ introSeen: true, proHandedOff: true }))).toEqual({ introSeen: true, mailShown: false, proHandedOff: true });
    for (const text of [null, "", "{", "null", "[]", JSON.stringify({ introSeen: "yes", mailShown: 1, proHandedOff: "true" }), JSON.stringify({ other: 1 })]) expect(onboardingRecordOf(text)).toEqual({ introSeen: false, mailShown: false, proHandedOff: false });
  });
});

describe("plan 386: where Welcome opens", () => {
  const none = { introSeen: false, mailShown: false, sampleKept: false };
  it("on the intro the first time, and on Add your mail once seen", () => {
    expect(onboardingStart(none)).toBe("intro");
    expect(onboardingStart({ ...none, introSeen: true })).toBe("addMail");
  });

  it("on Add your mail without a record when the person has been past Welcome (Astra's review 6)", () => {
    // left the sample mail, or removed the last account: this install showed mail
    expect(onboardingStart({ ...none, mailShown: true })).toBe("addMail");
    // an install from before the record, with sample mail opened
    expect(onboardingStart({ ...none, sampleKept: true })).toBe("addMail");
  });

  it("page 2's Continue goes to the Pro step when it's offered, otherwise to Add your mail", () => {
    expect(afterIntro({ offerPro: false })).toBe("addMail");
    expect(afterIntro({ offerPro: true })).toBe("pro");
  });

  it("once the Pro step handed a purchase off, Add your mail even while the plan still offers Pro (Astra's code review of step 3, 2)", () => {
    expect(afterIntro({ offerPro: true, proHandedOff: true })).toBe("addMail");
    expect(afterIntro({ offerPro: false, proHandedOff: true })).toBe("addMail");
    expect(afterIntro({ offerPro: true, proHandedOff: false })).toBe("pro");
  });
});

describe("plan 386 §3: whether page 2's Continue offers Pro", () => {
  const tier = { id: "pro", rank: 10, name: null, tagline: null, benefits: null, monthly: null, yearly: null };
  const free = { plan: { tier: "free" }, offer: { available: true, tiers: [tier], revision: null }, purchase: { claim: "none", account: null, signInAgain: false, aiConsent: false } } as unknown as PlanState;
  it("built, iOS with StoreKit, a catalog that sells, Free with nothing paid waiting: the Pro step", () => {
    expect(PRO_STEP_BUILT).toBe(true);
    expect(offersPro(free, { storeKit: true })).toBe(true);
    expect(afterIntro({ offerPro: offersPro(free, { storeKit: true }) })).toBe("pro");
  });

  it("anything else goes straight to Add your mail", () => {
    // not built, no StoreKit (Android), no plan yet
    expect(offersPro(free, { storeKit: true, built: false })).toBe(false);
    expect(offersPro(free, { storeKit: false })).toBe(false);
    expect(offersPro(undefined, { storeKit: true })).toBe(false);
    // a catalog that sells nothing, a dev run's stand-in, a purchase already paid (bought, then Back past Add your mail)
    expect(offersPro({ ...free, offer: { ...free.offer, available: false } }, { storeKit: true })).toBe(false);
    expect(offersPro({ ...free, offer: { ...free.offer, tiers: [] } }, { storeKit: true })).toBe(false);
    expect(offersPro({ ...free, offer: { ...free.offer, standIn: true } }, { storeKit: true })).toBe(false);
    expect(offersPro({ ...free, purchase: { ...free.purchase!, claim: "paid" } }, { storeKit: true })).toBe(false);
    expect(offersPro({ ...free, plan: { tier: "pro" } } as unknown as PlanState, { storeKit: true })).toBe(false);
  });
});

describe("plan 400: Welcome's steps and Show Setup Again's", () => {
  const free = { plan: { tier: "free" }, offer: { available: true, tiers: [{ id: "pro" }], revision: null }, purchase: { claim: "none", account: null, signInAgain: false, aiConsent: false } } as unknown as PlanState;
  const pro = { ...free, plan: { tier: "pro" } } as unknown as PlanState;
  it("each under its own route", () => {
    expect(WELCOME_WAY.route("add-mail")).toBe("/welcome/add-mail");
    expect(PREVIEW_WAY.route("pro")).toBe("/setup/pro");
    expect([WELCOME_WAY.preview, PREVIEW_WAY.preview]).toEqual([false, true]);
  });

  it("Welcome offers Pro as page 2's Continue decides it; the preview wherever the build sells it", () => {
    expect(WELCOME_WAY.offerPro(free, { storeKit: true, proHandedOff: false })).toBe(true);
    expect(WELCOME_WAY.offerPro(free, { storeKit: true, proHandedOff: true })).toBe(false);
    expect(WELCOME_WAY.offerPro(pro, { storeKit: true, proHandedOff: false })).toBe(false);
    // plan 505: the last account removed with AI hidden
    expect(WELCOME_WAY.offerPro(free, { storeKit: true, proHandedOff: false, aiHidden: true })).toBe(false);
    expect(PREVIEW_WAY.offerPro(pro, { storeKit: true, proHandedOff: true })).toBe(true);
    expect(PREVIEW_WAY.offerPro(undefined, { storeKit: true, proHandedOff: false })).toBe(true);
    expect(PREVIEW_WAY.offerPro(free, { storeKit: false, proHandedOff: false })).toBe(false);
    expect(PREVIEW_WAY.offerPro(free, { storeKit: true, proHandedOff: false, built: false })).toBe(false);
  });
});

describe("plan 386 §3: what the Pro step does with a purchase's result (Astra's review, 1 and 3)", () => {
  it("a purchase made goes on to Add your mail with its line: received, never \"Pro is on\" (no account yet)", () => {
    expect(proStepNext({ outcome: "pro", error: null }, "buy")).toEqual({ kind: "onward", line: "mobile.onboarding.pro.received", confirmed: true });
    // Terno's word to come, or waiting for approval: on to Add your mail, without the success haptic (nothing confirmed)
    expect(proStepNext({ outcome: "later", error: null }, "buy")).toEqual({ kind: "onward", line: "mobile.onboarding.pro.later", confirmed: false });
    expect(proStepNext({ outcome: "pending", error: null }, "buy")).toEqual({ kind: "onward", line: "mobile.onboarding.pro.pending", confirmed: false });
  });

  it("Restore that found a subscription Terno couldn't confirm yet says so, never as a new purchase (Astra's code review of step 3, 3)", () => {
    expect(proStepNext({ outcome: "later", error: null }, "restore")).toEqual({ kind: "onward", line: "mobile.onboarding.pro.restoreLater", confirmed: false });
    expect(proStepNext({ outcome: "pro", error: null }, "restore")).toEqual({ kind: "onward", line: "mobile.onboarding.pro.received", confirmed: true });
  });

  it("a closed sheet stays, silent; anything else stays with its line under the buttons", () => {
    for (const action of ["buy", "restore"] as const) {
      expect(proStepNext({ outcome: null, error: null }, action)).toEqual({ kind: "stay", line: null });
      expect(proStepNext({ outcome: null, error: "Terno’s server can’t be reached." }, action)).toEqual({ kind: "stay", line: { said: "Terno’s server can’t be reached." } });
      expect(proStepNext({ outcome: "none", error: null }, action)).toEqual({ kind: "stay", line: { key: "mobile.onboarding.pro.none" } });
      expect(proStepNext({ outcome: "none", error: null }, action, true)).toEqual({ kind: "stay", line: { key: "mobile.pro.apple.none" } });
      for (const outcome of ["linked", "ended", "refused"] as const) expect(proStepNext({ outcome, error: null }, action)).toEqual({ kind: "stay", line: { key: `mobile.pro.apple.${outcome}` } });
    }
  });
});

describe("plan 386: what this build can connect (Astra's review 8)", () => {
  const oauth = { google: "1-x.apps.googleusercontent.com", microsoft: "aa6a", androidSignatureHash: null };
  it("iOS: Google and Microsoft with their clients; a missing client is left out", () => {
    expect(connectChoice({ os: "ios", oauth, imap: false })).toEqual({ providers: ["google", "microsoft"], other: false });
    expect(connectChoice({ os: "ios", oauth: { microsoft: "aa6a" }, imap: false }).providers).toEqual(["microsoft"]);
    expect(connectChoice({ os: "ios", oauth: undefined, imap: false }).providers).toEqual([]);
  });

  it("Android: no Google yet, and Microsoft only with a registered signature hash", () => {
    expect(connectChoice({ os: "android", oauth, imap: false }).providers).toEqual([]);
    expect(connectChoice({ os: "android", oauth: { ...oauth, androidSignatureHash: "abc=" }, imap: false }).providers).toEqual(["microsoft"]);
  });

  it("other mail only when the host reads IMAP", () => {
    expect(connectChoice({ os: "ios", oauth, imap: true }).other).toBe(true);
    expect(connectChoice({ os: "android", oauth, imap: true }).other).toBe(true);
    expect(connectChoice({ os: "ios", oauth, imap: false }).other).toBe(false);
  });
});

const ACCOUNT = { id: 1, email: "ana@example.com" } as Account;

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function flowWith(o: { connect?: () => Promise<Connected>; openSample?: () => Promise<boolean> } = {}) {
  const shown: ConnectState[] = [];
  const connected = vi.fn();
  const connect = vi.fn(o.connect ?? (async () => ({ kind: "connected", account: ACCOUNT }) as Connected));
  const openSample = vi.fn(o.openSample ?? (async () => true));
  const flow = connectFlow(connect);
  flow.handle({ openSample, connected });
  flow.subscribe(() => shown.push(flow.state));
  return { flow, shown, connected, connect, openSample };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("plan 386: the choices' one busy state (Astra's review 9)", () => {
  it("never opens the sample mail, nor a second sign-in, while a sign-in runs", async () => {
    const answer = deferred<Connected>();
    const f = flowWith({ connect: () => answer.promise });
    const running = f.flow.connect("google");
    expect(f.flow.state.busy).toBe("google");
    await f.flow.openSample();
    await f.flow.connect("microsoft");
    expect(f.openSample).not.toHaveBeenCalled();
    expect(f.connect).toHaveBeenCalledTimes(1);
    answer.resolve({ kind: "connected", account: ACCOUNT });
    await running;
    expect(f.connected).toHaveBeenCalledWith(ACCOUNT);
    expect(f.flow.state).toEqual({ busy: null, error: null });
  });

  it("a refused sample switch leaves the person on the step, free to choose again (review 6)", async () => {
    const f = flowWith({ openSample: async () => false });
    await f.flow.openSample();
    expect(f.shown).toEqual([{ busy: "sample", error: null }, { busy: null, error: null }]);
    await f.flow.connect("google");
    expect(f.connect).toHaveBeenCalledTimes(1);
  });

  it("a switch that went through stays busy: this mailbox's screens are leaving", async () => {
    const f = flowWith();
    await f.flow.openSample();
    expect(f.flow.state.busy).toBe("sample");
  });

  it("says a failure under the choices, and nothing for a closed sheet", async () => {
    const failed = flowWith({ connect: async () => ({ kind: "failed", error: { message: "Google didn't allow access." } }) });
    await failed.flow.connect("google");
    expect(failed.flow.state).toEqual({ busy: null, error: { message: "Google didn't allow access." } });
    expect(failed.connected).not.toHaveBeenCalled();
    const closed = flowWith({ connect: async () => ({ kind: "closed" }) });
    await closed.flow.connect("google");
    expect(closed.flow.state).toEqual({ busy: null, error: null });
  });

  it("Back and Add your mail again while the sign-in sets up: the new page sees it running and starts nothing (Astra's code review, 1)", async () => {
    const client = {};
    const answer = deferred<Connected>();
    const connect = vi.fn((_client: object, _method: string) => answer.promise);
    const page = () => ({ openSample: vi.fn(async () => true), connected: vi.fn() });
    const first = page();
    connectFlowOf(client, connect).handle(first);
    const running = connectFlowOf(client, connect).connect("google");
    // the provider's sheet closed, setup runs; Back, then Add your mail again: a new page on the same client
    const second = page();
    const again = connectFlowOf(client, connect);
    again.handle(second);
    expect(again.state).toEqual({ busy: "google", error: null });
    await again.openSample();
    await again.connect("microsoft");
    expect(second.openSample).not.toHaveBeenCalled();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(connect).toHaveBeenCalledWith(client, "google");
    answer.resolve({ kind: "connected", account: ACCOUNT });
    await running;
    // the page showing the choices now is the one the account goes to
    expect(second.connected).toHaveBeenCalledWith(ACCOUNT);
    expect(first.connected).not.toHaveBeenCalled();
    expect(again.state).toEqual(CONNECT_IDLE);
    // another client (the other mailbox, a new open) has its own, idle
    expect(connectFlowOf({}, connect).state).toEqual(CONNECT_IDLE);
  });

  it("plan 387, Astra's review 1: the IMAP form's work holds the same busy state until it settles (Mail landed), so Back to the choices starts nothing", async () => {
    const f = flowWith();
    const landed = deferred<void>();
    const work = vi.fn(() => landed.promise);
    const holding = f.flow.hold("imap", work);
    expect(f.flow.state).toEqual({ busy: "imap", error: null });
    await f.flow.openSample();
    await f.flow.connect("google");
    expect(await f.flow.hold("imap", work)).toBe(false);
    expect(f.connect).not.toHaveBeenCalled();
    expect(work).toHaveBeenCalledTimes(1);
    landed.resolve();
    expect(await holding).toBe(true);
    expect(f.flow.state).toEqual(CONNECT_IDLE);
    // its outcome is the form's own: the choices' connected never hears of it
    expect(f.connected).not.toHaveBeenCalled();
  });

  it("a failed hold still frees the choices", async () => {
    const f = flowWith();
    await expect(f.flow.hold("imap", async () => { throw new Error("socket"); })).rejects.toThrow("socket");
    expect(f.flow.state).toEqual(CONNECT_IDLE);
  });
});

describe("plan 386: landing on Mail from Add your mail, in either arrival order (Astra's review 5)", () => {
  /** the root's landing (`landsOnMail`) fed by the flow's `connected` and the accounts' event; it settles once landed */
  function root() {
    let pending: (() => void) | null = null;
    let accounts: Account[] = [];
    let landed = 0;
    const check = () => {
      if (landsOnMail(pending !== null, accounts.length === 0, accounts)) {
        pending!();
        pending = null;
        landed++;
      }
    };
    return {
      landOnMail: () =>
        new Promise<void>((done) => {
          pending = done;
          check();
        }),
      accountsEvent: (a: Account[]) => ((accounts = a), check()),
      get landed() {
        return landed;
      },
    };
  }

  it("the accounts' event first: Welcome is already gone when the sign-in answers, and it still lands once", async () => {
    const r = root();
    const answer = deferred<Connected>();
    // the page's state goes nowhere once Welcome has gone
    const f = connectFlow(() => answer.promise);
    f.handle({ openSample: async () => true, connected: r.landOnMail });
    const running = f.connect("google");
    r.accountsEvent([ACCOUNT]);
    expect(r.landed).toBe(0);
    answer.resolve({ kind: "connected", account: ACCOUNT });
    await running;
    expect(r.landed).toBe(1);
  });

  it("the sign-in's answer first: it waits for the account, busy all the while, then lands once (Astra's code review, 2)", async () => {
    const r = root();
    const openSample = vi.fn(async () => true);
    const f = connectFlow(async () => ({ kind: "connected", account: ACCOUNT }));
    f.handle({ openSample, connected: r.landOnMail });
    const running = f.connect("microsoft");
    await tick();
    expect(r.landed).toBe(0);
    // Welcome is still there: Look around with sample mail would switch away from the account on its way
    expect(f.state.busy).toBe("microsoft");
    await f.openSample();
    expect(openSample).not.toHaveBeenCalled();
    r.accountsEvent([ACCOUNT]);
    expect(r.landed).toBe(1);
    await running;
    expect(f.state).toEqual(CONNECT_IDLE);
    r.accountsEvent([ACCOUNT]);
    expect(r.landed).toBe(1);
  });
});

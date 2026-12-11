import type { Account } from "@terno/core";
import { describe, expect, it, vi } from "vitest";
import { afterIntro, connectChoice, connectFlow, onboardingRecordOf, onboardingStart, PRO_STEP_BUILT, type ConnectState } from "./onboarding";
import { landsOnMail, type Connected } from "./sign-in";

vi.mock("../host/sign-in-sheet", () => ({ SIGN_IN_CLOSED: "mobile.signIn.closed" }));

describe("plan 386: the onboarding record", () => {
  it("reads what was written, and anything else as a phone that hasn't seen the intro", () => {
    expect(onboardingRecordOf(JSON.stringify({ introSeen: true }))).toEqual({ introSeen: true });
    expect(onboardingRecordOf(JSON.stringify({ introSeen: false }))).toEqual({ introSeen: false });
    for (const text of [null, "", "{", "null", "[]", JSON.stringify({ introSeen: "yes" }), JSON.stringify({ other: 1 })]) expect(onboardingRecordOf(text)).toEqual({ introSeen: false });
  });
});

describe("plan 386: where Welcome opens", () => {
  const none = { introSeen: false, mailShownThisLaunch: false, sampleKept: false };
  it("on the intro the first time, and on Add your mail once seen", () => {
    expect(onboardingStart(none)).toBe("intro");
    expect(onboardingStart({ ...none, introSeen: true })).toBe("addMail");
  });

  it("on Add your mail without a record when the person has been past Welcome (Astra's review 6)", () => {
    // left the sample mail, or removed the last account: this launch showed mail
    expect(onboardingStart({ ...none, mailShownThisLaunch: true })).toBe("addMail");
    // an install from before the record, with sample mail opened
    expect(onboardingStart({ ...none, sampleKept: true })).toBe("addMail");
  });

  it("page 2's Continue goes to Add your mail until the Pro step is built", () => {
    expect(PRO_STEP_BUILT).toBe(false);
    expect(afterIntro({ offerPro: false })).toBe("addMail");
    expect(afterIntro({ offerPro: true })).toBe("pro");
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
  const flow = connectFlow({ connect, openSample, connected, show: (s) => shown.push(s) });
  return { flow, shown, connected, connect, openSample };
}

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
});

describe("plan 386: landing on Mail from Add your mail, in either arrival order (Astra's review 5)", () => {
  /** the root's landing (`landsOnMail`) fed by the flow's `connected` and the accounts' event */
  function root() {
    let pending = false;
    let accounts: Account[] = [];
    let landed = 0;
    const check = () => {
      if (landsOnMail(pending, accounts.length === 0, accounts)) {
        pending = false;
        landed++;
      }
    };
    return {
      landOnMail: () => ((pending = true), check()),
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
    const f = connectFlow({ connect: () => answer.promise, openSample: async () => true, connected: r.landOnMail, show: () => {} });
    const running = f.connect("google");
    r.accountsEvent([ACCOUNT]);
    expect(r.landed).toBe(0);
    answer.resolve({ kind: "connected", account: ACCOUNT });
    await running;
    expect(r.landed).toBe(1);
  });

  it("the sign-in's answer first: it waits for the account, then lands once", async () => {
    const r = root();
    const f = connectFlow({ connect: async () => ({ kind: "connected", account: ACCOUNT }), openSample: async () => true, connected: r.landOnMail, show: () => {} });
    await f.connect("microsoft");
    expect(r.landed).toBe(0);
    r.accountsEvent([ACCOUNT]);
    expect(r.landed).toBe(1);
    r.accountsEvent([ACCOUNT]);
    expect(r.landed).toBe(1);
  });
});

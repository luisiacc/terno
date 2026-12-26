import type { WatchPhone } from "./phone";
import { formatHlc, toBase64Url } from "@terno/cloud-protocol";
import { AGENT_METHODS } from "@terno/core";
import { contract, type RpcError } from "@terno/core/rpc";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rootName } from "./keys";
import { DEVICE_KIND, SEED_KIND } from "./kinds";
import type { SignerPort } from "@terno/sync";
import { FakeShare } from "./testing/fake-share";
import { ACCOUNT, cleanup, codeShown, joinWithCode, macOn, memoryCalendar, memoryKind, noWebCryptoMlDsa, shareKeys, signingWorkers, until } from "./testing/fixtures";
import { calendarMetaScope, calendarScope, type DevicesCalendar } from "./devices";

afterEach(cleanup);
afterEach(() => vi.restoreAllMocks());

const errorOf = (p: Promise<unknown>) => p.then(() => null, (e: RpcError) => e);

type TestMac = ReturnType<typeof macOn>;

/** §4.7 item 5: N's code-mode join, O the account's first device showing the code by itself (no step-up of its own, G2) */
async function showCode(o: TestMac, n: TestMac): Promise<string> {
  return codeShown(o, n);
}

/**
 * Two Macs, O with its settings, joined by a code (N asks, O shows it, N types it). O's seed lands first (N's is held
 * until it has), so the account's values are O's: the order the commit leaves to a race (A4), fixed for the assertions.
 */
async function paired(nMore: { watchPhone?: WatchPhone; mailPush?: () => Promise<boolean>; refreshSignsOut?: boolean; refreshFails?: { on: boolean }; inFront?: () => boolean; away?: () => boolean; signingWorker?: () => SignerPort } = {}, calendars: { o?: DevicesCalendar; n?: DevicesCalendar } = {}) {
  const share = new FakeShare();
  const oSet = memoryKind("set", "settings", { defaults: { density: "airy" } });
  oSet.table.set("theme", "dark");
  oSet.table.set("density", "airy");
  const nSet = memoryKind("set", "settings", { defaults: { density: "airy" } });
  nSet.table.set("theme", "light");
  nSet.table.set("font", "SF");
  const o = macOn(share, { install: "inst_oooooooo", name: "Studio", kinds: [oSet.adapter], ...(calendars.o ? { calendar: calendars.o } : {}) });
  const n = macOn(share, { install: "inst_nnnnnnnn", name: "Laptop", kinds: [nSet.adapter], ...nMore, ...(calendars.n ? { calendar: calendars.n } : {}) });
  await o.devices.start();
  await n.devices.start();
  share.before = async (route, body, installId) => {
    if (route === "records/push" && installId === "inst_nnnnnnnn" && (body as { seedFamily?: string }).seedFamily) await until(() => share.seeded.has("settings"), () => share.seeded);
  };
  const joined = await n.devices.enterCode(await showCode(o, n));
  await until(() => share.seeded.has("settings"), () => share.seeded);
  share.before = null;
  return { share, o, n, oSet, nSet, joined };
}

describe("plan 320 §4.3, §4.7 item 5: joining with a code", () => {
  it("is the person's alone: every Devices method is in the contract and none is an agent's", () => {
    const methods = Object.keys(contract).filter((m) => m.startsWith("devices."));
    expect(methods.length).toBeGreaterThanOrEqual(11);
    expect(Object.keys(AGENT_METHODS).filter((m) => m.startsWith("devices."))).toEqual([]);
  });

  it("the owner, 2026-12-08: the code on every device: a member in the background shows the code the member in front opened; closed there, it stays closed", async () => {
    const { share, o, n } = await paired({ inFront: () => false });
    // N's own "This device is synced", read and closed
    n.devices.cancelPairing();
    const x = macOn(share, { install: "inst_xxxxxxxx", name: "Air" });
    await x.devices.start();
    await x.devices.verifyCode("123456");
    await x.devices.useCode();
    o.devices.knock({ wait: false });
    const code = await until(() => { const p = o.last().pairing; return p?.role === "opener" && p.phase === "showing" && p.code; }, () => o.last().pairing);
    n.devices.knock({ wait: false });
    await vi.waitFor(() => expect(n.last().pairing).toMatchObject({ role: "opener", phase: "showing", code, shared: true }), { timeout: 15_000 });
    expect(share.calls.filter((c) => c.route === "pair/open" && c.installId === "inst_nnnnnnnn")).toEqual([]);
    // closed on N: another knock doesn't bring it back
    n.devices.cancelPairing();
    expect(n.last().pairing).toBeNull();
    n.devices.knock({ wait: false });
    await new Promise((r) => setTimeout(r, 100));
    expect(n.last().pairing).toBeNull();
    // the code typed on X joins it (with O, the opener)
    expect((await x.devices.enterCode(code)).status).toBe("paired");
  }, 30_000);

  it("the real-mailbox run: a Mac alone when it signed in joins once another device is signed in, on its next wake, with no new sign-in", async () => {
    const share = new FakeShare();
    let others = 0;
    const n = macOn(share, { install: "inst_nnnnnnnn", name: "Laptop", others: async () => others });
    await n.devices.start();
    n.devices.wake();
    await new Promise((r) => setTimeout(r, 50));
    expect(share.calls.filter((c) => c.route === "join/ask")).toEqual([]);
    // Pro's refresh says another device signed in since
    others = 1;
    n.devices.wake();
    await vi.waitFor(() => expect(n.last().joining).not.toBeNull());
  });

  it("§4.7 item 2 (the staging run): a sign-in heard before its Pro (the code checks out, then the entitlement) joins once Pro arrives, not on the next start", async () => {
    const share = new FakeShare();
    const n = macOn(share, { install: "inst_nnnnnnnn", name: "Laptop", pro: false, others: async () => 1 });
    await n.devices.start();
    // the sign-in hook runs while the entitlement is still being fetched: no Pro yet, so nothing joins
    await n.devices.signedIn();
    expect(share.calls.filter((c) => c.route === "join/ask")).toEqual([]);
    // the entitlement lands (a fresh sign-in, so it may ask): Pro's change is heard
    Object.assign(share.sessions.get(n.access.session)!, { pro: true, stepUpUntil: share.now() + 10 * 60_000 });
    n.access.pro = true;
    await n.devices.proChanged();
    await until(() => share.calls.some((c) => c.route === "join/ask" && c.installId === "inst_nnnnnnnn"), () => share.calls);
    expect(n.last().joining).not.toBeNull();
    // a change that isn't Pro arriving (Pro already on) asks nothing more
    const asks = share.calls.filter((c) => c.route === "join/ask").length;
    await n.devices.proChanged();
    expect(share.calls.filter((c) => c.route === "join/ask")).toHaveLength(asks);
  });

  it("plan 381 (Astra's review, 5): away (a phone's background check), Pro arriving asks nothing of the server; the front does what was asked", async () => {
    const share = new FakeShare();
    let away = false;
    const n = macOn(share, { install: "inst_nnnnnnnn", name: "Laptop", pro: false, others: async () => 1, away: () => away });
    await n.devices.start();
    await n.devices.signedIn();
    away = true;
    // a background launch's Pro check reads the stored entitlement: Pro is on
    Object.assign(share.sessions.get(n.access.session)!, { pro: true, stepUpUntil: share.now() + 10 * 60_000 });
    n.access.pro = true;
    const before = share.calls.length;
    await n.devices.proChanged();
    n.devices.wake();
    n.devices.knock();
    await n.devices.beforeIngest();
    await n.devices.front();
    expect(share.calls.slice(before)).toEqual([]);
    away = false;
    await n.devices.front();
    await until(() => share.calls.some((c) => c.route === "join/ask" && c.installId === "inst_nnnnnnnn"), () => share.calls);
  });

  it("plan 381 (Astra's review, 5): a paired phone away pulls nothing when woken; back in front it pulls", async () => {
    let away = false;
    const { share, n } = await paired({ away: () => away });
    const pulls = () => share.calls.filter((c) => c.route === "records/pull" && c.installId === "inst_nnnnnnnn").length;
    await n.devices.records()?.settled();
    away = true;
    const before = share.calls.filter((c) => c.installId === "inst_nnnnnnnn").length;
    n.devices.wake();
    await n.devices.records()?.settled();
    expect(share.calls.filter((c) => c.installId === "inst_nnnnnnnn").length).toBe(before);
    const pulled = pulls();
    away = false;
    await n.devices.front();
    await until(() => pulls() > pulled, () => share.calls.slice(-5));
  });

  it("starts native registration only after a Pro pull says it may, and stops when one says no", async () => {
    let away = false;
    const off = vi.fn();
    const watchPhone = vi.fn(() => off);
    const { n, share } = await paired({ watchPhone, away: () => away });
    await n.devices.records()!.settled();
    expect(watchPhone).toHaveBeenCalledOnce();
    expect(n.last().pushEligible).toBe(true);
    share.push = false;
    await n.devices.records()!.pull();
    expect(n.last().pushEligible).toBe(false);
    expect(n.devices.mailAccess()).toBeNull();
    expect(off).toHaveBeenCalledOnce();
    n.devices.stop();
    const lone = n.again([memoryKind("act", null).adapter]);
    away = true;
    const count = share.calls.length;
    expect(await lone.devices.pullDecisions(new AbortController().signal)).toBe("idle");
    expect(await lone.devices.backgroundMailAccess()).toBeNull();
    expect(share.calls).toHaveLength(count);
    away = false;
    await lone.devices.start();
    await lone.devices.records()!.settled();
    expect(watchPhone).toHaveBeenCalledOnce();
    share.push = true;
    await lone.devices.records()!.pull();
    expect(watchPhone).toHaveBeenCalledTimes(2);
    away = true;
    n.access.pro = false;
    expect(await lone.devices.backgroundMailAccess()).toBeNull();
    away = false;
    await lone.devices.proChanged();
    expect(off).toHaveBeenCalledTimes(2);
    expect(lone.last().pushEligible).toBe(false);
  });

  it.each(["warm", "cold"])("waits for confirmation after a %s background wake before trying Apple", async (mode) => {
    let away = false;
    const watchPhone = vi.fn(() => () => {});
    const { n, share } = await paired({ away: () => away, watchPhone });
    await n.devices.records()!.settled();
    away = true;
    n.devices.updateListener();
    if (mode === "cold") n.devices.stop();
    const phone = mode === "cold" ? n.again([memoryKind("act", null).adapter]) : n;
    await phone.devices.pullDecisions(new AbortController().signal);
    expect(await phone.devices.backgroundMailAccess()).not.toBeNull();
    watchPhone.mockClear();
    share.push = false;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    let requested = false;
    share.before = (route, _, install) => {
      if (route !== "records/pull" || install !== n.access.installId) return;
      requested = true;
      return pending;
    };
    away = false;
    phone.devices.updateListener();
    if (mode === "cold") await phone.devices.start();
    else phone.devices.wake();
    try {
      await vi.waitFor(() => expect(requested).toBe(true));
      expect(phone.devices.mailAccess()).toBeNull();
      expect(watchPhone).not.toHaveBeenCalled();
    } finally { release(); }
    await phone.devices.records()!.settled();
    expect(watchPhone).not.toHaveBeenCalled();
    expect(phone.last().pushEligible).toBe(false);
  });

  it("honors changes immediately and retries failed eligibility writes on the next ordinary pull", async () => {
    const watchPhone = vi.fn(() => () => {});
    const { n, share } = await paired({ watchPhone });
    const engine = n.devices.records()!;
    await engine.settled();
    const state = n.store.syncRecords.state;
    const key = `push:1:${n.access.installId}`;
    const save = state.set.bind(state);
    let fail = false;
    vi.spyOn(state, "set").mockImplementation(async (acct, writes) => {
      if (fail && writes.some((w) => w.k === key)) {
        fail = false;
        throw new Error("temporary storage failure");
      }
      return save(acct, writes);
    });
    for (const enabled of [false, true]) {
      share.push = enabled;
      fail = true;
      expect(await engine.pull()).toBe(true);
      expect(fail).toBe(false);
      expect(n.last().pushEligible).toBe(enabled);
      expect(await engine.canWake()).toBe(enabled);
      expect(Boolean(await state.get(ACCOUNT, key))).toBe(!enabled);
      await engine.pull();
      expect(Boolean(await state.get(ACCOUNT, key))).toBe(enabled);
    }
    expect(watchPhone).toHaveBeenCalledTimes(2);
  });

  describe("plan 540: a phone by itself", () => {
    const token = { sandbox: true, token: "ab".repeat(32) };
    function phoneAlone(more: Partial<Parameters<typeof macOn>[1]> = {}) {
      const share = new FakeShare();
      const state = { on: true, away: false };
      const watchPhone = vi.fn((tell: (t: typeof token) => void) => (tell(token), () => {}));
      const phone = macOn(share, { install: "inst_pppppppp", name: "Phone", watchPhone, mailPush: async () => state.on, away: () => state.away, ...more });
      const asked = () => share.calls.filter((c) => c.route === "phone").length;
      return { share, state, watchPhone, phone, asked };
    }
    const gmail = { kind: "gmail", email: "One@example.com" };

    it("may have mail push with no other device, and registers only once the person turns it on", async () => {
      const { share, state, watchPhone, phone } = phoneAlone();
      state.on = false;
      await phone.devices.start();
      expect(phone.last()).toMatchObject({ status: "off", pushEligible: true });
      expect(watchPhone).not.toHaveBeenCalled();
      expect(share.calls).toEqual([]);
      state.on = true;
      await phone.devices.mailPushChanged();
      await vi.waitFor(() => expect(phone.devices.phoneRegistered).toBe(true));
      expect([...share.phones]).toEqual([["inst_pppppppp", 0]]);
      const link = phone.devices.mailAccess(true)!;
      // an opaque handle, the same for one address however it's written, and no Mac's to ask for
      expect(link.engine.mailHandle(gmail)).toMatch(/^[\w-]{43}$/);
      expect(link.engine.mailHandle({ ...gmail, email: "one@example.com" })).toBe(link.engine.mailHandle(gmail));
      expect(link.engine.requestedMail(gmail)).toBe(false);
      state.on = false;
      await phone.devices.mailPushChanged();
      await vi.waitFor(() => expect(share.phones.size).toBe(0));
      expect(phone.devices.mailAccess(true)).toBeNull();
      expect(phone.last().pushEligible).toBe(true);
    });

    it("is woken cold under the handles it registered; never registered, another account or no Pro is not", async () => {
      const { state, phone, asked } = phoneAlone();
      state.away = true;
      expect(await phone.again().devices.backgroundMailAccess()).toBeNull();
      state.away = false;
      await phone.devices.start();
      await vi.waitFor(() => expect(phone.devices.phoneRegistered).toBe(true));
      const handle = phone.devices.mailAccess()!.engine.mailHandle(gmail);
      phone.devices.stop();
      state.away = true;
      const before = asked();
      const cold = phone.again();
      expect((await cold.devices.backgroundMailAccess())!.engine.mailHandle(gmail)).toBe(handle);
      expect(await cold.devices.pullDecisions(new AbortController().signal)).toBe("idle");
      expect(asked()).toBe(before);
      phone.access.pro = false;
      expect(await phone.again().devices.backgroundMailAccess()).toBeNull();
    });

    it("signed out and in again without a restart: a new key, kept before its handles are sent, so a cold wake knows them (Codex review 6)", async () => {
      const { state, phone } = phoneAlone();
      await phone.devices.start();
      await vi.waitFor(() => expect(phone.devices.phoneRegistered).toBe(true));
      const before = phone.devices.mailAccess()!.engine.mailHandle(gmail);
      phone.signOut();
      await phone.devices.signedOut(phone.access.accountId);
      phone.signInAgain("session_again_0001");
      await phone.devices.signedIn();
      await vi.waitFor(() => expect(phone.devices.phoneRegistered).toBe(true));
      const handle = phone.devices.mailAccess()!.engine.mailHandle(gmail);
      expect(handle).not.toBe(before);
      phone.devices.stop();
      state.away = true;
      expect((await phone.again().devices.backgroundMailAccess())!.engine.mailHandle(gmail)).toBe(handle);
    });

    it("isn't offered where the account's devices are set up without it, and asks no more", async () => {
      const { share, phone, asked } = phoneAlone();
      share.epoch = 1;
      share.devices.set("inst_oooooooo", { addedAt: 1, seenAt: null });
      await phone.devices.start();
      await vi.waitFor(() => expect(phone.last().pushEligible).toBe(false));
      expect(phone.devices.mailAccess()).toBeNull();
      phone.devices.updateListener();
      phone.devices.updateListener();
      await new Promise((resolve) => setImmediate(resolve));
      expect(asked()).toBe(1);
    });

    it("keeps mail push with syncing off, under the handles the person's devices share, so no mailbox is watched twice (Codex review 7)", async () => {
      const watchPhone = vi.fn((tell: (t: typeof token) => void) => (tell(token), () => {}));
      const { n, share } = await paired({ watchPhone, mailPush: async () => true });
      await vi.waitFor(() => expect(n.devices.phoneRegistered).toBe(true));
      const shared = n.devices.mailAccess(true)!.engine.mailHandle(gmail);
      await n.devices.setSwitch("syncSettings", false);
      await vi.waitFor(() => expect(n.devices.phoneRegistered).toBe(true));
      expect(n.last().pushEligible).toBe(true);
      expect(n.devices.mailAccess(true)!.engine.mailHandle(gmail)).toBe(shared);
      expect(n.devices.mailAccess(true)!.engine.requestedMail(gmail)).toBe(false);
      expect(share.phones.get("inst_nnnnnnnn")).toBe(1);
      await n.devices.setSwitch("syncSettings", true);
      await vi.waitFor(() => expect(n.devices.mailAccess(true)?.engine.mailHandle(gmail)).toBe(shared));
    });
  });

  it("plan 540 (2c): woken cold, a paired phone may look up the AI work its devices share; a switch off, or no Pro, it may not", async () => {
    let away = false;
    const { n } = await paired({ away: () => away });
    await n.devices.records()!.settled();
    n.devices.stop();
    away = true;
    const cold = n.again([memoryKind("act", null).adapter]);
    // nothing known of its devices until the wake's own first step
    expect(await cold.devices.aiShare()).toBeNull();
    await cold.devices.prepareDecisions();
    expect(await cold.devices.aiShare()).toMatchObject({ epoch: 1 });
    n.access.pro = false;
    const free = n.again([memoryKind("act", null).adapter]);
    await free.devices.prepareDecisions();
    expect(await free.devices.aiShare()).toBeNull();
  });

  it("stops a background pull after server eligibility loss even with a cached Pro session", async () => {
    let away = false;
    const { n, share } = await paired({ away: () => away });
    await n.devices.records()!.settled();
    n.devices.stop();
    const cold = n.again([memoryKind("act", null).adapter]);
    away = true;
    let calls = 0;
    share.before = (route, _, install) => {
      if (route !== "records/pull" || install !== n.access.installId) return;
      calls++;
      return Response.json({ time: share.now(), gen: 0, seq: share.seq, epoch: 1, pushEligible: false, records: [], cursors: [], homes: [], more: true });
    };
    for (let i = 0; i < 2; i++) expect(await cold.devices.pullDecisions(new AbortController().signal)).toBe("idle");
    expect(await cold.devices.backgroundMailAccess()).toBeNull();
    expect(calls).toBe(1);
  });

  it("caps a decision grant at four pages and stops on abort without opening a socket", async () => {
    let away = false;
    const { share, n } = await paired({ away: () => away });
    await n.devices.records()!.settled();
    n.devices.stop();
    const phone = n.again([memoryKind("act", null).adapter]);
    away = true;
    const stop = new AbortController();
    let pages = 0;
    share.before = (route, _, install) => {
      if (route !== "records/pull" || install !== n.access.installId) return;
      if (++pages === 5) stop.abort();
      return Response.json({ time: share.now(), gen: 0, seq: share.seq, epoch: 1, pushEligible: true, records: [], cursors: [], homes: [], more: true });
    };
    expect(await phone.devices.pullDecisions(stop.signal)).toBe("idle");
    expect(pages).toBe(4);
    expect(await phone.devices.pullDecisions(stop.signal)).toBe("idle");
    expect(await phone.devices.pullDecisions(stop.signal)).toBe("idle");
    expect(pages).toBe(5);
  });

  it("plan 490: cold and warm silent wakes read only decisions, then the foreground catches up on settings", async () => {
    let away = false;
    const { share, o, n, oSet } = await paired({ away: () => away });
    await n.devices.records()!.settled();
    const act = memoryKind("act", null);
    const theme = memoryKind("set", "settings");
    n.devices.stop();
    const phone = n.again([theme.adapter, act.adapter]);
    const desktopAct = memoryKind("act", null);
    o.devices.stop();
    const desktop = o.again([oSet.adapter, desktopAct.adapter]);
    await desktop.devices.start();
    const writer = desktop.devices.records()!;
    await writer.settled();
    await writer.writeLocal("act", "decision", { value: "done" });
    await writer.writeLocal("set", "theme", { value: "blue" });
    await vi.waitFor(() => expect(share.ofKind("act")).toHaveLength(1));
    away = true;
    const seen: string[] = [];
    share.before = (route, _, install) => { if (install === n.access.installId) seen.push(route); };
    const signal = new AbortController().signal;
    await phone.devices.prepareDecisions();
    expect(phone.devices.records()).not.toBeNull();
    expect(seen).toEqual([]);
    expect(await phone.devices.pullDecisions(signal)).toBe("updated");
    expect(await phone.devices.pullDecisions(signal)).toBe("idle");
    expect(act.table.get("decision")).toBe("done");
    expect(theme.table.has("theme")).toBe(false);
    await writer.writeLocal("act", "decision", { value: "undo" });
    await vi.waitFor(() => expect(share.seq).toBeGreaterThan(0));
    await vi.waitFor(async () => {
      await phone.devices.pullDecisions(signal);
      expect(act.table.get("decision")).toBe("undo");
    });
    expect(new Set(seen)).toEqual(new Set(["records/pull"]));
    away = false;
    await phone.devices.start();
    await phone.devices.records()!.settled();
    expect(theme.table.get("theme")).toBe("blue");
    await phone.devices.setSwitch("syncSettings", false);
    away = true;
    expect(await phone.devices.pullDecisions(signal)).toBe("idle");
  });

  it("plan 487: a phone leaving during a pull waits until the front to ask for another page", async () => {
    let away = false;
    const { share, n } = await paired({ away: () => away });
    const engine = n.devices.records()!;
    await engine.settled();
    let pages = 0;
    share.before = (route, _, install) => {
      if (route !== "records/pull" || install !== n.access.installId || ++pages !== 1) return;
      away = true;
      return Response.json({ time: share.now(), gen: 0, seq: share.seq, epoch: 1, records: [], cursors: [], homes: [], more: true });
    };
    await engine.pull();
    expect(pages).toBe(1);
    away = false;
    await engine.pull();
    expect(pages).toBe(2);
  });

  it("plan 487: a refresh waiting on access cannot restart a stopped device", async () => {
    const { n } = await paired();
    await n.devices.records()!.settled();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const access = vi.spyOn(n.pro, "shareAccess").mockImplementationOnce(async () => {
      await gate;
      return n.access;
    });
    const refreshing = n.devices.refresh();
    await vi.waitFor(() => expect(access).toHaveBeenCalled());
    n.devices.stop();
    release();
    await refreshing;
    expect(n.devices.records()).toBeNull();
  });

  it("one device creates and sends nothing: starting, waking, a window to the front and new mail make no request", async () => {
    const share = new FakeShare();
    const o = macOn(share, { install: "inst_oooooooo", name: "Studio" });
    await o.devices.start();
    o.devices.wake();
    await o.devices.beforeIngest();
    expect((await o.devices.state()).status).toBe("off");
    expect(share.calls).toEqual([]);
    expect(await o.store.secrets.names()).toEqual([]);
  });

  it("joins end to end: the commit sets the account up with both, N keeps the same key, takes the account's settings, adds its own extras and its name, and O says Added", async () => {
    const { share, o, n, oSet, nSet, joined } = await paired();
    expect(joined.status).toBe("paired");
    expect(joined.pairing).toMatchObject({ role: "joiner", phase: "added" });
    expect(joined.switches).toEqual({ shareAiWork: true, syncSettings: true });
    // the same R on both: the same epoch key
    expect(await o.store.secrets.names()).toEqual([rootName(ACCOUNT, 1)]);
    expect(await n.store.secrets.names()).toEqual([rootName(ACCOUNT, 1)]);
    expect(toBase64Url(share.verifyKey!)).toBeTruthy();
    // both in at the commit; O's settings seeded once (defaults never), with the seeded mark
    expect([...share.devices.keys()].sort()).toEqual(["inst_nnnnnnnn", "inst_oooooooo"]);
    expect(share.joins.size).toBe(0);
    expect(share.seeded).toEqual(new Set(["settings"]));
    expect(share.ofKind(SEED_KIND)).toHaveLength(1);
    // N took the account's values; its own extra goes up; its snapshot is offered back
    await vi.waitFor(() => expect(Object.fromEntries(nSet.table)).toEqual({ theme: "dark", font: "SF" }));
    expect(n.last().restoreUntil).toBeGreaterThan(Date.now());
    await vi.waitFor(() => expect(share.ofKind("set")).toHaveLength(2));
    // O: "Added" once N's own sealed record arrives, with its name
    await vi.waitFor(() => expect(o.last().pairing).toMatchObject({ phase: "added", added: "Laptop" }), { timeout: 8_000 });
    await vi.waitFor(() => expect(share.ofKind(DEVICE_KIND)).toHaveLength(2));
    const listed = await o.devices.state();
    expect(listed.devices.map((d) => [d.name, d.self])).toEqual([
      ["Studio", true],
      ["Laptop", false],
    ]);
    await o.devices.state();
    await vi.waitFor(() => expect(oSet.table.get("font")).toBe("SF"));
    // "Use this Mac's settings instead" on N: its theme back everywhere
    await n.devices.restoreOwnSettings();
    expect(nSet.table.get("theme")).toBe("light");
    await vi.waitFor(async () => {
      await o.devices.state();
      expect(oSet.table.get("theme")).toBe("light");
    });
  });

  it("the commit ends N's join before N is a member: an end heard meanwhile asks no new join (a stray one would prompt O again)", async () => {
    const share = new FakeShare();
    const o = macOn(share, { install: "inst_oooooooo", name: "Studio" });
    const n = macOn(share, { install: "inst_nnnnnnnn", name: "Laptop" });
    await o.devices.start();
    await n.devices.start();
    const code = await showCode(o, n);
    // N hears its join gone (the commit took it) before its pairing hears the commit
    let gone = false;
    share.after = (route, res) => void (route === "join/wait" && res.status === 404 && (gone = true));
    share.before = async (route, _body, installId) => {
      if (route === "pair/wait" && installId === "inst_nnnnnnnn" && share.pairing?.state === "committed") await until(() => gone, () => share.calls.slice(-5));
    };
    expect((await n.devices.enterCode(code)).status).toBe("paired");
    expect(gone).toBe(true);
    expect(share.calls.filter((c) => c.route === "join/ask")).toEqual([{ route: "join/ask", installId: "inst_nnnnnnnn" }]);
    expect(share.joins.size).toBe(0);
    expect(n.last().joining).toBeNull();
  });

  it("a second code join heard while the opener waits for the first device's record (its code no longer showing) opens its code", async () => {
    const share = new FakeShare();
    const o = macOn(share, { install: "inst_oooooooo", name: "Studio" });
    const n = macOn(share, { install: "inst_nnnnnnnn", name: "Laptop" });
    const p = macOn(share, { install: "inst_pppppppp", name: "Air" });
    await o.devices.start();
    await n.devices.start();
    await p.devices.start();
    // N's record never arrives, so O stays waiting for it
    share.before = (route, _body, installId) => (route === "records/push" && installId === "inst_nnnnnnnn" ? lost() : undefined);
    await n.devices.enterCode(await showCode(o, n));
    await vi.waitFor(() => expect(o.last().pairing).toMatchObject({ phase: "waiting" }));
    const code = await codeShown(o, p);
    expect(share.pairing).toMatchObject({ opener: "inst_oooooooo", state: "open" });
    expect((await p.devices.enterCode(code)).status).toBe("paired");
  });

  it("the staging run: N's \"synced with your other devices\" goes once its session does (removed elsewhere), and isn't back on signing in again", async () => {
    const { n } = await paired();
    expect(n.last().pairing).toMatchObject({ role: "joiner", phase: "added" });
    // removed on another Mac: the server ended N's session, which N finds as signed out, never through its own Sign out
    n.signOut();
    await n.devices.refresh();
    expect(n.last().status).toBe("signedOut");
    expect(n.last().pairing).toBeNull();
    n.signInAgain("sess-again");
    await n.devices.refresh();
    expect(n.last().pairing).toBeNull();
  });

  it("O's list holds the new device once it says Added, without Devices being opened again", async () => {
    const { o } = await paired();
    await vi.waitFor(() => expect(o.last().pairing).toMatchObject({ phase: "added", added: "Laptop" }), { timeout: 8_000 });
    await vi.waitFor(() => expect(o.last().devices.map((d) => [d.name, d.self])).toEqual([["Studio", true], ["Laptop", false]]), { timeout: 2_000 });
  });

  it("a wrong code fails on both Macs at once, and the code is spent", async () => {
    const share = new FakeShare();
    const o = macOn(share, { install: "inst_oooooooo", name: "Studio" });
    const n = macOn(share, { install: "inst_nnnnnnnn", name: "Laptop" });
    await o.devices.start();
    await n.devices.start();
    const code = await showCode(o, n);
    const wrong = code === "000000" ? "000001" : "000000";
    const failed = await errorOf(n.devices.enterCode(wrong));
    expect(failed?.details).toMatchObject({ pairing: "mismatch" });
    expect(n.last().pairing).toMatchObject({ phase: "failed", failure: "mismatch" });
    // ended on the server at once (where it counts as a failed try), not left open until the code runs out
    expect(share.pairing?.state).toBe("ended");
    await vi.waitFor(() => expect(o.last().pairing).toMatchObject({ phase: "failed", failure: "tryFailed" }));
    expect(await errorOf(n.devices.enterCode(code))).toMatchObject({ details: { pairing: "expired" } });
    // the account is set up only at a commit: nothing was
    expect(share.devices.size).toBe(0);
    expect(share.verifyKey).toBeNull();
    expect(await n.store.secrets.names()).toEqual([]);
  });

  it("Cancel on either side ends the pairing on the server: the other Mac hears it at once, not when the code expires", async () => {
    const share = new FakeShare();
    const o = macOn(share, { install: "inst_oooooooo", name: "Studio" });
    const n = macOn(share, { install: "inst_nnnnnnnn", name: "Laptop" });
    await o.devices.start();
    await n.devices.start();
    // the opener cancels while the joiner waits for its answer
    let code = await showCode(o, n);
    share.before = async (route, _body, installId) => {
      // the joiner's first message is held until the opener has cancelled
      if (route === "pair/msg" && installId === "inst_nnnnnnnn") {
        share.before = null;
        o.devices.cancelPairing();
        await vi.waitFor(() => expect(share.pairing?.state).toBe("ended"));
      }
    };
    expect(await errorOf(n.devices.enterCode(code))).toMatchObject({ details: { pairing: "expired" } });
    expect(share.calls.filter((c) => c.route === "pair/cancel")).toEqual([{ route: "pair/cancel", installId: "inst_oooooooo" }]);
    expect(o.last().pairing).toBeNull();
    // N's join still stands: the next knock opens a new code; the joiner cancels, and the opener's try fails at once
    o.devices.knock({ wait: false });
    code = await until(() => o.last().pairing?.code, () => o.last().pairing);
    share.before = async (route, _body, installId) => {
      if (route === "pair/msg" && installId === "inst_nnnnnnnn") {
        share.before = null;
        n.devices.cancelPairing();
        await vi.waitFor(() => expect(share.pairing?.state).toBe("ended"));
      }
    };
    // a cancelled join isn't an error: it answers with where the Mac stands
    expect((await n.devices.enterCode(code)).pairing).toBeNull();
    await vi.waitFor(() => expect(o.last().pairing).toMatchObject({ phase: "failed", failure: "tryFailed" }));
    expect(share.calls.filter((c) => c.route === "pair/cancel").map((c) => c.installId)).toEqual(["inst_oooooooo", "inst_nnnnnnnn"]);
    expect(share.devices.size).toBe(0);
  });

  it("the code review, G2: the first device's open needs no step-up of its own (nothing is set up before N types its code): a knock shows the code", async () => {
    const share = new FakeShare();
    const o = macOn(share, { install: "inst_oooooooo", name: "Studio" });
    const n = macOn(share, { install: "inst_nnnnnnnn", name: "Laptop" });
    await o.devices.start();
    await n.devices.start();
    await n.devices.verifyCode("123456");
    await n.devices.useCode();
    expect(n.last().joining).toMatchObject({ phase: "code" });
    o.devices.knock({ wait: false });
    await until(() => o.last().pairing?.code, () => o.last().pairing);
    expect(share.pairing).toMatchObject({ opener: "inst_oooooooo", state: "open" });
    expect(share.calls.filter((c) => c.installId === "inst_oooooooo").map((c) => c.route)).not.toContain("auth/step-up/verify");
  });

  it("a Mac about to set the account up for a code join, set up by another meanwhile, shows nothing and keeps no key", async () => {
    const share = new FakeShare();
    const o = macOn(share, { install: "inst_oooooooo", name: "Studio" });
    const n = macOn(share, { install: "inst_nnnnnnnn", name: "Laptop" });
    await o.devices.start();
    await n.devices.start();
    await o.devices.verifyCode("123456");
    // another device sets the account up between O hearing the join and its open
    const elsewhere = await shareKeys();
    share.before = (route, _body, installId) => {
      if (route !== "pair/open" || installId !== "inst_oooooooo") return;
      share.before = null;
      share.epoch = 1;
      share.verifyKey = elsewhere.verifyKey;
      share.devices.set("inst_pppppppp", { addedAt: share.now(), seenAt: null });
    };
    await n.devices.verifyCode("123456");
    await n.devices.useCode();
    o.devices.knock({ wait: false });
    await until(() => share.calls.some((c) => c.route === "pair/open"), () => share.calls);
    await new Promise((r) => setTimeout(r, 50));
    expect(o.last().pairing).toBeNull();
    expect(await o.store.secrets.names()).toEqual([]);
  });
});

describe("plan 320 §3.5, §4.4: leaving, removing, starting over", () => {
  it("signing out deletes the account's key, queue, mirror and state", async () => {
    const { o } = await paired();
    await o.devices.records()!.writeLocal("set", "unsent", { value: 1 });
    expect(await o.store.syncRecords.state.all(ACCOUNT)).not.toEqual(new Map());
    o.signOut();
    await o.devices.signedOut(ACCOUNT);
    // the key before signing out says it's done; the rows follow in the background
    expect(await o.store.secrets.names()).toEqual([]);
    await vi.waitFor(async () => expect(await o.store.syncRecords.state.all(ACCOUNT)).toEqual(new Map()));
    expect(await o.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
    expect(await o.store.syncRecords.listByKind(ACCOUNT, "set", null, 10)).toEqual([]);
    expect(o.last().status).toBe("signedOut");
    expect(o.devices.records()).toBeNull();
  });

  it("the staging run: the removed Mac hearing the new epoch asks Pro first, and with its session gone starts no join (nothing written to the mailbox)", async () => {
    const { share, o, n } = await paired({ refreshSignsOut: true });
    await o.devices.verifyCode("123456");
    await o.devices.remove("inst_nnnnnnnn", true);
    const before = share.calls.length;
    n.devices.wake();
    await vi.waitFor(() => expect(n.refreshes.length).toBeGreaterThan(0));
    await vi.waitFor(() => expect(n.last().status).toBe("signedOut"));
    expect(share.calls.slice(before).filter((c) => c.installId === "inst_nnnnnnnn" && c.route.startsWith("join/"))).toEqual([]);
    expect(n.last().joining).toBeNull();
  });

  it("the Codex review: a rejoin by itself waits for Pro's refresh to confirm the session; one that fails joins nothing, however often the window comes to the front, and the next wake asks again", async () => {
    const fails = { on: true };
    const { share, o, n } = await paired({ refreshFails: fails });
    await o.devices.verifyCode("123456");
    await o.devices.remove("inst_nnnnnnnn", true);
    const before = share.calls.length;
    n.devices.wake();
    await vi.waitFor(() => expect(n.last().status).toBe("setUpElsewhere"));
    await vi.waitFor(() => expect(n.refreshes.length).toBeGreaterThan(0));
    for (let i = 0; i < 3; i++) n.devices.wake();
    await new Promise((r) => setTimeout(r, 100));
    const joins = () => share.calls.slice(before).filter((c) => c.installId === "inst_nnnnnnnn" && c.route.startsWith("join/"));
    expect(joins()).toEqual([]);
    // reachable again: the next wake confirms the session and the join starts
    fails.on = false;
    n.devices.wake();
    await vi.waitFor(() => expect(joins().length).toBeGreaterThan(0));
  });

  it("lost or stolen: a new key with the remover alone, its settings seeded again; the removed Mac stops, pairs again and keeps only the new key", async () => {
    const { share, o, n, nSet } = await paired();
    await vi.waitFor(() => expect(share.ofKind(DEVICE_KIND)).toHaveLength(2));
    // the step-up from setting the account up has lapsed
    share.sessions.get(o.access.session)!.stepUpUntil = 0;
    expect(await errorOf(o.devices.remove("inst_nnnnnnnn", true))).toMatchObject({ details: { stepUp: true } });
    await o.devices.verifyCode("123456");
    const after = await o.devices.remove("inst_nnnnnnnn", true);
    expect(after.status).toBe("paired");
    expect(share.epoch).toBe(2);
    expect(await o.store.secrets.names()).toEqual([rootName(ACCOUNT, 2)]);
    // the new epoch holds the account's settings again, and the names
    expect(share.seeded).toEqual(new Set(["settings"]));
    await vi.waitFor(() => expect(share.ofKind(DEVICE_KIND).length).toBeGreaterThanOrEqual(1));
    // N's next pull is refused with the newer epoch: sharing was set up again elsewhere; it stops, keeping what it has
    n.devices.wake();
    await vi.waitFor(() => expect(n.last().status).toBe("setUpElsewhere"));
    expect(nSet.table.get("theme")).toBe("dark");
    // N joins again with the code O shows: the new key replaces the old
    const again = await joinWithCode(o, n);
    expect(again.status).toBe("paired");
    expect(await n.store.secrets.names()).toEqual([rootName(ACCOUNT, 2)]);
    await vi.waitFor(() => expect(o.last().pairing).toMatchObject({ phase: "added" }), { timeout: 8_000 });
  });

  it("the staging run: removing a device ends its \"was added\" notice here (Not you? then Remove left it asking again)", async () => {
    const { o } = await paired();
    await vi.waitFor(async () => expect((await o.devices.state()).added.map((a) => a.installId)).toEqual(["inst_nnnnnnnn"]));
    await o.devices.verifyCode("123456");
    expect((await o.devices.remove("inst_nnnnnnnn", true)).added).toEqual([]);
    expect((await o.devices.state()).added).toEqual([]);
  });

  it("a plain Remove keeps the epoch: the removed Mac's next pull is refused in its own epoch, and it says it was removed", async () => {
    const { share, o, n } = await paired();
    await o.devices.verifyCode("123456");
    await o.devices.remove("inst_nnnnnnnn", false);
    expect(share.epoch).toBe(1);
    n.devices.wake();
    await vi.waitFor(() => expect(n.last().status).toBe("removed"));
    expect(n.devices.records()).toBeNull();
  });

  it("Start over on a Mac that isn't a member asks for the step-up first, then starts the next epoch alone", async () => {
    const { share } = await paired();
    const f = macOn(share, { install: "inst_ffffffff", name: "New Mac" });
    await f.devices.start();
    expect(await errorOf(f.devices.startOver())).toMatchObject({ details: { stepUp: true } });
    await f.devices.verifyCode("123456");
    expect((await f.devices.startOver()).status).toBe("paired");
    expect(share.epoch).toBe(2);
    expect([...share.devices.keys()]).toEqual(["inst_ffffffff"]);
  });

  it("another Mac starting over: a paired Mac that hears the new epoch says sharing was set up again elsewhere", async () => {
    const { share, o, n } = await paired();
    await o.devices.verifyCode("123456");
    await o.devices.startOver();
    expect(share.epoch).toBe(2);
    // N, with a step-up, reads the list as a non-member: the answer names epoch 2
    await n.devices.verifyCode("123456");
    const state = await n.devices.state();
    expect(state.status).toBe("setUpElsewhere");
    expect(n.devices.records()).toBeNull();
  });

  it("sharing deleted after Pro ended: Devices opening on the lapsed Mac says syncing stopped, and a pull with Pro back hears 410", async () => {
    const { share, o, n } = await paired();
    o.access.pro = false;
    await o.devices.refresh();
    expect(o.last().status).toBe("lapsed");
    share.deleted = true;
    expect((await o.devices.state()).status).toBe("gone");
    n.devices.wake();
    await vi.waitFor(() => expect(n.last().status).toBe("gone"));
  });

  it("the switch off stops syncing without signing out; Pro ending says syncing stopped", async () => {
    const { o, share } = await paired();
    const off = await o.devices.setSwitch("syncSettings", false);
    expect(off.switches.syncSettings).toBe(false);
    expect(o.devices.records()).toBeNull();
    const calls = share.calls.length;
    o.devices.wake();
    await o.devices.beforeIngest();
    expect(share.calls.length).toBe(calls);
    expect(await o.store.secrets.names()).toEqual([rootName(ACCOUNT, 1)]);
    o.access.pro = false;
    await o.devices.refresh();
    expect(o.last().status).toBe("lapsed");
  });

  it("the local guard tells the windows until when this Mac works on its own, and that it's over once past", async () => {
    const share = new FakeShare();
    const o = macOn(share, { install: "inst_oooooooo", name: "Studio" });
    await o.devices.start();
    const until = share.now() + 60_000;
    o.devices.localGuard(until);
    expect(o.last().aloneUntil).toBe(until);
    o.devices.localGuard(null);
    expect(o.last().aloneUntil).toBeNull();
    o.devices.localGuard(share.now() - 1);
    expect((await o.devices.state()).aloneUntil).toBeNull();
  });
});

/** one Mac's pushes: the other's, still Pro, go on finishing its join at their own pace */
const pushesOf = (share: FakeShare, installId: string) => share.calls.filter((c) => c.route === "records/push" && c.installId === installId).length;
const lost = () => new Response(JSON.stringify({ error: "unavailable" }), { status: 503 });

describe("plan 320's substrate review: Devices", () => {
  it("A5: an account left before a quit (marked, then the app stopped) has its key and rows cleared on the next start", async () => {
    const { o } = await paired();
    await o.devices.records()!.writeLocal("set", "unsent", { value: 1 });
    // Pro marks the account left, then the app quits before the sign-out hook runs
    await o.devices.leaving(ACCOUNT);
    o.signOut();
    o.devices.stop();
    const again = o.again();
    await again.devices.start();
    expect(await o.store.secrets.names()).toEqual([]);
    expect(await o.store.syncRecords.state.all(ACCOUNT)).toEqual(new Map());
    expect(await o.store.syncRecords.listByKind(ACCOUNT, "set", null, 10)).toEqual([]);
    expect(await o.store.syncRecords.state.all("~device")).toEqual(new Map());
  });

  it("A1: a new epoch whose upload failed resumes after a quit until its families are seeded", async () => {
    const { share, o } = await paired();
    await vi.waitFor(() => expect(share.ofKind(DEVICE_KIND)).toHaveLength(2));
    await o.devices.verifyCode("123456");
    share.before = (route, body) => (route === "records/push" && (body as { seedFamily?: string }).seedFamily ? lost() : undefined);
    expect((await o.devices.remove("inst_nnnnnnnn", true)).status).toBe("paired");
    expect(share.epoch).toBe(2);
    expect(share.seeded.size).toBe(0);
    o.devices.stop();
    share.before = null;
    const again = o.again();
    await again.devices.start();
    await vi.waitFor(() => expect(share.seeded).toEqual(new Set(["settings"])));
    expect(share.ofKind("set").length).toBeGreaterThanOrEqual(1);
  });

  it("plan 575, Codex's code review: a family's seed the server refuses for good holds back neither the epoch nor its pulls", async () => {
    const { share, o } = await paired();
    await vi.waitFor(() => expect(share.ofKind(DEVICE_KIND)).toHaveLength(2));
    await o.devices.verifyCode("123456");
    share.before = (route, body) => (route === "records/push" && (body as { seedFamily?: string }).seedFamily ? Response.json({ error: "bad_request" }, { status: 400 }) : undefined);
    expect((await o.devices.remove("inst_nnnnnnnn", true)).status).toBe("paired");
    expect(share.epoch).toBe(2);
    const engine = o.devices.records()!;
    expect(await engine.pull()).toBe(true);
    // nothing of it went; it's still to be seeded from the mirror (its deletions with it), not anew from what's here
    expect(share.seeded.size).toBe(0);
    expect(JSON.parse((await o.store.syncRecords.state.all(ACCOUNT)).get("epochStart")!)).toMatchObject({ epoch: 2, seeds: { settings: "mirror" } });
    // asked once a run, whatever the pulls
    const pushed = share.calls.filter((c) => c.route === "records/push").length;
    expect(await engine.pull()).toBe(true);
    expect(share.calls.filter((c) => c.route === "records/push")).toHaveLength(pushed);
    // the server takes it later: the next start seeds it whole
    o.devices.stop();
    share.before = null;
    const again = o.again();
    await again.devices.start();
    await vi.waitFor(() => expect(share.seeded).toEqual(new Set(["settings"])));
    await vi.waitFor(async () => expect((await o.store.syncRecords.state.all(ACCOUNT)).has("epochStart")).toBe(false));
  });

  it("A1: the server took a new epoch but its answer was lost: the next start moves to it and uploads", async () => {
    const { share, o } = await paired();
    await o.devices.verifyCode("123456");
    share.after = (route) => (route === "devices/remove" ? lost() : undefined);
    expect(await errorOf(o.devices.remove("inst_nnnnnnnn", true))).toMatchObject({ details: { share: "unreachable" } });
    expect(share.epoch).toBe(2);
    share.after = null;
    o.devices.stop();
    const again = o.again();
    await again.devices.start();
    expect(again.last().status).toBe("paired");
    await vi.waitFor(() => expect(share.seeded).toEqual(new Set(["settings"])));
    expect(await o.store.secrets.names()).toEqual([rootName(ACCOUNT, 2)]);
  });

  it("G12: with syncing off here, a new epoch uploads nothing and runs no engine; this Mac's name still goes", async () => {
    const { share, o } = await paired();
    await o.devices.setSwitch("syncSettings", false);
    await o.devices.verifyCode("123456");
    await o.devices.remove("inst_nnnnnnnn", true);
    expect(share.epoch).toBe(2);
    expect(o.devices.records()).toBeNull();
    expect(share.seeded.size).toBe(0);
    await vi.waitFor(() => expect(share.ofKind(DEVICE_KIND)).toHaveLength(1));
  });

  it("G12: with syncing off on the opener, it still says Added once the new device's record arrives", async () => {
    const { share, o } = await paired();
    await o.devices.setSwitch("syncSettings", false);
    const p = macOn(share, { install: "inst_pppppppp", name: "Air" });
    await p.devices.start();
    await vi.waitFor(() => expect(o.last().pairing).toMatchObject({ phase: "added", added: "Laptop" }), { timeout: 8_000 });
    await joinWithCode(o, p);
    await vi.waitFor(() => expect(o.last().pairing).toMatchObject({ phase: "added", added: "Air" }), { timeout: 8_000 });
  });

  it("A10: the server saying Pro ended while it's valid here stops syncing once, asks Pro again once, and doesn't loop", async () => {
    const { share, o } = await paired();
    share.sessions.get(o.access.session)!.pro = false;
    await o.devices.records()!.writeLocal("set", "theme", { value: "blue" });
    await vi.waitFor(() => expect(o.last().status).toBe("lapsed"));
    const after = pushesOf(share, "inst_oooooooo");
    await new Promise((r) => setTimeout(r, 1_200));
    expect(pushesOf(share, "inst_oooooooo")).toBe(after);
    expect(o.refreshes).toHaveLength(1);
    expect(o.devices.records()).toBeNull();
  });

  it("A11: with Pro ended here, a lost device can still be removed with a new key; the upload waits for Pro", async () => {
    const { share, o } = await paired();
    o.access.pro = false;
    await o.devices.refresh();
    expect(o.last().status).toBe("lapsed");
    await o.devices.verifyCode("123456");
    expect((await o.devices.remove("inst_nnnnnnnn", true)).status).toBe("lapsed");
    expect(share.epoch).toBe(2);
    expect([...share.devices.keys()]).toEqual(["inst_oooooooo"]);
    expect(share.seeded.size).toBe(0);
    o.access.pro = true;
    await o.devices.refresh();
    await vi.waitFor(() => expect(share.seeded).toEqual(new Set(["settings"])));
  });

  it("A12: a commit whose answer is lost is sent again, and the opener is paired", async () => {
    const share = new FakeShare();
    const o = macOn(share, { install: "inst_oooooooo", name: "Studio" });
    const n = macOn(share, { install: "inst_nnnnnnnn", name: "Laptop" });
    await o.devices.start();
    await n.devices.start();
    let drops = 1;
    share.after = (route) => (route === "pair/commit" && drops-- > 0 ? lost() : undefined);
    const code = await showCode(o, n);
    expect((await n.devices.enterCode(code)).status).toBe("paired");
    await vi.waitFor(() => expect(o.last().pairing).toMatchObject({ phase: "added" }), { timeout: 8_000 });
    expect(o.last().status).toBe("paired");
  });

  it("A12: a commit never answered before a quit is finished on the next start", async () => {
    const share = new FakeShare();
    const o = macOn(share, { install: "inst_oooooooo", name: "Studio" });
    const n = macOn(share, { install: "inst_nnnnnnnn", name: "Laptop" });
    await o.devices.start();
    await n.devices.start();
    share.after = (route) => (route === "pair/commit" ? lost() : undefined);
    const code = await showCode(o, n);
    expect((await n.devices.enterCode(code)).status).toBe("paired");
    await vi.waitFor(() => expect(o.last().pairing).toMatchObject({ phase: "failed" }), { timeout: 8_000 });
    expect(o.last().status).toBe("off");
    o.devices.stop();
    share.after = null;
    const again = o.again();
    await again.devices.start();
    expect(again.last().status).toBe("paired");
  });

  it("A13: a Mac that isn't a member reads the account's devices once its code checks out, for Start over's confirm", async () => {
    const { share } = await paired();
    const f = macOn(share, { install: "inst_ffffffff", name: "New Mac" });
    await f.devices.start();
    expect((await f.devices.state()).devices).toEqual([]);
    await f.devices.verifyCode("123456");
    const listed = await f.devices.state();
    expect(listed.status).toBe("off");
    expect(listed.devices).toHaveLength(2);
    expect(listed.devices.every((d) => d.installId === null && !d.self)).toBe(true);
  });

  it("G3: pairing into a non-member's fresh Start over: the account's values win, and this Mac's own go up even where its old mirror had them", async () => {
    const { share, o, oSet } = await paired();
    await vi.waitFor(async () => {
      await o.devices.state();
      expect(oSet.table.get("font")).toBe("SF");
    });
    const fSet = memoryKind("set", "settings", { defaults: { density: "airy" } });
    fSet.table.set("theme", "blue");
    const f = macOn(share, { install: "inst_ffffffff", name: "New Mac", kinds: [fSet.adapter] });
    await f.devices.start();
    await f.devices.verifyCode("123456");
    await f.devices.startOver();
    expect(share.epoch).toBe(2);
    // O hears it's no longer a member (its step-up lists as a non-member), then joins F's epoch with the code F shows
    await o.devices.verifyCode("123456");
    expect((await o.devices.state()).status).toBe("setUpElsewhere");
    expect((await joinWithCode(f, o)).status).toBe("paired");
    await vi.waitFor(() => expect(oSet.table.get("theme")).toBe("blue"));
    await vi.waitFor(async () => {
      await f.devices.state();
      expect(fSet.table.get("font")).toBe("SF");
    });
    expect(o.last().restoreUntil).not.toBeNull();
  });

  it("G4: a Mac whose clock runs 10 minutes ahead still pairs (the code's life is on the server's clock)", async () => {
    const share = new FakeShare();
    const o = macOn(share, { install: "inst_oooooooo", name: "Studio" });
    const n = macOn(share, { install: "inst_nnnnnnnn", name: "Laptop", ahead: 10 * 60_000 });
    await o.devices.start();
    await n.devices.start();
    const code = await showCode(o, n);
    expect((await n.devices.enterCode(code)).status).toBe("paired");
  });

  it("G6: sharing deleted long after Pro ended, then Pro back: Devices starts afresh instead of saying stopped forever", async () => {
    const { share, n } = await paired();
    share.deleted = true;
    n.devices.wake();
    await vi.waitFor(() => expect(n.last().status).toBe("gone"));
    await n.devices.refresh();
    expect(n.last().status).toBe("off");
    expect(await n.store.secrets.names()).toEqual([]);
  });
});

describe("plan 348's code review: Devices", () => {
  it("A2: a new epoch started with syncing off sends this Mac's name alone; what it had queued stays queued", async () => {
    const { share, o } = await paired();
    await o.devices.setSwitch("syncSettings", false);
    // a change queued while it was offline, before the switch went off
    await o.store.syncRecords.writeLocal({ acct: ACCOUNT, outbox: [{ kind: "set", key: "theme", hlc: formatHlc({ wall: share.now(), counter: 0, installId: "inst_oooooooo" }), payload: JSON.stringify({ v: '"green"', d: false, h: "" }) }], now: share.now() });
    await o.devices.verifyCode("123456");
    await o.devices.remove("inst_nnnnnnnn", true);
    expect(share.epoch).toBe(2);
    await vi.waitFor(() => expect(share.ofKind(DEVICE_KIND)).toHaveLength(1));
    expect(share.ofKind("set")).toEqual([]);
    expect((await o.store.syncRecords.outbox.next(ACCOUNT, 10)).map((e) => e.key)).toContain("theme");
  });

  // Skipped: a real gap since seeding moved after admission (§4.7 A4). The seed now runs inside the engine, and
  // `RecordsEngine.change` answers null for a family neither joined nor joining, so an edit made while the seed push is
  // on the wire is neither recorded nor noted (`unrecorded` is only for no engine): it never syncs until edited again.
  it("A8: a setting changed on the opener while its first seed is going up (just after the commit) reaches the new device", async () => {
    const share = new FakeShare();
    const oSet = memoryKind("set", "settings");
    oSet.table.set("theme", "dark");
    const nSet = memoryKind("set", "settings");
    const o = macOn(share, { install: "inst_oooooooo", name: "Studio", kinds: [oSet.adapter] });
    const n = macOn(share, { install: "inst_nnnnnnnn", name: "Laptop", kinds: [nSet.adapter] });
    await o.devices.start();
    await n.devices.start();
    share.before = async (route, body, installId) => {
      if (route !== "records/push" || !(body as { seedFamily?: string }).seedFamily) return undefined;
      // O's seed lands first (N's waits for it), as `paired` fixes the race
      if (installId !== "inst_oooooooo") return void (await until(() => share.seeded.has("settings"), () => share.seeded));
      // the person changes the theme on O while its seed is on the wire, a moment after the seed's clocks were stamped:
      // recorded as the app's settings commands do (the engine's, or noted while none runs)
      share.before = (r, b, i) => (r === "records/push" && i !== "inst_oooooooo" && (b as { seedFamily?: string }).seedFamily ? until(() => share.seeded.has("settings"), () => share.seeded).then(() => undefined) : undefined);
      share.now = () => Date.now() + 5;
      oSet.table.set("theme", "blue");
      const engine = o.devices.records();
      if (engine) void engine.writeLocal("set", "theme", { value: "blue" });
      else o.devices.unrecorded([{ kind: "set", key: "theme", value: "blue" }]);
      return undefined;
    };
    const code = await showCode(o, n);
    await n.devices.enterCode(code);
    await o.devices.noted();
    await vi.waitFor(async () => {
      await o.devices.state();
      await n.devices.state();
      expect(nSet.table.get("theme")).toBe("blue");
    });
    expect(oSet.table.get("theme")).toBe("blue");
  });

  it("A11: changes made while Pro had lapsed here go up when it's back, each at its time; a newer one elsewhere still wins", async () => {
    const { share, o, n, oSet, nSet } = await paired();
    await vi.waitFor(async () => {
      await o.devices.state();
      expect(oSet.table.get("font")).toBe("SF");
    });
    o.access.pro = false;
    await o.devices.refresh();
    expect(o.last().status).toBe("lapsed");
    oSet.table.set("theme", "green");
    o.devices.unrecorded([{ kind: "set", key: "theme", value: "green" }]);
    oSet.table.set("font", "Inter");
    o.devices.unrecorded([{ kind: "set", key: "font", value: "Inter" }]);
    await o.devices.noted();
    // N changes the font after O's lapsed edit: N's is the newer
    share.now = ((t) => () => t + 60_000)(share.now());
    nSet.table.set("font", "Geist");
    await n.devices.records()!.writeLocal("set", "font", { value: "Geist" });
    await vi.waitFor(async () => expect(await n.store.syncRecords.outbox.count(ACCOUNT)).toBe(0));
    o.access.pro = true;
    await o.devices.refresh();
    await vi.waitFor(async () => {
      await n.devices.state();
      expect(nSet.table.get("theme")).toBe("green");
    });
    await vi.waitFor(async () => {
      await o.devices.state();
      expect(oSet.table.get("font")).toBe("Geist");
    });
    expect(nSet.table.get("font")).toBe("Geist");
  });

  it("plan 376 (Astra's review of step 5, 2): a signing worker that stops under a running engine: a new engine signs with the epoch's keys again, and what was queued goes", async () => {
    noWebCryptoMlDsa();
    const signer = signingWorkers();
    const { o, n, oSet, nSet } = await paired({ signingWorker: signer.make });
    expect(signer.make).toHaveBeenCalledTimes(1);
    const before = n.devices.records();
    signer.stop();
    nSet.table.set("font", "Geist");
    await n.devices.records()!.writeLocal("set", "font", { value: "Geist" });
    await vi.waitFor(async () => expect(await n.store.syncRecords.outbox.count(ACCOUNT)).toBe(0), { timeout: 8_000 });
    expect(n.devices.records()).not.toBe(before);
    expect(signer.make).toHaveBeenCalledTimes(2);
    await vi.waitFor(async () => {
      await o.devices.state();
      expect(oSet.table.get("font")).toBe("Geist");
    }, { timeout: 8_000 });
  });

  it("A15: Start over's list is read now or refused with why; Devices opening still shows what it has", async () => {
    const { share } = await paired();
    const f = macOn(share, { install: "inst_ffffffff", name: "New Mac" });
    await f.devices.start();
    expect(await errorOf(f.devices.listNow())).toMatchObject({ details: { stepUp: true } });
    await f.devices.verifyCode("123456");
    share.before = (route) => (route === "devices/list" ? lost() : undefined);
    expect(await errorOf(f.devices.listNow())).toMatchObject({ details: { share: "unreachable" } });
    expect((await f.devices.state()).status).toBe("off");
    share.before = null;
    expect((await f.devices.listNow()).devices).toHaveLength(2);
  });

  it("A10, G9: rejoining a fresh Start over, the epoch's values win over this Mac's old rows and queued pushes, whatever their clocks", async () => {
    const { share, o, oSet } = await paired();
    await vi.waitFor(async () => {
      await o.devices.state();
      expect(oSet.table.get("font")).toBe("SF");
    });
    // O's own theme row and an unsent push of it, stamped a day ahead (a clock that ran fast)
    const ahead = formatHlc({ wall: share.now() + 86_400_000, counter: 0, installId: "inst_oooooooo" });
    await o.store.syncRecords.writeLocal({ acct: ACCOUNT, mirror: [{ kind: "set", key: "theme", hlc: ahead, deleted: false, value: '"dark"', holds: "" }], outbox: [{ kind: "set", key: "theme", hlc: ahead, payload: JSON.stringify({ v: '"dark"', d: false, h: "" }) }], now: share.now() });
    o.devices.stop();
    const fSet = memoryKind("set", "settings");
    fSet.table.set("theme", "blue");
    const f = macOn(share, { install: "inst_ffffffff", name: "New Mac", kinds: [fSet.adapter] });
    await f.devices.start();
    await f.devices.verifyCode("123456");
    await f.devices.startOver();
    const again = o.again([oSet.adapter]);
    await again.devices.start();
    expect(again.last().status).toBe("setUpElsewhere");
    expect((await joinWithCode(f, again)).status).toBe("paired");
    await vi.waitFor(() => expect(oSet.table.get("theme")).toBe("blue"));
    await vi.waitFor(async () => {
      await f.devices.state();
      expect(fSet.table.get("font")).toBe("SF");
    });
    await again.devices.state();
    expect(fSet.table.get("theme")).toBe("blue");
    expect(oSet.table.get("theme")).toBe("blue");
  });
});

describe("plan 475 stage 5: the Terno calendar's records on an engine of their own", () => {
  it("recovery retries Calendar startup on refresh after a failed retirement", async () => {
    const lane = memoryCalendar({ on: false });
    const { n } = await paired({}, { n: lane.calendar });
    lane.state.on = true;
    vi.spyOn(lane.calendar, "running").mockImplementationOnce(async () => { throw new Error("disk full"); });
    await expect(n.devices.calendarChanged()).rejects.toThrow("disk full");
    expect(n.devices.calendarRecords()).toBeNull();
    await n.devices.refresh();
    await vi.waitFor(() => expect(lane.state.pulls).toBeGreaterThan(0));
  });

  it("the network back: the calendar's engine is retried as the mail's is, and asks again for a first pull that failed", async () => {
    const lane = memoryCalendar();
    const { n } = await paired({}, { n: lane.calendar });
    const calendar = n.devices.calendarRecords()!;
    await calendar.settled();
    const reconnected = vi.spyOn(calendar, "reconnected").mockResolvedValue();
    const pull = vi.spyOn(calendar, "pull").mockResolvedValue(undefined as never);
    n.devices.reconnected();
    expect(reconnected).toHaveBeenCalledOnce();
    expect(pull).not.toHaveBeenCalled();
    vi.spyOn(calendar, "seq", "get").mockReturnValue(-1);
    n.devices.reconnected();
    expect(pull).toHaveBeenCalledOnce();
  });

  it("Codex revision 6: Calendar off here, an event changed on another device, on again with mail syncing all along: the change arrives", async () => {
    const oCal = memoryCalendar();
    const nCal = memoryCalendar({ on: false });
    const { share, o, n, oSet, nSet } = await paired({}, { o: oCal.calendar, n: nCal.calendar });
    // O's calendar runs beside its mail engine; N's doesn't while its Calendar is off
    await until(() => oCal.state.engine, () => oCal.state);
    expect(n.devices.calendarRecords()).toBeNull();
    expect(nCal.state.engine).toBeNull();
    // the other device changes an event, then a setting: N's mail engine pulls past both
    await o.devices.calendarRecords()!.writeLocal("calEvent", "lunch", { value: { title: "Lunch" } });
    await vi.waitFor(() => expect(share.ofKind("calEvent")).toHaveLength(1));
    oSet.table.set("theme", "sepia");
    await o.devices.records()!.writeLocal("set", "theme", { value: "sepia" });
    await vi.waitFor(async () => expect(await o.store.syncRecords.outbox.count(ACCOUNT)).toBe(0));
    n.devices.wake();
    await vi.waitFor(() => expect(nSet.table.get("theme")).toBe("sepia"));
    await n.devices.records()!.settled();
    // nothing of the calendar reached N while off: no pull of its kinds, nothing applied, no cursor of its own
    expect(nCal.table.size).toBe(0);
    expect(share.calls.filter((c) => c.route === "records/pull" && c.installId === "inst_nnnnnnnn" && c.kinds?.includes("calEvent"))).toHaveLength(0);
    // Calendar on: its engine starts from its own cursor and the change arrives
    nCal.state.on = true;
    await n.devices.calendarChanged();
    expect(n.devices.calendarRecords()).not.toBeNull();
    await vi.waitFor(() => expect(nCal.table.get("lunch")).toEqual({ title: "Lunch" }));
    // …and the mail engine's kinds never pulled the calendar's, nor the calendar's engine the mail's
    expect(share.calls.filter((c) => c.route === "records/pull" && c.kinds?.includes("calEvent") && c.kinds.includes("set"))).toHaveLength(0);
  });

  it("off again stops its engine and keeps its cursor and queue; a change made elsewhere meanwhile arrives when it's on, and a sign-out clears its scopes", async () => {
    const oCal = memoryCalendar();
    const nCal = memoryCalendar();
    const { share, o, n } = await paired({}, { o: oCal.calendar, n: nCal.calendar });
    await until(() => nCal.state.engine, () => nCal.state);
    await o.devices.calendarRecords()!.writeLocal("calEvent", "a", { value: { title: "A" } });
    n.devices.wake();
    await vi.waitFor(() => expect(nCal.table.get("a")).toEqual({ title: "A" }));
    nCal.state.on = false;
    await n.devices.calendarChanged();
    expect(n.devices.calendarRecords()).toBeNull();
    expect(nCal.state.engine).toBeNull();
    const cursor = await n.store.syncRecords.state.get(calendarScope(ACCOUNT), "cursor:");
    expect(cursor).not.toBeNull();
    await o.devices.calendarRecords()!.writeLocal("calEvent", "b", { value: { title: "B" } });
    await vi.waitFor(() => expect(share.ofKind("calEvent")).toHaveLength(2));
    n.devices.wake();
    await n.devices.records()!.settled();
    expect(nCal.table.has("b")).toBe(false);
    nCal.state.on = true;
    await n.devices.calendarChanged();
    await vi.waitFor(() => expect(nCal.table.get("b")).toEqual({ title: "B" }));
    // the epoch its records are of is kept beside them
    expect(await n.store.syncRecords.state.get(calendarMetaScope(ACCOUNT), "epoch")).toBe("1");
    n.signOut();
    await n.devices.signedOut(ACCOUNT);
    expect(nCal.state.engine).toBeNull();
    await vi.waitFor(async () => expect(await n.store.syncRecords.state.all(calendarScope(ACCOUNT))).toEqual(new Map()));
    expect(await n.store.syncRecords.state.all(calendarMetaScope(ACCOUNT))).toEqual(new Map());
    expect(await n.store.syncRecords.listByKind(calendarScope(ACCOUNT), "calEvent", null, 10)).toEqual([]);
  });
});

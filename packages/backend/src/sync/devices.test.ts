import { toBase64Url } from "@terno/cloud-protocol";
import { AGENT_METHODS } from "@terno/core";
import { contract, type RpcError } from "@terno/core/rpc";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rootName } from "./keys";
import { DEVICE_KIND, SEED_KIND } from "./kinds";
import { FakeShare } from "./testing/fake-share";
import { ACCOUNT, cleanup, macOn, memoryKind } from "./testing/fixtures";

afterEach(cleanup);

const errorOf = (p: Promise<unknown>) => p.then(() => null, (e: RpcError) => e);

/** O shows a code (step-up first, the account's first time) */
async function showCode(o: ReturnType<typeof macOn>): Promise<string> {
  const refused = await errorOf(o.devices.add());
  expect(refused?.details).toMatchObject({ stepUp: true });
  await o.devices.verifyCode("123456");
  const shown = await o.devices.add();
  expect(shown.pairing).toMatchObject({ role: "opener", phase: "showing" });
  return shown.pairing!.code!;
}

/** two Macs, O with its settings, paired (O adds N) */
async function paired() {
  const share = new FakeShare();
  const oSet = memoryKind("set", "settings", { defaults: { density: "airy" } });
  oSet.table.set("theme", "dark");
  oSet.table.set("density", "airy");
  const nSet = memoryKind("set", "settings", { defaults: { density: "airy" } });
  nSet.table.set("theme", "light");
  nSet.table.set("font", "SF");
  const o = macOn(share, { install: "inst_oooooooo", name: "Studio", kinds: [oSet.adapter] });
  const n = macOn(share, { install: "inst_nnnnnnnn", name: "Laptop", kinds: [nSet.adapter] });
  await o.devices.start();
  await n.devices.start();
  const code = await showCode(o);
  const joined = await n.devices.join(code);
  return { share, o, n, oSet, nSet, joined };
}

describe("plan 320 §4.3: adding a device", () => {
  it("is the person's alone: every Devices method is in the contract and none is an agent's", () => {
    const methods = Object.keys(contract).filter((m) => m.startsWith("devices."));
    expect(methods.length).toBeGreaterThanOrEqual(11);
    expect(Object.keys(AGENT_METHODS).filter((m) => m.startsWith("devices."))).toEqual([]);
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

  it("pairs end to end: O seeds its settings before the commit, N keeps the same key, takes the account's settings, adds its own extras and its name, and O says Added", async () => {
    const { share, o, n, oSet, nSet, joined } = await paired();
    expect(joined.status).toBe("paired");
    expect(joined.pairing).toMatchObject({ role: "joiner", phase: "added" });
    expect(joined.switches).toEqual({ shareAiWork: true, syncSettings: true });
    // the same R on both: the same epoch key
    expect(await o.store.secrets.names()).toEqual([rootName(ACCOUNT, 1)]);
    expect(await n.store.secrets.names()).toEqual([rootName(ACCOUNT, 1)]);
    expect(toBase64Url(share.verifyKey!)).toBeTruthy();
    // O's settings went up inside the pairing (defaults never), with the seeded mark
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

  it("a wrong code fails on both Macs at once, and the code is spent", async () => {
    const share = new FakeShare();
    const o = macOn(share, { install: "inst_oooooooo", name: "Studio" });
    const n = macOn(share, { install: "inst_nnnnnnnn", name: "Laptop" });
    await o.devices.start();
    await n.devices.start();
    const code = await showCode(o);
    const wrong = code === "000000" ? "000001" : "000000";
    const failed = await errorOf(n.devices.join(wrong));
    expect(failed?.details).toMatchObject({ pairing: "mismatch" });
    expect(n.last().pairing).toMatchObject({ phase: "failed", failure: "mismatch" });
    // ended on the server at once (where it counts as a failed try), not left open until the code runs out
    expect(share.pairing?.state).toBe("ended");
    await vi.waitFor(() => expect(o.last().pairing).toMatchObject({ phase: "failed", failure: "tryFailed" }));
    expect(await errorOf(n.devices.join(code))).toMatchObject({ details: { pairing: "expired" } });
    expect(share.devices.size).toBe(1);
    expect(await n.store.secrets.names()).toEqual([]);
  });

  it("Cancel on either side ends the pairing on the server: the other Mac hears it at once, not when the code expires", async () => {
    const share = new FakeShare();
    const o = macOn(share, { install: "inst_oooooooo", name: "Studio" });
    const n = macOn(share, { install: "inst_nnnnnnnn", name: "Laptop" });
    await o.devices.start();
    await n.devices.start();
    // the opener cancels while the joiner waits for its answer
    let code = await showCode(o);
    share.before = async (route, _body, installId) => {
      // the joiner's first message is held until the opener has cancelled
      if (route === "pair/msg" && installId === "inst_nnnnnnnn") {
        share.before = null;
        o.devices.cancelPairing();
        await vi.waitFor(() => expect(share.pairing?.state).toBe("ended"));
      }
    };
    expect(await errorOf(n.devices.join(code))).toMatchObject({ details: { pairing: "expired" } });
    expect(share.calls.filter((c) => c.route === "pair/cancel")).toEqual([{ route: "pair/cancel", installId: "inst_oooooooo" }]);
    expect(o.last().pairing).toBeNull();
    // the joiner cancels: the opener's try fails at once
    code = (await o.devices.add()).pairing!.code!;
    share.before = async (route, _body, installId) => {
      if (route === "pair/msg" && installId === "inst_nnnnnnnn") {
        share.before = null;
        n.devices.cancelPairing();
        await vi.waitFor(() => expect(share.pairing?.state).toBe("ended"));
      }
    };
    // a cancelled join isn't an error: it answers with where the Mac stands
    expect((await n.devices.join(code)).pairing).toBeNull();
    await vi.waitFor(() => expect(o.last().pairing).toMatchObject({ phase: "failed", failure: "tryFailed" }));
    expect(share.calls.filter((c) => c.route === "pair/cancel").map((c) => c.installId)).toEqual(["inst_oooooooo", "inst_nnnnnnnn"]);
    expect(share.devices.size).toBe(1);
  });

  it("a second Mac set up first is told to pair instead, and keeps no key", async () => {
    const share = new FakeShare();
    const o = macOn(share, { install: "inst_oooooooo", name: "Studio" });
    await o.devices.start();
    await showCode(o);
    const other = macOn(share, { install: "inst_pppppppp", name: "Other" });
    await other.devices.start();
    await errorOf(other.devices.add());
    await other.devices.verifyCode("123456");
    expect(await errorOf(other.devices.add())).toMatchObject({ details: { share: "alreadyInitialized" } });
    expect(await other.store.secrets.names()).toEqual([]);
  });
});

describe("plan 320 §3.5, §4.4: leaving, removing, starting over", () => {
  it("signing out deletes the account's key, queue, mirror and state", async () => {
    const { o } = await paired();
    await o.devices.records()!.writeLocal("set", "unsent", { value: 1 });
    expect(await o.store.syncRecords.state.all(ACCOUNT)).not.toEqual(new Map());
    o.signOut();
    await o.devices.signedOut(ACCOUNT);
    expect(await o.store.secrets.names()).toEqual([]);
    expect(await o.store.syncRecords.state.all(ACCOUNT)).toEqual(new Map());
    expect(await o.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);
    expect(await o.store.syncRecords.listByKind(ACCOUNT, "set", null, 10)).toEqual([]);
    expect(o.last().status).toBe("signedOut");
    expect(o.devices.records()).toBeNull();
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
    // added again from O: the new key replaces the old
    const code = (await o.devices.add()).pairing!.code!;
    const again = await n.devices.join(code);
    expect(again.status).toBe("paired");
    expect(await n.store.secrets.names()).toEqual([rootName(ACCOUNT, 2)]);
    await vi.waitFor(() => expect(o.last().pairing).toMatchObject({ phase: "added" }), { timeout: 8_000 });
  });

  it("a plain Remove keeps the epoch: the removed Mac's next pull is refused in its own epoch, and it says it was removed", async () => {
    const { share, o, n } = await paired();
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

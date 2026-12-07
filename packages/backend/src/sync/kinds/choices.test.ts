import { DATED_MUTES_MAX } from "@terno/core";
import type { SqlMailStore } from "@terno/db";
import { msg, withAccounts } from "@terno/store/conformance";
import { afterEach, describe, expect, it, vi } from "vitest";
import { silenceOf } from "../../dated-mutes";
import { dismissOffer } from "../../offer-dismissals";
import { engineChanges } from "../changes";
import type { RecordsEngine } from "../engine";
import { FakeShare } from "../testing/fake-share";
import { choicesOn } from "../testing/choices";
import { ACCOUNT, cleanup, engineOn, openStore, shareKeys } from "../testing/fixtures";
import { SETTINGS_FAMILY } from "./choices";
import { MUTE, SENDER_VIS } from "./choices-values";

afterEach(cleanup);

const DAY = 86_400_000;
let clock = Date.now();
const now = () => clock;

/** A Mac with the app's own commands on its store, syncing plan 348's per-sender kinds through the engine. */
function mac(store: SqlMailStore = openStore()) {
  let engine: RecordsEngine | null = null;
  const sync = engineChanges(() => engine);
  const { mutes, shown, personRules, notNewsletters, kinds } = choicesOn(store, () => engine, now);
  return {
    store,
    mutes,
    shown,
    personRules,
    notNewsletters,
    sync,
    kinds,
    async join(share: FakeShare, install: string, keys: Awaited<ReturnType<typeof shareKeys>>) {
      const on = await engineOn(share, { install, keys, kinds, store, now });
      engine = on.engine;
      await on.engine.load();
      return on.engine;
    },
  };
}

const senders = async (m: ReturnType<typeof mac>) => (await m.mutes.list()).filter((x) => x.on === "sender").map((x) => x.key).sort();

describe("plan 348: per-sender choices on every device", () => {
  it("mutes, Shows, person rules, not-newsletters and dismissed offers arrive through the app's commands; newest wins; clears arrive as values", async () => {
    clock = Date.now();
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = mac();
    const B = mac();
    const a = await A.join(share, "inst_aaaaaaaa", keys);
    expect(await a.seed(SETTINGS_FAMILY, "local")).toBe("seeded");
    const b = await B.join(share, "inst_bbbbbbbb", keys);
    await b.pull();
    expect(b.joined(SETTINGS_FAMILY)).toBe(true);

    // B has written to Ana: B's own click would refuse to mute her, A's mute still applies there
    const [acct] = await withAccounts(B.store, 1);
    await B.store.sync.ingest([msg({ accountId: acct!, from: { name: "Me", email: "me0@example.com" }, to: [{ name: "Ana", email: "ana@shop.test" }], isSent: true, date: clock - DAY })], { applyFilters: false, now: clock, classifier: null });
    await expect(B.mutes.mute({ on: "sender", key: "ana@shop.test", name: "Ana" })).rejects.toThrow();
    await A.mutes.mute({ on: "sender", key: "Ana@Shop.test", name: "Ana" });
    await A.mutes.mute({ on: "kind", key: "delivery" });
    await A.mutes.mute({ on: "pair", key: "pay|bills@bank.test", name: "Bank" });
    await A.personRules.set({ email: "Bob@x.test", name: "Bob", person: false });
    await A.notNewsletters.add({ senders: [{ email: "Weekly@News.test", name: "Weekly" }] });
    await dismissOffer({ store: A.store, sync: A.sync }, "from:promo@x.test", clock);
    await vi.waitFor(() => expect(share.ofKind(SENDER_VIS)).toHaveLength(1), { timeout: 5_000 });
    await vi.waitFor(async () => expect(await A.store.syncRecords.outbox.count(ACCOUNT)).toBe(0), { timeout: 5_000 });
    // the server sees ids and ciphertext only
    expect(JSON.stringify([...share.records.values()])).not.toMatch(/ana|shop|Bob|Weekly|promo/i);
    await b.pull();
    expect(await senders(B)).toEqual(["ana@shop.test"]);
    expect((await B.mutes.muted()).kinds.has("delivery")).toBe(true);
    expect((await B.mutes.muted()).pairs.has("pay|bills@bank.test")).toBe(true);
    expect((await B.personRules.list()).map((r) => [r.key, r.person])).toEqual([["bob@x.test", false]]);
    expect((await B.notNewsletters.list()).map((e) => e.email)).toEqual(["Weekly@News.test"]);
    expect([...(await B.store.learning.excludedKeys())]).toContain("from:promo@x.test");
    // applying pushed nothing back
    expect(await B.store.syncRecords.outbox.count(ACCOUNT)).toBe(0);

    // unmuted on B later: on A too, and Ana's mail from before the unmute stays unread on both
    clock += 60_000;
    await B.mutes.unmute("sender", "ana@shop.test");
    await B.mutes.unmute("kind", "delivery");
    await B.personRules.remove({ email: "bob@x.test" });
    await B.notNewsletters.again({ email: "weekly@news.test" });
    await vi.waitFor(async () => expect(await B.store.syncRecords.outbox.count(ACCOUNT)).toBe(0), { timeout: 5_000 });
    await a.pull();
    expect(await senders(A)).toEqual([]);
    expect((await A.mutes.muted()).kinds.size).toBe(0);
    expect(await A.personRules.list()).toEqual([]);
    expect(await A.notNewsletters.list()).toEqual([]);
    for (const m of [A, B]) expect((await silenceOf(m.store)).unmutedAt.get("ana@shop.test")).toBe(clock);
  });

  it("a Show on one Mac and a mute on the other, in either order, end as the newer choice on both", async () => {
    clock = Date.now();
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = mac();
    const B = mac();
    const a = await A.join(share, "inst_aaaaaaaa", keys);
    expect(await a.seed(SETTINGS_FAMILY, "local")).toBe("seeded");
    const b = await B.join(share, "inst_bbbbbbbb", keys);
    await b.pull();
    // A shows Cleo, then B (not having pulled) mutes her: the mute is newer
    await A.shown.show({ email: "cleo@x.test", name: "Cleo" });
    clock += 1_000;
    await B.mutes.mute({ on: "sender", key: "cleo@x.test", name: "Cleo" });
    await vi.waitFor(async () => expect((await A.store.syncRecords.outbox.count(ACCOUNT)) + (await B.store.syncRecords.outbox.count(ACCOUNT))).toBe(0), { timeout: 5_000 });
    await a.pull();
    await b.pull();
    for (const m of [A, B]) {
      expect(await senders(m)).toEqual(["cleo@x.test"]);
      expect(await m.shown.list()).toEqual([]);
    }
    // the other way round: B shows her again later; A had pulled nothing since
    clock += 1_000;
    await B.shown.show({ email: "cleo@x.test", name: "Cleo" });
    await vi.waitFor(async () => expect(await B.store.syncRecords.outbox.count(ACCOUNT)).toBe(0), { timeout: 5_000 });
    await a.pull();
    for (const m of [A, B]) {
      expect(await senders(m)).toEqual([]);
      expect((await m.shown.list()).map((s) => s.key)).toEqual(["cleo@x.test"]);
      // showing unmuted her: mail from before stays unread on both
      expect((await silenceOf(m.store)).unmutedAt.get("cleo@x.test")).toBe(clock);
    }
  });

  it("a first join is a union by when each was set; past a limit the account's and this Mac's newest stay, and the note counts the rest", async () => {
    clock = Date.now();
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = mac();
    const B = mac();
    // A: five sender mutes now, and Zed shown (an hour ago)
    for (let i = 0; i < 5; i++) await A.mutes.mute({ on: "sender", key: `new${i}@x.test`, name: "", at: clock - i });
    await A.shown.show({ email: "zed@x.test", name: "Zed", at: clock - 3_600_000 });
    await A.personRules.set({ email: "eve@x.test", name: "Eve", person: true });
    // B: a full list, older; Zed muted a day ago (older than A's Show), Eve's rule newer than A's
    for (let i = 0; i < DATED_MUTES_MAX - 2; i++) await B.mutes.mute({ on: "sender", key: `old${String(i).padStart(3, "0")}@x.test`, name: "", at: clock - 10 * DAY + i });
    await B.mutes.mute({ on: "kind", key: "pay", at: clock - 2 * DAY });
    await B.mutes.mute({ on: "sender", key: "zed@x.test", name: "Zed", at: clock - DAY });
    clock += 1_000;
    await B.personRules.set({ email: "eve@x.test", name: "Eve", person: false });
    const a = await A.join(share, "inst_aaaaaaaa", keys);
    expect(await a.seed(SETTINGS_FAMILY, "local")).toBe("seeded");
    const b = await B.join(share, "inst_bbbbbbbb", keys);
    await b.pull();
    expect(b.joined(SETTINGS_FAMILY)).toBe(true);
    const muted = await B.mutes.list();
    expect(muted).toHaveLength(DATED_MUTES_MAX);
    // A's five are there, Zed is shown (applied before the mutes: it frees a place) (A's newer), the kind mute stays (newer than B's oldest senders), B's 4 oldest went
    for (let i = 0; i < 5; i++) expect(muted.some((m) => m.key === `new${i}@x.test`)).toBe(true);
    expect((await B.shown.list()).map((s) => s.key)).toEqual(["zed@x.test"]);
    expect(muted.some((m) => m.key === "pay")).toBe(true);
    for (let i = 0; i < 4; i++) expect(muted.some((m) => m.key === `old00${i}@x.test`)).toBe(false);
    expect(muted.some((m) => m.key === "old004@x.test")).toBe(true);
    expect(b.notAdded()).toEqual([{ kind: "mute", count: 4 }]);
    // B's newer rule and its extras went up; its dropped ones didn't
    await vi.waitFor(async () => expect(await B.store.syncRecords.outbox.count(ACCOUNT)).toBe(0), { timeout: 5_000 });
    await a.pull();
    expect((await A.personRules.list()).map((r) => r.person)).toEqual([false]);
    expect((await A.mutes.list()).length).toBe(DATED_MUTES_MAX);
    expect(await A.store.syncRecords.get(ACCOUNT, SENDER_VIS, "old000@x.test")).toBeNull();
    expect(await A.store.syncRecords.get(ACCOUNT, MUTE, "pay")).not.toBeNull();
  });

  it("clears go before additions in a page; a value this build can't read is refused, and nothing else is lost", async () => {
    const A = mac();
    const [vis, mute] = A.kinds;
    expect(vis!.isClear!({ vis: "none", at: 1 })).toBe(true);
    expect(vis!.isClear!({ vis: "muted", at: 1 })).toBe(false);
    expect(mute!.isClear!({ on: false, at: 1 })).toBe(true);
    await expect(vis!.applyRemote({ kind: SENDER_VIS, key: "not an address", value: JSON.stringify({ vis: "muted", at: 1 }), deleted: false, hlc: "", holds: "", anchors: null }, { remote: true, acct: ACCOUNT, now: 0 })).rejects.toThrow();
    await expect(mute!.applyRemote({ kind: MUTE, key: "pay", value: JSON.stringify({ on: "yes" }), deleted: false, hlc: "", holds: "", anchors: null }, { remote: true, acct: ACCOUNT, now: 0 })).rejects.toThrow();
    expect(await A.mutes.list()).toEqual([]);
  });
});

describe("plan 348's code review: per-sender lists at their limits", () => {
  async function pair() {
    clock = Date.now();
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = mac();
    const B = mac();
    const a = await A.join(share, "inst_aaaaaaaa", keys);
    expect(await a.seed(SETTINGS_FAMILY, "local")).toBe("seeded");
    const b = await B.join(share, "inst_bbbbbbbb", keys);
    await b.pull();
    const drained = async (m: ReturnType<typeof mac>) => vi.waitFor(async () => expect(await m.store.syncRecords.outbox.count(ACCOUNT)).toBe(0), { timeout: 5_000 });
    return { A, B, a, b, drained };
  }
  const keysOf = async (m: ReturnType<typeof mac>) => (await m.mutes.list()).map((x) => x.key).sort();

  it("A5: two Macs that each mute a different 200th sender keep the same 200 on both: the newest", async () => {
    const { A, B, a, b, drained } = await pair();
    for (let i = 0; i < DATED_MUTES_MAX - 1; i++) await A.mutes.mute({ on: "sender", key: `s${String(i).padStart(3, "0")}@x.test`, name: "", at: clock - DAY + i });
    await drained(A);
    await b.pull();
    expect(await B.mutes.list()).toHaveLength(DATED_MUTES_MAX - 1);
    clock += 1_000;
    await A.mutes.mute({ on: "sender", key: "from-a@x.test", name: "" });
    clock += 1_000;
    await B.mutes.mute({ on: "sender", key: "from-b@x.test", name: "" });
    await drained(A);
    await drained(B);
    await a.pull();
    await b.pull();
    const [onA, onB] = [await keysOf(A), await keysOf(B)];
    expect(onA).toHaveLength(DATED_MUTES_MAX);
    expect(onA).toEqual(onB);
    expect(onA).toEqual(expect.arrayContaining(["from-a@x.test", "from-b@x.test"]));
    expect(onA).not.toContain("s000@x.test");
  });

  it("G7: a first join whose own newer values win past the limit keeps the same newest on both Macs", async () => {
    clock = Date.now();
    const share = new FakeShare();
    const keys = await shareKeys();
    const A = mac();
    const B = mac();
    // A: 100 old mutes and 150 Shows; B: the same 150 senders muted since (its newer choice wins) and 10 of its own
    for (let i = 0; i < 100; i++) await A.mutes.mute({ on: "sender", key: `a${String(i).padStart(3, "0")}@x.test`, name: "", at: clock - 10 * DAY + i });
    for (let i = 0; i < 150; i++) await A.shown.show({ email: `c${String(i).padStart(3, "0")}@x.test`, name: "", at: clock - 5 * DAY + i });
    for (let i = 0; i < 150; i++) await B.mutes.mute({ on: "sender", key: `c${String(i).padStart(3, "0")}@x.test`, name: "", at: clock - DAY + i });
    for (let i = 0; i < 10; i++) await B.mutes.mute({ on: "sender", key: `b${i}@x.test`, name: "", at: clock - 2 * DAY + i });
    const a = await A.join(share, "inst_aaaaaaaa", keys);
    expect(await a.seed(SETTINGS_FAMILY, "local")).toBe("seeded");
    const b = await B.join(share, "inst_bbbbbbbb", keys);
    await b.pull();
    expect(b.joined(SETTINGS_FAMILY)).toBe(true);
    await vi.waitFor(async () => expect(await B.store.syncRecords.outbox.count(ACCOUNT)).toBe(0), { timeout: 5_000 });
    await a.pull();
    const [onA, onB] = [await keysOf(A), await keysOf(B)];
    expect(onB).toHaveLength(DATED_MUTES_MAX);
    expect(onA).toEqual(onB);
    // B's 160 and A's 40 newest; nothing of B's left out
    expect(onB.filter((k) => k.startsWith("a"))).toHaveLength(40);
    expect(onB).not.toContain("a000@x.test");
    expect(b.notAdded()).toEqual([]);
    expect(await A.shown.list()).toEqual([]);
  });

  it("G10: another device's not-newsletter keeps when it was set there", async () => {
    const { A, B, b, drained } = await pair();
    const at = clock;
    await A.notNewsletters.add({ senders: [{ email: "weekly@news.test", name: "Weekly" }] });
    await drained(A);
    clock += DAY;
    await b.pull();
    expect((await B.notNewsletters.read()).map((e) => [e.email, e.at])).toEqual([["weekly@news.test", at]]);
  });
});

/**
 * Plan 320 §6 on two Macs of one Pro Terno account (one SQLite, one IndexedDB) against the real Worker: an act on a dated
 * item the AI found travels through the app's own records engine and transport and lands on the other Mac's row, worded
 * differently there; one whose row the other Mac hasn't read yet waits for its reader and lands then; nothing comes back.
 * Plan 420: what the person finished while nothing recorded it goes up with the Mac's next run, and the other Mac shows it
 * finished.
 */
import { cleanup } from "@terno/backend/sync-testing";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { startWorker, type Harness } from "./harness";
import { email } from "./share-kit";
import { cloudMac, pair, type Mac } from "./share-macs";

let h: Harness;
beforeAll(async () => {
  h = await startWorker();
});
afterEach(cleanup);
afterAll(() => h.dispose());

const SLOW = { timeout: 15_000 };
const DAY = 86_400_000;
type IncomingMessage = Parameters<Mac["store"]["sync"]["ingest"]>[0][number];
type DatedWrite = Parameters<Mac["store"]["dated"]["finish"]>[0]["rows"][number];

/** a bill from the water company, as each Mac downloaded it */
async function bill(m: Mac, id: string): Promise<number> {
  const mail: IncomingMessage = { accountId: m.gmail!.id, providerMsgId: id, providerThreadId: `T-${id}`, rfcMessageId: `${id}@mail.test`, inReplyTo: null, references: [], from: { name: "Water Co", email: "bills@water.test" }, to: [{ name: "Ana", email: m.gmail!.email }], cc: [], bcc: [], subject: "Your bill", date: Date.now() - DAY, snippet: "", bodyText: "Due on the 15th", bodyHtml: null, bodyState: "full", listId: null, isRead: false, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 10 };
  await m.store.sync.ingest([mail], { applyFilters: false, now: Date.now(), classifier: null });
  return (await m.store.debug.snapshot()).messages.find((x) => x.providerMsgId === id)!.id;
}

/** the dated reader's reading of it on that Mac, then its hook after the commit (as the worker does) */
async function read(m: Mac, messageId: number, text: string): Promise<number> {
  const threadId = (await m.store.debug.snapshot()).messages.find((x) => x.id === messageId)!.threadId;
  const row: DatedWrite = { kind: "pay", item: 0, text, quote: "due on the 15th", dueDay: "2026-12-15", dueAt: Date.now() + 8 * DAY, timed: false, dated: true, actAt: Date.now() + 5 * DAY };
  await m.store.dated.marks.queueScan([messageId], Date.now());
  await m.store.dated.finish({ messageId, threadId, fromScan: true, rows: [row], settled: [], now: Date.now(), model: "m", provider: "p", promptVersion: 1, clearGeneration: m.store.dated.clearGeneration() });
  await m.acts.acts.extracted([messageId]);
  return (await m.store.today.identities({ messageIds: [messageId] }))[0]!.id;
}

describe("plan 320 §6: the person's acts on AI rows between two Macs against the real Worker", () => {
  it("Done on one Mac closes the other's row, worded differently there; an act waits for the other's reader and lands then", async () => {
    const address = email("acts");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true, acts: true, live: true });
    let focused = true;
    const N = await cloudMac(h, { email: address, name: "Phone", store: "sqlite", acts: true, live: true, inFront: () => focused });
    await O.stepUp();
    await pair(O, N);

    const [o1, n1] = [await bill(O, "B1"), await bill(N, "B1")];
    const oi = await read(O, o1, "Pay the water bill");
    const ni = await read(N, n1, "Pay water bill by the 15th");
    // Both stay open. No new mail, focus, manual pull or wake on either side.
    await N.devices.records()!.settled();
    await O.acts.act(oi, "done");
    await vi.waitFor(async () => {
      expect(await N.store.dated.get(ni)).toMatchObject({ state: "done", closedReason: "user" });
    }, SLOW);

    // Later on the phone for a bill the other reader hasn't read yet: the act waits there
    const [o2, n2] = [await bill(O, "B2"), await bill(N, "B2")];
    const later = Date.now() + 2 * DAY;
    const ni2 = await read(N, n2, "Pay the water bill");
    await N.acts.act(ni2, "later", later);
    await vi.waitFor(async () => {
      expect((await O.store.syncRecords.waiting(O.accountId, ["B2"])).length).toBe(1);
    }, SLOW);
    const oi2 = await read(O, o2, "Pay the water bill");
    expect(await O.store.dated.get(oi2)).toMatchObject({ state: "open", deferredUntil: later });
    // A Wi-Fi to cellular handoff replaces a socket even if the old route never reported a disconnect.
    const subscriptions = () => N.net.heard.filter((r) => r.route === "live" && r.status === 200).length;
    const before = subscriptions();
    N.devices.reconnected();
    await vi.waitFor(() => expect(subscriptions()).toBe(before + 1), SLOW);
    // The first live pull is lost. The outstanding change still arrives with no further activity.
    let lost = false;
    N.net.lose = (route, at) => {
      if (route !== "records/pull" || at !== "response" || lost) return false;
      return (lost = true);
    };
    await O.acts.act(oi2, "done");
    await vi.waitFor(async () => expect(await N.store.dated.get(ni2)).toMatchObject({ state: "done" }), SLOW);
    expect(lost).toBe(true);

    // No wake from the test. The subscription's opening sequence alone must cover a change in the gap.
    focused = false;
    N.devices.updateListener();
    const [o3, n3] = [await bill(O, "B3"), await bill(N, "B3")];
    const oi3 = await read(O, o3, "Water");
    const ni3 = await read(N, n3, "Water");
    await O.acts.act(oi3, "done");
    await vi.waitFor(async () => expect(await O.store.syncRecords.outbox.count(O.accountId)).toBe(0), SLOW);
    expect((await N.store.dated.get(ni3))?.state).toBe("open");
    focused = true;
    N.devices.updateListener();
    await vi.waitFor(async () => expect((await N.store.dated.get(ni3))?.state).toBe("done"), SLOW);
    // what was applied from the other Mac was never pushed back
    for (const m of [O, N]) await vi.waitFor(async () => expect(await m.store.syncRecords.outbox.count(m.accountId)).toBe(0), SLOW);
  }, 60_000);

  it("plan 420: what one Mac finished while nothing recorded it goes up with its next run, and the other Mac shows it finished", async () => {
    const address = email("past");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true, acts: true, live: true });
    const N = await cloudMac(h, { email: address, name: "Phone", store: "idb", acts: true, live: true });
    await O.stepUp();
    await pair(O, N);
    const [o1, n1] = [await bill(O, "P1"), await bill(N, "P1")];
    const oi = await read(O, o1, "Pay the water bill");
    // Done while nothing recorded it (syncing off): the row closed, no record made
    const row = (await O.store.dated.get(oi))!;
    await O.store.today.act({ dated: [{ id: oi, revision: row.revision, patch: { state: "done", closedReason: "user", closedAt: Date.now() } }], promises: [] }, null);
    expect(await O.store.dated.get(oi)).toMatchObject({ state: "done" });
    expect(await O.store.syncRecords.outbox.count(O.accountId)).toBe(0);
    // the app starts again: its run sends what was decided since the last one began
    const O2 = O.again();
    await O2.devices.start();
    const ni = await read(N, n1, "Pay water bill by the 15th");
    await vi.waitFor(async () => {
      expect(await N.store.dated.get(ni)).toMatchObject({ state: "done", closedReason: "user" });
    }, SLOW);
    for (const m of [O, N]) await vi.waitFor(async () => expect(await m.store.syncRecords.outbox.count(m.accountId)).toBe(0), SLOW);
  }, 60_000);
});

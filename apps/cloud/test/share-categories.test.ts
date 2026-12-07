/**
 * Plan 321's categories, filters and filings on two Macs of one Pro Terno account (one SQLite, one IndexedDB), through
 * the app's own commands, records engine and transport, against the real Worker: a category each Mac made alike before
 * pairing is one after the first join (the account's name taken before anything is pushed), a filter on it arrives, a
 * person's filing on one Mac arrives on the other, and live mail one Mac's filter archived is left alone by the other.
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

/** a message as each Mac downloaded it, through ingest with the Mac's filters (live: as a sync pass's new mail) */
async function arrive(m: Mac, id: string, live: boolean): Promise<number> {
  const message: IncomingMessage = { accountId: m.gmail!.id, providerMsgId: id, providerThreadId: id, rfcMessageId: `${id}@mail.test`, inReplyTo: null, references: [], from: { name: "Shop", email: "orders@shop.test" }, to: [{ name: "Ana", email: m.gmail!.email }], cc: [], bcc: [], subject: "Your order", date: Date.now() - DAY, snippet: "", bodyText: "Thanks", bodyHtml: null, bodyState: "full", listId: null, isRead: false, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 10 };
  const filterSync = await m.categories.filings.filterSync();
  await m.store.sync.ingest([message], { applyFilters: true, now: Date.now(), classifier: null, ...(filterSync && { filterSync: { ...filterSync, live } }) });
  return (await m.store.debug.snapshot()).messages.find((x) => x.providerMsgId === id)!.threadId;
}

describe("plan 321: categories and filters between two Macs against the real Worker", () => {
  it("one Travel after the first join; a filter, a filing and a filter's archive done once", async () => {
    const address = email("cats");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true, categories: true });
    const N = await cloudMac(h, { email: address, name: "Laptop", store: "idb", categories: true });
    const travelO = await O.categories.categories.recorded.categories.create("Travel", "cyan");
    const travelN = await N.categories.categories.recorded.categories.create("travel", "rose");

    await O.stepUp();
    await pair(O, N);
    await vi.waitFor(async () => {
      O.devices.wake();
      N.devices.wake();
      expect((await N.store.categories.list()).map((c) => [c.id, c.name, c.syncId])).toEqual([[travelN.id, "Travel", travelO.syncId]]);
    }, SLOW);

    await O.categories.categories.recorded.filters.save({ name: "Shop", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "from", op: "contains", value: "shop.test" }], actions: [{ type: "archive" }] } }, Date.now());
    const [o1, n1] = [await arrive(O, "c1", false), await arrive(N, "c1", false)];
    await O.categories.filings.add({ categoryId: travelO.id, threadIds: [o1], addedBy: "user", now: Date.now() });
    await vi.waitFor(async () => {
      N.devices.wake();
      expect((await N.store.filters.list()).map((f) => f.name)).toEqual(["Shop"]);
      expect((await N.store.categories.memberships([n1])).map((m) => m.categoryId)).toEqual([travelN.id]);
    }, SLOW);

    // live mail: archived on O (its done record pushed), left where it is on N, which got it later
    const o2 = await arrive(O, "c2", true);
    expect((await O.store.threads.summaries([o2]))[0]!.inInbox).toBe(false);
    await vi.waitFor(async () => {
      O.devices.wake();
      expect(await O.store.syncRecords.outbox.count(O.accountId)).toBe(0);
    }, SLOW);
    await vi.waitFor(async () => {
      N.devices.wake();
      expect((await N.store.syncRecords.listByKind(N.accountId, "done", null, 10)).length).toBe(1);
    }, SLOW);
    const n2 = await arrive(N, "c2", true);
    expect((await N.store.threads.summaries([n2]))[0]!.inInbox).toBe(true);
    // what was applied from the other Mac was never pushed back
    for (const m of [O, N]) await vi.waitFor(async () => expect(await m.store.syncRecords.outbox.count(m.accountId)).toBe(0), SLOW);
  }, 60_000);
});

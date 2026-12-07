/**
 * Plan 348's pins and reminders on two Macs of one Pro Terno account (one SQLite, one IndexedDB), through the app's own
 * commands, records engine and transport, against the real Worker: a pin made before pairing goes up with the first
 * upload of thread records, then a reminder set on one Mac and cleared on the other, each found by Gmail's thread id.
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
/** (apps/cloud doesn't depend on the store package: its types through the Mac's) */
type IncomingMessage = Parameters<Mac["store"]["sync"]["ingest"]>[0][number];

/** the same Gmail conversation, as each Mac downloaded it */
async function conversation(m: Mac, id: string): Promise<number> {
  const base = { providerThreadId: id, inReplyTo: null, references: [], from: { name: "Bob", email: "bob@people.test" }, to: [{ name: "Ana", email: m.gmail!.email }], cc: [], bcc: [], subject: "Plans", snippet: "", bodyHtml: null, bodyState: "full" as const, listId: null, isRead: false, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 10 };
  const mail: IncomingMessage[] = [0, 1].map((i) => ({ ...base, accountId: m.gmail!.id, providerMsgId: `${id}-${i}`, rfcMessageId: `${id}-${i}@mail.test`, date: Date.now() - DAY + i * 1000, bodyText: `Message ${i}` }));
  await m.store.sync.ingest(mail, { applyFilters: false, now: Date.now(), classifier: null });
  return (await m.store.debug.snapshot()).messages.find((x) => x.providerMsgId === `${id}-0`)!.threadId;
}

describe("plan 348: pins and reminders between two Macs against the real Worker", () => {
  it("a pin made before pairing arrives with the first upload; a reminder set on one Mac and cleared on the other", async () => {
    const address = email("threads");
    const O = await cloudMac(h, { email: address, name: "Studio", store: "sqlite", first: true, threads: true });
    const N = await cloudMac(h, { email: address, name: "Laptop", store: "idb", threads: true });
    const [o, n] = [await conversation(O, "T1"), await conversation(N, "T1")];
    await O.threads.pins.add([o]);

    await O.stepUp();
    await pair(O, N);
    await vi.waitFor(async () => {
      O.devices.wake();
      N.devices.wake();
      expect((await N.store.pins.list()).map((p) => p.threadId)).toEqual([n]);
    }, SLOW);

    const due = Date.now() + DAY;
    await N.threads.reminders.set([n], due, "always");
    await vi.waitFor(async () => {
      O.devices.wake();
      expect((await O.store.reminders.list()).map((r) => [r.threadId, r.dueAt, r.kind])).toEqual([[o, due, "always"]]);
    }, SLOW);
    await O.threads.reminders.clear([o], false);
    await O.threads.pins.remove([o]);
    await vi.waitFor(async () => {
      N.devices.wake();
      expect(await N.store.reminders.list()).toEqual([]);
      expect(await N.store.pins.list()).toEqual([]);
    }, SLOW);
    // what was applied from the other Mac was never pushed back
    for (const m of [O, N]) await vi.waitFor(async () => expect(await m.store.syncRecords.outbox.count(m.accountId)).toBe(0), SLOW);
  }, 60_000);
});

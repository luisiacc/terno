// Plan 320 §4.7 item 6: the demo's hidden join messages in memory, shared by address: two providers (two backends in
// one process) with the same account address read each other's, as two Macs read one mailbox.
import { readJoinMessage } from "@terno/core";
import type { IncomingMessage } from "@terno/store";
import { afterEach, expect, it } from "vitest";
import { createDemoProvider } from "./demo";
import { clearMemoryJoinBoxes, memoryJoinBox } from "./join-memory";
import { joinRaw } from "./test/join.fixture";
import type { ProviderContext, SyncSink } from "./types";

const ME = "shared@example.test";
const signal = new AbortController().signal;
afterEach(() => clearMemoryJoinBoxes());

const demo = (email: string, id = 1) => createDemoProvider({ account: { id, kind: "gmail", email }, store: { locations: {} }, loadCursor: async () => null, saveCursor: async () => {} } as unknown as ProviderContext, 0);

it("one provider writes, another with the same address reads, sweeps and removes; another address sees nothing", async () => {
  const a = demo(ME), b = demo(ME.toUpperCase(), 2), other = demo("other@example.test", 3);
  const ptr = (await a.joinMailbox!.write(joinRaw(ME), async () => {}, signal))!;
  expect(readJoinMessage((await b.joinMailbox!.read(ptr, signal))!, ME)).not.toBeNull();
  expect(await other.joinMailbox!.read(ptr, signal)).toBeNull();
  await b.joinMailbox!.remove(ptr, signal);
  expect(await a.joinMailbox!.read(ptr, signal)).toBeNull();
  // a quit between keeping and hiding: unread until hidden
  let kept: typeof ptr | undefined;
  await expect(a.joinMailbox!.write(joinRaw(ME, { n: 2 }), async (p) => { kept = p; throw new Error("quit"); }, signal)).rejects.toThrow("quit");
  expect(await b.joinMailbox!.read(kept!, signal)).toBeNull();
  await b.joinMailbox!.hide(kept!, signal);
  expect(await b.joinMailbox!.read(kept!, signal)).not.toBeNull();
  await a.joinMailbox!.sweep(Date.now() + 1, signal);
  expect(memoryJoinBox(ME).size).toBe(0);
});

it("a sync meets the hidden messages as a server's Trash shows them, once each, marked for the stores to drop", async () => {
  const a = demo(ME), b = demo(ME, 2);
  await a.joinMailbox!.write(joinRaw(ME), async () => {}, signal);
  const ingested: IncomingMessage[][] = [];
  const sink = { signal, windowStart: 0, async ingest(batch: IncomingMessage[]) { ingested.push(batch); }, setSyncState() {} } as unknown as SyncSink;
  await b.sync(sink);
  await b.sync(sink);
  expect(ingested).toHaveLength(1);
  expect(ingested[0]).toEqual([expect.objectContaining({ accountId: 2, ternoJoin: true, isTrash: true, inInbox: false })]);
});

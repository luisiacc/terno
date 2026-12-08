// Plan 320 §4.7 item 6: Outlook's hidden join messages against a synthetic Graph: the reserved hidden folder made once
// (a 409 looked up and used only if hidden), the same MIME created in it, read back as MIME from it alone, deleted for
// good; and a join message met in mail marked only for the whole envelope.
import { readJoinMessage } from "@terno/core";
import type { IncomingMessage } from "@terno/store";
import { afterEach, expect, it } from "vitest";
import { createNodeIncomingProcessor } from "../../backend/src/incoming-worker";
import { createGraphApiProvider } from "./graph-api";
import { JOIN_FOLDER } from "./graph-join";
import { IncomingPipeline } from "./incoming";
import { SyntheticMicrosoft } from "./test/microsoft.fixture";
import { joinRaw } from "./test/join.fixture";
import type { ProviderContext, SyncSink } from "./types";

const ME = "ana@contoso.com";
const signal = new AbortController().signal;
const opened: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of opened.splice(0).reverse()) await close(); });

async function setup() {
  const ms = await new SyntheticMicrosoft().start();
  const processor = createNodeIncomingProcessor();
  const incoming = new IncomingPipeline(processor);
  const ctx = {
    incoming, incomingProcessor: processor, account: { id: 1, kind: "outlook", email: ME }, config: {},
    store: { messageByProviderId: async () => null, pendingAttachmentBodies: async () => [] },
    loadCursor: async () => null, saveCursor: async () => {},
    fetch: (input: string | URL | Request, init?: RequestInit) => fetch(input, init),
  } as unknown as ProviderContext;
  const token = ms.accessToken();
  const make = () => createGraphApiProvider(ctx, { endpoints: ms.endpoints(), tokens: { get: async () => token, invalidate() {} }, requestsPerSecond: Infinity });
  let provider = make();
  opened.push(async () => { await provider.close(); await processor.close(); incoming.close(); await ms.stop(); });
  const hidden = () => [...ms.folders.values()].filter((f) => f.displayName === JOIN_FOLDER);
  return { ms, hidden, get join() { return provider.joinMailbox!; }, get provider() { return provider; }, async restart() { await provider.close(); provider = make(); } };
}

it("makes the hidden folder once, creates the same MIME in it, reads it back from there and deletes it for good", async () => {
  const t = await setup();
  const kept: string[] = [];
  const ptr = await t.join.write(joinRaw(ME), async (p) => { kept.push(p.id); }, signal);
  expect(ptr?.kind).toBe("graph");
  expect(kept).toEqual([ptr!.id]);
  expect(t.hidden()).toEqual([expect.objectContaining({ isHidden: true, parentFolderId: "root-id" })]);
  expect(t.ms.messages.get(ptr!.id)!.folder).toBe(t.hidden()[0]!.id);
  // Graph's ids asked for are the immutable ones
  expect(t.ms.missingPrefer).toEqual([]);
  const read = await t.join.read(ptr!, signal);
  expect(readJoinMessage(read!, ME)).not.toBeNull();
  // a second write uses the folder it knows; a restart finds it by its name (a 409) and uses it: it's hidden
  await t.join.write(joinRaw(ME, { n: 2 }), async () => {}, signal);
  await t.restart();
  await t.join.write(joinRaw(ME, { n: 3 }), async () => {}, signal);
  expect(t.hidden()).toHaveLength(1);
  expect(t.ms.graphUrls.filter((u) => u === "/v1.0/me/mailFolders")).toHaveLength(2);
  await t.join.remove(ptr!, signal);
  expect(t.ms.messages.has(ptr!.id)).toBe(false);
  expect(t.ms.graphUrls).toContain(`/v1.0/me/messages/${encodeURIComponent(ptr!.id)}/permanentDelete`);
  // gone already: fine
  await t.join.remove(ptr!, signal);
  expect(await t.join.read(ptr!, signal)).toBeNull();
});

it("the reserved name taken by a folder that isn't hidden: no place for one (a code instead)", async () => {
  const t = await setup();
  t.ms.folder(JOIN_FOLDER);
  expect(await t.join.write(joinRaw(ME), async () => { throw new Error("never kept"); }, signal)).toBeNull();
  expect([...t.ms.messages.values()]).toEqual([]);
});

it("reads and deletes only in the hidden folder: a pointer at someone's mail is never touched", async () => {
  const t = await setup();
  await t.join.write(joinRaw(ME), async () => {}, signal);
  const inbox = t.ms.deliver("inbox-id", { mime: new TextDecoder().decode(joinRaw(ME, { n: 5 })) });
  expect(await t.join.read({ kind: "graph", id: inbox }, signal)).toBeNull();
  await t.join.remove({ kind: "graph", id: inbox }, signal);
  expect(t.ms.messages.has(inbox)).toBe(true);
});

it("a sweep deletes join messages in the hidden folder older than `before`", async () => {
  const t = await setup();
  const old = (await t.join.write(joinRaw(ME, { n: 1 }), async () => {}, signal))!;
  const fresh = (await t.join.write(joinRaw(ME, { n: 2 }), async () => {}, signal))!;
  t.ms.messages.get(old.id)!.received = Date.UTC(2026, 10, 1);
  t.ms.messages.get(fresh.id)!.received = Date.UTC(2026, 11, 8);
  await t.join.sweep(Date.UTC(2026, 11, 1), signal);
  expect(t.ms.messages.has(old.id)).toBe(false);
  expect(t.ms.messages.has(fresh.id)).toBe(true);
});

it("marks a join message a search finds only for the whole envelope; the repairs list describes none", async () => {
  const t = await setup();
  const own = t.ms.deliver("inbox-id", { mime: new TextDecoder().decode(joinRaw(ME)), from: ME, to: [ME] });
  const copied = t.ms.deliver("inbox-id", { mime: new TextDecoder().decode(joinRaw(ME, { n: 2, from: "mallory@example.test" })), from: "mallory@example.test", to: [ME] });
  const ingested: IncomingMessage[] = [];
  const sink = { signal, windowStart: 0, async ingest(batch: IncomingMessage[]) { ingested.push(...batch); }, async updateFlags() {}, async removeMessages() {}, async setBody() {}, async setSyncState() {}, async pendingMessageIds() { return new Set(); } } as unknown as SyncSink;
  await t.provider.fetchHits!([{ id: own, date: 1 }, { id: copied, date: 2 }], sink);
  expect(ingested.map((m) => [m.providerMsgId, m.ternoJoin])).toEqual(expect.arrayContaining([[own, true], [copied, undefined]]));
  expect(await t.provider.describe!(own, signal)).toBeUndefined();
  expect(await t.provider.describe!(copied, signal)).toMatchObject({ from: "mallory@example.test" });
});

it("the real-mailbox run: says when the hidden folder's newest message arrived (no folder yet: null), so a pass can knock", async () => {
  const t = await setup();
  expect(await t.join.newest!(signal)).toBeNull();
  const before = Date.now() - 1000;
  await t.join.write(joinRaw(ME), async () => {}, signal);
  const at = await t.join.newest!(signal);
  expect(at).toBeGreaterThan(before);
});

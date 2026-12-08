// Plan 320 §4.7 item 6: a hidden join message is marked `ternoJoin` where mail is parsed, only for the whole envelope
// (the header, From and To the account alone): a copied header in someone else's mail stays mail.
import type { IncomingMessage } from "@terno/store";
import { afterEach, expect, it } from "vitest";
import { createNodeIncomingProcessor } from "../../backend/src/incoming-worker";
import { createGmailApiProvider, toBase64url } from "./gmail-api";
import { IncomingPipeline } from "./incoming";
import { processIncoming } from "./incoming-processing-worker";
import { headerFields, messageAddresses, oneHeader, parseRaw } from "./mime";
import { joinRaw } from "./test/join.fixture";
import type { ProviderContext, SyncSink } from "./types";
import { isJoinEnvelope } from "@terno/core";

const ME = "reader@example.test";
const signal = new AbortController().signal;
const closers: (() => Promise<void>)[] = [];
afterEach(async () => { for (const c of closers.splice(0)) await c(); });
const text = (raw: Uint8Array) => new TextDecoder().decode(raw);

it("the parser hands the X-Terno-Join header unfolded, and none when it's repeated; the worker carries it", async () => {
  const raw = text(joinRaw(ME));
  const header = /^X-Terno-Join: (.*)$/m.exec(raw)![1]!.trim();
  const folded = raw.replace(`X-Terno-Join: ${header}`, `X-Terno-Join: ${header.replace("; id=", ";\r\n id=")}`);
  expect((await parseRaw(folded)).joinHeader).toBe(header);
  expect((await parseRaw(raw.replace("X-Terno-Join:", `X-Terno-Join: ${header}\r\nX-Terno-Join:`))).joinHeader).toBeNull();
  expect((await parseRaw("From: a@example.test\r\nSubject: hi\r\n\r\nhello")).joinHeader).toBeNull();
  const worked = await processIncoming({ kind: "mime", chunks: [joinRaw(ME)] });
  expect(worked.message.joinHeader).toBe(header);
});

it("IMAP's header fetch marks only the whole envelope: the account's own From and To, alone", () => {
  const block = (raw: Uint8Array) => new TextEncoder().encode(`${text(raw).split("\r\n\r\n")[0]}\r\n\r\n`);
  const mark = (raw: Uint8Array) => {
    const fields = headerFields(block(raw));
    const addrs = messageAddresses(fields);
    return isJoinEnvelope({ joinHeader: oneHeader(fields("x-terno-join")), from: addrs.from, to: addrs.to }, ME);
  };
  expect(mark(joinRaw(ME))).toBe(true);
  expect(mark(joinRaw(ME, { from: "mallory@example.test" }))).toBe(false);
  expect(mark(new TextEncoder().encode(text(joinRaw(ME)).replace(`To: <${ME}>`, `To: <${ME}>, <other@example.test>`)))).toBe(false);
});

function gmail(messages: Record<string, Uint8Array>) {
  const processor = createNodeIncomingProcessor();
  const incoming = new IncomingPipeline(processor);
  const ctx = {
    incoming, incomingProcessor: processor, account: { id: 1, kind: "gmail", email: ME }, config: {},
    store: { messageByProviderId: async () => null },
    fetch: async (input: string | URL) => {
      const url = new URL(String(input));
      const id = url.pathname.split("/").at(-1)!;
      const raw = messages[id]!;
      if (url.searchParams.get("format") === "metadata") {
        const wanted = new Set(url.searchParams.getAll("metadataHeaders").map((h) => h.toLowerCase()));
        const headers = text(raw).split("\r\n\r\n")[0]!.split("\r\n").map((l) => ({ name: l.slice(0, l.indexOf(":")), value: l.slice(l.indexOf(":") + 1).trim() })).filter((h) => wanted.has(h.name.toLowerCase()));
        return Response.json({ id, internalDate: "1", payload: { headers } });
      }
      return Response.json({ id, threadId: id, labelIds: ["TRASH"], raw: toBase64url(raw), internalDate: "1" });
    },
  } as unknown as ProviderContext;
  const provider = createGmailApiProvider(ctx, { tokens: { get: async () => "synthetic", invalidate() {} }, buildRaw: async () => new Uint8Array() });
  closers.push(async () => { await provider.close(); await processor.close(); incoming.close(); });
  return provider;
}

it("Gmail marks a join message it downloads only for the whole envelope, and the repairs list describes none", async () => {
  const provider = gmail({ own: joinRaw(ME), copied: joinRaw(ME, { from: "mallory@example.test" }) });
  const ingested: IncomingMessage[] = [];
  const sink = { signal, windowStart: 0, async ingest(batch: IncomingMessage[]) { ingested.push(...batch); }, async updateFlags() {}, async removeMessages() {}, async setBody() {}, async setSyncState() {}, async pendingMessageIds() { return new Set(); } } as unknown as SyncSink;
  await provider.fetchHits!([{ id: "own", date: 1 }, { id: "copied", date: 2 }], sink);
  expect(Object.fromEntries(ingested.map((m) => [m.providerMsgId, m.ternoJoin]))).toEqual({ own: true, copied: undefined });
  expect(await provider.describe!("own", signal)).toBeUndefined();
  expect(await provider.describe!("copied", signal)).toMatchObject({ subject: "Terno: adding a device to your account", from: "mallory@example.test" });
});

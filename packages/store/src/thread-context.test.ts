/**
 * Plan 446 §3.6–3.7: what the writer reads of one thread. The pinned message (a reply's or forward's, not always the
 * newest inbound) takes first place in the budget; mail in Spam reaches no AI, wholly or in part.
 */
import { describe, expect, it } from "vitest";
import type { SummarySourceMessage, SummarySources } from "./ai-summaries";
import { readThreadContext } from "./writing";

const message = (id: number, over: Partial<SummarySourceMessage> = {}): SummarySourceMessage => ({
  id,
  fromName: "Ana",
  fromEmail: "ana@acme.test",
  date: id * 1000,
  snippet: `snippet ${id}`,
  subject: "Atlas",
  own: false,
  read: true,
  to: [],
  cc: [],
  list: false,
  person: null,
  trash: false,
  spam: false,
  bodyState: "full",
  bodyUnavailable: false,
  code: null,
  markedAt: null,
  ...over,
});

const sources = (messages: SummarySourceMessage[], over: Partial<SummarySources> = {}): SummarySources => ({
  threadId: 7,
  accountId: 1,
  accountEmail: "me@x.test",
  ownEmails: ["me@x.test"],
  subject: "Atlas",
  inInbox: true,
  inSpam: false,
  inTrash: false,
  hasSpam: false,
  tab: 0,
  stamp: "s",
  messages,
  ...over,
});

/** what was asked for, and each body as long as its limit */
function reader() {
  const asked: { messageId: number; limit: number }[][] = [];
  const text = (requests: readonly { messageId: number; limit: number }[]) => {
    asked.push([...requests]);
    return Promise.resolve(new Map(requests.map((r) => [r.messageId, "x".repeat(r.limit)] as const)));
  };
  return { asked, text };
}

describe("readThreadContext", () => {
  const thread = [message(1), message(2, { own: true }), message(3), message(4)];

  it("gives the pinned message the first, larger share, ahead of the newest inbound", async () => {
    const r = reader();
    const ctx = await readThreadContext(sources(thread), new Map(), { maxBodies: 2, maxChars: 1000, first: 1 }, r.text);
    expect(r.asked[0]).toEqual([
      { messageId: 1, limit: 500 },
      { messageId: 4, limit: 500 },
    ]);
    // the default still says which is newest, for a caller that pins nothing
    expect(ctx.newestInbound).toBe(4);
    expect(ctx.messages.find((m) => m.id === 1)!.text).toHaveLength(500);
  });

  it("with one body, it is the pinned message's, the whole budget; without a pin, the newest inbound's", async () => {
    const pinned = reader();
    await readThreadContext(sources(thread), new Map(), { maxBodies: 1, maxChars: 800, first: 2 }, pinned.text);
    expect(pinned.asked[0]).toEqual([{ messageId: 2, limit: 800 }]);
    const plain = reader();
    await readThreadContext(sources(thread), new Map(), { maxBodies: 1, maxChars: 800 }, plain.text);
    expect(plain.asked[0]).toEqual([{ messageId: 4, limit: 800 }]);
  });

  it("a pin that isn't in the thread any more falls back to the newest inbound", async () => {
    const r = reader();
    await readThreadContext(sources(thread), new Map(), { maxBodies: 1, maxChars: 100, first: 99 }, r.text);
    expect(r.asked[0]).toEqual([{ messageId: 4, limit: 100 }]);
  });

  it("never lists a spam message, and reads no body of a thread with one, even pinned", async () => {
    const r = reader();
    const ctx = await readThreadContext(sources([...thread, message(5, { spam: true })], { hasSpam: true }), new Map(), { maxBodies: 5, maxChars: 1000, first: 5 }, r.text);
    expect(ctx.spam).toBe(true);
    expect(ctx.messages.map((m) => m.id)).toEqual([1, 2, 3, 4]);
    expect(ctx.messages.every((m) => m.text === null)).toBe(true);
    expect(r.asked).toEqual([]);
  });

  it("a thread in Spam reads nothing, its spam messages not even listed", async () => {
    const r = reader();
    const ctx = await readThreadContext(sources([message(1, { spam: true }), message(2, { spam: true })], { inSpam: true, inInbox: false, hasSpam: true }), new Map(), { maxBodies: 5, maxChars: 1000 }, r.text);
    expect(ctx).toMatchObject({ spam: true, messages: [], newestInbound: null });
    expect(r.asked).toEqual([]);
  });

  it("a thread with no spam says so and reads as before", async () => {
    const r = reader();
    const ctx = await readThreadContext(sources(thread), new Map(), { maxBodies: 2, maxChars: 1000 }, r.text);
    expect(ctx.spam).toBe(false);
    expect(r.asked[0]!.map((q) => q.messageId)).toEqual([4, 3]);
  });
});

import { describe, expect, it } from "vitest";
import { passageOf, readPassages, type AskHeader, type AskPassageIo } from "./ask";
import { BODY_PART_UNITS, encodeBodyPart, type BodyPartSource } from "./body-parts";

const io = (ids: number[]): AskPassageIo =>
  ({
    matching: async () => ({ ids: ids.map((id) => ({ id, threadId: 1 })), incomplete: false }),
    newest: async () => new Map([[1, ids[0]!]]),
    headers: async (chosen: readonly number[]) => new Map(chosen.map((id) => [id, { id, threadId: 1, accountId: 1, fromName: "A", fromEmail: "a@x.test", subject: "s", snippet: "s", date: id, own: false, spam: false, trash: false, draft: false, bodyState: "full", bodyUnavailable: false }])),
    text: async () => "lease ".repeat(2000),
  }) as unknown as AskPassageIo;

const request = (maxChars: number) => ({ threadIds: [1], queries: [{ query: { terms: [{ field: "text", value: "lease" }], anyOf: [] } }] as never, maxMessages: 40, maxChars });

describe("what a page of passages left out (plan 141)", () => {
  it("is nothing when it read them all", async () => {
    expect((await readPassages(request(1_000_000), io([3, 2, 1]))).omitted).toBe(false);
  });
  it("counts what the per-thread limit left", async () => {
    expect((await readPassages(request(1_000_000), io([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]))).omitted).toBe(true);
  });
  it("counts what the character budget left, though it was chosen", async () => {
    const r = await readPassages(request(10), io([3, 2, 1]));
    expect(r.messages.length).toBeLessThan(3);
    expect(r.omitted).toBe(true);
  });
});

describe("plan 158: a phrase is found as search finds it", () => {
  it("whatever lies between its words: punctuation, a line break, more than one space", () => {
    const filler = "palabras de relleno ".repeat(60);
    for (const between of [": ", "\n", "   "]) expect(passageOf(`${filler}the door${between}code is 4921`, ["door code"])).toContain("4921");
  });
});

describe("plan 453, after Codex's code review", () => {
  const notice = (i: number, at: number, length: number) => {
    const code = `GFUS0108${String(7700000000 + i)}`;
    const filler = "Explore fast delivery items today. ";
    const head = filler.repeat(Math.ceil(at / filler.length)).slice(0, at);
    return { code, text: `${head} Tracking number: ${code}. ${filler.repeat(Math.ceil(length / filler.length))}`.slice(0, length) };
  };
  const ioOf = (count: number, body: (id: number) => string | BodyPartSource, over: Partial<AskHeader> = {}) => {
    const calls = { text: 0 };
    const ids = Array.from({ length: count }, (_, i) => i + 1);
    const io = {
      matching: async () => ({ ids: ids.map((id) => ({ id, threadId: id })), incomplete: false }),
      newest: async () => new Map(),
      headers: async (chosen: readonly number[]) => new Map(chosen.map((id) => [id, { id, threadId: id, accountId: 1, rfcMessageId: null, fromName: "Shop", fromEmail: "orders@shop.test", subject: `Order ${id} shipped`, snippet: "snippet", date: 1_000_000 - id, own: false, spam: false, trash: false, draft: false, bodyState: "full", bodyUnavailable: false, ...over } satisfies AskHeader])),
      text: async (id: number) => (calls.text++, body(id)),
    } as AskPassageIo;
    return { io, ids, calls };
  };
  const every = (ids: number[], maxChars = 384_000) => ({ threadIds: ids, queries: [{ query: { terms: [{ field: "text", value: "shipped" }], anyOf: [] } }] as never, maxMessages: 600, maxChars, reach: "all" as const, find: { words: ["tracking number"], kind: "code" as const } });
  const parts = (text: string): BodyPartSource => {
    const chunks = Array.from({ length: Math.ceil(text.length / BODY_PART_UNITS) }, (_, k) => text.slice(k * BODY_PART_UNITS, (k + 1) * BODY_PART_UNITS));
    return { read: async (after) => (after + 1 < chunks.length ? { ordinal: after + 1, value: encodeBodyPart(chunks[after + 1]!) } : null) };
  };

  it("a stored body comes whole, and all of it counts against the read's work", async () => {
    const { io, ids, calls } = ioOf(300, (id) => notice(id, 30_000, 32_000).text);
    const r = await readPassages(every(ids), io);
    expect(calls.text).toBeLessThanOrEqual(Math.ceil((4 * 1024 * 1024) / 32_000));
    // what wasn't read is its snippet, said to be in part, never "more match"
    expect(r.messages).toHaveLength(300);
    for (const m of r.messages.filter((m) => m.text === "snippet")) expect(m.part).toBe(true);
    expect(r.omitted).toBe(false);
  });

  it("a fact in a part already read is kept, however small the email's share", async () => {
    const bodies = new Map(Array.from({ length: 300 }, (_, i) => [i + 1, notice(i + 1, 21_600, 40_000)]));
    const { io, ids } = ioOf(300, (id) => parts(bodies.get(id)!.text));
    const r = await readPassages(every(ids), io);
    const read = r.messages.filter((m) => m.text !== "snippet");
    expect(read.length).toBeGreaterThan(100);
    for (const m of read) expect(m.text).toContain(bodies.get(m.messageId)!.code);
  });

  it("a body stored in part is said to be read in part, and isn't more matching", async () => {
    const { io, ids } = ioOf(1, () => "Cached text", { bodyState: "partial" });
    const r = await readPassages(every(ids), io);
    expect(r.messages[0]).toMatchObject({ text: "Cached text", part: true });
    expect(r.omitted).toBe(false);
  });

  it("every message's headers come out first: what fits at a line each is read, never a passage cut to nothing", async () => {
    const { io, ids } = ioOf(10, (id) => notice(id, 1500, 3000).text);
    const header = 400;
    const r = await readPassages({ ...every(ids, 10 * (header + 300)), headerChars: () => header }, io);
    expect(r.messages).toHaveLength(10);
    expect(r.messages.reduce((n, m) => n + header + m.text.length, 0)).toBeLessThanOrEqual(10 * (header + 300));
  });
});

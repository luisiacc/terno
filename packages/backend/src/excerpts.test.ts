/**
 * Plan 331: threads.excerpts is latest-wins per client, and the palette's asks run on a lane of their own: one never cuts
 * the list's short (the list asks about a row once).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { demoRegistry } from "@terno/mail";
import { afterEach, describe, expect, it } from "vitest";
import { Backend, plaintextCipher } from "./backend";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "terno-excerpts-"));
  const backend = new Backend({ dbPath: join(dir, "terno.db"), version: "test", cipher: plaintextCipher, providers: demoRegistry, now: () => 1, autoSync: false });
  await backend.store.ready;
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "renderer-1", origin: "renderer" });
  cleanups.push(async () => {
    await backend.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  });
  // each read waits to be let go, and keeps the signal it was given
  const reads: { signal: { readonly aborted: boolean } | undefined; done: () => void; answer: (messages: { threadId: number; text: string }[]) => void }[] = [];
  backend.store.ask.passages = (p) =>
    new Promise((resolve) => reads.push({ signal: p.signal ?? undefined, done: () => resolve({ messages: [] } as never), answer: (messages) => resolve({ messages } as never) }));
  return { client: new RpcClient(c), reads, backend };
}

const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(check()).toBe(true);
};

describe("threads.excerpts", () => {
  it("the palette's ask leaves the list's running; each lane's next ask replaces its own", async () => {
    const { client, reads } = await setup();
    const list = client.call("threads.excerpts", { query: "zzword", threadIds: [1] });
    await until(() => reads.length === 1);
    const palette = client.call("threads.excerpts", { query: "zzword", threadIds: [2], lane: "palette" });
    await until(() => reads.length === 2);
    expect(reads[0]!.signal?.aborted).toBe(false);
    const palette2 = client.call("threads.excerpts", { query: "zzother", threadIds: [3], lane: "palette" });
    await until(() => reads.length === 3);
    expect(reads[1]!.signal?.aborted).toBe(true);
    expect(reads[0]!.signal?.aborted).toBe(false);
    const list2 = client.call("threads.excerpts", { query: "zzword", threadIds: [4] });
    await until(() => reads.length === 4);
    expect(reads[0]!.signal?.aborted).toBe(true);
    expect(reads[2]!.signal?.aborted).toBe(false);
    for (const r of reads) r.done();
    await Promise.all([list, palette, palette2, list2]);
  });

  it("leads with the words the row's sender and subject don't show, and takes any match when no message has them (plan 428)", async () => {
    const { client, reads, backend } = await setup();
    const subjects: Record<number, string> = { 1: "Your invoice", 2: "Hola", 3: "Invoice for March", 4: "Invoice for April" };
    backend.store.threads.summaries = async (ids) => ids.map((id) => ({ id, fromName: "Ana", fromEmail: "ana@x.test", subject: subjects[id], snippet: "" })) as never;
    const asked = client.call("threads.excerpts", { query: "invoice overdue", threadIds: [1, 2, 3, 4] });
    await until(() => reads.length === 1);
    reads[0]!.answer([
      // the subject shows "invoice": the sentence with "overdue", past the one with "invoice"
      { threadId: 1, text: "Here is the invoice for March. It is now overdue by a week." },
      // it shows neither: the first sentence with either
      { threadId: 2, text: "The invoice is attached. It is overdue." },
      // no message has "overdue": the sentence with "invoice" stands
      { threadId: 3, text: "The invoice is attached." },
      { threadId: 3, text: "Thanks!" },
      // a later message with "overdue" takes the place of an earlier one's "invoice"
      { threadId: 4, text: "The invoice is attached." },
      { threadId: 4, text: "Still overdue, sorry." },
    ]);
    expect((await asked).excerpts).toEqual([
      { threadId: 1, text: "It is now overdue by a week." },
      { threadId: 2, text: "The invoice is attached." },
      { threadId: 3, text: "The invoice is attached." },
      { threadId: 4, text: "Still overdue, sorry." },
    ]);
  });
});

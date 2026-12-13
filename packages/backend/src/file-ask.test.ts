import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AiError, type AiTasks } from "@terno/ai";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { demoRegistry } from "@terno/mail";
import { ingest, msg } from "@terno/store/conformance";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { FILE_ASK_AT_ONCE } from "./file-ask";

/** Plan 434 (revision): `ai.fileAsk`, the model's reading of which file a reply's asker means, with the offline model. */

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
  vi.restoreAllMocks();
});

const NOW = Date.UTC(2026, 11, 13, 10);
const ana = { name: "Ana", email: "ana@x.test" };
const file = (filename: string, over: { mime?: string; contentId?: string } = {}) => ({ filename, mime: over.mime ?? "application/pdf", size: 3, bytes: new Uint8Array([1, 2, 3]), ...(over.contentId ? { contentId: over.contentId } : {}) });

async function setup(o: { provider?: "fake" | "none"; ask?: string; spam?: boolean; list?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "terno-file-ask-"));
  const backend = new Backend({ dbPath: join(dir, "a.db"), version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, demoAi: true, now: () => NOW });
  await backend.store.ready;
  const connect = (origin: "renderer" | "dev" | "mcp") => {
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId: origin, origin });
    return new RpcClient(c);
  };
  const renderer = connect("renderer");
  cleanups.push(async () => {
    await backend.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  });
  const { account } = await backend.store.accounts.create({ kind: "imap", email: "me@x.test", displayName: "Me", color: "brown", now: 0 });
  if ((o.provider ?? "fake") === "fake") await renderer.call("settings.update", { ai: { provider: "fake", model: "demo" } });
  const me = { name: "Me", email: account.email };
  const sent = (id: string, date: number, attachments: ReturnType<typeof file>[], over: object = {}) =>
    msg({ accountId: account.id, providerMsgId: id, rfcMessageId: `${id}@t`, from: me, to: [ana], isSent: true, inInbox: false, hasAttachments: true, date, attachments, ...over });
  await ingest(backend.store, [
    sent("plan", 1000, [file("Floor plan v2.pdf"), file("logo.png", { mime: "image/png", contentId: "logo@x" })]),
    sent("budget", 2000, [file("Budget.xlsx", { mime: "application/vnd.ms-excel" })]),
    msg({ accountId: account.id, providerMsgId: "ask", rfcMessageId: "ask@t", inReplyTo: "plan@t", references: ["plan@t"], from: ana, to: [me], bodyText: o.ask ?? "Could you send me the floor plan again?", date: 3000, isSpam: o.spam ?? false, inInbox: !o.spam, ...(o.list ? { listId: "team.x.test" } : {}) }),
  ]);
  const ask = (await backend.store.debug.snapshot()).messages.find((m) => m.providerMsgId === "ask")!;
  const { sent: looked } = await renderer.call("attachments.sentFiles", { accountId: account.id, replyTo: ask.id, threadId: ask.threadId, limit: 50 });
  const files = looked.flatMap((m) => m.files.map((f) => ({ messageId: m.messageId, partId: f.id })));
  const request = { accountId: account.id, replyTo: ask.id, threadId: ask.threadId, asked: ask.date, text: o.ask ?? "Could you send me the floor plan again?", files };
  return { backend, connect, renderer, request, looked, accountId: account.id };
}

/** what the model was given, by spying on the tasks `forTask` hands out */
function spyOnPick(backend: Backend, answer?: (input: Parameters<AiTasks["pickAskedFile"]>[0], signal?: AbortSignal) => Promise<{ index: number | null; confidence: number | null }>) {
  const seen: Parameters<AiTasks["pickAskedFile"]>[0][] = [];
  const real = backend.aiService.forTask.bind(backend.aiService);
  vi.spyOn(backend.aiService, "forTask").mockImplementation(async (job, o) => {
    const tasks = await real(job, o);
    return { ...tasks, pickAskedFile: (input, signal) => (seen.push(input), answer ? answer(input, signal) : tasks.pickAskedFile(input, signal)) } as AiTasks;
  });
  return seen;
}

describe("ai.fileAsk", () => {
  it("the model's pick, as a place in the renderer's list; the names, dates and places read from the store", async () => {
    const { backend, renderer, request, looked } = await setup();
    const seen = spyOnPick(backend);
    const { index } = await renderer.call("ai.fileAsk", request);
    expect(request.files[index!]).toEqual({ messageId: looked[1]!.messageId, partId: looked[1]!.files[0]!.id });
    expect(seen[0]!.files.map((f) => [f.name, f.here, f.inText])).toEqual([["Budget.xlsx", false, false], ["Floor plan v2.pdf", true, false], ["logo.png", true, true]]);
    // "yesterday" is the asker's: the day they wrote it (Codex code review 10)
    expect(seen[0]!.asked).toBe(3000);
  });

  it("none is none", async () => {
    const { renderer, request } = await setup({ ask: "Thanks, see you on Tuesday!" });
    expect(await renderer.call("ai.fileAsk", { ...request, text: "Thanks, see you on Tuesday!" })).toEqual({ index: null });
  });

  it("the composer's alone", async () => {
    const { connect, request } = await setup();
    for (const origin of ["dev", "mcp"] as const) await expect(connect(origin).call("ai.fileAsk", request)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("a source in Spam or a list's, or a file the store doesn't give for it, reaches no model (Codex critique 2)", async () => {
    for (const o of [{ spam: true }, { list: true }]) {
      const { backend, renderer, request, looked } = await setup(o);
      const seen = spyOnPick(backend);
      // the look itself found nothing for such a source; ids sent anyway are read again and refused
      expect(looked).toEqual([]);
      const forged = { ...request, files: [{ messageId: 1, partId: 1 }] };
      expect(await renderer.call("ai.fileAsk", forged)).toEqual({ index: null });
      expect(seen).toEqual([]);
    }
    const { backend, renderer, request } = await setup();
    const seen = spyOnPick(backend);
    // a part that isn't that message's is left out; the rest keep their places
    expect(await renderer.call("ai.fileAsk", { ...request, files: [{ messageId: request.files[0]!.messageId, partId: 999_999 }, request.files[1]!] })).toEqual({ index: 1 });
    expect(seen[0]!.files.map((f) => f.name)).toEqual(["Floor plan v2.pdf"]);
  });

  it("not offered: no provider, or the account's AI off, says so and calls nothing (the renderer's rules run)", async () => {
    const none = await setup({ provider: "none" });
    await expect(none.renderer.call("ai.fileAsk", none.request)).rejects.toMatchObject({ code: "UNAVAILABLE", details: { aiErrorKind: "not_configured" } });
    const off = await setup();
    const seen = spyOnPick(off.backend);
    await off.renderer.call("accounts.update", { id: off.accountId, ai: false });
    await expect(off.renderer.call("ai.fileAsk", off.request)).rejects.toMatchObject({ details: { aiErrorKind: "not_configured" } });
    expect(seen).toEqual([]);
  });

  it("the model failing comes back by its kind, never as a throw past the RPC; a third at once is refused as busy", async () => {
    const { backend, renderer, request } = await setup();
    spyOnPick(backend, async () => {
      throw new AiError("limit", "rate_limited");
    });
    await expect(renderer.call("ai.fileAsk", request)).rejects.toMatchObject({ code: "UNAVAILABLE", details: { aiErrorKind: "rate_limited" } });
    vi.restoreAllMocks();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    spyOnPick(backend, async () => (await held, { index: 0, confidence: null }));
    const running = Array.from({ length: FILE_ASK_AT_ONCE }, () => renderer.call("ai.fileAsk", request));
    await new Promise((r) => setTimeout(r, 20));
    await expect(renderer.call("ai.fileAsk", request)).rejects.toMatchObject({ details: { aiErrorKind: "rate_limited" } });
    release();
    for (const r of running) expect(await r).toEqual({ index: 0 });
  });

  it("Codex code review: a provider changed meanwhile stops it, nothing goes on to the old one; a file sent after they wrote isn't theirs to ask for", async () => {
    const { backend, renderer, request } = await setup();
    // the model hasn't answered when the provider changes: the call it was given stops
    spyOnPick(backend, (_input, signal) => new Promise((_, reject) => {
      signal!.addEventListener("abort", () => reject(new AiError("stopped", "cancelled")), { once: true });
      queueMicrotask(() => backend.aiService.configChanged());
    }));
    await expect(renderer.call("ai.fileAsk", request)).rejects.toMatchObject({ details: { aiErrorKind: "cancelled" } });
    vi.restoreAllMocks();
    const seen = spyOnPick(backend);
    // Budget.xlsx went at 2000: asked at 1500, only the floor plan (1000) and its logo are theirs to mean
    expect(await renderer.call("ai.fileAsk", { ...request, asked: 1500 })).toMatchObject({ index: expect.any(Number) });
    expect(seen[0]!.files.map((f) => f.name)).toEqual(["Floor plan v2.pdf", "logo.png"]);
  });

  it("Codex code review, round 2: a key saved meanwhile (ai.setKey) stops it, for the job may go elsewhere now", async () => {
    const { backend, renderer, request } = await setup();
    let pending = false;
    spyOnPick(backend, (_input, signal) => new Promise((_, reject) => {
      pending = true;
      signal!.addEventListener("abort", () => reject(new AiError("stopped", "cancelled")), { once: true });
    }));
    const call = renderer.call("ai.fileAsk", request);
    await vi.waitFor(() => expect(pending).toBe(true));
    await renderer.call("ai.setKey", { provider: "jev", value: "jev-test-key-0000" });
    await expect(call).rejects.toMatchObject({ details: { aiErrorKind: "cancelled" } });
  });

  it("Codex code review, round 2: the deadline passing while it gets ready is no answer (timeout: the rules run), never a none", async () => {
    // during the first of the two messages' reads (the rest aren't read), and during the last
    for (const blockAt of [1, 2]) {
      const { backend, renderer, request } = await setup();
      const deadline = new AbortController();
      vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      const read = backend.store.attachments.sentFiles.bind(backend.store.attachments);
      let reads = 0;
      vi.spyOn(backend.store.attachments, "sentFiles").mockImplementation(async (q) => {
        if (++reads === blockAt) await held;
        return read(q);
      });
      const seen = spyOnPick(backend);
      const call = renderer.call("ai.fileAsk", request);
      await vi.waitFor(() => expect(reads).toBe(blockAt));
      deadline.abort();
      release();
      await expect(call, `at ${blockAt}`).rejects.toMatchObject({ details: { aiErrorKind: "timeout" } });
      expect(reads).toBe(blockAt);
      expect(seen).toEqual([]);
      vi.restoreAllMocks();
    }
  });

  it("JEV's pick under its floor is no pick", async () => {
    const { backend, renderer, request } = await setup();
    spyOnPick(backend, async () => ({ index: 1, confidence: 0.2 }));
    expect(await renderer.call("ai.fileAsk", request)).toEqual({ index: null });
  });
});

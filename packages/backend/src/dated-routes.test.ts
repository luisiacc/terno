/**
 * Plan 484 through the real backend (RPC, settings, SQLite), with a scripted model and clock: a request to an address that
 * forwards to you (an alias) was read before the address was known, and is repaired once it is; what the reader keeps from a
 * repair; an open request shown early. The store's side is in the routes conformance suite.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAi, promptText, type AiOptions, type Completion, type CompletionRequest, type ProviderConfig } from "@terno/ai";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { demoRegistry } from "@terno/mail";
import { msg, threadOf } from "@terno/store/conformance";
import type { DatedFinish, DatedWrite, IncomingMessage } from "@terno/store";
import { sqlDb } from "@terno/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { checkDates, repairOnly } from "./dated";

const NOW = new Date(2026, 11, 16, 12).getTime();
const me = { name: "Nora", email: "nora@quill.test" };
const alias = { name: "", email: "hola@pricely.com" };
const marta = { name: "Marta Ibáñez", email: "marta.ibanez@gmail.com" };
const PLAN_TEXT = "Hola, quisiera pasar al plan básico a partir del mes que viene. Gracias.";
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

type Item = { kind: string; text: string; quote: string; due: string | null; time: string | null };
/** the dated readings (no other task's) */
const dated = (rs: readonly CompletionRequest[]) => rs.filter((r) => r.schema?.name === "dated_mail");
/** everything the model is told */
const told = (r: CompletionRequest) => `${promptText(r.system)}\n${r.messages.map((m) => promptText(m.content)).join("\n")}`;
const reply = (items: Item[] = [], moved: { label: string; due: string; time: string | null; evidence: string }[] = []): Completion => ({ text: JSON.stringify({ items, settled: [], moved: moved.map((m) => ({ text: null, textEvidence: null, ...m })), replaced: [] }), stop: "end" });
const planAsk: Item = { kind: "ask", text: "Help Marta move to the basic plan", quote: "quisiera pasar al plan básico a partir del mes que viene", due: null, time: null };

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "terno-routes-"));
  const model = { requests: [] as CompletionRequest[], answer: (_r: CompletionRequest): Completion => reply() };
  const clock = { now: NOW };
  const factory = (config: ProviderConfig, options: AiOptions) =>
    createAi(config, { ...options, transport: { complete: async (req) => { model.requests.push(req); return model.answer(req); } } });
  const backend = new Backend({ dbPath: join(dir, "d.db"), version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, demoAi: true, aiFactory: factory, now: () => clock.now });
  await backend.store.ready;
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "r", origin: "renderer" });
  const client = new RpcClient(c);
  const { account } = await backend.store.accounts.create({ kind: "gmail", email: me.email, displayName: me.name, color: "brown", now: 0 });
  await client.call("settings.update", { ai: { provider: "fake", model: "demo" } });
  await client.call("settings.update", { dated: { enabled: false } });
  await client.call("settings.update", { dated: { enabled: true } });
  clock.now += 120_000;
  cleanups.push(async () => {
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  let seq = 0;
  const receive = async (over: Partial<IncomingMessage> = {}) => {
    const id = `r-${seq++}`;
    const m = msg({ accountId: account.id, from: marta, to: [alias], isSent: false, inInbox: true, isRead: false, date: clock.now - 60_000 + seq, subject: "Mi plan", bodyText: PLAN_TEXT, providerMsgId: id, ...over });
    await backend.ingestSliced([m], true, undefined, undefined, undefined, undefined, undefined, true);
    return threadOf(backend.store, id);
  };
  const read = async () => {
    backend.dated.wake();
    // the repair queues its re-reads first, then they're read
    await expect.poll(() => backend.store.routes.repairs.pending()).toEqual([]);
    await expect.poll(() => backend.store.dated.marks.count()).toBe(0);
  };
  /** three more outside domains write to the alias, asking nothing: it's learned */
  const learn = async () => {
    for (const [i, from] of ["ana@outlook.com", "bo@yahoo.com", "li@proton.me"].entries()) await receive({ from: { name: `P${i}`, email: from }, subject: "Hi", bodyText: "Just saying hello, no need to reply." });
  };
  /** the message a thread holds (one each, here) */
  const messageOf = (thread: number) => sqlDb(backend.store).get<{ id: number }>("SELECT id FROM messages WHERE thread_id = ?", thread)!.id;
  /** the dated readings of mail with these words */
  const readingsOf = (words: string) => dated(model.requests).filter((r) => promptText(r.messages[0]!.content).includes(words)).length;
  return { backend, client, model, clock, receive, read, learn, account, messageOf, readingsOf };
}

describe("plan 484: mail to an address that reaches you", () => {
  it("a request read before the address was known is read again once it is, and Needs it shows", async () => {
    const { backend, client, model, receive, read, learn, account } = await setup();
    model.answer = (req) => (promptText(req.messages[0]!.content).includes("pasar al plan básico") ? reply([planAsk]) : reply());
    const thread = await receive();
    await read();
    // not addressed and not named: the ask is no one's, so "nothing asked"
    expect(told(dated(model.requests)[0]!)).toContain("The reader isn't named among its recipients");
    expect(await backend.store.dated.ofThread(thread)).toEqual([]);
    const before = model.requests.length;
    await learn();
    await read();
    expect(await client.call("accounts.routes", { id: account.id })).toEqual(["hola@pricely.com"]);
    // her mail was read again, addressed to the reader this time
    const again = dated(model.requests.slice(before)).filter((r) => promptText(r.messages[0]!.content).includes("pasar al plan básico"));
    expect(again).toHaveLength(1);
    expect(told(again[0]!)).not.toContain("The reader isn't named among its recipients");
    expect((await backend.store.dated.ofThread(thread)).map((r) => [r.kind, r.text])).toEqual([["ask", "Help Marta move to the basic plan"]]);
    // and once is all: a later pass doesn't read it again
    const after = model.requests.length;
    await read();
    expect(model.requests.length).toBe(after);
  });

  it("new mail to a known address is read as written to you", async () => {
    const { backend, model, receive, read, learn } = await setup();
    await learn();
    await read();
    model.answer = (req) => (promptText(req.messages[0]!.content).includes("pasar al plan básico") ? reply([planAsk]) : reply());
    const thread = await receive();
    await read();
    expect((await backend.store.dated.ofThread(thread)).map((r) => r.kind)).toEqual(["ask"]);
  });

  it("a removed address stops counting; its Undo brings back the address and its repair", async () => {
    const { backend, client, model, receive, read, learn, account } = await setup();
    await learn();
    await read();
    await client.call("accounts.removeRoute", { id: account.id, address: "Hola@Pricely.com" });
    expect(await client.call("accounts.routes", { id: account.id })).toEqual([]);
    model.answer = (req) => (promptText(req.messages[0]!.content).includes("pasar al plan básico") ? reply([planAsk]) : reply());
    const thread = await receive();
    await read();
    expect(await backend.store.dated.ofThread(thread)).toEqual([]);
    await client.call("accounts.restoreRoute", { id: account.id, address: "hola@pricely.com" });
    expect(await client.call("accounts.routes", { id: account.id })).toEqual(["hola@pricely.com"]);
    await read();
    expect((await backend.store.dated.ofThread(thread)).map((r) => r.kind)).toEqual(["ask"]);
  });
});

describe("plan 484: the reader's own recipients (the Codex review, points 3 and 8)", () => {
  const INVOICE_TEXT = "¿Me pueden enviar la factura de noviembre antes del viernes 18?";
  const invoice = (quote: string): Item => ({ kind: "respond", text: "Send Marta November's invoice", quote, due: "2026-12-17", time: null });

  it("an open request read before the address was known is shown early once it is, its revision kept", async () => {
    const { backend, model, receive, read, learn } = await setup();
    model.answer = (req) => (promptText(req.messages[0]!.content).includes("factura de noviembre") ? reply([invoice(INVOICE_TEXT)]) : reply());
    const thread = await receive({ subject: "Factura", bodyText: INVOICE_TEXT });
    await read();
    const [row] = await backend.store.dated.ofThread(thread);
    expect(row).toMatchObject({ kind: "respond", early: false });
    await learn();
    await read();
    // Later and its Undo still work on it
    expect((await backend.store.dated.ofThread(thread))[0]).toMatchObject({ id: row!.id, revision: row!.revision, early: true });
  });

  it("the address's own name is the reader's, never another recipient's", async () => {
    const { backend, model, receive, read, learn } = await setup();
    const named = `Soporte, ${INVOICE_TEXT.toLowerCase()}`;
    model.answer = (req) => (promptText(req.messages[0]!.content).includes("factura de noviembre") ? reply([invoice(named)]) : reply());
    await learn();
    await read();
    const thread = await receive({ to: [{ name: "Soporte", email: alias.email }], subject: "Factura", bodyText: named });
    await read();
    expect((await backend.store.dated.ofThread(thread))[0]).toMatchObject({ kind: "respond", early: true });
  });
});

describe("plan 484: the Codex code review", () => {
  it("2: a repair's reading never turns a move of an open ask into a second request beside it", async () => {
    const { backend, model, receive, read, learn, readingsOf } = await setup();
    const asked = "¿me ayudas a pasar al plan básico?";
    const again = "Perdona, ¿me ayudas a pasar al plan básico antes del viernes 18?";
    let later = 0;
    model.answer = (req) => {
      const text = promptText(req.messages[0]!.content);
      if (text.includes(again)) return later++ === 0 ? reply() : reply([], [{ label: "o1", due: "2026-12-17", time: null, evidence: again }]);
      if (text.includes(asked)) return reply([{ kind: "ask", text: "Answer Marta about the basic plan", quote: asked, due: null, time: null }]);
      return reply();
    };
    const thread = await receive({ to: [me], rfcMessageId: "a@marta.test", subject: "Plan", bodyText: `Hola Nora, ${asked}` });
    await read();
    await receive({ rfcMessageId: "b@marta.test", inReplyTo: "a@marta.test", references: ["a@marta.test"], subject: "Re: Plan", bodyText: again });
    await read();
    await learn();
    await read();
    // read again as a repair: it moved the open ask, which a repair never does
    expect(readingsOf(again)).toBe(2);
    expect((await backend.store.dated.ofThread(thread)).filter((r) => r.state === "open").map((r) => r.kind)).toEqual(["ask"]);
  });

  it("1: a merge under a repair's reading leaves it a repair, read again on its new thread", async () => {
    const { backend, model, receive, read, learn, messageOf } = await setup();
    const text = "Hola, quisiera pasar al plan básico. La factura de 30 € vence el 20 de diciembre.";
    let readings = 0;
    model.answer = (req) => {
      const asked = promptText(req.messages[0]!.content);
      // a second look at the bill's sentence (plan 210) answers nothing new
      if (!asked.includes("quisiera pasar al plan básico") || asked.includes("<look_again>")) return reply();
      // first read before the route: nothing; then a request and a bill, of which a repair keeps only the request
      return readings++ === 0 ? reply() : reply([{ ...planAsk, quote: "quisiera pasar al plan básico" }, { kind: "pay", text: "Pay the 30 € invoice", quote: "La factura de 30 € vence el 20 de diciembre", due: "2026-12-20", time: null }]);
    };
    const thread = await receive({ bodyText: text });
    await read();
    const id = messageOf(thread);
    const finish = backend.store.dated.finish.bind(backend.store.dated);
    let merged = false;
    // the first repair reading's commit finds its message moved to another thread: nothing written, the mark kept
    vi.spyOn(backend.store.dated, "finish").mockImplementation(async (w: DatedFinish) => (w.messageId === id && !merged ? ((merged = true), "moved" as const) : finish(w)));
    await learn();
    await read();
    expect(merged).toBe(true);
    expect((await backend.store.dated.ofThread(thread)).map((r) => r.kind)).toEqual(["ask"]);
  });

  it("4: a re-read queued for a route removed since is dropped unread, its verdict kept", async () => {
    const { backend, client, model, receive, read, learn, account, messageOf, readingsOf } = await setup();
    model.answer = () => reply();
    const thread = await receive();
    await read();
    await learn();
    await read();
    const id = messageOf(thread);
    const readings = readingsOf("pasar al plan básico");
    expect(await backend.store.routes.repairs.queue([id], backend.now())).toBe(1);
    await client.call("accounts.removeRoute", { id: account.id, address: "hola@pricely.com" });
    await read();
    expect(readingsOf("pasar al plan básico")).toBe(readings);
    expect(await backend.store.routes.repairs.eligible(id)).toBe(true);
  });

  it("10: an account read again runs the repair it kept while off", async () => {
    const { backend, client, model, receive, read, learn, account, readingsOf } = await setup();
    model.answer = (req) => (promptText(req.messages[0]!.content).includes("pasar al plan básico") ? reply([planAsk]) : reply());
    await receive();
    // read before the route, as no one's request
    model.answer = () => reply();
    await read();
    await client.call("accounts.update", { id: account.id, ai: false });
    await learn();
    backend.dated.wake();
    await expect.poll(() => backend.store.dated.marks.count()).toBe(0);
    expect(await backend.store.routes.repairs.pending()).toHaveLength(1);
    model.answer = (req) => (promptText(req.messages[0]!.content).includes("pasar al plan básico") ? reply([planAsk]) : reply());
    await client.call("accounts.update", { id: account.id, ai: true });
    await expect.poll(() => backend.store.routes.repairs.pending()).toEqual([]);
    await expect.poll(() => readingsOf("pasar al plan básico")).toBe(2);
  });
});

describe("plan 484: what a repair's reading keeps (the Codex review, point 5)", () => {
  it("only new requests: no settlement, move or replacement, and no confirmation's ask", () => {
    const row = (kind: DatedWrite["kind"], over: Partial<DatedWrite> = {}): DatedWrite => ({ kind, item: 0, text: kind, quote: kind, dueDay: "2026-12-18", dueAt: NOW, timed: false, dated: false, actAt: 0, ...over });
    const kept = repairOnly({ rows: [row("ask"), row("respond"), row("pay"), row("event"), row("ask", { confirmsItem: 3 })], settled: [{ id: 1 }], moved: [{ id: 2 }], movedPromises: [{ id: 3 }], replaced: [{ id: 4 }], asked: true });
    expect(kept.rows.map((r) => r.kind)).toEqual(["ask", "respond"]);
    expect(kept).toMatchObject({ settled: [], moved: [], movedPromises: [], replaced: [], asked: true });
  });
});

describe("plan 484 (its eval): a problem report is no offer of the sender's", () => {
  const read = (text: string, quote: string) =>
    checkDates({ items: [{ kind: "ask", text: "Help Priya log in to the client portal", quote, due: null, time: null }], settled: [] }, { text, subject: "Can't log in", arrivedAt: NOW, open: new Map(), fromScan: false, now: NOW + 60_000, sender: { person: true }, reader: { name: "Nora Quill", addressed: "to" }, others: [] }).rows.length;

  it("\"I can't\" and \"no puedo\" ask for help; \"I can\" is still the sender's offer", () => {
    expect(read("Hi,\n\nSince this morning I can't log in to the client portal, it keeps saying my link has expired.\n\nPriya", "I can't log in to the client portal")).toBe(1);
    expect(read("Hola,\n\nDesde ayer no puedo entrar al portal, me dice que el enlace caducó.\n\nPriya", "no puedo entrar al portal")).toBe(1);
    expect(read("Hi Nora,\n\nI can update the portal login page for you this week.\n\nPriya", "I can update the portal login page for you this week")).toBe(0);
  });
});

/**
 * Plan 540 (2c) through the real Backend: a phone behind other apps, woken for a check, whose What matters reads the mail
 * the wake brought before the notice is decided. A scripted provider, model and clock: nothing leaves this process.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAi, promptText, type AiOptions, type Completion, type CompletionRequest, type ProviderConfig } from "@terno/ai";
import { dayKeyOf, type MailNotice } from "@terno/core";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { createAccount, sqlDb, type IncomingMessage } from "@terno/db";
import type { ProviderRegistry, SyncSink } from "@terno/mail";
import { afterEach, describe, expect, it } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { BACKGROUND_SETTLE_MS } from "./core";
import { LeftForNextWake, WAKE_CALLS } from "./wake-reading";

const readLeft = (store: ConstructorParameters<typeof LeftForNextWake>[0]) => new LeftForNextWake(store).read();
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

const ME = "me@example.com";
const today = new Date();
const DUE = today.toLocaleDateString("en-US", { month: "long", day: "numeric" });
const billText = (who: string) => `Your ${who} bill of $54.20 is due on ${DUE}.`;

type Pass = (sink: SyncSink, accountId: number) => Promise<void>;
const live = (...mail: Partial<IncomingMessage>[]): Pass => (sink, accountId) => sink.ingest(mail.map((m) => message(accountId, m)), { live: true });

let n = 0;
function message(accountId: number, over: Partial<IncomingMessage>): IncomingMessage {
  n++;
  return {
    accountId, providerMsgId: `p${n}`, providerThreadId: null, rfcMessageId: `m${n}@x`, inReplyTo: null, references: [],
    from: { name: "Power Co", email: "billing@power.test" }, to: [{ name: "Me", email: ME }], cc: [], bcc: [],
    subject: `Subject ${n}`, date: Date.now() - 60_000 + n, snippet: "", bodyText: "hola", bodyHtml: null, bodyState: "full", listId: null,
    isRead: false, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 10,
    ...over,
  };
}
/** a stranger's bill: plan 41's rule says nothing of it, What matters counts it once it's read */
const bill = (who: string, over: Partial<IncomingMessage> = {}) => ({ from: { name: `${who} Co`, email: `billing@${who}.test` }, subject: `${who} bill`, bodyText: billText(who), snippet: billText(who), ...over });

/** a day and a closing the reading returns nothing for: asked about once more */
const ENROL = { from: { name: "Ana Registrar", email: "ana@uni.test" }, subject: "Registration", bodyText: `Registration closes ${DUE} at 11:59 PM.` };

/** One process of the app: `open` again on the same folder is a relaunch. */
function phone() {
  const dir = mkdtempSync(join(tmpdir(), "terno-wake-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const asked: string[] = [];
  /** held: the model doesn't answer until let go, or its request is aborted, as a provider's would be */
  const model = { held: null as Promise<void> | null, heldLook: null as Promise<void> | null };
  /** each request: whether it was a second look's */
  const looks: boolean[] = [];
  const answer = async (req: CompletionRequest): Promise<Completion> => {
    const prompt = promptText(req.messages[0]!.content);
    const who = /Your (\w+) bill/.exec(prompt)?.[1] ?? /subject: *([^\n]*)/i.exec(prompt)?.[1] ?? "";
    asked.push(who);
    const look = prompt.includes("<look_again>");
    looks.push(look);
    const held = look ? model.heldLook : model.held;
    if (held) await Promise.race([held, new Promise((_, reject) => req.signal.addEventListener("abort", () => reject(req.signal.reason), { once: true }))]);
    const items = prompt.includes("is due on") ? [{ kind: "pay", text: `Pay the ${who} bill`, quote: `due on ${DUE}`, due: dayKeyOf(today.getTime()), time: null }] : [];
    return { text: JSON.stringify({ items, settled: [], moved: [], replaced: [] }), stop: "end" };
  };
  const open = async (passes: Record<string, Pass[]>, o: { away?: boolean; autoSync?: boolean } = {}) => {
    const providers: ProviderRegistry = {
      create: (ctx) => ({
        async verify() {},
        async sync(sink) { await passes[ctx.account.email]?.shift()?.(sink, ctx.account.id); },
        async execute() {}, async close() {},
      }),
      async verifyImap() {},
      async connectGmail() { throw new Error("not in tests"); },
    };
    const notices: MailNotice[] = [];
    const backend = new Backend({
      dbPath: join(dir, "terno.db"), version: "test", cipher: plaintextCipher, providers, autoSync: o.autoSync ?? false, catchUpIsNews: true, away: o.away ?? true,
      host: { kind: "mobile", capabilities: { imap: true, agents: false, backgroundSync: true, network: "browser" } },
      attention: { badge: () => {}, notify: (x, _code, shown) => void (notices.push(x), shown?.(true)) },
      demoAi: true,
      aiFactory: (config: ProviderConfig, options: AiOptions) => createAi(config, { ...options, transport: { complete: answer } }),
    });
    await backend.store.ready;
    let stopped = false;
    const stop = async () => {
      if (stopped) return;
      stopped = true;
      await backend.stop();
    };
    cleanups.push(stop);
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId: "renderer", origin: "renderer" });
    const client = new RpcClient(c);
    const check = (ms = 25_000) => backend.backgroundCheck({ until: performance.now() + ms });
    return { backend, client, notices, check, stop };
  };
  /** an account that has synced before, with AI on, as the app leaves it when it's ended */
  const settledIn = async (emails = [ME], kind: "gmail" | "imap" = "gmail") => {
    const t = await open({}, { away: false });
    const ids = emails.map((email) => createAccount(sqlDb(t.backend.store), { kind, email, displayName: "Me", color: "brown" }).id);
    await t.client.call("settings.update", { ai: { provider: "fake", model: "demo" } });
    await t.backend.start();
    for (const id of ids) await t.backend.syncAccount(id);
    await t.stop();
    return ids;
  };
  return { open, settledIn, asked, looks, model };
}

/** a check with this long for its passes and its reading before the settle */
const SHORT = BACKGROUND_SETTLE_MS + 700;

describe("plan 540 (2c): the reading a wake may do", () => {
  it("a phone alone, launched by a wake: a stranger's bill due today is read and said before the check ends", async () => {
    const p = phone();
    await p.settledIn();
    const t = await p.open({ [ME]: [live(bill("power"), { from: { name: "Shop", email: "news@shop.test" }, subject: "Sale", bodyText: "Everything 20% off", bulk: true })] });
    await t.backend.start();
    await expect(t.check()).resolves.toEqual({ finished: true });
    expect(t.notices.map((x) => [x.senders[0], x.subject])).toEqual([["power Co", "power bill"]]);
    expect(p.asked).toEqual(["power"]);
    expect(await readLeft(t.backend.store)).toEqual([]);
  });

  it("cut by the wake's end: nothing said, no error and no second look claimed; the next launch reads it first and says it", async () => {
    const p = phone();
    await p.settledIn();
    p.model.held = new Promise(() => {});
    const first = await p.open({ [ME]: [live(bill("power"))] });
    await first.backend.start();
    await first.check(SHORT);
    expect(p.asked).toEqual(["power"]);
    expect(first.notices).toEqual([]);
    expect(first.backend.dated.retrying).toBeNull();
    expect(first.backend.dated.blockedBy).toBeNull();
    expect(await first.backend.store.dated.marks.count()).toBe(1);
    expect(await readLeft(first.backend.store)).toHaveLength(1);
    await first.stop();

    p.model.held = null;
    const second = await p.open({ [ME]: [live(bill("water"))] });
    await second.backend.start();
    await second.check();
    expect(p.asked).toEqual(["power", "power", "water"]);
    expect(second.notices).toHaveLength(1);
    expect(second.notices[0]).toMatchObject({ count: 2 });
    expect(await readLeft(second.backend.store)).toEqual([]);
  });

  it(`at most ${WAKE_CALLS} calls a wake; what's over goes by plan 41's rule and waits, and the front reads the rest`, async () => {
    const p = phone();
    await p.settledIn();
    const names = ["one", "two", "three", "four", "five", "six"];
    const t = await p.open({ [ME]: [live(...names.map((x) => bill(x)))] });
    await t.backend.start();
    await t.check();
    expect(p.asked).toHaveLength(WAKE_CALLS);
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]!.count).toBe(WAKE_CALLS);
    expect(await readLeft(t.backend.store)).toHaveLength(2);
    t.backend.away(false);
    await expect.poll(() => t.backend.store.dated.marks.count()).toBe(0);
    expect(new Set(p.asked)).toEqual(new Set(names));
    // the app is open: no later wake says what's on its screen
    await expect.poll(() => readLeft(t.backend.store)).toEqual([]);
  });

  it("only the wake's mail, and what must be read before it: an older request of its sender first, nobody else's backlog", async () => {
    const p = phone();
    const [accountId] = await p.settledIn();
    const t = await p.open({ [ME]: [live(bill("power", { subject: "Reminder", bodyText: `Reminder. ${billText("power")}` }))] });
    await t.backend.start();
    // left by a check with no time to read: a backlog
    const old = [bill("gas", { date: Date.now() - 7_200_000 }), bill("power", { date: Date.now() - 3_600_000 })];
    await t.backend.ingestSliced(old.map((m) => message(accountId!, m)), true, undefined, undefined, undefined, undefined, undefined, true);
    expect(p.asked).toEqual([]);
    await t.check();
    expect(p.asked).toEqual(["power", "power"]);
    expect(await t.backend.store.dated.marks.count()).toBe(1);
  });

  it("a stalled account doesn't use up a fast one's time", async () => {
    const p = phone();
    await p.settledIn([ME, "slow@example.com"]);
    const t = await p.open({
      [ME]: [live(bill("power"))],
      "slow@example.com": [() => new Promise(() => {})],
    });
    await t.backend.start();
    await expect(t.check(SHORT)).resolves.toEqual({ finished: false });
    expect(t.notices.map((x) => x.subject)).toEqual(["power bill"]);
  });

  it("IMAP: the text that comes after the headers is read as it arrives; cut before it, the next wake says it", async () => {
    const p = phone();
    await p.settledIn([ME], "imap");
    const headers = bill("power", { bodyText: null, bodyState: "none" });
    let id = 0;
    const withText: Pass = async (sink, accountId) => {
      await sink.ingest([message(accountId, { ...headers, providerMsgId: "imap-1" })], { live: true });
      id = sqlDb(t.backend.store).get<{ id: number }>("SELECT id FROM messages WHERE provider_msg_id = 'imap-1'")!.id;
      await sink.setBody(id, billText("power"), null);
    };
    let t = await p.open({ [ME]: [withText] });
    await t.backend.start();
    await t.check();
    expect(t.notices.map((x) => x.subject)).toEqual(["power bill"]);
    await t.stop();

    const cut: Pass = (sink, accountId) => sink.ingest([message(accountId, { ...bill("gas", { bodyText: null, bodyState: "none" }), providerMsgId: "imap-2" })], { live: true });
    t = await p.open({ [ME]: [cut] });
    await t.backend.start();
    await t.check();
    expect(t.notices).toEqual([]);
    await t.stop();
    t = await p.open({ [ME]: [async (sink) => {
      id = sqlDb(t.backend.store).get<{ id: number }>("SELECT id FROM messages WHERE provider_msg_id = 'imap-2'")!.id;
      await sink.setBody(id, billText("gas"), null);
    }] });
    await t.backend.start();
    await t.check();
    expect(t.notices.map((x) => x.subject)).toEqual(["gas bill"]);
  });

  it("a request held since the phone left gives way to the wake's mail, and nothing is read behind once the wake is over", async () => {
    const p = phone();
    const [accountId] = await p.settledIn();
    const t = await p.open({ [ME]: [live(bill("power"))] }, { away: false });
    await t.backend.start();
    t.backend.away(true);
    await t.backend.ingestSliced([message(accountId!, bill("gas"))], true, undefined, undefined, undefined, undefined, undefined, true);
    await t.check();
    expect(p.asked).toEqual(["power"]);
    await t.backend.ingestSliced([message(accountId!, bill("water"))], true, undefined, undefined, undefined, undefined, undefined, true);
    await new Promise((r) => setTimeout(r, 50));
    expect(p.asked).toEqual(["power"]);
    t.backend.away(false);
    await expect.poll(() => [...p.asked].sort()).toEqual(["gas", "power", "water"]);
  });

  it("cut under a second look: its claim is given back, so the next wake reads the message whole, look and all", async () => {
    const p = phone();
    await p.settledIn();
    p.model.heldLook = new Promise(() => {});
    const first = await p.open({ [ME]: [live(ENROL)] });
    await first.backend.start();
    await first.check(SHORT);
    expect(p.looks).toEqual([false, true]);
    expect(first.notices).toEqual([]);
    await first.stop();
    p.model.heldLook = null;
    const second = await p.open({});
    await second.backend.start();
    await second.check();
    expect(p.looks).toEqual([false, true, false, true]);
    expect(await second.backend.store.dated.marks.count()).toBe(0);
  });

  it("what was left has half the calls, second looks counted: a new bill is read beside two that need one (second Codex review 4)", async () => {
    const p = phone();
    await p.settledIn();
    p.model.held = new Promise(() => {});
    const enrol = (who: string) => ({ ...ENROL, from: { name: who, email: `${who}@uni.test` }, subject: `Registration ${who}` });
    const first = await p.open({ [ME]: [live(enrol("ana"), enrol("eva"))] });
    await first.backend.start();
    await first.check(SHORT);
    expect(await readLeft(first.backend.store)).toHaveLength(2);
    await first.stop();
    p.model.held = null;
    p.asked.length = 0;
    const second = await p.open({ [ME]: [live(bill("power"))] });
    await second.backend.start();
    await second.check();
    expect(p.asked).toHaveLength(WAKE_CALLS);
    expect(p.asked).toContain("power");
    expect(second.notices.flatMap((x) => x.senders)).toContain("power Co");
  });

  it("What matters off for the account: its mail is read behind no more than in front", async () => {
    const p = phone();
    const [accountId] = await p.settledIn();
    const t = await p.open({ [ME]: [live(bill("power"))] });
    await t.backend.start();
    await t.client.call("accounts.update", { id: accountId!, feed: false });
    await t.check();
    expect(p.asked).toEqual([]);
    expect(t.notices).toEqual([]);
  });

  it("saved by a pass that then stalls, or waiting for a body a filter reads: the next launch says it (Codex review 1, 8)", async () => {
    const p = phone();
    await p.settledIn();
    const stalls: Pass = async (sink, accountId) => {
      await live(bill("power"))(sink, accountId);
      await new Promise(() => {});
    };
    let t = await p.open({ [ME]: [stalls] });
    await t.backend.start();
    await expect(t.check(SHORT)).resolves.toEqual({ finished: false });
    expect(t.notices).toEqual([]);
    await t.stop();
    // the filter: mail it can't judge yet is said once its body is here
    t = await p.open({ [ME]: [(sink, accountId) => sink.ingest([message(accountId, bill("gas", { providerMsgId: "late", gmailLabels: ["IMPORTANT"], bodyText: null, bodyState: "none" }))], { live: true })] });
    await t.backend.store.filters.save({ name: "Parking", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "body", op: "contains", value: "parking" }], actions: [{ type: "archive" }] } }, 1);
    await t.backend.start();
    await t.check();
    expect(t.notices.map((x) => x.subject)).toEqual(["power bill"]);
    await t.stop();
    t = await p.open({ [ME]: [async (sink) => {
      await sink.setBody(sqlDb(t.backend.store).get<{ id: number }>("SELECT id FROM messages WHERE provider_msg_id = 'late'")!.id, billText("gas"), null);
    }] });
    await t.backend.start();
    await t.check();
    expect(t.notices.map((x) => x.subject)).toEqual(["gas bill"]);
    expect(await readLeft(t.backend.store)).toEqual([]);
  });

  it("iOS lets the stalled pass finish after its wake: said once, and not again by the next (Codex review 1)", async () => {
    const p = phone();
    await p.settledIn();
    let finish!: () => void;
    const t = await p.open({ [ME]: [async (sink, accountId) => {
      await live(bill("power"))(sink, accountId);
      await new Promise<void>((r) => (finish = r));
    }] });
    await t.backend.start();
    await t.check(SHORT);
    expect(await readLeft(t.backend.store)).toHaveLength(1);
    const next = t.check();
    finish();
    await next;
    await t.check();
    expect(t.notices.map((x) => x.subject)).toEqual(["power bill"]);
    expect(await readLeft(t.backend.store)).toEqual([]);
  });

  it("opened and left again under a wake's request: nothing more leaves from behind with its permission (Codex review 2)", async () => {
    const p = phone();
    await p.settledIn();
    let answer!: () => void;
    p.model.held = new Promise<void>((r) => (answer = r));
    const t = await p.open({ [ME]: [live(ENROL)] });
    await t.backend.start();
    const check = t.check(SHORT);
    await expect.poll(() => p.looks).toEqual([false]);
    t.backend.away(false);
    t.backend.away(true);
    answer();
    await check;
    await new Promise((r) => setTimeout(r, 50));
    expect(p.looks).toEqual([false]);
    t.backend.away(false);
    await expect.poll(() => p.looks.at(-1)).toBe(true);
  });

  it("launched by a wake, no pass runs before the check's own, which waits for Pro's proof and the reading (Codex review 3)", async () => {
    const p = phone();
    await p.settledIn();
    let passes = 0;
    const t = await p.open({ [ME]: [async (sink, accountId) => { passes++; await live(bill("power"))(sink, accountId); }] }, { autoSync: true });
    await t.backend.start();
    await new Promise((r) => setTimeout(r, 50));
    expect(passes).toBe(0);
    await t.check();
    expect(passes).toBe(1);
    expect(t.notices.map((x) => x.subject)).toEqual(["power bill"]);
  });

  it("a second look the screen began and a wake cut is asked again (Codex review 4)", async () => {
    const p = phone();
    const [accountId] = await p.settledIn();
    p.model.heldLook = new Promise(() => {});
    const t = await p.open({ [ME]: [live(bill("power"))] }, { away: false });
    await t.backend.start();
    await t.backend.ingestSliced([message(accountId!, ENROL)], true, undefined, undefined, undefined, undefined, undefined, true);
    await expect.poll(() => p.looks).toEqual([false, true]);
    t.backend.away(true);
    await t.check();
    p.model.heldLook = null;
    t.backend.away(false);
    await expect.poll(() => t.backend.store.dated.marks.count()).toBe(0);
    expect(p.looks.filter((look) => look)).toHaveLength(2);
  });

  it("two messages still without their text don't keep an older one from being read (Codex review 9)", async () => {
    const p = phone();
    const [accountId] = await p.settledIn();
    const t = await p.open({});
    await t.backend.start();
    const ingest = (mail: Partial<IncomingMessage>) => t.backend.ingestSliced([message(accountId!, mail)], true, undefined, undefined, undefined, undefined, undefined, true);
    const ids: number[] = [];
    for (const mail of [bill("gas"), ...["one", "two"].map((who) => bill(who, { bodyText: null, bodyState: "none" }))]) ids.unshift(...(await ingest(mail)).inserted);
    await new LeftForNextWake(t.backend.store).keep(ids);
    await t.check();
    expect(p.asked).toEqual(["gas"]);
    expect(t.notices.map((x) => x.subject)).toEqual(["gas bill"]);
    expect(await readLeft(t.backend.store)).toHaveLength(2);
  });
});

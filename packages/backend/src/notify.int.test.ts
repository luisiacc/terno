/**
 * Plan 41 through the real Backend (node:sqlite): a scripted provider hands
 * passes of mail to the sync sink, live or not, and a fake host records the
 * badge and the notices. Timing (gather, gap) is unit-tested in attention.test.ts.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAi, promptText, type AiOptions, type Completion, type CompletionRequest, type ProviderConfig } from "@terno/ai";
import { dayKeyOf, type MailNotice } from "@terno/core";
import { createMemoryTransportPair, type HostInfo, RpcClient } from "@terno/core/rpc";
import { createAccount, sqlDb, type IncomingMessage } from "@terno/db";
import type { ProviderRegistry } from "@terno/mail";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { BACKGROUND_DRAIN_MS, BACKGROUND_IMAP_ACCOUNTS, BACKGROUND_SETTLE_MS } from "./core";
import type { AlertedPhone, PhoneNoticePort } from "./sync/alerts";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

const ME = "me@example.com";

/** Each sync pass takes the next scripted batch: messages and whether the provider calls them live. */
function scripted(passes: { messages: (accountId: number) => IncomingMessage[]; live: boolean }[]): ProviderRegistry {
  return {
    create(ctx) {
      return {
        async verify() {},
        async sync(sink) {
          const next = passes.shift();
          if (next) await sink.ingest(next.messages(ctx.account.id), { live: next.live });
        },
        async execute() {},
        async close() {},
      };
    },
    async verifyImap() {},
    async connectGmail() {
      throw new Error("not in tests");
    },
  };
}

let n = 0;
function mail(accountId: number, over: Partial<IncomingMessage> = {}): IncomingMessage {
  n++;
  return {
    accountId, providerMsgId: `p${n}`, providerThreadId: null, rfcMessageId: `m${n}@x`, inReplyTo: null, references: [],
    from: { name: "Carlos Ruiz", email: "carlos@acme.com" }, to: [{ name: "Me", email: ME }], cc: [], bcc: [],
    subject: `Subject ${n}`, date: Date.now() - 60_000, snippet: `Snippet ${n}`, bodyText: "hola", bodyHtml: null, bodyState: "full", listId: null,
    isRead: false, isStarred: false, inInbox: true, isSent: false, isDraft: false, isTrash: false, isSpam: false, hasAttachments: false, size: 10,
    ...over,
  };
}

/** you wrote to Carlos once: he is someone you have written to */
const wroteToCarlos = (a: number) => [mail(a, { from: { name: "Me", email: ME }, to: [{ name: "Carlos", email: "carlos@acme.com" }], isSent: true, inInbox: false, isRead: true, date: Date.now() - 86_400_000 * 3 })];

async function setup(passes: Parameters<typeof scripted>[0], dir = mkdtempSync(join(tmpdir(), "terno-notify-")), keep = false, ai?: { answer(req: CompletionRequest): Promise<Completion> }, extra: { host?: HostInfo; catchUpIsNews?: boolean; providers?: ProviderRegistry; away?: boolean; phone?: boolean; autoSync?: boolean; phoneNotices?: PhoneNoticePort } = {}) {
  const badges: number[] = [];
  const notices: MailNotice[] = [];
  /** plan 335: the digits beside each code notice */
  const codes: string[] = [];
  // plan 273: a scripted model, for What matters
  const aiFactory = ai && ((config: ProviderConfig, options: AiOptions) => createAi(config, { ...options, transport: { complete: (req) => ai.answer(req) } }));
  const backend = new Backend({
    dbPath: join(dir, "terno.db"),
    version: "test",
    cipher: plaintextCipher,
    providers: extra.providers ?? scripted(passes),
    autoSync: extra.autoSync ?? false,
    ...(extra.host && { host: extra.host }),
    ...(extra.catchUpIsNews && { catchUpIsNews: true }),
    ...(extra.away && { away: true }),
    ...(extra.phone && { watchPhone: () => () => {} }),
    ...(extra.phoneNotices && { phoneNotices: extra.phoneNotices }),
    attention: { badge: (c) => badges.push(c), notify: (x, code) => void (notices.push(x), code !== undefined && codes.push(code)) },
    ...(aiFactory && { demoAi: true, aiFactory }),
  });
  noGather(backend);
  await backend.store.ready;
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "renderer", origin: "renderer" });
  const client = new RpcClient(c);
  const pageNotices: MailNotice[] = [];
  client.on("notify", (x) => pageNotices.push(x));
  cleanups.push(async () => {
    await backend.stop().catch(() => {});
    if (!keep) rmSync(dir, { recursive: true, force: true });
  });
  return { backend, client, badges, notices, codes, pageNotices, dir };
}

type Looking = { timers: unknown; screening: Promise<void>; timer: unknown; flushing: Promise<void> | null };
/** attention.test proves how long the gather is; here it's over at once, and a test waits for the look itself */
function noGather(backend: Backend) {
  (backend.attention as unknown as Looking).timers = { setTimeout: (fn: () => void) => setTimeout(fn, 0), clearTimeout, now: Date.now };
}
const settle = async (backend: Backend) => {
  const attention = backend.attention as unknown as Looking;
  await attention.screening;
  await expect.poll(() => attention.timer === null && attention.flushing === null, { interval: 5 }).toBe(true);
};

describe("notifications through the backend (plan 41)", () => {
  it("the first pass notifies nothing (even live mail); the next pass's important mail notifies once; what isn't important or isn't news stays quiet", async () => {
    const t = await setup([
      { messages: (a) => [...wroteToCarlos(a), mail(a)], live: true },
      {
        live: true,
        messages: (a) => [
          mail(a, { subject: "Presupuesto", snippet: "Te mando el presupuesto." }),
          mail(a, { isRead: true, subject: "read on the phone" }),
          mail(a, { isSpam: true, inInbox: false, subject: "spam" }),
          mail(a, { from: { name: "Me", email: ME }, to: [{ name: "Carlos", email: "carlos@acme.com" }], isSent: true, inInbox: true, subject: "my own" }),
          mail(a, { from: { name: "Boletín", email: "boletin@xataka.com" }, listId: "boletin.xataka.com", subject: "list" }),
          mail(a, { from: { name: "Stranger", email: "someone@else.example" }, subject: "cold" }),
          mail(a, { subject: "receipt to archive" }),
        ],
      },
    ]);
    const accountId = createAccount(sqlDb(t.backend.store), { kind: "imap", email: ME, displayName: "Me", color: "brown" }).id;
    await t.backend.store.filters.save({ name: "receipts", enabled: true, source: "manual", rule: { match: "all", conditions: [{ field: "subject", op: "contains", value: "receipt" }], actions: [{ type: "archive" }] } }, Date.now());
    await t.backend.start();
    await t.backend.syncAccount(accountId);
    await settle(t.backend);
    expect(t.notices).toEqual([]);

    await t.backend.syncAccount(accountId);
    await settle(t.backend);
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toMatchObject({ count: 1, senders: ["Carlos Ruiz"], subject: "Presupuesto", snippet: "Te mando el presupuesto." });
    // desktop: the host shows it; nothing goes to the page
    expect(t.pageNotices).toEqual([]);
  });

  it("mail a primed account inserts without the provider calling it live (a resync, a reset) notifies nothing", async () => {
    const t = await setup([
      { messages: (a) => wroteToCarlos(a), live: false },
      { messages: (a) => [mail(a)], live: false },
    ]);
    const accountId = createAccount(sqlDb(t.backend.store), { kind: "imap", email: ME, displayName: "Me", color: "brown" }).id;
    await t.backend.start();
    await t.backend.syncAccount(accountId);
    await t.backend.syncAccount(accountId);
    await settle(t.backend);
    expect(t.notices).toEqual([]);
  });

  it("a restarted backend's first pass is quiet (no catch-up at launch); its badge comes back at start", async () => {
    const dir = mkdtempSync(join(tmpdir(), "terno-notify-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const first = await setup([{ messages: (a) => [...wroteToCarlos(a), mail(a), mail(a)], live: false }], dir, true);
    const accountId = createAccount(sqlDb(first.backend.store), { kind: "imap", email: ME, displayName: "Me", color: "brown" }).id;
    await first.backend.start();
    await first.backend.syncAccount(accountId);
    await expect.poll(() => first.badges.at(-1)).toBe(2);
    await first.backend.stop();

    const second = await setup([{ messages: (a) => [mail(a)], live: true }], dir, true);
    await second.backend.start();
    await expect.poll(() => second.badges[0]).toBe(2);
    await second.backend.syncAccount(accountId);
    await settle(second.backend);
    expect(second.notices).toEqual([]);
    await expect.poll(() => second.badges.at(-1)).toBe(3);
  });

  it("the badge follows the Inbox's unread count: a read lowers it, turning it off clears it", async () => {
    const t = await setup([{ messages: (a) => [mail(a), mail(a)], live: false }]);
    const accountId = createAccount(sqlDb(t.backend.store), { kind: "imap", email: ME, displayName: "Me", color: "brown" }).id;
    await t.backend.start();
    expect(t.badges).toEqual([0]);
    await t.backend.syncAccount(accountId);
    await expect.poll(() => t.badges.at(-1)).toBe(2);
    const inbox = await t.client.call("threads.list", { view: "inbox" });
    await t.client.call("threads.act", { threadIds: [inbox.items[0]!.id], action: "markRead" });
    await expect.poll(() => t.badges.at(-1)).toBe(1);
    await t.client.call("settings.update", { dockBadge: false });
    expect(t.badges.at(-1)).toBe(0);
    await t.client.call("settings.update", { dockBadge: true });
    expect(t.badges.at(-1)).toBe(1);
  });

  it("without a host (the web) the notice goes to the page; preview off, it carries nothing but the count", async () => {
    const dir = mkdtempSync(join(tmpdir(), "terno-notify-"));
    const pageNotices: MailNotice[] = [];
    const passes = [
      { messages: (a: number) => wroteToCarlos(a), live: false },
      { messages: (a: number) => [mail(a, { subject: "Secreto" })], live: true },
    ];
    const backend = new Backend({ dbPath: join(dir, "terno.db"), version: "test", cipher: plaintextCipher, providers: scripted(passes), autoSync: false });
    noGather(backend);
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId: "renderer", origin: "renderer" });
    const client = new RpcClient(c);
    client.on("notify", (x) => pageNotices.push(x));
    cleanups.push(async () => {
      await backend.stop().catch(() => {});
      rmSync(dir, { recursive: true, force: true });
    });
    await backend.store.ready;
    const accountId = createAccount(sqlDb(backend.store), { kind: "imap", email: ME, displayName: "Me", color: "brown" }).id;
    await client.call("settings.update", { notificationPreview: false });
    await backend.start();
    await backend.syncAccount(accountId);
    await backend.syncAccount(accountId);
    await settle(backend);
    expect(pageNotices).toHaveLength(1);
    expect(pageNotices[0]).toMatchObject({ count: 1, senders: [], subject: "", snippet: "" });
    expect(JSON.stringify(pageNotices[0])).not.toMatch(/Carlos|Secreto/);
  });

  it("notifications off: a live pass reads nothing", async () => {
    const t = await setup([
      { messages: (a) => wroteToCarlos(a), live: false },
      { messages: (a) => [mail(a)], live: true },
    ]);
    const accountId = createAccount(sqlDb(t.backend.store), { kind: "imap", email: ME, displayName: "Me", color: "brown" }).id;
    await t.client.call("settings.update", { notifications: false });
    await t.backend.start();
    let reads = 0;
    const arrivals = t.backend.store.sync.arrivals.bind(t.backend.store.sync);
    t.backend.store.sync.arrivals = async (ids) => (reads++, arrivals(ids));
    await t.backend.syncAccount(accountId);
    await t.backend.syncAccount(accountId);
    await settle(t.backend);
    expect(reads).toBe(0);
    expect(t.notices).toEqual([]);
  });
});

describe("plan 335: a verification code through a real pass", () => {
  it("a code far into the body is stored with its message and said as a code, with its digits, never as mail; in Spam, nothing", async () => {
    const filler = "Thanks for signing up. ".repeat(40);
    const sender = { name: "Microsoft", email: "token@microsoft.onmicrosoft.com" };
    const t = await setup([
      { messages: (a) => [mail(a)], live: true },
      {
        live: true,
        messages: (a) => [
          mail(a, { from: sender, subject: "Verify your email address", snippet: filler.slice(0, 200), bodyText: `${filler}Please verify your email address by entering this code: 391372` }),
          mail(a, { from: sender, subject: "Verify again", isSpam: true, inInbox: false, bodyText: "Your code: 555123" }),
        ],
      },
    ]);
    const accountId = createAccount(sqlDb(t.backend.store), { kind: "imap", email: ME, displayName: "Me", color: "brown" }).id;
    await t.backend.start();
    await t.backend.syncAccount(accountId);
    await t.backend.syncAccount(accountId);
    await settle(t.backend);
    expect(t.notices).toEqual([expect.objectContaining({ kind: "code", code: "391372", senders: ["Microsoft"], accountId })]);
    expect(t.codes).toEqual(["391372"]);
  });
});

describe("plan 273: with What matters first, notifications follow it", () => {
  const ASK = "¿Me mandas el presupuesto antes del viernes?";
  // plan 540: the phone goes by What matters with no opening screen chosen, and whatever the Mac chose since
  it.each([false, true])("Gmail's Important job alert says nothing, a person waiting on you is said, a bill due today once the reader finds it; the Inbox first, plan 41's rule (the phone: %s, What matters' still)", async (phone) => {
    const today = new Date();
    const dueWords = today.toLocaleDateString("en-US", { month: "long", day: "numeric" });
    const billText = `Your electricity bill of $54.20 is due on ${dueWords}.`;
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const ai = {
      answer: async (req: CompletionRequest): Promise<Completion> => {
        const prompt = promptText(req.messages[0]!.content);
        const items = (list: object[]): Completion => ({ text: JSON.stringify({ items: list, settled: [], moved: [], replaced: [] }), stop: "end" });
        // Carlos asks something (a reading that found nothing asked takes his conversation out of Waiting on you)
        if (prompt.includes(ASK)) return items([{ kind: "ask", text: "Send Carlos the budget", quote: ASK, due: null, time: null }]);
        if (!prompt.includes("electricity")) return items([]);
        await held;
        return items([{ kind: "pay", text: "Pay the electricity bill", quote: `due on ${dueWords}`, due: dayKeyOf(today.getTime()), time: null }]);
      },
    };
    // the reported mail: Gmail Important, in Updates, bulk, no List-Id
    const alert = (a: number, subject: string) => mail(a, { from: { name: "LinkedIn Job Alerts", email: "jobalerts-noreply@linkedin.com" }, subject, gmailLabels: ["IMPORTANT", "CATEGORY_UPDATES", "INBOX"], bulk: true, date: Date.now() });
    const t = await setup(
      [
        { messages: (a) => wroteToCarlos(a), live: true },
        {
          live: true,
          messages: (a) => [
            alert(a, "Pasito is hiring a Fullstack Engineer"),
            mail(a, { subject: "Presupuesto", bodyText: ASK, snippet: ASK, date: Date.now() }),
            mail(a, { from: { name: "Power Co", email: "billing@power.test" }, subject: "Your bill", bodyText: billText, snippet: billText, date: Date.now() }),
          ],
        },
        { messages: (a) => [alert(a, "Acme is hiring")], live: true },
      ],
      undefined,
      false,
      ai,
      phone ? { host: { kind: "mobile", capabilities: { imap: true, agents: false, backgroundSync: true, network: "browser" } } } : {},
    );
    const accountId = createAccount(sqlDb(t.backend.store), { kind: "gmail", email: ME, displayName: "Me", color: "brown" }).id;
    await t.client.call("settings.update", { ai: { provider: "fake", model: "demo" } });
    if (!phone) await t.client.call("settings.update", { firstScreen: "whatMatters" });
    await t.backend.start();
    await t.backend.syncAccount(accountId);
    await settle(t.backend);
    expect((await t.client.call("counts.get", {})).today).not.toBeUndefined();

    await t.backend.syncAccount(accountId);
    await settle(t.backend);
    // Carlos waits on you; the alert isn't What matters'; the bill is still being read
    expect(t.notices.map((x) => x.subject)).toEqual(["Presupuesto"]);
    release();
    await expect.poll(() => t.notices.map((x) => x.subject), { timeout: 10_000 }).toEqual(["Presupuesto", "Your bill"]);
    expect(t.notices[1]).toMatchObject({ count: 1, senders: ["Power Co"] });

    // the Inbox first: plan 41's rule says Gmail's Important alert
    await t.client.call("settings.update", { firstScreen: "inbox" });
    await t.backend.syncAccount(accountId);
    await settle(t.backend);
    expect(t.notices.map((x) => x.subject)).toEqual(phone ? ["Presupuesto", "Your bill"] : ["Presupuesto", "Your bill", "Acme is hiring"]);
  });
});


describe("plan 381: a background check on the phone", () => {
  const until = (ms = 25_000) => performance.now() + ms;

  it("a cold engine's check says what came since the last life (catch-up is news), sets the badge, and a first sync stays quiet", async () => {
    const dir = mkdtempSync(join(tmpdir(), "terno-notify-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    // a first sync in a check: the mailbox, not news
    const first = await setup([{ messages: (a) => [...wroteToCarlos(a), mail(a)], live: true }], dir, true, undefined, { catchUpIsNews: true });
    const accountId = createAccount(sqlDb(first.backend.store), { kind: "imap", email: ME, displayName: "Me", color: "brown" }).id;
    await first.backend.start();
    await expect(first.backend.backgroundCheck({ until: until() })).resolves.toEqual({ finished: true });
    expect(first.notices).toEqual([]);
    await first.backend.stop();

    // the app was ended; iOS launches it for a refresh: a new engine, and Carlos wrote meanwhile
    const second = await setup([{ messages: (a) => [mail(a, { subject: "Presupuesto" })], live: true }], dir, true, undefined, { catchUpIsNews: true });
    await second.backend.start();
    await expect(second.backend.backgroundCheck({ until: until() })).resolves.toEqual({ finished: true });
    // said before the check returns: no gather, no gap
    expect(second.notices).toHaveLength(1);
    expect(second.notices[0]).toMatchObject({ count: 1, senders: ["Carlos Ruiz"], subject: "Presupuesto", accountId });
    expect(second.badges.at(-1)).toBe(2);
  });

  it("without catchUpIsNews (the desktop), the same check is quiet: the rule is unchanged", async () => {
    const dir = mkdtempSync(join(tmpdir(), "terno-notify-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const first = await setup([{ messages: (a) => wroteToCarlos(a), live: false }], dir, true);
    const accountId = createAccount(sqlDb(first.backend.store), { kind: "imap", email: ME, displayName: "Me", color: "brown" }).id;
    await first.backend.start();
    await first.backend.syncAccount(accountId);
    await first.backend.stop();
    const second = await setup([{ messages: (a) => [mail(a)], live: true }], dir, true);
    await second.backend.start();
    await second.backend.backgroundCheck({ until: until() });
    expect(second.notices).toEqual([]);
  });

  it("a pass that outlasts the time says finished: false, settling before the end", async () => {
    let release!: () => void;
    const hanging = new Promise<void>((r) => (release = r));
    const providers: ProviderRegistry = { ...scripted([]), create: () => ({ async verify() {}, async sync() { await hanging; }, async execute() {}, async close() {} }) };
    const t = await setup([], undefined, false, undefined, { catchUpIsNews: true, providers });
    createAccount(sqlDb(t.backend.store), { kind: "imap", email: ME, displayName: "Me", color: "brown" });
    await t.backend.start();
    const started = performance.now();
    await expect(t.backend.backgroundCheck({ until: until(4300) })).resolves.toEqual({ finished: false });
    // BACKGROUND_SETTLE_MS before the end, not at it
    expect(performance.now() - started).toBeLessThan(2000);
    release();
  });

  it("a tapped alert known only by its id opens as soon as one mailbox brings its mail, whatever the others still wait for (plan 540)", async () => {
    let release!: () => void;
    const hanging = new Promise<void>((r) => (release = r));
    let come = false;
    const synced: number[] = [];
    const providers: ProviderRegistry = { ...scripted([]), create: ({ account }) => ({ async verify() {}, async sync() { synced.push(account.id); if (account.email === ME) await hanging; else come = true; }, async execute() {}, async close() {} }) };
    const t = await setup([], undefined, false, undefined, { providers, phoneNotices: { allowed: async () => true, keep: async () => {}, shown: async () => [], covered: async () => {} } });
    for (const email of [ME, "other@example.com"]) createAccount(sqlDb(t.backend.store), { kind: "imap", email, displayName: "Me", color: "brown" });
    const { alerted } = t.backend as unknown as { alerted: AlertedPhone };
    const where = vi.spyOn(alerted, "where").mockImplementation(async () => (come ? { accountId: 2, threadId: 7 } : null));
    const go = (signal = new AbortController().signal) => t.backend.alertTarget({ id: "n1" }, signal);
    // a sweep only looks
    expect(await go(AbortSignal.abort())).toBeNull();
    expect(synced).toEqual([]);
    expect(await go()).toEqual({ accountId: 2, threadId: 7 });
    expect(synced).toHaveLength(2);
    // a mailbox that isn't here any more is asked for nothing
    where.mockResolvedValue(null);
    expect(await t.backend.alertTarget({ holds: "gone", ref: "a@x" }, new AbortController().signal)).toBeNull();
    expect(synced).toHaveLength(2);
    // a pass already under way that brings it is enough: no second one
    release();
    come = false;
    await t.backend.syncAccount(1);
    const before = synced.length;
    where.mockImplementation(async (_, o) => (come && o?.accounts?.includes(2) ? { accountId: 2, threadId: 7 } : null));
    const launch = t.backend.syncAccount(2);
    expect(await go()).toEqual({ accountId: 2, threadId: 7 });
    await launch;
    expect(synced.slice(before).filter((id) => id === 2)).toEqual([2]);
  });

  it("a pass already running (the launch's) is waited for, not followed by a second", async () => {
    let release!: () => void;
    const hanging = new Promise<void>((r) => (release = r));
    let syncs = 0;
    const providers: ProviderRegistry = { ...scripted([]), create: () => ({ async verify() {}, async sync() { syncs++; await hanging; }, async execute() {}, async close() {} }) };
    const t = await setup([], undefined, false, undefined, { catchUpIsNews: true, providers });
    const accountId = createAccount(sqlDb(t.backend.store), { kind: "imap", email: ME, displayName: "Me", color: "brown" }).id;
    await t.backend.start();
    const launch = t.backend.syncAccount(accountId);
    const check = t.backend.backgroundCheck({ until: until() });
    await expect.poll(() => syncs).toBe(1);
    release();
    await launch;
    await expect(check).resolves.toEqual({ finished: true });
    expect(syncs).toBe(1);
  });

  it("ordinary mail passes run even when push eligibility stalls or rejects", async () => {
    const sync = vi.fn(async () => {});
    const providers: ProviderRegistry = { ...scripted([]), create: () => ({ async verify() {}, sync, async execute() {}, async close() {} }) };
    const { backend } = await setup([], undefined, false, undefined, { providers, away: true, phone: true });
    createAccount(sqlDb(backend.store), { kind: "imap", email: ME, displayName: "Me", color: "brown" });
    await backend.start();
    const lookup = vi.spyOn(backend.devices, "backgroundMailAccess");
    lookup.mockRejectedValueOnce(new Error("unavailable"));
    await expect(backend.backgroundCheck({ until: until() })).resolves.toEqual({ finished: true });
    expect(sync).toHaveBeenCalledOnce();
    let release!: () => void;
    lookup.mockReturnValueOnce(new Promise((resolve) => { release = () => resolve(null); }));
    const stop = new AbortController();
    const check = backend.backgroundCheck({ until: until(), signal: stop.signal });
    try {
      await vi.waitFor(() => expect(sync).toHaveBeenCalledTimes(2));
      expect(lookup).toHaveBeenCalledTimes(2);
      stop.abort();
      await expect(check).resolves.toEqual({ finished: false });
    } finally { release(); }
  });

  it("started away, Pro's wake and Devices wait for the front; a check leaves the ops quiet until then", async () => {
    const t = await setup([], undefined, false, undefined, { catchUpIsNews: true, away: true });
    const proFront = vi.spyOn(t.backend.pro, "front");
    const devices = vi.spyOn(t.backend.devices, "start");
    await t.backend.start();
    expect(t.backend.front.away).toBe(true);
    expect(proFront).not.toHaveBeenCalled();
    expect(devices).not.toHaveBeenCalled();
    await t.backend.backgroundCheck({ until: until() });
    expect((t.backend as unknown as { draining: boolean }).draining).toBe(true);
    t.backend.away(false);
    expect(t.backend.front.away).toBe(false);
    expect((t.backend as unknown as { draining: boolean }).draining).toBe(false);
    await expect.poll(() => devices.mock.calls.length).toBe(1);
    expect(proFront).toHaveBeenCalledOnce();
    // once: the next return to the front starts nothing again
    t.backend.away(true);
    t.backend.away(false);
    expect(devices).toHaveBeenCalledOnce();
  });

  it("Astra's review, 3: back in front while a check's ops go quiet, they run: the front's resume isn't undone by the drain", async () => {
    const t = await setup([], undefined, false, undefined, { catchUpIsNews: true, away: true });
    await t.backend.start();
    // the person opens the app as the check starts its drain (a held send released first)
    vi.spyOn(t.backend.scheduled, "releaseHolds").mockImplementation(async () => (t.backend.away(false), 0));
    await t.backend.backgroundCheck({ until: until() });
    expect(t.backend.front.away).toBe(false);
    expect((t.backend as unknown as { draining: boolean }).draining).toBe(false);
  });

  it("Astra's review, 4: the ops go quiet with the drain's time still ahead while a pass runs on, and a send under way at the end isn't a finished check", async () => {
    let release!: () => void;
    const hanging = new Promise<void>((r) => (release = r));
    const providers: ProviderRegistry = { ...scripted([]), create: () => ({ async verify() {}, async sync() { await hanging; }, async execute() {}, async close() {} }) };
    const t = await setup([], undefined, false, undefined, { catchUpIsNews: true, providers, away: true });
    createAccount(sqlDb(t.backend.store), { kind: "imap", email: ME, displayName: "Me", color: "brown" });
    await t.backend.start();
    const quiesce = vi.spyOn(t.backend, "quiesce").mockResolvedValue("sending");
    const check = t.backend.backgroundCheck({ until: until(BACKGROUND_SETTLE_MS + BACKGROUND_DRAIN_MS + 200) });
    // at drainFrom, not after the passes' settle
    await expect.poll(() => quiesce.mock.calls.length, { timeout: 2000 }).toBe(1);
    expect(quiesce.mock.calls[0]![0]).toBeGreaterThan(BACKGROUND_DRAIN_MS - 1000);
    release();
    await expect(check).resolves.toEqual({ finished: false });
  });

  it("plan 449 (Codex 8): a send that came due while the phone slept goes in the check, and one a pass cleared too, before the ops go quiet", async () => {
    const sent: string[] = [];
    const providers: ProviderRegistry = { ...scripted([]), create: () => ({ async verify() {}, async sync() {}, async execute(op) { if (op.kind === "send") sent.push(String((op.payload as { subject?: string }).subject)); }, async close() {} }) };
    const t = await setup([], undefined, false, undefined, { catchUpIsNews: true, providers, away: true });
    const accountId = createAccount(sqlDb(t.backend.store), { kind: "imap", email: ME, displayName: "Me", color: "brown" }).id;
    await t.backend.start();
    const schedule = async (subject: string) => {
      const d = (await t.client.call("drafts.save", { accountId, threadId: null, mode: "new", to: [{ name: "", email: "ana@friends.com" }], cc: [], subject, bodyText: "Hi" }))!;
      await t.client.call("compose.schedule", { accountId, to: [{ name: "", email: "ana@friends.com" }], subject, bodyText: "Hi", draftId: d.id, draftGeneration: d.generation!, draftRevision: d.revision, sendAt: Date.now() + 150 });
    };
    await schedule("Due");
    // a reply that goes only if nobody answers: due, it waits for its account's mail to be checked (plan 435)
    const r = await t.backend.store.sync.ingest([mail(accountId, { from: { name: "Ana", email: "ana@friends.com" }, subject: "Contract", providerThreadId: "t-ana", rfcMessageId: "q@friends.com" })], { applyFilters: false, now: Date.now(), classifier: null });
    t.backend.notifyChanged(r.touched);
    const [thread] = (await t.backend.store.threads.list({ view: "inbox", limit: 5 })).items;
    const source = (await t.backend.store.threads.get(thread!.id))!.messages[0]!.id;
    const d = (await t.client.call("drafts.save", { accountId, threadId: thread!.id, mode: "reply", inReplyToMessageId: source, to: [{ name: "Ana", email: "ana@friends.com" }], cc: [], subject: "Re: Contract", bodyText: "Any news?" }))!;
    await t.client.call("compose.schedule", { accountId, to: [{ name: "Ana", email: "ana@friends.com" }], subject: "Re: Contract", bodyText: "Any news?", inReplyToMessageId: source, draftId: d.id, draftGeneration: d.generation!, draftRevision: d.revision, sendAt: Date.now() + 150, unlessReply: true });
    await new Promise((r) => setTimeout(r, 250));
    await expect(t.backend.backgroundCheck({ until: until() })).resolves.toEqual({ finished: true });
    expect(sent.sort()).toEqual(["Due", "Re: Contract"]);
  });

  it("Astra's review, 6: iOS's expiry ends the check's waits at once, unfinished; one expired before it began does nothing", async () => {
    let release!: () => void;
    const hanging = new Promise<void>((r) => (release = r));
    let syncs = 0;
    const providers: ProviderRegistry = { ...scripted([]), create: () => ({ async verify() {}, async sync() { syncs++; await hanging; }, async execute() {}, async close() {} }) };
    const t = await setup([], undefined, false, undefined, { catchUpIsNews: true, providers, away: true });
    createAccount(sqlDb(t.backend.store), { kind: "imap", email: ME, displayName: "Me", color: "brown" });
    await t.backend.start();
    const expired = new AbortController();
    expired.abort();
    await expect(t.backend.backgroundCheck({ until: until(), signal: expired.signal })).resolves.toEqual({ finished: false });
    expect(syncs).toBe(0);
    const stop = new AbortController();
    const started = performance.now();
    const check = t.backend.backgroundCheck({ until: until(), signal: stop.signal });
    await expect.poll(() => syncs).toBe(1);
    stop.abort();
    await expect(check).resolves.toEqual({ finished: false });
    expect(performance.now() - started).toBeLessThan(3000);
    release();
  });

  it("Astra's review, 12: started away, reminders are read once the check's passes are in (a reply ends a no-reply reminder first), not at start", async () => {
    const order: string[] = [];
    const providers: ProviderRegistry = { ...scripted([]), create: () => ({ async verify() {}, async sync() { order.push("pass"); }, async execute() {}, async close() {} }) };
    const t = await setup([], undefined, false, undefined, { catchUpIsNews: true, providers, away: true });
    createAccount(sqlDb(t.backend.store), { kind: "imap", email: ME, displayName: "Me", color: "brown" });
    const reminders = t.backend.reminders;
    const real = reminders.refresh.bind(reminders);
    const refresh = vi.spyOn(reminders, "refresh").mockImplementation(() => (order.push("reminders"), real()));
    await t.backend.start();
    expect(order).toEqual([]);
    await t.backend.backgroundCheck({ until: until() });
    expect(order).toEqual(["pass", "reminders"]);
    // the front reads them too
    t.backend.away(false);
    await expect.poll(() => refresh.mock.calls.length).toBe(2);
  });

  it.each([false, true])("keeps the fourth IMAP account's push when a scheduled check overlaps (expired=%s)", async (expired) => {
    const synced: number[] = [];
    const providers: ProviderRegistry = { ...scripted([]), create: (ctx) => ({
      async verify() {},
      async sync() { synced.push(ctx.account.id); },
      async execute() {}, async close() {},
    }) };
    const { backend } = await setup([], undefined, false, undefined, { providers, away: true });
    const ids = [1, 2, 3, 4].map((i) => createAccount(sqlDb(backend.store), { kind: "imap", email: `m${i}@example.com`, displayName: "Me", color: "brown" }).id);
    await backend.start();
    const stop = new AbortController();
    const scheduled = backend.backgroundCheck({ until: until(), signal: stop.signal });
    const ack = vi.fn(async () => {});
    const pushed = backend.backgroundCheck({ until: until(), hint: { at: performance.now(), accounts: [{ accountId: ids[3]!, id: "fourth" }], renew: false, ack } });
    if (expired) stop.abort();
    expect((await scheduled).finished).toBe(!expired);
    expect((await pushed).finished).toBe(true);
    expect(synced.filter((id) => id === ids[3])).toHaveLength(1);
    expect(ack).toHaveBeenCalledWith(["fourth"]);
  });

  it("an overlapping push for a covered account acknowledges once without a second check", async () => {
    const sync = vi.fn(async () => {});
    const providers: ProviderRegistry = { ...scripted([]), create: () => ({ async verify() {}, sync, async execute() {}, async close() {} }) };
    const { backend } = await setup([], undefined, false, undefined, { providers, away: true });
    const accountId = createAccount(sqlDb(backend.store), { kind: "imap", email: ME, displayName: "Me", color: "brown" }).id;
    await backend.start();
    const ack = vi.fn(async () => {});
    await Promise.all([
      backend.backgroundCheck({ until: until() }),
      backend.backgroundCheck({ until: until(), hint: { at: performance.now(), accounts: [{ accountId, id: "one" }], renew: false, ack } }),
    ]);
    expect(sync).toHaveBeenCalledOnce();
    expect(ack).toHaveBeenCalledWith(["one"]);
  });

  it.each(["gmail", "imap"] as const)("plan 540: mail that comes during a check is fetched before its hint is acknowledged (%s)", async (kind) => {
    const events: string[] = [];
    const finish: (() => void)[] = [];
    const providers: ProviderRegistry = { ...scripted([]), create: (ctx) => ({
      async verify() {},
      async sync() {
        events.push("sync " + ctx.account.email);
        if (ctx.account.email === ME && finish.length < 1) await new Promise<void>((resolve) => finish.push(resolve));
      },
      async execute() {}, async close() {},
    }) };
    const { backend } = await setup([], undefined, false, undefined, { providers, away: true });
    const make = (email: string) => createAccount(sqlDb(backend.store), { kind, email, displayName: "Me", color: "brown" }).id;
    const accountId = make(ME);
    make("other@example.com");
    await backend.start();
    const first = backend.backgroundCheck({ until: until() });
    await vi.waitFor(() => expect(finish).toHaveLength(1));
    const ack = vi.fn(async () => void events.push("ack"));
    const pushed = backend.backgroundCheck({ until: until(), hint: { at: performance.now(), accounts: [{ accountId, id: "later" }], renew: false, ack } });
    finish[0]!();
    await first;
    expect(await pushed).toMatchObject({ finished: true });
    // the other account was done a moment ago: not asked again
    expect(events.filter((e) => e !== "sync other@example.com")).toEqual(["sync " + ME, "sync " + ME, "ack"]);
    expect(events.filter((e) => e === "sync other@example.com")).toHaveLength(1);
  });

  it("plan 540: a pass the launch had under way is followed by another for the account a hint names", async () => {
    const finish: (() => void)[] = [];
    const sync = vi.fn(async () => {
      if (!finish.length) await new Promise<void>((resolve) => finish.push(resolve));
    });
    const providers: ProviderRegistry = { ...scripted([]), create: () => ({ async verify() {}, sync, async execute() {}, async close() {} }) };
    const { backend } = await setup([], undefined, false, undefined, { providers, away: true });
    const accountId = createAccount(sqlDb(backend.store), { kind: "gmail", email: ME, displayName: "Me", color: "brown" }).id;
    await backend.start();
    void backend.syncAccount(accountId);
    await vi.waitFor(() => expect(finish).toHaveLength(1));
    const ack = vi.fn(async () => {});
    const check = backend.backgroundCheck({ until: until(), hint: { at: performance.now(), accounts: [{ accountId, id: "one" }], renew: false, ack } });
    setTimeout(finish[0]!, 20);
    expect(await check).toMatchObject({ finished: true });
    expect(sync).toHaveBeenCalledTimes(2);
    expect(ack).toHaveBeenCalledWith(["one"]);
  });

  it("plan 387 (Astra's review, 6): a check reaches a few IMAP accounts, the least recently checked first, so none starves", async () => {
    const synced: number[] = [];
    const providers: ProviderRegistry = { ...scripted([]), create: (ctx) => ({ async verify() {}, async sync() { synced.push(ctx.account.id); }, async execute() {}, async close() {} }) };
    const t = await setup([], undefined, false, undefined, { catchUpIsNews: true, providers });
    const ids = [1, 2, 3, 4, 5].map((i) => createAccount(sqlDb(t.backend.store), { kind: "imap", email: `me${i}@example.com`, displayName: "Me", color: "brown" }).id);
    await t.backend.start();
    // checked in this order, a moment apart: the first is the least recent
    for (const id of ids) {
      await t.backend.syncAccount(id);
      await new Promise((r) => setTimeout(r, 5));
    }
    t.backend.away(true);
    synced.length = 0;
    await expect(t.backend.backgroundCheck({ until: until() })).resolves.toEqual({ finished: true });
    expect(BACKGROUND_IMAP_ACCOUNTS).toBe(3);
    expect(synced.sort()).toEqual(ids.slice(0, 3));
    synced.length = 0;
    await t.backend.backgroundCheck({ until: until() });
    expect(synced.sort()).toEqual([ids[0]!, ids[3]!, ids[4]!].sort());
  });

  it("Codex code review 4: started away, an IMAP account connects only in a check: not at the start, not after a network change", async () => {
    const synced: number[] = [];
    const providers: ProviderRegistry = { ...scripted([]), create: (ctx) => ({ async verify() {}, async sync() { synced.push(ctx.account.id); }, async execute() {}, async close() {} }) };
    const t = await setup([], undefined, false, undefined, { catchUpIsNews: true, providers, away: true, autoSync: true });
    const ids = [1, 2, 3, 4].map((i) => createAccount(sqlDb(t.backend.store), { kind: "imap", email: `me${i}@example.com`, displayName: "Me", color: "brown" }).id);
    await t.backend.start();
    t.backend.networkChanged(true, "network");
    await new Promise((r) => setTimeout(r, 300));
    expect(synced).toEqual([]);
    await expect(t.backend.backgroundCheck({ until: until() })).resolves.toEqual({ finished: true });
    expect(synced).toHaveLength(BACKGROUND_IMAP_ACCOUNTS);
    expect(ids).toEqual(expect.arrayContaining(synced));
  });

  it("Codex code review 7: accounts the settle cut don't take every check: the next one reaches the others", async () => {
    const synced: number[] = [];
    let stall = false;
    const providers: ProviderRegistry = { ...scripted([]), create: (ctx) => ({
      async verify() {},
      async sync(sink) {
        synced.push(ctx.account.id);
        // the first three stall until the check's settle ends them
        if (stall && ctx.account.id <= 3) await new Promise((_, reject) => sink.signal!.addEventListener("abort", () => reject(sink.signal!.reason), { once: true }));
      },
      async execute() {}, async close() {},
    }) };
    const t = await setup([], undefined, false, undefined, { catchUpIsNews: true, providers });
    const ids = [1, 2, 3, 4].map((i) => createAccount(sqlDb(t.backend.store), { kind: "imap", email: `me${i}@example.com`, displayName: "Me", color: "brown" }).id);
    expect(ids).toEqual([1, 2, 3, 4]);
    await t.backend.start();
    // checked in this order: the stalling three are the least recent
    for (const id of ids) {
      await t.backend.syncAccount(id);
      await new Promise((r) => setTimeout(r, 5));
    }
    stall = true;
    t.backend.away(true);
    synced.length = 0;
    await expect(t.backend.backgroundCheck({ until: until(BACKGROUND_SETTLE_MS + 300) })).resolves.toEqual({ finished: false });
    expect(synced.sort()).toEqual([1, 2, 3]);
    synced.length = 0;
    await t.backend.backgroundCheck({ until: until(BACKGROUND_SETTLE_MS + 300) });
    expect(synced).toContain(4);
  });
});

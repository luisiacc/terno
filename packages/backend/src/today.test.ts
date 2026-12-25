/**
 * Plan 145 through the real backend, with a scripted model and a clock the test moves: nothing leaves this process. The
 * store's rows are the conformance suite's; here, who sees what, what goes to a model and when.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAi, promptText, type AiOptions, type CompletionRequest, type ProviderConfig } from "@terno/ai";
import { todayKey, type TodayList } from "@terno/core";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { setSetting, sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import type { IncomingMessage } from "@terno/store";
import { msg, threadOf } from "@terno/store/conformance";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { writeSyncedSettings } from "./settings";
import { finishedNothing, summaryLead } from "./today";

const NOW = new Date(2026, 10, 5, 9).getTime();
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function setup(o: { provider?: "fake" | "none"; devAi?: { anthropic: string } } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "terno-today-"));
  const model = {
    reqs: [] as CompletionRequest[],
    answer: (req: CompletionRequest) => {
      const labels = [...promptText(req.messages[0]!.content).matchAll(/<mail id="(d\d+)">\nFrom: ([^\n]*)/g)];
      return { items: labels.map((m) => ({ label: m[1]!, kind: /Acme/.test(m[2]!) ? "other" : "newsletter", line: `On ${m[2]}` })) };
    },
    failWith: null as Error | null,
    gate: null as Promise<void> | null,
  };
  const factory = (config: ProviderConfig, options: AiOptions) =>
    createAi(config, {
      ...options,
      transport: {
        complete: async (req) => {
          model.reqs.push(req);
          if (model.gate) await model.gate;
          if (model.failWith) throw model.failWith;
          return { text: JSON.stringify(model.answer(req)), stop: "end" };
        },
      },
    });
  const clock = { now: NOW };
  const backend = new Backend({ dbPath: join(dir, "a.db"), version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, demoAi: true, aiFactory: factory, now: () => clock.now, ...(o.devAi ? { devAi: o.devAi, lookup: async () => [{ address: "93.184.216.34", family: 4 as const }] } : {}) });
  await backend.store.ready;
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "r", origin: "renderer" });
  const client = new RpcClient(c);
  const { account } = await backend.store.accounts.create({ kind: "gmail", email: "me@terno.test", displayName: "Me", color: "brown", now: 0 });
  if (o.provider !== "none") await client.call("settings.update", { ai: { provider: "fake", model: "demo" } });
  cleanups.push(async () => {
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const raw = (backend.store as unknown as { db: { run(sql: string, ...a: unknown[]): unknown } }).db;
  let seq = 0;
  const put = async (over: Partial<IncomingMessage> = {}, waiting = true) => {
    const id = `m-${seq++}`;
    const m = msg({ accountId: account.id, date: clock.now - 60_000 - seq, from: { name: "Ana", email: "ana@people.test" }, to: [{ name: "Me", email: account.email }], subject: `Subject ${seq}`, providerMsgId: id, isRead: false, ...over });
    await backend.store.sync.ingest([m], { applyFilters: false, now: clock.now, classifier: null });
    const thread = await threadOf(backend.store, id);
    raw.run("UPDATE threads SET waiting_since = ?, has_sent = ? WHERE id = ?", waiting ? clock.now - 60_000 : null, waiting ? 1 : 0, thread);
    return thread;
  };
  const letter = async (from: string, over: Partial<IncomingMessage> = {}) => {
    const thread = await put({ from: { name: from, email: `news@${from.toLowerCase().replace(/\s/g, "")}.test` }, listId: `l-${seq}`, bodyText: `BODY-CANARY of ${from}`, ...over }, false);
    raw.run("UPDATE threads SET person = 0 WHERE id = ?", thread);
    raw.run("UPDATE messages SET created_at = ? WHERE thread_id = ?", clock.now - 60_000, thread);
    return thread;
  };
  return { backend, client, model, account, put, letter, clock, raw };
}

describe("who sees it", () => {
  it("no provider: no sections, no timer, no count", async () => {
    const { backend, client, put } = await setup({ provider: "none" });
    await put();
    expect(await client.call("today.list", { held: [] })).toMatchObject({ sections: [], digest: null });
    await backend.today.arm();
    expect(backend.today.nextAt).toBeNull();
    expect((await client.call("counts.get", {})).today).toBeUndefined();
  });

  it("with nothing to prepare there's no timer; a time change re-arms it; stop clears it", async () => {
    const { backend, client, clock } = await setup();
    await backend.today.arm();
    expect(backend.today.nextAt).toBeNull();
    await client.call("settings.update", { today: { digest: true, prepareAt: "10:00" } });
    await vi.waitFor(() => expect(backend.today.nextAt).toBe(new Date(2026, 10, 5, 10).getTime()));
    await client.call("settings.update", { today: { prepareAt: "11:30" } });
    await vi.waitFor(() => expect(backend.today.nextAt).toBe(new Date(2026, 10, 5, 11, 30).getTime()));
    await backend.today.stop();
    expect(backend.today.nextAt).toBeNull();
    void clock;
  });
});

describe("the list", () => {
  it("needs you is a conversation you're in: a bank's notice and a calendar's answer aren't, and the count agrees (real mail)", async () => {
    const { client, put, raw } = await setup();
    const yours = await put();
    const notice = await put({ from: { name: "Bank", email: "notices@bank.test" } });
    raw.run("UPDATE threads SET has_sent = 0 WHERE id = ?", notice);
    await put({ subject: "Aceptado: Demo" });
    await put({ subject: "Accepted: Demo" });
    // someone they've written to: their one new conversation counts, a service's many don't
    raw.run("INSERT INTO correspondents (email, written, own) VALUES ('colleague@people.test', 1, 0), ('service@machine.test', 1, 0), ('other-me@people.test', 1, 1)");
    // their own forward from another address of theirs
    raw.run("UPDATE threads SET has_sent = 0 WHERE id = ?", await put({ from: { name: "Me", email: "other-me@people.test" } }));
    // correspondents hold the address without its +tag, as everything that writes them does
    const colleague = await put({ from: { name: "Col", email: "colleague+work@people.test" } });
    raw.run("UPDATE threads SET has_sent = 0 WHERE id = ?", colleague);
    for (let i = 0; i < 2; i++) raw.run("UPDATE threads SET has_sent = 0 WHERE id = ?", await put({ from: { name: "Svc", email: "service@machine.test" } }));
    const list = await client.call("today.list", { held: [] });
    const needs = list.sections.find((s) => s.kind === "today")!;
    expect(new Set(needs.items.map((i) => i.thread.id))).toEqual(new Set([yours, colleague]));
    expect((await client.call("counts.get", {})).today).toBe(2);
  });

  it("waiting threads, newest first, all of them: the 12-row cap is gone (plan 204)", async () => {
    const { client, put } = await setup();
    const ids: number[] = [];
    for (let i = 0; i < 15; i++) ids.push(await put());
    const list = await client.call("today.list", { held: [] });
    const needs = list.sections.find((s) => s.kind === "today")!;
    expect(needs.items).toHaveLength(15);
    expect(needs.items.map((i) => i.why.kind)).toEqual(Array(15).fill("waiting"));
    expect((await client.call("counts.get", {})).today).toBe(15);
    const dates = needs.items.map((i) => i.thread.lastDate);
    expect(dates).toEqual([...dates].sort((a, b) => b - a));
  });

  it("plan 210 (iteration 2): two due promises in one conversation are two rows, counted each; your reminder there brings nothing more; (iteration 4) a reply's two to one person, one row", async () => {
    const { backend, client, account, clock } = await setup();
    await client.call("settings.update", { followups: { enabled: true } });
    const me = { name: "Me", email: account.email };
    const m = msg({ accountId: account.id, from: me, to: [{ name: "Tom", email: "tom@acme.test" }], isSent: true, inInbox: true, date: clock.now - 86_400_000, providerMsgId: "s-1", subject: "The contract" });
    const r = await backend.store.sync.ingest([m], { applyFilters: false, now: clock.now, classifier: null, liveSent: { wanted: true } });
    const t = await threadOf(backend.store, "s-1");
    const row = (item: number, text: string, who = "Tom") => ({ kind: "promise" as const, item, text, quote: "I'll send it", personName: who, personEmail: `${who.toLowerCase()}@acme.test`, dueAt: clock.now + 1000, dated: false });
    const finished = await backend.store.followups.finish({ messageId: r.inserted[0]!, threadId: t, fromScan: false, now: clock.now, kept: [], model: "m", provider: "p", promptVersion: 1, clearGeneration: backend.store.followups.clearGeneration(), rows: [row(0, "send the contract"), row(1, "and the deck", "Ana"), row(2, "book the room")] });
    expect(finished).not.toBe("gone");
    clock.now += 5000;
    await client.call("reminders.set", { threadIds: [t], dueAt: clock.now - 500, kind: "always" });
    const list = await client.call("today.list", { held: [] });
    const sections = list.sections.map((s) => [s.kind, s.items.map((i) => i.thread.id)]);
    // plan 204, the fourth panel round: a promise of yours that's due, undated, is Today's (it has no day)
    expect(sections).toEqual([["today", [t, t]]]);
    expect(list.sections[0]!.items.map((i) => [i.why.kind, i.why.text])).toEqual([["promise", "send the contract"], ["promise", "and the deck"]]);
    // (iteration 4) the reply's two to Tom are one row, the second its Also line
    expect(list.sections[0]!.items[0]!.also).toMatchObject([{ kind: "promise", text: "book the room" }]);
    expect((await client.call("counts.get", {})).today).toBe(2);
  });

  it("plans 218, 277: archiving a conversation keeps its promise in What matters and its count; deleting takes it out, Undo brings it back", async () => {
    const { backend, client, account, clock } = await setup();
    await client.call("settings.update", { followups: { enabled: true } });
    const me = { name: "Me", email: account.email };
    const m = msg({ accountId: account.id, from: me, to: [{ name: "Tom", email: "tom@acme.test" }], isSent: true, inInbox: true, date: clock.now - 86_400_000, providerMsgId: "s-1", subject: "The contract" });
    const r = await backend.store.sync.ingest([m], { applyFilters: false, now: clock.now, classifier: null, liveSent: { wanted: true } });
    const t = await threadOf(backend.store, "s-1");
    await backend.store.followups.finish({ messageId: r.inserted[0]!, threadId: t, fromScan: false, now: clock.now, kept: [], model: "m", provider: "p", promptVersion: 1, clearGeneration: backend.store.followups.clearGeneration(), rows: [{ kind: "promise", item: 0, text: "send the contract", quote: "I'll send it", personName: "Tom", personEmail: "tom@acme.test", dueAt: clock.now + 1000, dated: false }] });
    clock.now += 5000;
    await backend.followups.look();
    const shown = async () => (await client.call("today.list", { held: [] })).sections.flatMap((s) => s.items.map((i) => i.why.text));
    expect(await shown()).toEqual(["send the contract"]);
    expect((await client.call("counts.get", {})).today).toBe(1);
    await client.call("threads.act", { threadIds: [t], action: "archive" });
    // their answer, archived elsewhere: the conversation is out of the Inbox, and the promise still yours
    await backend.store.sync.ingest([msg({ accountId: account.id, from: { name: "Tom", email: "tom@acme.test" }, to: [me], inInbox: false, date: clock.now - 1000, providerMsgId: "t-1", subject: "Re: The contract", inReplyTo: m.rfcMessageId, references: [m.rfcMessageId!] })], { applyFilters: false, now: clock.now, classifier: null });
    expect(await threadOf(backend.store, "t-1")).toBe(t);
    await backend.followups.look();
    expect(await shown()).toEqual(["send the contract"]);
    expect((await client.call("counts.get", {})).today).toBe(1);
    const { undoId } = await client.call("threads.act", { threadIds: [t], action: "trash" });
    expect(await shown()).toEqual([]);
    await expect.poll(async () => (await client.call("counts.get", {})).today ?? 0).toBe(0);
    await client.call("threads.undo", { undoId: undoId! });
    expect(await shown()).toEqual(["send the contract"]);
  });

  it("plan 218 (Codex code review): before the follow-ups' first look, a promise in a conversation deleted elsewhere isn't shown nor counted", async () => {
    const { backend, client, account, clock } = await setup();
    await client.call("settings.update", { followups: { enabled: true } });
    const me = { name: "Me", email: account.email };
    const m = msg({ accountId: account.id, from: me, to: [{ name: "Tom", email: "tom@acme.test" }], isSent: true, inInbox: false, date: clock.now - 86_400_000, providerMsgId: "s-1", subject: "The contract" });
    const r = await backend.store.sync.ingest([m], { applyFilters: false, now: clock.now, classifier: null, liveSent: { wanted: true } });
    await backend.store.sync.ingest([msg({ accountId: account.id, from: { name: "Tom", email: "tom@acme.test" }, to: [{ name: "Ana", email: "ana@acme.test" }], cc: [me], inInbox: false, date: clock.now - 1000, providerMsgId: "t-1", subject: "Re: The contract", inReplyTo: m.rfcMessageId, references: [m.rfcMessageId!] })], { applyFilters: false, now: clock.now, classifier: null });
    const t = await threadOf(backend.store, "s-1");
    expect(await threadOf(backend.store, "t-1")).toBe(t);
    await backend.store.followups.finish({ messageId: r.inserted[0]!, threadId: t, fromScan: false, now: clock.now, kept: [], model: "m", provider: "p", promptVersion: 1, clearGeneration: backend.store.followups.clearGeneration(), rows: [{ kind: "promise", item: 0, text: "send the contract", quote: "I'll send it", personName: "Tom", personEmail: "tom@acme.test", dueAt: clock.now + 1000, dated: false }] });
    await backend.store.threads.act({ threadIds: [t], action: "trash", signal: null, now: clock.now });
    clock.now += 5000;
    // as on a start, What matters reading before the follow-ups' first look (here, one made before this mail was written)
    (backend.followups as unknown as { looked: boolean }).looked = false;
    const look = vi.spyOn(backend.followups, "look");
    const items = (await client.call("today.list", { held: [] })).sections.flatMap((s) => s.items);
    expect(items.map((i) => [i.why.kind, i.thread.id])).toEqual([]);
    // the first read waited for one
    expect(look).toHaveBeenCalledTimes(1);
    look.mockRestore();
  });

  it("plan 210 (iteration 5, revision 4): a promise for this morning is Today's until 11:59 and Missed at noon with no mail in between, the clock waking for it", async () => {
    const { backend, client, account, clock } = await setup();
    await client.call("settings.update", { followups: { enabled: true } });
    const me = { name: "Me", email: account.email };
    const m = msg({ accountId: account.id, from: me, to: [{ name: "Jessica", email: "jessica@school.test" }], isSent: true, inInbox: true, date: clock.now - 86_400_000, providerMsgId: "s-cupcakes", subject: "Bake sale" });
    const r = await backend.store.sync.ingest([m], { applyFilters: false, now: clock.now, classifier: null, liveSent: { wanted: true } });
    const t = await threadOf(backend.store, "s-cupcakes");
    const quote = "I'll bring two dozen cupcakes Friday morning at drop-off.";
    await backend.store.followups.finish({ messageId: r.inserted[0]!, threadId: t, fromScan: false, now: clock.now, kept: [], model: "m", provider: "p", promptVersion: 1, clearGeneration: backend.store.followups.clearGeneration(), rows: [{ kind: "promise", item: 0, text: "bring Jessica the cupcakes", quote, personName: "Jessica", personEmail: "jessica@school.test", dueAt: clock.now, dated: true, partOfDay: "morning" }] });
    clock.now = new Date(2026, 10, 5, 11, 59).getTime();
    const before = await client.call("today.list", { held: [] });
    expect(before.sections.map((s) => s.kind)).toEqual(["today"]);
    expect(before.sections[0]!.items[0]!.why).toMatchObject({ text: "bring Jessica the cupcakes", promise: { part: "morning" } });
    expect(before.counts).toMatchObject({ missed: 0, today: 1 });
    await backend.today.armClock();
    expect(backend.today.clockNextAt).toBe(new Date(2026, 10, 5, 12).getTime());
    clock.now = new Date(2026, 10, 5, 12).getTime();
    const after = await client.call("today.list", { held: [] });
    expect(after.sections.map((s) => s.kind)).toEqual(["missed"]);
    expect(after.counts).toMatchObject({ missed: 1, today: 0 });
    expect((await client.call("counts.get", {})).today).toBe(1);
  });

  it("plan 210 (iteration 4, revision 8): your reminder due today is Today's to do, in the header's numbers and the badge alike; setting one says so", async () => {
    const { client, put, clock } = await setup();
    const quiet = await put({}, false);
    let changed = 0;
    client.on("todayChanged", () => changed++);
    expect((await client.call("today.list", { held: [] })).counts).toEqual({ missed: 0, today: 0, waiting: 0, overdue: 0 });
    await client.call("reminders.set", { threadIds: [quiet], dueAt: clock.now + 3_600_000, kind: "always" });
    await vi.waitFor(() => expect(changed).toBeGreaterThan(0));
    const list = await client.call("today.list", { held: [] });
    expect(list.sections.flatMap((s) => s.items.map((i) => [i.id, i.why.kind]))).toEqual([[`reminder:${quiet}`, "reminder"]]);
    expect(list.counts).toEqual({ missed: 0, today: 1, waiting: 0, overdue: 0 });
    expect((await client.call("counts.get", {})).today).toBe(1);
    // tomorrow's is neither drawn nor counted today
    await client.call("reminders.set", { threadIds: [quiet], dueAt: clock.now + 2 * 86_400_000, kind: "always" });
    expect((await client.call("today.list", { held: [] })).counts.today).toBe(0);
    expect((await client.call("counts.get", {})).today).toBe(0);
  });
});

describe("the digest", () => {
  const on = async (t: Awaited<ReturnType<typeof setup>>) => t.client.call("settings.update", { today: { digest: true, prepareAt: "08:00" } });
  const day = () => todayKey(NOW);

  it("off, nothing's sent; on, what's not a newsletter falls out, and what it forgets", async () => {
    const t = await setup();
    await t.letter("Stratechery");
    await t.letter("Acme Store");
    await t.letter("Forgotten");
    await t.backend.today.tick();
    expect(t.model.reqs).toEqual([]);
    expect(await t.backend.store.today.digest.get(day())).toBeNull();
    t.model.answer = (req) => {
      const labels = [...promptText(req.messages[0]!.content).matchAll(/<mail id="(d\d+)">\nFrom: ([^\n]*)/g)].filter((m) => !/Forgotten/.test(m[2]!));
      return { items: [...labels.map((m) => ({ label: m[1]!, kind: /Acme/.test(m[2]!) ? "other" : "newsletter", line: `On ${m[2]}` })), { label: "d99", kind: "newsletter", line: "nobody" }] };
    };
    await on(t);
    await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(day()))?.state).toBe("ready"));
    const row = (await t.backend.store.today.digest.get(day()))!;
    expect(row.items.map((i) => i.from)).toEqual(["Stratechery"]);
    expect(t.model.reqs).toHaveLength(1);
    expect(promptText(t.model.reqs[0]!.messages[0]!.content)).toContain("BODY-CANARY");
  });

  it("a code, a person, a read one aren't candidates; a day with none writes and sends nothing", async () => {
    const t = await setup();
    await t.letter("Sign In", { subject: "Your code is 482913", snippet: "Your verification code is 482913" });
    await t.put();
    await t.letter("Read One", { isRead: true });
    await on(t);
    await t.backend.today.tick();
    expect(t.model.reqs).toEqual([]);
    expect(await t.backend.store.today.digest.get(day())).toBeNull();
  });

  it("two wake-ups start one, and a pending row left by a quit goes on from its checkpoint", async () => {
    const t = await setup();
    await t.letter("One");
    await t.letter("Two");
    await on(t);
    await Promise.all([t.backend.today.tick(), t.backend.today.tick()]);
    await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(day()))?.state).toBe("ready"));
    expect(t.model.reqs).toHaveLength(1);
    const { digest } = t.backend.store.today;
    const item = (await digest.get(day()))!.items[0]!;
    const tomorrow = todayKey(NOW + 86_400_000);
    await digest.begin(tomorrow, { at: 0, id: 0 }, [item], digest.clearGeneration());
    await digest.write({ ...(await digest.get(tomorrow))!, items: [{ ...item, line: "already done" }], pending: [] }, digest.clearGeneration());
    await t.backend.today.drain();
    expect(await digest.get(tomorrow)).toMatchObject({ state: "ready", items: [{ line: "already done" }] });
    expect(t.model.reqs).toHaveLength(1);
  });

  it("the next one starts after what the last read: what's listed isn't listed twice, and what arrived meanwhile isn't lost", async () => {
    const t = await setup();
    await t.letter("One");
    await on(t);
    await t.backend.today.tick();
    await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(day()))?.state).toBe("ready"));
    t.clock.now += 86_400_000;
    await t.letter("Two");
    await t.backend.today.tick();
    await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(todayKey(t.clock.now)))?.state).toBe("ready"));
    expect((await t.backend.store.today.digest.get(todayKey(t.clock.now)))!.items.map((i) => i.from)).toEqual(["Two"]);
  });

  it("a person's retry while a background batch waits on the call cache: that request goes as theirs at once, the rest in the foreground, unshared (plan 320's A13)", async () => {
    const t = await setup();
    await t.letter("One");
    await t.letter("Two");
    const real = t.backend.aiService.forTask.bind(t.backend.aiService);
    const asked: { foreground: boolean; share: boolean }[] = [];
    const promoted: boolean[] = [];
    vi.spyOn(t.backend.aiService, "forTask").mockImplementation(async (job, o) => {
      const ai = await real(job, o);
      if (job !== "digest") return ai;
      asked.push({ foreground: o?.foreground === true, share: o?.share === true });
      // one at a time; the call cache's wait stands as one that ends only when its request is promoted
      return {
        ...ai,
        contextTokens: 1,
        digestNewsletters: async (input, signal, priority) => {
          if (priority && !priority.promoted) await new Promise<void>((resolve) => priority.onPromote(resolve));
          promoted.push(priority?.promoted === true);
          return ai.digestNewsletters(input, signal, priority);
        },
      };
    });
    await on(t);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    await t.backend.today.retry();
    expect((await t.backend.store.today.digest.get(day()))?.state).toBe("ready");
    expect(promoted).toEqual([true, true]);
    // read anew each batch (and once more when none is left): the person's from the retry on
    expect(asked).toEqual([{ foreground: false, share: true }, { foreground: true, share: false }, { foreground: true, share: false }]);
  });

  it("turning it off mid-run writes nothing; Clear AI data empties it", async () => {
    const t = await setup();
    await t.letter("One");
    let release!: () => void;
    t.model.gate = new Promise((r) => (release = r));
    await on(t);
    await vi.waitFor(() => expect(t.model.reqs).toHaveLength(1));
    await t.client.call("settings.update", { today: { digest: false } });
    release();
    await new Promise((r) => setTimeout(r, 30));
    expect((await t.backend.store.today.digest.get(day()))?.state).toBe("pending");
    expect((await t.backend.store.today.digest.get(day()))?.items).toEqual([]);
    await t.client.call("ai.summaries.clear", {});
    expect(await t.backend.store.today.digest.get(day())).toBeNull();
  });

  it("a bad key pauses it and says so, spending no attempts; Settings moving resume it; Try again counts as a person's", async () => {
    const t = await setup();
    await t.letter("One");
    const { AiError } = await import("@terno/ai");
    t.model.failWith = new AiError("no", "auth");
    await on(t);
    await vi.waitFor(async () => expect((await t.client.call("today.digest", {}))?.errorKind).toBe("auth"));
    expect(await t.client.call("today.digest", {})).toMatchObject({ state: "failed" });
    expect((await t.backend.store.today.digest.get(day()))).toMatchObject({ state: "pending", attempts: 0 });
    const n = t.model.reqs.length;
    await t.backend.today.drain();
    expect(t.model.reqs).toHaveLength(n);
    t.model.failWith = null;
    await t.client.call("settings.update", { today: { prepareAt: "07:00" } });
    await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(day()))?.state).toBe("ready"));
  });

  it("plan 162: a key without permission pauses it as a bad key does, stored apart so the page says which", async () => {
    const t = await setup();
    await t.letter("One");
    const { AiError } = await import("@terno/ai");
    const { L } = await import("@terno/i18n");
    t.model.failWith = new AiError(L("errors.ai.noPermission", { provider: "OpenAI" }), "auth");
    await on(t);
    await vi.waitFor(async () => expect((await t.client.call("today.digest", {}))?.errorKind).toBe("provider_no_permission"));
    expect(await t.client.call("today.digest", {})).toMatchObject({ state: "failed" });
    expect((await t.backend.store.today.digest.get(day()))).toMatchObject({ state: "pending", attempts: 0 });
  });

  it("what fails for good says so, and Try again goes on", async () => {
    const t = await setup();
    await t.letter("One");
    const { AiError } = await import("@terno/ai");
    t.model.failWith = new AiError("no", "refused");
    await on(t);
    await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(day()))?.state).toBe("failed"));
    t.model.failWith = null;
    await t.client.call("today.digestRetry", {});
    expect((await t.backend.store.today.digest.get(day()))?.state).toBe("ready");
  });

  it("what moved to Spam or changed before it's read goes no further; what's deleted leaves stored digests", async () => {
    const t = await setup();
    const spam = await t.letter("Spammy");
    const kept = await t.letter("Kept");
    await on(t).catch(() => null);
    const { digest } = t.backend.store.today;
    const tomorrow = todayKey(NOW + 86_400_000);
    await vi.waitFor(async () => expect((await digest.get(day()))?.state).toBe("ready"));
    const listed = (await digest.get(day()))!.items;
    expect(listed).toHaveLength(2);
    t.model.reqs.length = 0;
    await digest.begin(tomorrow, { at: 0, id: 0 }, listed.map((i) => ({ ...i, line: null })), digest.clearGeneration());
    await t.backend.store.threads.act({ threadIds: [spam], action: "spam", signal: null, now: NOW });
    await t.backend.today.drain();
    const sent = t.model.reqs.map((r) => promptText(r.messages[0]!.content)).join();
    expect(sent).toContain("Kept");
    expect(sent).not.toContain("Spammy");
    expect((await digest.get(tomorrow))!.items.map((i) => i.threadId)).toEqual([kept]);
    await t.client.call("accounts.remove", { id: t.account.id });
    await t.backend.today.purgeGone();
    expect((await digest.all()).flatMap((r) => [...r.items, ...r.pending])).toEqual([]);
  });

  it("moved to Spam as the request waits to leave: it doesn't go, and the rest are asked about without it", async () => {
    const t = await setup();
    const spam = await t.letter("Spammy");
    await t.letter("Kept");
    const limiter = (t.backend as unknown as { aiService: { limiter: { host: { beforeAhead(task: string): Promise<void> } } } }).aiService.limiter;
    const real = limiter.host.beforeAhead;
    let once = true;
    limiter.host.beforeAhead = async (task) => {
      if (task === "digest" && once) {
        once = false;
        await t.backend.store.threads.act({ threadIds: [spam], action: "spam", signal: null, now: NOW });
      }
      await real(task);
    };
    await on(t);
    await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(day()))?.state).toBe("ready"));
    limiter.host.beforeAhead = real;
    const sent = t.model.reqs.map((r) => promptText(r.messages[0]!.content)).join();
    expect(sent).toContain("Kept");
    expect(sent).not.toContain("Spammy");
  });

  it("a purge while a batch is out stays: its checkpoint doesn't write back what went", async () => {
    const t = await setup();
    await t.letter("Gone");
    await t.letter("Stays");
    let release!: () => void;
    const { digest } = t.backend.store.today;
    const g = digest.clearGeneration();
    const listed = (await t.backend.store.filters.actionFacts([1, 2])).map((f) => ({ threadId: f.id, messageId: f.id, lastDate: f.lastDate, messageCount: f.messageCount, from: f.subject, subject: f.subject, line: "old" as string | null }));
    await digest.begin(day(), { at: 0, id: 0 }, [listed[1]!], g);
    await digest.write({ ...(await digest.get(day()))!, items: [listed[0]!] }, g);
    t.model.gate = new Promise((r) => (release = r));
    await t.client.call("settings.update", { today: { digest: true } });
    await vi.waitFor(() => expect(t.model.reqs).toHaveLength(1));
    await digest.write({ ...(await digest.get(day()))!, items: [] }, g);
    release();
    await vi.waitFor(async () => expect((await digest.get(day()))?.state).toBe("ready"));
    expect((await digest.get(day()))!.items.some((i) => i.threadId === listed[0]!.threadId)).toBe(false);
  });

  it("stopping waits for what's underway, and leaves no timer", async () => {
    const t = await setup();
    await t.letter("One");
    let release!: () => void;
    t.model.gate = new Promise((r) => (release = r));
    await on(t);
    await vi.waitFor(() => expect(t.model.reqs).toHaveLength(1));
    const stopped = t.backend.today.stop();
    release();
    await stopped;
    expect(t.backend.today.nextAt).toBeNull();
  });

  it("Archive all: only what's listed, spares what changed or was starred, and one Undo brings them back", async () => {
    const t = await setup();
    const a = await t.letter("One");
    const b = await t.letter("Two");
    const c = await t.letter("Three", { providerThreadId: "ct" });
    const later = await t.letter("Later");
    await on(t);
    await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(day()))?.state).toBe("ready"));
    await t.backend.store.threads.act({ threadIds: [b], action: "star", signal: null, now: NOW });
    await t.put({ providerThreadId: "ct", subject: "Re: Three", from: { name: "Three", email: "news@three.test" } }, false);
    const inbox = async (id: number) => (await t.backend.store.filters.actionFacts([id]))[0]!.inInbox;
    const listed = (await t.backend.store.today.digest.get(day()))!.items;
    const asListed = [a, b, c].map((id) => {
      const i = listed.find((x) => x.threadId === id)!;
      return { threadId: id, lastDate: i.lastDate, messageCount: i.messageCount };
    });
    const r = await t.client.call("today.digestArchive", { items: [...asListed, { threadId: 999_999, lastDate: 1, messageCount: 1 }] });
    expect(r).toMatchObject({ archived: 1, spared: 1, changed: 2 });
    expect([await inbox(a), await inbox(b), await inbox(c), await inbox(later)]).toEqual([false, true, true, true]);
    await t.client.call("threads.undo", { undoId: r.undoId! });
    expect(await inbox(a)).toBe(true);
  });

  it("plan 445: a website icon only for a listed conversation in the Inbox with nothing in Spam (Codex's review, 3)", async () => {
    const t = await setup();
    const clean = await t.letter("Clean");
    const mixed = await t.letter("Mixed", { providerThreadId: "mixed" });
    const gone = await t.letter("Gone");
    await on(t);
    await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(day()))?.state).toBe("ready"));
    // the newsletter itself moved to Spam while a later message keeps the conversation in the Inbox
    await t.put({ providerThreadId: "mixed", subject: "Re: Mixed", from: { name: "Mixed", email: "news@mixed.test" } }, false);
    t.raw.run("UPDATE messages SET is_spam = 1 WHERE id = (SELECT MIN(id) FROM messages WHERE thread_id = ?)", mixed);
    await t.backend.store.threads.act({ threadIds: [gone], action: "archive", signal: null, now: NOW });
    const row = (await t.client.call("today.digest", {}))!;
    expect(row.liveIds).toContain(mixed);
    expect(row.iconIds).toEqual([clean]);
  });

  it("plan 161: the page is newest first by date; an opened one is kept and said so, and Archive leaves one read since", async () => {
    const t = await setup();
    const old = await t.letter("Old", { date: NOW - 3 * 3_600_000 });
    const fresh = await t.letter("Fresh", { date: NOW - 3_600_000 });
    const mid = await t.letter("Mid", { date: NOW - 2 * 3_600_000 });
    await on(t);
    await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(day()))?.state).toBe("ready"));
    const row = (await t.client.call("today.digest", {}))!;
    expect(row.items.map((i) => i.threadId)).toEqual([fresh, mid, old]);
    expect(row.readIds).toEqual([]);
    // opened from the page: read, still in the Inbox
    await t.backend.store.threads.act({ threadIds: [mid], action: "markRead", signal: null, now: NOW });
    const after = (await t.client.call("today.digest", {}))!;
    expect([after.liveIds.sort(), after.readIds]).toEqual([[fresh, old].sort(), [mid]]);
    // a page drawn before the read still asks for it: it stays, counted as left alone
    const asListed = row.items.map((i) => ({ threadId: i.threadId, lastDate: i.lastDate, messageCount: i.messageCount }));
    const r = await t.client.call("today.digestArchive", { items: asListed });
    expect(r).toMatchObject({ archived: 2, spared: 1, changed: 0 });
    // Codex review: exactly which went, so the page hides only those
    expect(r.archivedIds.sort()).toEqual([fresh, old].sort());
    expect((await t.backend.store.filters.actionFacts([mid]))[0]!.inInbox).toBe(true);
  });

  it("plan 235: a read one the page showed read and the person ticked goes; without that, read mail still stays", async () => {
    const t = await setup();
    const seen = await t.letter("Seen");
    const readSince = await t.letter("Read since");
    await on(t);
    await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(day()))?.state).toBe("ready"));
    const row = (await t.client.call("today.digest", {}))!;
    await t.backend.store.threads.act({ threadIds: [seen, readSince], action: "markRead", signal: null, now: NOW });
    const asListed = (id: number) => {
      const i = row.items.find((x) => x.threadId === id)!;
      return { threadId: id, lastDate: i.lastDate, messageCount: i.messageCount };
    };
    const r = await t.client.call("today.digestArchive", { items: [{ ...asListed(seen), read: true }, asListed(readSince)] });
    expect(r).toMatchObject({ archived: 1, spared: 1, changed: 0, archivedIds: [seen] });
    expect((await t.backend.store.filters.actionFacts([seen, readSince])).map((f) => [f.id, f.inInbox])).toEqual(expect.arrayContaining([[seen, false], [readSince, true]]));
  });

  it("the digest off shows what's automated, unticked and unsorted, and sends nothing", async () => {
    const t = await setup();
    await t.letter("Acme Store");
    await t.client.call("today.list", { held: [] });
    await vi.waitFor(async () => expect((await t.client.call("today.digest", {}))?.automated).toBe(true));
    const row = (await t.client.call("today.digest", {}))!;
    expect(row.items[0]).toMatchObject({ line: null, from: "Acme Store" });
    expect(t.model.reqs).toEqual([]);
  });

  it("plan 312: with the digest off, the last automated one out of the Inbox ends the row at once, not at the next scan", async () => {
    const t = await setup();
    const id = await t.letter("Paddle");
    await t.client.call("today.list", { held: [] });
    await vi.waitFor(async () => expect((await t.client.call("today.digest", {}))?.automated).toBe(true));
    // read and kept is still to review; archived, nothing is, though the scanned list is still fresh
    await t.backend.store.threads.act({ threadIds: [id], action: "markRead", signal: null, now: NOW });
    expect((await t.client.call("today.digest", {}))?.readIds).toEqual([id]);
    await t.backend.store.threads.act({ threadIds: [id], action: "archive", signal: null, now: NOW });
    expect(await t.client.call("today.digest", {})).toBeNull();
  });

  it("after the fourth panel round: a sender named like a security desk is left out of what's automated and of the digest, before any model", async () => {
    const t = await setup();
    await t.letter("Stratechery");
    await t.letter("Tri-River FCU", { from: { name: "Tri-River FCU", email: "security@tririver-fcu-alerts.com" }, subject: "Online banking access temporarily suspended" });
    await t.client.call("today.list", { held: [] });
    await vi.waitFor(async () => expect((await t.client.call("today.digest", {}))?.automated).toBe(true));
    expect((await t.client.call("today.digest", {}))!.items.map((i) => i.from)).toEqual(["Stratechery"]);
    await on(t);
    await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(day()))?.state).toBe("ready"));
    expect(t.model.reqs.map((r) => promptText(r.messages[0]!.content)).join()).not.toContain("Tri-River");
    expect((await t.client.call("today.digest", {}))!.items.map((i) => i.from)).toEqual(["Stratechery"]);
  });

  describe("plan 166: Not a newsletter", () => {
    const sent = (t: Awaited<ReturnType<typeof setup>>) => t.model.reqs.map((r) => promptText(r.messages[0]!.content)).join();

    it("leaves the digest at once, and Undo (only its own entry) brings it back where it was", async () => {
      const t = await setup();
      const strat = await t.letter("Stratechery");
      const brew = await t.letter("Morning Brew");
      await on(t);
      await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(day()))?.state).toBe("ready"));
      const before = (await t.client.call("today.digest", {}))!;
      expect(before.items.map((i) => [i.threadId, i.fromEmail])).toEqual([[strat, "news@stratechery.test"], [brew, "news@morningbrew.test"]]);
      const events: unknown[] = [];
      const off = t.client.on("todayDigest", (e) => void events.push(e));
      // any case, any +tag: one sender
      const r = await t.client.call("today.notNewsletter", { senders: [{ email: "News+weekly@Stratechery.test", name: "Stratechery" }] });
      expect(r.added).toMatchObject([{ email: "News+weekly@Stratechery.test", name: "Stratechery" }]);
      expect(r.evicted).toEqual([]);
      const after = (await t.client.call("today.digest", {}))!;
      expect(after.items.map((i) => i.threadId)).toEqual([brew]);
      expect(after.liveIds).toEqual([brew]);
      await vi.waitFor(() => expect(events.length).toBeGreaterThan(0));
      off();
      // said twice, it's one entry, and the second adds nothing for its Undo to take
      expect((await t.client.call("today.notNewsletter", { senders: [{ email: "news@stratechery.test", name: "S" }] })).added).toEqual([]);
      expect((await t.client.call("today.notNewsletters", {})).senders.map((e) => e.email)).toEqual(["News+weekly@Stratechery.test"]);
      // the snack's Undo, by the entry's id
      await t.client.call("today.notNewslettersUndo", { remove: [{ email: r.added[0]!.email, id: r.added[0]!.id }], restore: [] });
      expect((await t.client.call("today.notNewsletters", {})).senders).toEqual([]);
      expect((await t.client.call("today.digest", {}))!.items.map((i) => i.threadId)).toEqual([strat, brew]);
      // no model was asked about any of it
      expect(t.model.reqs).toHaveLength(1);
    });

    it("keeps the sender out of the next scan before any model call, and gives its place among the 40 to another", async () => {
      const t = await setup();
      await t.client.call("today.notNewsletter", { senders: [{ email: "news@stratechery.test", name: "Stratechery" }] });
      await t.letter("Stratechery");
      await t.letter("Kept");
      await on(t);
      await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(day()))?.state).toBe("ready"));
      expect(sent(t)).toContain("Kept");
      expect(sent(t)).not.toContain("Stratechery");
      expect((await t.backend.store.today.digest.get(day()))!.items.map((i) => i.from)).toEqual(["Kept"]);
    });

    it("plan 240: a sender always shown is out of the digest's scan too (their conversations are in Needs you), before any model call", async () => {
      const t = await setup();
      await t.client.call("today.showSender", { email: "News+daily@Stratechery.test", name: "Stratechery" });
      await t.letter("Stratechery");
      await t.letter("Kept");
      await on(t);
      await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(day()))?.state).toBe("ready"));
      expect(sent(t)).toContain("Kept");
      expect(sent(t)).not.toContain("Stratechery");
    });

    it("said while a request waits to leave: that sender doesn't go, and the rest are asked about without it", async () => {
      const t = await setup();
      await t.letter("Spammy");
      await t.letter("Kept");
      const limiter = (t.backend as unknown as { aiService: { limiter: { host: { beforeAhead(task: string): Promise<void> } } } }).aiService.limiter;
      const real = limiter.host.beforeAhead;
      let once = true;
      limiter.host.beforeAhead = async (task) => {
        if (task === "digest" && once) {
          once = false;
          await t.backend.today.notNewsletter({ senders: [{ email: "news@spammy.test", name: "Spammy" }] });
        }
        await real(task);
      };
      await on(t);
      await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(day()))?.state).toBe("ready"));
      limiter.host.beforeAhead = real;
      expect(sent(t)).toContain("Kept");
      expect(sent(t)).not.toContain("Spammy");
    });

    it("Codex's second pass: a digest checkpointed before the phishing guard, resumed, never sends a suspicious sender's message nor keeps it", async () => {
      const t = await setup();
      const kept = await t.letter("Kept");
      const fake = await t.letter("Tri-River FCU", { from: { name: "Tri-River FCU", email: "security@tririver-fcu-alerts.com" } });
      const { digest } = t.backend.store.today;
      const g = digest.clearGeneration();
      const senders = new Map([[kept, "news@kept.test"], [fake, "security@tririver-fcu-alerts.com"]]);
      const items = (await t.backend.store.filters.actionFacts([kept, fake])).map((f) => ({ threadId: f.id, messageId: f.id, lastDate: f.lastDate, messageCount: f.messageCount, from: f.subject, fromEmail: senders.get(f.id)!, subject: f.subject, line: null }));
      await digest.begin(day(), { at: 0, id: 0 }, items, g);
      await on(t);
      await vi.waitFor(async () => expect((await digest.get(day()))?.state).toBe("ready"));
      expect(sent(t)).toContain("BODY-CANARY of Kept");
      expect(sent(t)).not.toContain("Tri-River");
      expect((await digest.get(day()))!.items.map((i) => i.threadId)).toEqual([kept]);
    });

    it("a digest stored before items carried a sender: its own message's, not the thread's last, and pending ones too", async () => {
      const t = await setup();
      const one = await t.letter("Old Letter");
      const two = await t.letter("Still Pending");
      const { digest } = t.backend.store.today;
      const g = digest.clearGeneration();
      const facts = (await t.backend.store.filters.actionFacts([one, two])).map((f) => ({ threadId: f.id, messageId: f.id, lastDate: f.lastDate, messageCount: f.messageCount, from: f.subject, subject: f.subject, line: "old" as string | null }));
      // as stored before plan 166: no fromEmail
      await digest.begin(day(), { at: 0, id: 0 }, [facts[1]!], g);
      await digest.write({ ...(await digest.get(day()))!, items: [facts[0]!] }, g);
      // the thread's last sender isn't the newsletter's any more (a reply in it): the item's own message decides
      t.raw.run("UPDATE threads SET last_from_email = 'ana@people.test' WHERE id = ?", one);
      await t.client.call("today.notNewsletter", { senders: [{ email: "news@oldletter.test", name: "Old Letter" }] });
      await t.client.call("today.notNewsletter", { senders: [{ email: "news@stillpending.test", name: "Still Pending" }] });
      // the pending one is dropped before it's sent: no model call at all
      await t.client.call("settings.update", { today: { digest: true } });
      await vi.waitFor(async () => expect((await digest.get(day()))?.state).toBe("ready"));
      expect(t.model.reqs).toEqual([]);
      expect((await t.client.call("today.digest", {}))!.items).toEqual([]);
      // let back in, the stored one shows again, with its sender filled from its message
      await t.client.call("today.newsletterAgain", { email: "news@oldletter.test" });
      expect((await t.client.call("today.digest", {}))!.items.map((i) => [i.threadId, i.fromEmail])).toEqual([[one, "news@oldletter.test"]]);
    });

    it("Archive leaves a sender said not to be one meanwhile, and doesn't count it", async () => {
      const t = await setup();
      const a = await t.letter("One");
      const b = await t.letter("Two");
      await on(t);
      await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(day()))?.state).toBe("ready"));
      const listed = (await t.client.call("today.digest", {}))!.items;
      await t.client.call("today.notNewsletter", { senders: [{ email: "news@two.test", name: "Two" }] });
      const r = await t.client.call("today.digestArchive", { items: listed.map((i) => ({ threadId: i.threadId, lastDate: i.lastDate, messageCount: i.messageCount, fromEmail: i.fromEmail })) });
      expect(r).toMatchObject({ archived: 1, changed: 0, spared: 0, archivedIds: [a] });
      expect((await t.backend.store.filters.actionFacts([b]))[0]!.inInbox).toBe(true);
    });

    it("at the cap the oldest goes and is said; Undo, in one unit, puts it back even if the slot was filled meanwhile (Codex review)", async () => {
      const t = await setup();
      const full = Array.from({ length: 500 }, (_, i) => ({ id: `e${i}`, email: `s${i}@x.test`, name: `S${i}`, at: 1000 + i }));
      await t.backend.store.settings.set("today:notNewsletters", full);
      const r = await t.client.call("today.notNewsletter", { senders: [{ email: "new@x.test", name: "New" }] });
      expect(r.evicted).toEqual([full[0]]);
      let list = (await t.client.call("today.notNewsletters", {})).senders;
      expect(list).toHaveLength(500);
      expect(list[0]!.email).toBe("new@x.test");
      // another window says another sender meanwhile: it takes the slot New will free
      const other = await t.client.call("today.notNewsletter", { senders: [{ email: "other@x.test", name: "Other" }] });
      expect(other.evicted).toEqual([full[1]]);
      // the snack's Undo: off what it added, back what it dropped, as it was, in one unit: S0 isn't dropped again
      expect(await t.client.call("today.notNewslettersUndo", { remove: [{ email: "new@x.test", id: r.added[0]!.id }], restore: r.evicted })).toEqual({ restored: 1 });
      list = (await t.client.call("today.notNewsletters", {})).senders;
      expect(list.some((e) => e.email === "new@x.test")).toBe(false);
      expect(list.find((e) => e.email === "s0@x.test")).toEqual(full[0]);
      expect(list).toHaveLength(500);
      // the next one said trims back to the cap, the oldest first
      const next = await t.client.call("today.notNewsletter", { senders: [{ email: "next@x.test", name: "Next" }] });
      expect(next.evicted).toEqual([full[0]]);
    });

    it("plan 235: several senders in one unit, one listed already adds nothing, and the Undo takes off exactly those it added", async () => {
      const t = await setup();
      const before = await t.client.call("today.notNewsletter", { senders: [{ email: "b@x.test", name: "B" }] });
      const r = await t.client.call("today.notNewsletter", { senders: [{ email: "a@x.test", name: "A" }, { email: "B@x.test", name: "B again" }, { email: "c@x.test", name: "C" }, { email: "a+tag@x.test", name: "A twice" }] });
      expect(r.added.map((e) => e.email)).toEqual(["a@x.test", "c@x.test"]);
      expect(r.added[1]!.at).toBeGreaterThan(r.added[0]!.at);
      expect((await t.client.call("today.notNewsletters", {})).senders.map((e) => e.email)).toEqual(["c@x.test", "a@x.test", "b@x.test"]);
      await t.client.call("today.notNewslettersUndo", { remove: r.added.map((e) => ({ email: e.email, id: e.id })), restore: r.evicted });
      expect((await t.client.call("today.notNewsletters", {})).senders.map((e) => e.id)).toEqual([before.added[0]!.id]);
    });

    it("an old Undo can't take off a sender removed and said again since, even within one millisecond (Codex review)", async () => {
      const t = await setup();
      const first = await t.client.call("today.notNewsletter", { senders: [{ email: "a@x.test", name: "A" }] });
      // Settings' Remove, then said again from the digest, the clock unmoved
      await t.client.call("today.newsletterAgain", { email: "a@x.test", id: first.added[0]!.id });
      const again = await t.client.call("today.notNewsletter", { senders: [{ email: "a@x.test", name: "A" }] });
      expect(again.added[0]!.id).not.toBe(first.added[0]!.id);
      await t.client.call("today.notNewslettersUndo", { remove: [{ email: "a@x.test", id: first.added[0]!.id }], restore: [] });
      expect((await t.client.call("today.notNewsletters", {})).senders.map((e) => e.id)).toEqual([again.added[0]!.id]);
      // and a Remove's Undo doesn't list a sender twice
      expect(await t.client.call("today.notNewslettersUndo", { restore: [first.added[0]!] })).toEqual({ restored: 0 });
    });

    it("Codex review, round 2: one millisecond keeps the order, a clock set back can't drop the one just said, Undos can't grow it without bound, and an entry stored without an id still has one", async () => {
      const t = await setup();
      const a = await t.client.call("today.notNewsletter", { senders: [{ email: "a@x.test", name: "A" }] });
      const b = await t.client.call("today.notNewsletter", { senders: [{ email: "b@x.test", name: "B" }] });
      expect(b.added[0]!.at).toBeGreaterThan(a.added[0]!.at);
      // a full list whose times are all after now (the clock set back): the new one is the newest, never the one dropped
      const ahead = Array.from({ length: 500 }, (_, i) => ({ id: `f${i}`, email: `f${i}@x.test`, name: `F${i}`, at: NOW + 1_000_000 + i }));
      await t.backend.store.settings.set("today:notNewsletters", ahead);
      const late = await t.client.call("today.notNewsletter", { senders: [{ email: "late@x.test", name: "Late" }] });
      expect(late.evicted.map((e) => e.id)).toEqual(["f0"]);
      expect((await t.client.call("today.notNewsletters", {})).senders[0]!.email).toBe("late@x.test");
      // window A says X (S dropped); window B lets X back in and says Y; A's Undo puts S back: 501, at most NOT_NEWSLETTERS_OVER over
      for (let i = 0; i < 15; i++) {
        const x = await t.client.call("today.notNewsletter", { senders: [{ email: `x${i}@x.test`, name: "X" }] });
        await t.client.call("today.newsletterAgain", { email: `x${i}@x.test` });
        await t.client.call("today.notNewsletter", { senders: [{ email: `y${i}@x.test`, name: "Y" }] });
        await t.client.call("today.notNewslettersUndo", { remove: [{ email: x.added[0]!.email, id: x.added[0]!.id }], restore: x.evicted });
      }
      expect((await t.client.call("today.notNewsletters", {})).senders.length).toBeLessThanOrEqual(510);
      // the next addition trims it back, and its Undo still passes the RPC's check
      const next = await t.client.call("today.notNewsletter", { senders: [{ email: "next@x.test", name: "Next" }] });
      expect((await t.client.call("today.notNewsletters", {})).senders).toHaveLength(500);
      await expect(t.client.call("today.notNewslettersUndo", { remove: [{ email: "next@x.test", id: next.added[0]!.id }], restore: next.evicted })).resolves.toBeDefined();
      // stored before ids: named by the address, removable, and its Undo accepted
      await t.backend.store.settings.set("today:notNewsletters", [{ email: "Old@x.test", name: "Old", at: 5 }]);
      const [old] = (await t.client.call("today.notNewsletters", {})).senders;
      expect(old!.id).toBe("key:old@x.test");
      const gone = await t.client.call("today.newsletterAgain", { email: "old@x.test", id: old!.id });
      expect(await t.client.call("today.notNewslettersUndo", { restore: [gone.removed!] })).toEqual({ restored: 1 });
    });

    it("two said at once are both kept; a name past 200 characters is kept to 200", async () => {
      const t = await setup();
      await Promise.all([t.client.call("today.notNewsletter", { senders: [{ email: "a@x.test", name: "A" }] }), t.client.call("today.notNewsletter", { senders: [{ email: "b@x.test", name: "B" }] })]);
      expect((await t.client.call("today.notNewsletters", {})).senders.map((e) => e.email).sort()).toEqual(["a@x.test", "b@x.test"]);
      const long = await t.client.call("today.notNewsletter", { senders: [{ email: "c@x.test", name: "N".repeat(400) }] });
      expect(long.added[0]!.name).toHaveLength(200);
    });

    it("with the digest off, Automated mail leaves it too, and a scan begun before isn't kept", async () => {
      const t = await setup();
      await t.letter("Acme Store");
      await t.letter("Other Shop");
      await t.client.call("today.list", { held: [] });
      await vi.waitFor(async () => expect((await t.client.call("today.digest", {}))?.items).toHaveLength(2));
      await t.client.call("today.notNewsletter", { senders: [{ email: "news@acmestore.test", name: "Acme Store" }] });
      expect((await t.client.call("today.digest", {}))!.items.map((i) => i.from)).toEqual(["Other Shop"]);
      // a scan underway when the list changes isn't kept: it was read with the list as it was
      const service = t.backend.today as unknown as { candidates(since: null, keep: (accountId: number) => boolean): Promise<unknown>; automated: { at: number; candidates: { items: { from: string }[] } } | null };
      const idle = () => vi.waitFor(() => expect((t.backend.today as unknown as { refreshing: unknown }).refreshing).toBeNull());
      await idle();
      const real = service.candidates.bind(service);
      let release!: () => void;
      let started!: () => void;
      const scanning = new Promise<void>((r) => (started = r));
      service.candidates = async (since, keep) => {
        // only the first scan waits
        service.candidates = real;
        const found = await real(since, keep);
        started();
        await new Promise<void>((r) => (release = r));
        return found;
      };
      await t.client.call("today.newsletterAgain", { email: "news@acmestore.test" });
      await t.client.call("today.digest", {});
      await scanning;
      await t.client.call("today.notNewsletter", { senders: [{ email: "news@othershop.test", name: "Other Shop" }] });
      const held = service.automated;
      release();
      await idle();
      expect(service.automated).toBe(held);
      // the next read scans again, with the list as it is now
      await vi.waitFor(async () => expect((await t.client.call("today.digest", {}))?.items.map((i) => i.from)).toEqual(["Acme Store"]));
      expect(t.model.reqs).toEqual([]);
    });
  });

  it("plan 147: a local build with Dev mode's switch off gives no notice, whatever is saved, and doesn't use up the day's", async () => {
    const t = await setup({ devAi: { anthropic: "env-anthropic" } });
    await t.put();
    const remind = vi.spyOn(t.backend.attention, "remind");
    await t.client.call("settings.update", { today: { notify: true, prepareAt: "08:30" } });
    await t.backend.today.tick();
    expect(remind).not.toHaveBeenCalled();
    // it hears of the switch by itself
    await t.client.call("settings.update", { devAi: true });
    await vi.waitFor(() => expect(remind).toHaveBeenCalledTimes(1));
  });

  it("plan 505: AI hidden while the notice's number is counted: nothing is said, nor the day's used up", async () => {
    const t = await setup();
    await t.put();
    await t.client.call("settings.update", { today: { notify: true, prepareAt: "23:59" } });
    const remind = vi.spyOn(t.backend.attention, "remind");
    const today = t.backend.today as unknown as { counts(...a: unknown[]): Promise<unknown>; notify(day: string, at: string): Promise<void> };
    const counts = today.counts.bind(t.backend.today);
    const spy = vi.spyOn(today, "counts").mockImplementationOnce(async (...a) => {
      const n = await counts(...a);
      await writeSyncedSettings(t.backend.store, { hideAi: true });
      return n;
    });
    await today.notify(todayKey(t.clock.now), "08:30");
    expect(spy).toHaveBeenCalled();
    expect(remind).not.toHaveBeenCalled();
    await writeSyncedSettings(t.backend.store, { hideAi: false });
    await today.notify(todayKey(t.clock.now), "08:30");
    expect(remind).toHaveBeenCalledTimes(1);
  });

  it("plan 150: the switch off, no timer waits, no digest is prepared and the list is empty; on, all of it, with no restart", async () => {
    const t = await setup({ devAi: { anthropic: "env-anthropic" } });
    await t.put();
    await t.letter("Stratechery");
    await t.client.call("settings.update", { today: { digest: true, prepareAt: "08:30" } });
    await t.backend.today.tick();
    expect(t.backend.today.nextAt).toBeNull();
    expect(await t.backend.store.today.digest.get(todayKey(t.clock.now))).toBeNull();
    expect(t.model.reqs).toEqual([]);
    expect((await t.client.call("today.list", { held: [] })).sections).toEqual([]);
    await t.client.call("settings.update", { devAi: true });
    await vi.waitFor(() => expect(t.backend.today.nextAt).not.toBeNull());
    await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(todayKey(t.clock.now)))?.state).toBe("ready"));
    expect(t.model.reqs.length).toBeGreaterThan(0);
    expect((await t.client.call("today.list", { held: [] })).sections.length).toBeGreaterThan(0);
  });

  it("the notice: off by default, once a day, never who or what, and never hours late", async () => {
    const t = await setup();
    await t.put();
    const remind = vi.spyOn(t.backend.attention, "remind");
    await t.backend.today.tick();
    expect(remind).not.toHaveBeenCalled();
    await t.client.call("settings.update", { today: { notify: true, prepareAt: "08:30" } });
    await vi.waitFor(() => expect(remind).toHaveBeenCalledTimes(1));
    const notice = remind.mock.calls[0]![0];
    expect(notice).toMatchObject({ kind: "brief", senders: [], subject: "", snippet: "" });
    await t.backend.today.tick();
    expect(remind).toHaveBeenCalledTimes(1);
    remind.mockClear();
    t.clock.now += 86_400_000 + 4 * 3_600_000;
    await t.backend.today.tick();
    expect(remind).not.toHaveBeenCalled();
    t.clock.now -= 4 * 3_600_000;
    const none = await setup();
    const quiet = vi.spyOn(none.backend.attention, "remind");
    await none.client.call("settings.update", { today: { notify: true, prepareAt: "08:30" } });
    await none.backend.today.tick();
    expect(quiet).not.toHaveBeenCalled();
  });
});

describe("plan 211: an account's switches in What matters", () => {
  /** in one account: a conversation waiting on you and your reminder (local), a bill and a promise (the AI's), and a closed bill's history line */
  async function feed() {
    const t = await setup();
    // plan 324: Earlier starts closed; these read the history, so open it
    await t.client.call("settings.update", { today: { finished: true } });
    const { backend, client, account, put, clock } = t;
    await client.call("settings.update", { followups: { enabled: true } });
    const waiting = await put();
    const reminded = await put({ from: { name: "Bo", email: "bo@people.test" } }, false);
    await client.call("reminders.set", { threadIds: [reminded], dueAt: clock.now + 3_600_000, kind: "always" });
    const sent = msg({ accountId: account.id, from: { name: "Me", email: account.email }, to: [{ name: "Tom", email: "tom@acme.test" }], isSent: true, inInbox: true, date: clock.now - 86_400_000, providerMsgId: "s-promise", subject: "The contract" });
    const s = await backend.store.sync.ingest([sent], { applyFilters: false, now: clock.now, classifier: null, liveSent: { wanted: true } });
    await backend.store.followups.finish({ messageId: s.inserted[0]!, threadId: await threadOf(backend.store, "s-promise"), fromScan: false, now: clock.now, kept: [], model: "m", provider: "p", promptVersion: 1, clearGeneration: backend.store.followups.clearGeneration(), rows: [{ kind: "promise", item: 0, text: "send the contract", quote: "I'll send it", personName: "Tom", personEmail: "tom@acme.test", dueAt: clock.now - 1000, dated: false }] });
    const bill = (id: string) => msg({ accountId: account.id, from: { name: "Power Co", email: "billing@power.test" }, to: [{ name: "Me", email: account.email }], date: clock.now - 60_000, providerMsgId: id, subject: `Bill ${id}` });
    const item = { kind: "pay" as const, item: 0, text: "Pay the electricity bill", quote: "due today", dueDay: todayKey(clock.now), dueAt: clock.now + 2 * 3_600_000, timed: false, dated: true, actAt: clock.now - 1000 };
    for (const id of ["b-open", "b-done"]) {
      const r = await backend.store.sync.ingest([bill(id)], { applyFilters: false, now: clock.now, classifier: null, datedMail: { since: null } });
      await backend.store.dated.finish({ messageId: r.inserted[0]!, threadId: await threadOf(backend.store, id), fromScan: false, rows: [item], settled: [], now: clock.now, model: "m", provider: "p", promptVersion: 1, clearGeneration: backend.store.dated.clearGeneration() });
    }
    const done = (await backend.store.dated.ofThread(await threadOf(backend.store, "b-done")))[0]!;
    await backend.store.dated.update(done.id, done.revision, { state: "done", closedReason: "user", closedAt: clock.now });
    await client.call("settings.update", { dated: { enabled: true } });
    const shown = async () => {
      const list = await client.call("today.list", { held: [], history: { through: null } });
      return { kinds: list.sections.flatMap((x) => x.items.map((i) => i.why.kind)).sort(), history: list.history!.items.length, count: (await client.call("counts.get", {})).today };
    };
    return { ...t, waiting, shown };
  }

  it("Show in What matters off: nothing of the account, AI-made or local, nor its history; its other AI runs on", async () => {
    const { client, account, shown } = await feed();
    expect(await shown()).toEqual({ kinds: ["dated", "promise", "reminder", "waiting"], history: 1, count: 4 });
    let told = 0;
    client.on("todayChanged", () => told++);
    await client.call("accounts.update", { id: account.id, feed: false });
    await vi.waitFor(() => expect(told).toBeGreaterThan(0));
    expect(await shown()).toEqual({ kinds: [], history: 0, count: 0 });
    await client.call("accounts.update", { id: account.id, feed: true });
    expect(await shown()).toEqual({ kinds: ["dated", "promise", "reminder", "waiting"], history: 1, count: 4 });
  });

  it("plan 324 (Codex code review, 11): Earlier closed, a finished item is neither in the answer nor in a page from a cursor that reaches it; opened, it is", async () => {
    const { client, clock } = await feed();
    const before = { at: clock.now + 86_400_000, src: 0 as const, id: 1 };
    expect((await client.call("today.history", { after: before, held: [] })).items).toHaveLength(1);
    await client.call("settings.update", { today: { finished: false } });
    expect((await client.call("today.list", { held: [], history: { through: null } })).history).toBeUndefined();
    expect((await client.call("today.history", { after: before, held: [] })).items).toEqual([]);
    await client.call("settings.update", { today: { finished: true } });
    expect((await client.call("today.history", { after: before, held: [] })).items).toHaveLength(1);
  });

  it("Use AI off: what the AI made goes (a summary line too), what's local stays", async () => {
    const { client, account, shown } = await feed();
    await client.call("accounts.update", { id: account.id, ai: false });
    expect(await shown()).toEqual({ kinds: ["reminder", "waiting"], history: 0, count: 2 });
    await client.call("accounts.update", { id: account.id, ai: true });
    expect((await shown()).kinds).toEqual(["dated", "promise", "reminder", "waiting"]);
  });
});

describe("plan 410: Archive is Done in What matters", () => {
  /** a bill shown today and your promise in one conversation; a renewal still under Coming up in another */
  async function feed() {
    const t = await setup();
    const { backend, client, account, clock } = t;
    await client.call("settings.update", { today: { finished: true }, followups: { enabled: true } });
    const me = { name: "Me", email: account.email };
    const mail = (id: string, over: Partial<IncomingMessage> = {}) => msg({ accountId: account.id, from: { name: "Power Co", email: "billing@power.test" }, to: [me], inInbox: true, date: clock.now - 60_000, providerMsgId: id, rfcMessageId: `${id}@x`, subject: `Mail ${id}`, ...over });
    // a bill shows its week before (`DATED_LEAD_DAYS`): one due today is shown and counted, one in 10 under Coming up
    const item = (text: string, days: number) => ({ kind: "pay" as const, item: 0, text, quote: "due", dueDay: todayKey(clock.now + days * 86_400_000), dueAt: clock.now + days * 86_400_000, timed: false, dated: true, actAt: clock.now + (days - 7) * 86_400_000 });
    const write = async (id: string, row: ReturnType<typeof item>) => {
      const r = await backend.store.sync.ingest([mail(id)], { applyFilters: false, now: clock.now, classifier: null, datedMail: { since: null } });
      const thread = await threadOf(backend.store, id);
      await backend.store.dated.finish({ messageId: r.inserted[0]!, threadId: thread, fromScan: false, rows: [row], settled: [], now: clock.now, model: "m", provider: "p", promptVersion: 1, clearGeneration: backend.store.dated.clearGeneration() });
      return thread;
    };
    const bill = await write("b-bill", item("Pay the electricity bill", 0));
    const renewal = await write("b-renew", item("Renew the domain", 10));
    // your promise in the bill's conversation (plan 277: Archive never ends it)
    const sent = mail("s-promise", { from: me, to: [{ name: "Tom", email: "tom@acme.test" }], isSent: true, subject: "Re: Mail b-bill", inReplyTo: "b-bill@x", references: ["b-bill@x"] });
    const s = await backend.store.sync.ingest([sent], { applyFilters: false, now: clock.now, classifier: null, liveSent: { wanted: true } });
    const promised = await threadOf(backend.store, "s-promise");
    expect(promised).toBe(bill);
    await backend.store.followups.finish({ messageId: s.inserted[0]!, threadId: promised, fromScan: false, now: clock.now, kept: [], model: "m", provider: "p", promptVersion: 1, clearGeneration: backend.store.followups.clearGeneration(), rows: [{ kind: "promise", item: 0, text: "send the contract", quote: "I'll send it", personName: "Tom", personEmail: "tom@acme.test", dueAt: clock.now - 1000, dated: false }] });
    await backend.followups.look();
    await client.call("settings.update", { dated: { enabled: true } });
    const shown = async () => {
      const list = await client.call("today.list", { held: [], history: { through: null } });
      return { open: list.sections.flatMap((x) => x.items.map((i) => i.why.text)).sort(), done: list.history!.items.map((i) => i.text), count: (await client.call("counts.get", {})).today };
    };
    return { ...t, bill, renewal, promised, shown };
  }

  it("the conversation's item shown now is Done, in Earlier; its promise and what's coming up stay; Undo brings it back", async () => {
    const { client, bill, renewal, promised, shown } = await feed();
    const before = await shown();
    expect(before.open).toEqual(["Pay the electricity bill", "Renew the domain", "send the contract"]);
    expect(before.done).toEqual([]);
    const { undoId } = await client.call("threads.act", { threadIds: [...new Set([bill, renewal, promised])], action: "archive" });
    const after = await shown();
    expect(after.open).toEqual(["Renew the domain", "send the contract"]);
    expect(after.done).toEqual(["Pay the electricity bill"]);
    expect(after.count).toBe(before.count! - 1);
    await client.call("threads.undo", { undoId: undoId! });
    expect(await shown()).toEqual(before);
  });

  it("an item whose time comes after its mail was archived is Done by archiving it again", async () => {
    const { client, clock, renewal, shown } = await feed();
    await client.call("threads.act", { threadIds: [renewal], action: "archive" });
    expect((await shown()).open).toContain("Renew the domain");
    clock.now += 4 * 86_400_000;
    const { undoId } = await client.call("threads.act", { threadIds: [renewal], action: "archive" });
    expect(undoId).not.toBeNull();
    expect((await shown()).done).toContain("Renew the domain");
  });

  it("one thing read from two emails stays while either is in the Inbox; archiving the other too ends it, both readings", async () => {
    const { backend, client, bill, renewal, shown } = await feed();
    // the renewal's mail read as the bill again (the same thing, one row)
    const [twin] = await backend.store.dated.ofThread(renewal);
    const [row] = await backend.store.dated.ofThread(bill);
    await backend.store.today.link({ same: [{ item: { source: "dated", id: twin!.id }, sameAs: `dated:${row!.id}` }], details: [] });
    await client.call("threads.act", { threadIds: [bill], action: "archive" });
    expect((await shown()).open).toContain("Pay the electricity bill");
    await client.call("threads.act", { threadIds: [renewal], action: "archive" });
    expect((await shown()).open).toEqual(["send the contract"]);
    // (Earlier says the one thing once)
    expect(await Promise.all([row!.id, twin!.id].map(async (id) => (await backend.store.dated.get(id))!.state))).toEqual(["done", "done"]);
  });

  it("Codex code review #3: an Undo that fails putting an item back keeps it for the retry, which reopens it", async () => {
    const { backend, client, bill, shown } = await feed();
    const before = await shown();
    const { undoId } = await client.call("threads.act", { threadIds: [bill], action: "archive" });
    const restore = vi.spyOn(backend.store.today, "restore").mockRejectedValueOnce(new Error("disk full"));
    await expect(client.call("threads.undo", { undoId: undoId! })).rejects.toThrow();
    restore.mockRestore();
    await client.call("threads.undo", { undoId: undoId! });
    expect(await shown()).toEqual(before);
  });

  it("Codex code review #9: What matters failing to read never stops an archive: the mail moves, with its Undo", async () => {
    const { backend, client, bill } = await feed();
    vi.spyOn(backend.today, "itemThreads").mockRejectedValueOnce(new Error("busy"));
    const { undoId } = await client.call("threads.act", { threadIds: [bill], action: "archive" });
    expect(undoId).not.toBeNull();
    expect((await backend.store.threads.summaries([bill]))[0]!.inInbox).toBe(false);
  });

  it("with dated items off nothing is closed", async () => {
    const { backend, client, bill } = await feed();
    await client.call("settings.update", { dated: { enabled: false } });
    await client.call("threads.act", { threadIds: [bill], action: "archive" });
    expect((await backend.store.dated.ofThread(bill)).map((r) => r.state)).toEqual(["open"]);
  });
});

describe("plan 211: the digest and an account's switches", () => {
  const day = () => todayKey(NOW);
  it("an account with AI off gives the digest nothing to read, and what it gave before isn't shown", async () => {
    const t = await setup();
    const other = (await t.backend.store.accounts.create({ kind: "imap", email: "b@terno.test", displayName: "B", color: "brown", now: 0 })).account;
    await t.letter("Stratechery");
    const before = await t.letter("Before", { accountId: other.id });
    await t.client.call("settings.update", { today: { digest: true, prepareAt: "08:00" } });
    await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(day()))?.state).toBe("ready"));
    expect((await t.client.call("today.digest", {}))!.items.map((i) => i.threadId)).toContain(before);
    await t.client.call("accounts.update", { id: other.id, ai: false });
    expect((await t.client.call("today.digest", {}))!.items.map((i) => i.from)).toEqual(["Stratechery"]);
    // a new day's digest reads none of its mail
    await t.backend.store.today.digest.clear();
    t.model.reqs.length = 0;
    await t.letter("After", { accountId: other.id });
    await t.backend.today.tick();
    await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(day()))?.state).toBe("ready"));
    const sent = t.model.reqs.map((r) => promptText(r.messages[0]!.content)).join("\n");
    expect(sent).toContain("BODY-CANARY of Stratechery");
    expect(sent).not.toContain("BODY-CANARY of After");
    expect(sent).not.toContain("BODY-CANARY of Before");
  });

  it("with the digest off, the automated list leaves out an account out of What matters", async () => {
    const t = await setup();
    const other = (await t.backend.store.accounts.create({ kind: "imap", email: "b@terno.test", displayName: "B", color: "brown", now: 0 })).account;
    await t.letter("Stratechery");
    await t.letter("Elsewhere", { accountId: other.id });
    await t.client.call("today.list", { held: [] });
    await vi.waitFor(async () => expect((await t.client.call("today.digest", {}))?.items).toHaveLength(2));
    // Codex code review: an open digest page hears only `todayDigest`: a switch moving says it, off and back on
    let told = 0;
    t.client.on("todayDigest", () => told++);
    await t.client.call("accounts.update", { id: other.id, feed: false });
    await vi.waitFor(() => expect(told).toBe(1));
    expect((await t.client.call("today.digest", {}))!.items.map((i) => i.from)).toEqual(["Stratechery"]);
    await t.client.call("accounts.update", { id: other.id, feed: true });
    await vi.waitFor(() => expect(told).toBeGreaterThanOrEqual(2));
  });
});

describe("plan 215: Done and Later on a conversation waiting on you", () => {
  /** a conversation waiting on you as ingest computes it (not set by hand): their message to you, someone you write to */
  async function waitingOn(t: Awaited<ReturnType<typeof setup>>, name: string, ago = 60_000) {
    const { backend, account, clock, raw } = t;
    const email = `${name.toLowerCase()}@people.test`;
    raw.run("INSERT OR IGNORE INTO correspondents (email, written, own) VALUES (?, 1, 0)", email);
    const id = `w-${name}-${ago}`;
    await backend.store.sync.ingest([msg({ accountId: account.id, date: clock.now - ago, providerMsgId: id, providerThreadId: `conv-${name}`, from: { name, email }, to: [{ name: "Me", email: account.email }], subject: `About ${name}` })], { applyFilters: false, now: clock.now, classifier: null });
    return threadOf(backend.store, id);
  }
  const rowOf = (list: TodayList, id: string) => list.sections.flatMap((s) => s.items.map((i) => ({ ...i, section: s }))).find((i) => i.id === id);

  it("Done: the row leaves with the Inbox's Waiting count and the badge, Earlier says it; its Undo brings it back; a second is stale", async () => {
    const t = await setup();
    // plan 324: Earlier starts closed; these read the history, so open it
    await t.client.call("settings.update", { today: { finished: true } });
    const { client } = t;
    const ana = await waitingOn(t, "Ana");
    const bo = await waitingOn(t, "Bo", 120_000);
    const list = await client.call("today.list", { held: [] });
    const row = rowOf(list, `waiting:${ana}`)!;
    expect(row.why.reply).toEqual({ since: row.thread.waitingSince, rev: 0, message: expect.any(Number) });
    expect(list.counts.waiting).toBe(2);
    const counts = await client.call("counts.get", {});
    expect([counts.inboxWaiting, counts.today]).toEqual([2, 2]);
    const changed: number[][] = [];
    client.on("changed", (e) => changed.push(e.threadIds));
    const { undoId } = await client.call("today.waitingAct", { threadId: ana, since: row.why.reply!.since, message: row.why.reply!.message, rev: 0, action: "done" });
    const after = await client.call("today.list", { held: [], history: { through: null } });
    expect(rowOf(after, `waiting:${ana}`)).toBeUndefined();
    expect(after.counts.waiting).toBe(1);
    expect(after.history!.items.map((i) => [i.id, i.outcome, i.kind, i.waiting])).toEqual([[expect.stringMatching(/^waiting-done:\d+$/), "done", "waiting", { who: "Ana", subject: "About Ana", wrote: false }]]);
    expect((await client.call("counts.get", {})).inboxWaiting).toBe(1);
    await vi.waitFor(() => expect(changed.flat()).toContain(ana));
    // the same act on what it showed is stale, Later on it too
    await expect(client.call("today.waitingAct", { threadId: ana, since: row.why.reply!.since, message: row.why.reply!.message, rev: 0, action: "later", until: t.clock.now + 3_600_000 })).rejects.toMatchObject({ code: "STALE" });
    await client.call("today.waitingUndo", { undoId });
    const back = await client.call("today.list", { held: [], history: { through: null } });
    expect(rowOf(back, `waiting:${ana}`)?.why.reply).toEqual(row.why.reply);
    expect(back.history!.items).toEqual([]);
    expect((await client.call("counts.get", {})).inboxWaiting).toBe(2);
    await expect(client.call("today.waitingUndo", { undoId })).rejects.toMatchObject({ code: "STALE" });
    void bo;
  });

  it("a newer message from them since the row was drawn: the act is refused, and the row is about the new message", async () => {
    const t = await setup();
    const { client } = t;
    const ana = await waitingOn(t, "Ana", 120_000);
    const drawn = rowOf(await client.call("today.list", { held: [] }), `waiting:${ana}`)!.why.reply!;
    await waitingOn(t, "Ana", 30_000);
    await expect(client.call("today.waitingAct", { threadId: ana, since: drawn.since, message: drawn.message, rev: 0, action: "done" })).rejects.toMatchObject({ code: "STALE" });
    expect(rowOf(await client.call("today.list", { held: [] }), `waiting:${ana}`)!.why.reply!.since).toBe(t.clock.now - 30_000);
  });

  it("Later: under Coming up saying when it's back, out of the counts, the Inbox keeping it; the clock brings it back at its moment", async () => {
    const t = await setup();
    const { backend, client, clock } = t;
    const ana = await waitingOn(t, "Ana");
    const reply = rowOf(await client.call("today.list", { held: [] }), `waiting:${ana}`)!.why.reply!;
    const until = clock.now + 3 * 3_600_000;
    expect(await client.call("today.waitingAct", { threadId: ana, since: reply.since, message: reply.message, rev: 0, action: "later", until: clock.now - 1 }).catch((e: { code: string }) => e.code)).toBe("BAD_REQUEST");
    const { undoId } = await client.call("today.waitingAct", { threadId: ana, since: reply.since, message: reply.message, rev: 0, action: "later", until });
    const list = await client.call("today.list", { held: [] });
    const row = rowOf(list, `waiting:${ana}`)!;
    expect([row.section.kind, row.why.back, row.why.reply]).toEqual(["comingUp", until, { ...reply, rev: 1 }]);
    expect(list.counts.waiting).toBe(0);
    const counts = await client.call("counts.get", {});
    expect([counts.inboxWaiting, counts.today]).toEqual([1, 0]);
    await vi.waitFor(() => expect(backend.today.clockNextAt).toBe(until));
    clock.now = until;
    expect(rowOf(await client.call("today.list", { held: [] }), `waiting:${ana}`)!.section.kind).toBe("today");
    // filed in a category hidden from the Inbox meanwhile: neither row (the same rules as Waiting on you, Codex code review 1)
    clock.now = until - 1000;
    const quiet = await backend.store.categories.create("Quiet", "slate", { showInInbox: false });
    await backend.store.categories.add({ categoryId: quiet.id, threadIds: [ana], addedBy: "user", now: clock.now });
    backend.today.touched();
    expect(rowOf(await client.call("today.list", { held: [] }), `waiting:${ana}`)).toBeUndefined();
    await backend.store.categories.remove({ categoryId: quiet.id, threadIds: [ana], reason: "user", now: clock.now });
    // its Undo, the moment come and the record still there: back as it was
    clock.now = until - 1000;
    await client.call("today.waitingUndo", { undoId });
    expect(rowOf(await client.call("today.list", { held: [] }), `waiting:${ana}`)!.why.reply!.rev).toBe(0);
  });

  it("plan 216: Remove takes the row off What matters only: the list and the badge drop it, the Inbox's Waiting keeps it, no thread announced; Undo", async () => {
    const t = await setup();
    // plan 324: Earlier starts closed; these read the history, so open it
    await t.client.call("settings.update", { today: { finished: true } });
    const { client } = t;
    const ana = await waitingOn(t, "Ana");
    await waitingOn(t, "Bo", 120_000);
    const reply = rowOf(await client.call("today.list", { held: [] }), `waiting:${ana}`)!.why.reply!;
    const changed: number[][] = [];
    client.on("changed", (e) => changed.push(e.threadIds));
    const { undoId } = await client.call("today.waitingAct", { threadId: ana, since: reply.since, message: reply.message, rev: 0, action: "remove" });
    const after = await client.call("today.list", { held: [], history: { through: null } });
    expect(rowOf(after, `waiting:${ana}`)).toBeUndefined();
    expect(after.counts.waiting).toBe(1);
    expect(after.history!.items).toEqual([]);
    const counts = await client.call("counts.get", {});
    expect([counts.inboxWaiting, counts.today]).toEqual([2, 1]);
    // (Done's announcement would come in the same turn as the act's answer)
    await client.call("counts.get", {});
    expect(changed.flat()).not.toContain(ana);
    await expect(client.call("today.waitingAct", { threadId: ana, since: reply.since, message: reply.message, rev: 0, action: "done" })).rejects.toMatchObject({ code: "STALE" });
    await client.call("today.waitingUndo", { undoId });
    expect(rowOf(await client.call("today.list", { held: [] }), `waiting:${ana}`)?.why.reply).toEqual(reply);
    expect((await client.call("counts.get", {})).today).toBe(2);
  });
});

describe("plan 324: Earlier starts closed", () => {
  it("with the switch unset the history is neither read nor paged; opened, it is; closed again, it isn't", async () => {
    const { client } = await setup();
    const key = { at: NOW, src: 0 as const, id: 1 };
    expect((await client.call("today.list", { held: [], history: { through: null } })).history).toBeUndefined();
    expect(await client.call("today.history", { after: key, held: [] })).toEqual({ items: [], next: null });
    await client.call("settings.update", { today: { finished: true } });
    expect((await client.call("today.list", { held: [], history: { through: null } })).history).toMatchObject({ items: [] });
    await client.call("settings.update", { today: { finished: false } });
    expect((await client.call("today.list", { held: [], history: { through: null } })).history).toBeUndefined();
  });
});

describe("a space (plan 326)", () => {
  const space = async (t: Awaited<ReturnType<typeof setup>>) => (await t.backend.store.accounts.create({ kind: "gmail", email: "work@terno.test", displayName: "Work", color: "brown", now: 0 })).account.id;

  it("What matters in a space: its rows, its header's numbers and the sidebar's, built from its mail; every account's stays whole", async () => {
    const t = await setup();
    const work = await space(t);
    const mine = [await t.put(), await t.put()];
    const theirs = await t.put({ accountId: work, to: [{ name: "Me", email: "work@terno.test" }] });
    const ids = async (accounts?: number[]) => (await t.client.call("today.list", { held: [], ...(accounts && { accounts }) })).sections.flatMap((s) => s.items.map((i) => i.thread.id));
    expect(new Set(await ids())).toEqual(new Set([...mine, theirs]));
    expect(await ids([work])).toEqual([theirs]);
    expect(new Set(await ids([t.account.id]))).toEqual(new Set(mine));
    expect(await ids([])).toEqual([]);
    const list = await t.client.call("today.list", { held: [], accounts: [work] });
    expect(list.counts.waiting + list.counts.today + list.counts.missed).toBe(1);
    expect((await t.client.call("counts.get", { accounts: [work] })).today).toBe(1);
    expect((await t.client.call("counts.get", { accounts: [t.account.id] })).today).toBe(2);
    // the Dock's and every account's: whole, asked in between (the counts' caches are each scope's)
    expect((await t.client.call("counts.get", {})).today).toBe(3);
    expect((await t.client.call("counts.get", { accounts: [work] })).today).toBe(1);
  });

  it("the digest is built once for every account and shows a space its own conversations", async () => {
    const t = await setup();
    const work = await space(t);
    const home = await t.letter("Home News");
    const office = await t.letter("Office News", { accountId: work, to: [{ name: "Me", email: "work@terno.test" }] });
    await t.client.call("settings.update", { today: { digest: true, prepareAt: "08:00" } });
    await vi.waitFor(async () => expect((await t.backend.store.today.digest.get(todayKey(NOW)))?.state).toBe("ready"));
    const whole = (await t.client.call("today.digest", {}))!;
    expect(new Set(whole.items.map((i) => i.threadId))).toEqual(new Set([home, office]));
    const mine = (await t.client.call("today.digest", { accounts: [work] }))!;
    expect(mine.items.map((i) => i.threadId)).toEqual([office]);
    expect(mine.liveIds).toEqual([office]);
    // one digest a day, whatever the spaces: no second request to the model
    const asked = t.model.reqs.length;
    await t.client.call("today.digest", { accounts: [t.account.id] });
    expect(t.model.reqs.length).toBe(asked);
  });
});

describe("plan 478: what a summary leads with on What matters' and People's line", () => {
  it("its first sentence; a digest's first line whole, whatever its periods; a break with nothing after it isn't a digest", () => {
    expect(summaryLead("Ana moved the signing to Mar 19. You said you'd bring the deposit.")).toBe("Ana moved the signing to Mar 19.");
    expect(summaryLead("U.S. banks cut fees for small accounts\nThe library reopens.\nThe market moves.")).toBe("U.S. banks cut fees for small accounts");
    expect(summaryLead("Ana moved the signing.\n")).toBe("Ana moved the signing.");
  });
});

describe("plan 559: settings reads stay single-pass", () => {
  const seedDated = async (t: Awaited<ReturnType<typeof setup>>, id: string, text: string, dueDay: string, dueAt: number) => {
    const r = await t.backend.store.sync.ingest(
      [msg({ accountId: t.account.id, date: t.clock.now - 60_000, from: { name: "Ana", email: "ana@people.test" }, to: [{ name: "Me", email: t.account.email }], subject: text, providerMsgId: id, isRead: false })],
      { applyFilters: false, now: t.clock.now, classifier: null, datedMail: { since: null } },
    );
    const thread = await threadOf(t.backend.store, id);
    await t.backend.store.dated.finish({
      messageId: r.inserted[0]!,
      threadId: thread,
      fromScan: false,
      rows: [{ kind: "pay", item: 0, text, quote: text, dueDay, dueAt, actAt: dueAt, timed: false, dated: true }],
      settled: [],
      now: t.clock.now,
      model: "m",
      provider: "p",
      promptVersion: 1,
      clearGeneration: t.backend.store.dated.clearGeneration(),
    });
    t.backend.today.changed();
    return { thread, messageId: r.inserted[0]! };
  };

  it("counts.get (today.withCount) and today.list (with populated history and digest) read settings once with bounded SQL", async () => {
    // setup({ provider: "none" }) avoids background settings.update timers so store spies measure only the operation under test
    const t = await setup({ provider: "none" });
    setSetting(sqlDb(t.backend.store), "app", {
      localMailVersion: 1,
      ai: { provider: "fake", profiles: { fake: { model: "demo" } } },
      today: { show: true, finished: true, digest: true, prepareAt: "08:00", notify: false },
      dated: { enabled: true, enabledAt: null },
    });
    await t.put();
    // seed a finished dated item so history is populated
    const doneMail = await seedDated(t, "done-559", "Done bill", todayKey(t.clock.now), t.clock.now);
    const [doneRow] = await t.backend.store.dated.ofThread(doneMail.thread);
    await t.backend.store.dated.update(doneRow!.id, doneRow!.revision, { state: "done", closedReason: "user", closedAt: t.clock.now });
    // seed a ready digest row so digestRow is populated
    const newsThread = await t.letter("Daily Brief");
    const newsMsg = sqlDb(t.backend.store).get<{ id: number }>("SELECT id FROM messages WHERE thread_id = ? LIMIT 1", newsThread)!;
    const digestGen = t.backend.store.today.digest.clearGeneration();
    await t.backend.store.today.digest.begin(todayKey(t.clock.now), { at: t.clock.now, id: newsMsg.id }, [], digestGen);
    await t.backend.store.today.digest.write(
      {
        day: todayKey(t.clock.now),
        state: "ready",
        items: [{ threadId: newsThread, messageId: newsMsg.id, from: "Daily Brief", fromEmail: "news@dailybrief.test", subject: "Daily Brief", line: "Summary line", lastDate: t.clock.now - 60_000, messageCount: 1 }],
        pending: [],
        attempts: 0,
        errorKind: null,
        generatedAt: t.clock.now,
        model: "demo",
        provider: "fake",
        promptVersion: 1,
        watermark: { at: t.clock.now, id: newsMsg.id },
      },
      digestGen,
    );
    // warm caches
    await t.client.call("counts.get", {});

    const db = sqlDb(t.backend.store);
    const spyAll = () => {
      const settingsKeys: string[] = [];
      const secretNames: string[] = [];
      let totalSql = 0;
      const origGet = t.backend.store.settings.get.bind(t.backend.store.settings);
      const origHas = t.backend.store.secrets.has.bind(t.backend.store.secrets);
      const origDbGet = db.get.bind(db);
      const origDbAll = db.all.bind(db);
      const origDbRun = db.run.bind(db);
      const spies = [
        vi.spyOn(t.backend.store.settings, "get").mockImplementation((k, fb) => { settingsKeys.push(k); return origGet(k, fb); }),
        vi.spyOn(t.backend.store.secrets, "has").mockImplementation((n) => { secretNames.push(n); return origHas(n); }),
        vi.spyOn(db, "get").mockImplementation((sql, ...p) => { totalSql++; return origDbGet(sql, ...p); }),
        vi.spyOn(db, "all").mockImplementation((sql, ...p) => { totalSql++; return origDbAll(sql, ...p); }),
        vi.spyOn(db, "run").mockImplementation((sql, ...p) => { totalSql++; return origDbRun(sql, ...p); }),
      ];
      return {
        read: () => ({ settingsKeys, secretNames, totalSql }),
        restore: () => { for (const s of spies) s.mockRestore(); },
      };
    };

    const m1 = spyAll();
    const counts = await t.client.call("counts.get", {});
    const c1 = m1.read();
    m1.restore();
    expect(counts.today).toBe(1);
    expect(c1.settingsKeys).toEqual(["app", "ai:keyOrigins", "secrets.keychain", "ai:keyHints"]);
    expect(c1.secretNames).toEqual(["ai:fake:apiKey", "ai:anthropic:apiKey", "ai:openai:apiKey", "ai:jev:apiKey"]);
    expect(c1.totalSql).toBeLessThanOrEqual(35);

    const m2 = spyAll();
    const list = await t.client.call("today.list", { held: [], history: { through: null } });
    const c2 = m2.read();
    m2.restore();
    expect(list.sections.length).toBeGreaterThan(0);
    expect(list.history?.items.length).toBe(1);
    expect(list.digest?.items.length).toBe(1);
    expect(c2.settingsKeys.filter((k) => k === "app")).toHaveLength(1);
    expect(c2.settingsKeys.filter((k) => k === "ai:keyHints")).toHaveLength(1);
    expect(c2.secretNames).toEqual(["ai:fake:apiKey", "ai:anthropic:apiKey", "ai:openai:apiKey", "ai:jev:apiKey"]);
  });

  it("Codex review #1: concurrent hideAi during archived() keeps the dated item open", async () => {
    const t = await setup({ provider: "none" });
    setSetting(sqlDb(t.backend.store), "app", {
      localMailVersion: 1,
      ai: { provider: "fake", profiles: { fake: { model: "demo" } } },
      today: { show: true, finished: true, digest: false, prepareAt: "08:00", notify: false },
      dated: { enabled: true, enabledAt: null },
    });
    const bill = await seedDated(t, "arch-559", "Pay rent", todayKey(t.clock.now), t.clock.now);
    // simulate the thread having just been archived out of the Inbox
    t.raw.run("UPDATE threads SET in_inbox = 0 WHERE id = ?", bill.thread);
    const origHas = t.backend.store.secrets.has.bind(t.backend.store.secrets);
    const spy = vi.spyOn(t.backend.store.secrets, "has").mockImplementationOnce(async (name) => {
      const result = await origHas(name);
      await writeSyncedSettings(t.backend.store, { hideAi: true });
      return result;
    });
    const into = { rows: [], wanted: [] };
    await t.backend.today.archived([bill.thread], into);
    spy.mockRestore();
    const [row] = await t.backend.store.dated.ofThread(bill.thread);
    expect(row?.state).toBe("open");
    expect(finishedNothing(into)).toBe(true);
    // control: with AI shown again, archiving closes the item
    await writeSyncedSettings(t.backend.store, { hideAi: false });
    await t.backend.today.archived([bill.thread], into);
    expect(await t.backend.store.dated.ofThread(bill.thread)).toEqual([]);
    expect(sqlDb(t.backend.store).get<{ state: string }>("SELECT state FROM dated_items WHERE thread_id = ?", bill.thread)?.state).toBe("done");
    expect(finishedNothing(into)).toBe(false);
  });

  it("Codex review #2: disabling dated items during tick() before notify() suppresses the morning notice", async () => {
    const t = await setup({ provider: "none" });
    setSetting(sqlDb(t.backend.store), "app", {
      localMailVersion: 1,
      ai: { provider: "fake", profiles: { fake: { model: "demo" } } },
      today: { show: true, finished: true, digest: false, prepareAt: "08:30", notify: true },
      dated: { enabled: true, enabledAt: null },
    });
    await seedDated(t, "notify-559", "Pay electricity", todayKey(t.clock.now), t.clock.now);
    const remind = vi.spyOn(t.backend.attention, "remind");
    const today = t.backend.today as unknown as { purgeGone(o?: { quiet?: boolean }): Promise<void> };
    const origPurge = today.purgeGone.bind(t.backend.today);
    const spy = vi.spyOn(today, "purgeGone").mockImplementationOnce(async (o) => {
      await origPurge(o);
      await writeSyncedSettings(t.backend.store, { dated: { enabled: false, enabledAt: null } });
    });
    await t.backend.today.tick();
    spy.mockRestore();
    expect(remind).not.toHaveBeenCalled();
    expect(await t.backend.store.settings.get<string>("today:notifiedDay", "")).toBe("");
  });

  it("Codex review #3: hiding AI during today.list() projection suppresses history and digest", async () => {
    const t = await setup({ provider: "none" });
    setSetting(sqlDb(t.backend.store), "app", {
      localMailVersion: 1,
      ai: { provider: "fake", profiles: { fake: { model: "demo" } } },
      today: { show: true, finished: true, digest: true, prepareAt: "08:00", notify: false },
      dated: { enabled: true, enabledAt: null },
    });
    await t.put();
    const doneMail = await seedDated(t, "hide-list-done", "Done bill", todayKey(t.clock.now), t.clock.now);
    const [doneRow] = await t.backend.store.dated.ofThread(doneMail.thread);
    await t.backend.store.dated.update(doneRow!.id, doneRow!.revision, { state: "done", closedReason: "user", closedAt: t.clock.now });
    const newsThread = await t.letter("News Co");
    const newsMsg = sqlDb(t.backend.store).get<{ id: number }>("SELECT id FROM messages WHERE thread_id = ? LIMIT 1", newsThread)!;
    const digestGen = t.backend.store.today.digest.clearGeneration();
    await t.backend.store.today.digest.begin(todayKey(t.clock.now), { at: t.clock.now, id: newsMsg.id }, [], digestGen);
    await t.backend.store.today.digest.write(
      {
        day: todayKey(t.clock.now),
        state: "ready",
        items: [{ threadId: newsThread, messageId: newsMsg.id, from: "News Co", fromEmail: "news@newsco.test", subject: "News Co", line: "Digest line", lastDate: t.clock.now - 60_000, messageCount: 1 }],
        pending: [],
        attempts: 0,
        errorKind: null,
        generatedAt: t.clock.now,
        model: "demo",
        provider: "fake",
        promptVersion: 1,
        watermark: { at: t.clock.now, id: newsMsg.id },
      },
      digestGen,
    );

    const today = t.backend.today as unknown as { project(...a: unknown[]): Promise<unknown> };
    const origProject = today.project.bind(t.backend.today);
    const spy = vi.spyOn(today, "project").mockImplementationOnce(async (...a) => {
      const res = await origProject(...a);
      await writeSyncedSettings(t.backend.store, { hideAi: true });
      t.backend.today.settingsChanged();
      return res;
    });
    const list = await t.client.call("today.list", { held: [], history: { through: null } });
    spy.mockRestore();
    expect(list.history).toEqual({ items: [], next: null });
    expect(list.digest).toBeNull();
  });
});

describe("plan 563: batched waiting summary lines", () => {
  async function writeSummary(t: Awaited<ReturnType<typeof setup>>, threadId: number, bodyJson: string) {
    const sources = (await t.backend.store.aiSummaries.sources(threadId))!;
    expect(
      await t.backend.store.aiSummaries.finish({
        threadId,
        stamp: sources.stamp,
        expectThrough: null,
        now: t.clock.now,
        clearGeneration: t.backend.store.aiSummaries.clearGeneration(),
        contentHash: `h-${threadId}`,
        promptVersion: 1,
        language: "en",
        model: "demo",
        provider: "fake",
        endpoint: null,
        bodyJson,
      }),
    ).toBe("written");
  }

  it("today.list with 30 ready waiting threads calls readyBodies once and never calls aiSummaries.get or sources", async () => {
    // setup({ provider: "none" }) + digest: true + backend.ready avoids background timers or refreshAutomated scans
    const t = await setup({ provider: "none" });
    await t.backend.ready;
    setSetting(sqlDb(t.backend.store), "app", {
      localMailVersion: 1,
      ai: { provider: "fake", profiles: { fake: { model: "demo" } } },
      today: { show: true, finished: false, digest: true, prepareAt: "08:00", notify: false },
    });
    const threads: number[] = [];
    for (let i = 0; i < 30; i++) {
      const id = await t.put({ from: { name: `Ana ${i}`, email: `ana${i}@people.test` }, bodyText: `Body ${i}.` });
      await writeSummary(t, id, JSON.stringify({ summary: `Lead ${i}. Second sentence.`, items: [] }));
      threads.push(id);
    }
    while (!(await t.backend.store.facts.idle())) await t.backend.store.facts.backfill({ limit: 5000 });
    // warm caches cleanly without triggering refreshAutomated (digest: true)
    await t.backend.today.list([]);

    const getSpy = vi.spyOn(t.backend.store.aiSummaries, "get");
    const sourcesSpy = vi.spyOn(t.backend.store.aiSummaries, "sources");

    const db = sqlDb(t.backend.store);
    let inReadyBodies = false;
    let readyBodiesSql = 0;
    let totalSql = 0;
    const origAll = db.all.bind(db);
    const origGet = db.get.bind(db);
    const origRun = db.run.bind(db);
    db.all = ((sql: string, ...a: unknown[]) => {
      totalSql++;
      if (inReadyBodies) readyBodiesSql++;
      return origAll(sql, ...(a as []));
    }) as typeof db.all;
    db.get = ((sql: string, ...a: unknown[]) => {
      totalSql++;
      if (inReadyBodies) readyBodiesSql++;
      return origGet(sql, ...(a as []));
    }) as typeof db.get;
    db.run = ((sql: string, ...a: unknown[]) => {
      totalSql++;
      if (inReadyBodies) readyBodiesSql++;
      return origRun(sql, ...(a as []));
    }) as typeof db.run;
    const origReadyBodies = t.backend.store.aiSummaries.readyBodies.bind(t.backend.store.aiSummaries);
    const readyBodiesSpy = vi.spyOn(t.backend.store.aiSummaries, "readyBodies").mockImplementation((ids) => {
      inReadyBodies = true;
      try {
        return origReadyBodies(ids);
      } finally {
        inReadyBodies = false;
      }
    });

    const list = await t.backend.today.list([]);
    db.all = origAll;
    db.get = origGet;
    db.run = origRun;

    expect(getSpy).toHaveBeenCalledTimes(0);
    expect(sourcesSpy).toHaveBeenCalledTimes(0);
    expect(readyBodiesSpy).toHaveBeenCalledTimes(1);
    expect(readyBodiesSql).toBe(2);
    expect(totalSql).toBeLessThanOrEqual(45);

    const byThread = new Map(list.sections.flatMap((s) => s.items).map((item) => [item.thread.id, item.summary]));
    for (let i = 0; i < 30; i++) {
      expect(byThread.get(threads[i]!)).toBe(`Lead ${i}.`);
    }
  });

  it("today.list with 50 waiting threads (25 ready, 25 without) stays at 1 readyBodies call and bounded total SQL", async () => {
    const t = await setup({ provider: "none" });
    await t.backend.ready;
    setSetting(sqlDb(t.backend.store), "app", {
      localMailVersion: 1,
      ai: { provider: "fake", profiles: { fake: { model: "demo" } } },
      today: { show: true, finished: false, digest: true, prepareAt: "08:00", notify: false },
    });
    const threads: number[] = [];
    for (let i = 0; i < 50; i++) {
      const id = await t.put({ from: { name: `Person ${i}`, email: `person${i}@people.test` }, bodyText: `Body ${i}.` });
      threads.push(id);
    }
    for (let i = 0; i < 25; i++) {
      await writeSummary(t, threads[i]!, JSON.stringify({ summary: `Summary ${i}. Extra.`, items: [] }));
    }
    while (!(await t.backend.store.facts.idle())) await t.backend.store.facts.backfill({ limit: 5000 });
    await t.backend.today.list([]);

    const getSpy = vi.spyOn(t.backend.store.aiSummaries, "get");
    const sourcesSpy = vi.spyOn(t.backend.store.aiSummaries, "sources");
    const readyBodiesSpy = vi.spyOn(t.backend.store.aiSummaries, "readyBodies");
    const db = sqlDb(t.backend.store);
    let totalSql = 0;
    const origAll = db.all.bind(db);
    const origGet = db.get.bind(db);
    const origRun = db.run.bind(db);
    db.all = ((sql: string, ...a: unknown[]) => { totalSql++; return origAll(sql, ...(a as [])); }) as typeof db.all;
    db.get = ((sql: string, ...a: unknown[]) => { totalSql++; return origGet(sql, ...(a as [])); }) as typeof db.get;
    db.run = ((sql: string, ...a: unknown[]) => { totalSql++; return origRun(sql, ...(a as [])); }) as typeof db.run;

    const list = await t.backend.today.list([]);
    db.all = origAll;
    db.get = origGet;
    db.run = origRun;

    const items = list.sections.flatMap((s) => s.items);
    expect(items).toHaveLength(50);
    expect(items.filter((item) => item.summary)).toHaveLength(25);
    expect(getSpy).toHaveBeenCalledTimes(0);
    expect(sourcesSpy).toHaveBeenCalledTimes(0);
    expect(readyBodiesSpy).toHaveBeenCalledTimes(1);
    expect(totalSql).toBeLessThanOrEqual(45);
  });

  it("today.list respects gate.ai(accountId) and skips readyBodies when all waiting accounts have AI off", async () => {
    const t = await setup();
    const { account: second } = await t.backend.store.accounts.create({ kind: "imap", email: "off@terno.test", displayName: "Off", color: "blue", now: 0 });
    const onThread = await t.put({ from: { name: "On", email: "on@people.test" } });
    const offThread = await t.put({ accountId: second.id, from: { name: "Off", email: "off@people.test" }, to: [{ name: "Off", email: second.email }] });
    await writeSummary(t, onThread, JSON.stringify({ summary: "Allowed summary.", items: [] }));
    await writeSummary(t, offThread, JSON.stringify({ summary: "Blocked summary.", items: [] }));

    await t.client.call("accounts.update", { id: second.id, ai: false });

    const readyBodiesSpy = vi.spyOn(t.backend.store.aiSummaries, "readyBodies");
    const mixed = await t.backend.today.list([]);
    expect(readyBodiesSpy).toHaveBeenCalledTimes(1);
    expect(readyBodiesSpy).toHaveBeenCalledWith([onThread]);
    const mixedByThread = new Map(mixed.sections.flatMap((s) => s.items).map((item) => [item.thread.id, item.summary]));
    expect(mixedByThread.get(onThread)).toBe("Allowed summary.");
    expect(mixedByThread.get(offThread)).toBeUndefined();

    // Now turn AI off on the first account too -> 0 calls to readyBodies
    await t.client.call("accounts.update", { id: t.account.id, ai: false });
    readyBodiesSpy.mockClear();
    const allOff = await t.backend.today.list([]);
    expect(readyBodiesSpy).toHaveBeenCalledTimes(0);
    expect(allOff.sections.flatMap((s) => s.items).every((item) => item.summary === undefined)).toBe(true);
  });

  it("summaryLine uses readyBodies, gates AI, and handles invalid JSON without throwing (both summaryLine and today.list)", async () => {
    const t = await setup();
    const valid = await t.put({ from: { name: "Valid", email: "valid@people.test" } });
    const broken = await t.put({ from: { name: "Broken", email: "broken@people.test" } });
    const empty = await t.put({ from: { name: "Empty", email: "empty@people.test" } });
    await writeSummary(t, valid, JSON.stringify({ summary: "First sentence. Second sentence.", items: [] }));
    await writeSummary(t, broken, "{not-valid-json");
    await writeSummary(t, empty, JSON.stringify({ summary: "" }));

    const getSpy = vi.spyOn(t.backend.store.aiSummaries, "get");
    const sourcesSpy = vi.spyOn(t.backend.store.aiSummaries, "sources");
    const readyBodiesSpy = vi.spyOn(t.backend.store.aiSummaries, "readyBodies");

    expect(await t.backend.today.summaryLine(valid)).toEqual({ summary: "First sentence." });
    expect(await t.backend.today.summaryLine(broken)).toEqual({});
    expect(await t.backend.today.summaryLine(empty)).toEqual({});
    expect(await t.backend.today.summaryLine(999_999)).toEqual({});
    expect(getSpy).toHaveBeenCalledTimes(0);
    expect(sourcesSpy).toHaveBeenCalledTimes(0);
    expect(readyBodiesSpy).toHaveBeenCalledTimes(4);

    // today.list also skips invalid JSON without failing the rest of the list
    const list = await t.backend.today.list([]);
    const byThread = new Map(list.sections.flatMap((s) => s.items).map((item) => [item.thread.id, item.summary]));
    expect(byThread.get(valid)).toBe("First sentence.");
    expect(byThread.get(broken)).toBeUndefined();
    expect(byThread.get(empty)).toBeUndefined();

    // Turning AI off hides summaryLine
    await t.client.call("accounts.update", { id: t.account.id, ai: false });
    expect(await t.backend.today.summaryLine(valid)).toEqual({});
  });
});

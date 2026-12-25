/**
 * Plan 281 through the real backend: who has something open with you, everyone you've written to, the search and one
 * person's page. The items are What matters' own (its rules are its tests'); here, whom each is given to and what's left out.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PEOPLE_PINNED_MAX } from "@terno/core";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { setSetting, sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import type { IncomingMessage } from "@terno/store";
import { msg, threadOf } from "@terno/store/conformance";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { exportMailbox, importMailbox } from "./import";
import { personOf } from "./people";

const NOW = new Date(2026, 10, 5, 9).getTime();
const DAY = 86_400_000;
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function setup(o: { provider?: "fake" | "none"; followups?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "terno-people-"));
  const clock = { now: NOW };
  const backend = new Backend({ dbPath: join(dir, "a.db"), version: "t", cipher: plaintextCipher, providers: demoRegistry, autoSync: false, demoAi: true, now: () => clock.now });
  await backend.store.ready;
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "r", origin: "renderer" });
  const client = new RpcClient(c);
  const { account } = await backend.store.accounts.create({ kind: "gmail", email: "me@terno.test", displayName: "Me", color: "brown", now: 0 });
  if (o.provider !== "none") await client.call("settings.update", { ai: { provider: "fake", model: "demo" } });
  if (o.followups) await client.call("settings.update", { followups: { enabled: true } });
  cleanups.push(async () => {
    await backend.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const raw = (backend.store as unknown as { db: { run(sql: string, ...a: unknown[]): unknown } }).db;
  let seq = 0;
  const me = { name: "Me", email: account.email };
  /** a conversation from someone, waiting on your answer (or not) */
  const from = async (name: string, email: string, o: { waiting?: boolean; over?: Partial<IncomingMessage> } = {}) => {
    const id = `m-${seq++}`;
    const m = msg({ accountId: account.id, date: NOW - DAY + seq, from: { name, email }, to: [me], subject: `From ${name} ${seq}`, providerMsgId: id, ...o.over });
    await backend.store.sync.ingest([m], { applyFilters: false, now: NOW, classifier: null });
    const thread = await threadOf(backend.store, id);
    const waiting = o.waiting ?? true;
    raw.run("UPDATE threads SET waiting_since = ?, has_sent = ? WHERE id = ?", waiting ? NOW - DAY + seq : null, waiting ? 1 : 0, thread);
    return thread;
  };
  /** mail you sent them (the index's "written to") */
  const to = async (name: string, email: string) => {
    const id = `s-${seq++}`;
    await backend.store.sync.ingest([msg({ accountId: account.id, date: NOW - 2 * DAY + seq, from: me, to: [{ name, email }], subject: `To ${name}`, providerMsgId: id, isSent: true, isRead: true })], { applyFilters: false, now: NOW, classifier: null });
    return threadOf(backend.store, id);
  };
  /** a reply owed to you on this conversation */
  const owed = (thread: number, name: string, email: string) =>
    raw.run(
      "INSERT INTO followups (thread_id, message_id, item, kind, text, person_name, person_email, sent_at, due_at, state, created_at) VALUES (?, (SELECT id FROM messages WHERE thread_id = ? LIMIT 1), 0, 'awaiting', 'the contract', ?, ?, ?, ?, 'open', ?)",
      thread,
      thread,
      name,
      email,
      NOW - 3 * DAY,
      NOW + DAY,
      NOW - 3 * DAY,
    );
  return { backend, client, raw, account, clock, from, to, owed };
}

describe("who has something open with you", () => {
  it("nothing at all while What matters isn't offered", async () => {
    const { client, from } = await setup({ provider: "none" });
    await from("Ana", "ana@people.test");
    expect(await client.call("people.list", {})).toMatchObject({ open: [], everyone: [] });
    expect(await client.call("people.person", { email: "ana@people.test" })).toBeNull();
    expect((await client.call("people.search", { query: "an" })).hits).toEqual([]);
  });

  it("conversations waiting on you, by who wrote, one person however their address is spelled", async () => {
    const { client, from } = await setup();
    const a1 = await from("Ana B", "ana.b@gmail.com");
    const a2 = await from("Ana B", "anab+work@googlemail.com");
    const bob = await from("Bob", "bob@people.test");
    const { open } = await client.call("people.list", {});
    const ana = open.find((p) => p.key === "anab@gmail.com")!;
    expect(ana.items.map((i) => (i.kind === "today" ? i.item.thread.id : 0)).sort()).toEqual([a1, a2].sort());
    expect(open.find((p) => p.key === "bob@people.test")!.items).toHaveLength(1);
    expect(open.flatMap((p) => p.items).map((i) => (i.kind === "today" ? i.item.thread.id : 0))).toContain(bob);
  });

  it("replies owed to you join with follow-ups on, never from Trash, Spam or with follow-ups off", async () => {
    const { client, raw, from, owed } = await setup({ followups: true });
    const t = await from("Cara", "cara@people.test", { waiting: false });
    owed(t, "Cara", "cara@people.test");
    const binned = await from("Dan", "dan@people.test", { waiting: false });
    owed(binned, "Dan", "dan@people.test");
    raw.run("UPDATE threads SET in_trash = 1, in_inbox = 0 WHERE id = ?", binned);
    const { open } = await client.call("people.list", {});
    expect(open.map((p) => p.key)).toEqual(["cara@people.test"]);
    expect(open[0]!.items[0]).toMatchObject({ kind: "awaiting", row: { text: "the contract" }, thread: { id: t } });
    await client.call("settings.update", { followups: { enabled: false } });
    expect((await client.call("people.list", {})).open).toEqual([]);
  });

  it("a conversation moved to Trash leaves at once (any mail change reads the grouping again)", async () => {
    const { backend, client, raw, from } = await setup();
    const t = await from("Ana", "ana@people.test");
    expect((await client.call("people.list", {})).open).toHaveLength(1);
    raw.run("UPDATE threads SET in_trash = 1, in_inbox = 0 WHERE id = ?", t);
    backend.today.touched();
    expect((await client.call("people.list", {})).open).toEqual([]);
  });

  it("Open is longest waiting first (owner, after the QA panel); one with only what's put off with Later is last, not counted", async () => {
    const { backend, client, raw, account, from } = await setup({ followups: true });
    const soon = await from("Bea", "bea@people.test");
    const long = await from("Carl", "carl@people.test");
    // Carl has waited a week, Bea a day: Carl first, whatever What matters' own order
    raw.run("UPDATE threads SET waiting_since = ? WHERE id = ?", NOW - 7 * DAY, long);
    raw.run("UPDATE threads SET waiting_since = ? WHERE id = ?", NOW - DAY, soon);
    // Ana: only a promise put off with Later
    const m = msg({ accountId: account.id, from: { name: "Me", email: account.email }, to: [{ name: "Ana", email: "ana@people.test" }], isSent: true, inInbox: true, date: NOW - DAY, providerMsgId: "p-1", subject: "The deck" });
    const r = await backend.store.sync.ingest([m], { applyFilters: false, now: NOW, classifier: null, liveSent: { wanted: true } });
    const thread = await threadOf(backend.store, "p-1");
    await backend.store.followups.finish({ messageId: r.inserted[0]!, threadId: thread, fromScan: false, now: NOW, kept: [], model: "m", provider: "p", promptVersion: 1, clearGeneration: backend.store.followups.clearGeneration(), rows: [{ kind: "promise", item: 0, text: "send the deck", quote: "I'll send it", personName: "Ana", personEmail: "ana@people.test", dueAt: NOW - 1000, dated: false }] });
    const row = (await backend.store.followups.ofThread(thread))[0]!;
    await client.call("followups.act", { id: row.id, revision: row.revision, action: "later", dueAt: NOW + 3 * DAY });
    backend.today.changed();
    const { open } = await client.call("people.list", {});
    expect(open.map((p) => [p.key, p.since])).toEqual([
      ["carl@people.test", NOW - 7 * DAY],
      ["bea@people.test", NOW - DAY],
      ["ana@people.test", null],
    ]);
  });

  it("the owner's renewal (2026-11-26): what What matters keeps under Coming up isn't open yet, its person last, under Later, not counted", async () => {
    const { backend, client, raw, clock, from, to } = await setup();
    const bea = await from("Bea", "bea@people.test");
    raw.run("UPDATE threads SET waiting_since = ? WHERE id = ?", NOW - DAY, bea);
    // Gonzalo, whom you write to, mailed a week ago: renew the registered agent by Jan 12, its time to act a week before
    await to("Gonzalo", "gonzalo@people.test");
    const renewal = await from("Gonzalo", "gonzalo@people.test", { waiting: false });
    const due = new Date(2027, 0, 12, 23, 59).getTime();
    raw.run(
      "INSERT INTO dated_items (thread_id, message_id, item, kind, text, quote, sender_key, due_day, due_at, act_at, arrived_at, state, created_at) VALUES (?, (SELECT id FROM messages WHERE thread_id = ? LIMIT 1), 0, 'renew', 'Renew the registered agent', 'antes del 13/01/2027', 'gonzalo@people.test', '2027-01-12', ?, ?, ?, 'open', ?)",
      renewal,
      renewal,
      due,
      new Date(2027, 0, 5, 9).getTime(),
      NOW - 7 * DAY,
      NOW,
    );
    backend.today.changed();
    // What matters keeps it under Coming up, so People has it as not yet: Gonzalo last, his search hit counting nothing open
    const placed = async () => (await client.call("today.list", { held: [] })).sections.find((x) => x.items.some((i) => i.thread.id === renewal))?.kind;
    expect(await placed()).toBe("comingUp");
    const { open } = await client.call("people.list", {});
    expect(open.map((p) => [p.key, p.since])).toEqual([
      ["bea@people.test", NOW - DAY],
      ["gonzalo@people.test", null],
    ]);
    const item = open[1]!.items[0]!;
    const shows = item.kind === "today" ? item.item.why.ahead! : 0;
    expect(item.kind === "today" && [item.item.why.kind, item.item.why.back]).toEqual(["dated", undefined]);
    expect(shows).toBeGreaterThan(NOW);
    expect(shows).toBeLessThan(due);
    expect(await client.call("people.ready", {})).toEqual({ index: "ready" });
    expect((await client.call("people.search", { query: "gonz" })).hits.map((h) => [h.key, h.open])).toEqual([["gonzalo@people.test", 0]]);
    // its time to act comes: in What matters and People alike, open now, since that moment (never since the mail)
    clock.now = shows - 1;
    backend.today.changed();
    expect(await placed()).toBe("comingUp");
    expect((await client.call("people.list", {})).open.find((p) => p.key === "gonzalo@people.test")?.since).toBeNull();
    clock.now = shows;
    backend.today.changed();
    expect(await placed()).toBe("day");
    // (Bea's conversation is long past waiting on you by January)
    const later = await client.call("people.list", {});
    expect(later.open.map((p) => [p.key, p.since])).toEqual([["gonzalo@people.test", shows]]);
    expect((await client.call("people.search", { query: "gonz" })).hits.map((h) => [h.key, h.open])).toEqual([["gonzalo@people.test", 1]]);
  });

  it("a person's items: what's open now, longest waiting first, then what's put off", async () => {
    const { client, raw, from } = await setup();
    const newer = await from("Ana", "ana@people.test");
    const older = await from("Ana", "ana@people.test");
    raw.run("UPDATE threads SET waiting_since = ? WHERE id = ?", NOW - 5 * DAY, older);
    raw.run("UPDATE threads SET waiting_since = ? WHERE id = ?", NOW - 2 * DAY, newer);
    const page = (await client.call("people.person", { email: "ana@people.test" }))!;
    expect(page.items.map((i) => (i.kind === "today" ? i.item.thread.id : 0))).toEqual([older, newer]);
  });

  it("the grouping is read again after What matters changes, not before", async () => {
    const { backend, client, from } = await setup();
    await from("Ana", "ana@people.test");
    expect((await client.call("people.list", {})).open).toHaveLength(1);
    await from("Bob", "bob@people.test");
    // kept: nothing said What matters changed
    expect((await client.call("people.list", {})).open).toHaveLength(1);
    backend.today.changed();
    expect((await client.call("people.list", {})).open).toHaveLength(2);
  });
});

describe("everyone and the search", () => {
  it("everyone you've written to (the open ones too, at their places), never yourself; the search finds anyone by name or domain", async () => {
    const { backend, client, from, to } = await setup();
    await to("Marco", "marco@greenway.studio");
    await to("Ana", "ana@people.test");
    await to("Me again", "me+notes@terno.test");
    // an alias you send from (the index learns it from your sent mail): never a person here
    await backend.store.sync.ingest([msg({ accountId: 1, date: NOW - 3 * DAY, from: { name: "Me", email: "alias@other.test" }, to: [{ name: "Marco", email: "marco@greenway.studio" }], subject: "From my alias", providerMsgId: "alias-1", isSent: true, isRead: true })], { applyFilters: false, now: NOW, classifier: null });
    await backend.store.sync.ingest([msg({ accountId: 1, date: NOW - 3 * DAY, from: { name: "Ana", email: "ana@people.test" }, to: [{ name: "Me", email: "alias+x@other.test" }], subject: "To my alias", providerMsgId: "alias-2" })], { applyFilters: false, now: NOW, classifier: null });
    await from("Ana", "ana@people.test");
    await from("Priya", "priya@greenway.studio", { waiting: false });
    expect(await client.call("people.ready", {})).toEqual({ index: "ready" });
    const list = await client.call("people.list", {});
    expect(list.index).toBe("ready");
    expect(list.open.map((p) => p.key)).toEqual(["ana@people.test"]);
    expect(list.everyone!.map((p) => p.email).sort()).toEqual(["ana@people.test", "marco@greenway.studio"]);
    // Everyone isn't sent again while it's the version the renderer holds
    const again = await client.call("people.list", { known: list.everyoneVersion });
    expect(again.everyone).toBeUndefined();
    expect(again.open.map((p) => p.key)).toEqual(["ana@people.test"]);
    // and you never get a page of your own
    expect(await client.call("people.person", { email: "me+notes@terno.test" })).toBeNull();
    const found = await client.call("people.search", { query: "greenway" });
    expect(found.hits.map((h) => h.email).sort()).toEqual(["marco@greenway.studio", "priya@greenway.studio"]);
    const anaHit = (await client.call("people.search", { query: "ana" })).hits[0]!;
    expect(anaHit.key).toBe("ana@people.test");
    expect(anaHit.open).toBeGreaterThan(0);
    expect((await client.call("people.search", { query: "me" })).hits.map((h) => h.email)).not.toContain("me+notes@terno.test");
    expect((await client.call("people.search", { query: "alias" })).hits.map((h) => h.email)).toEqual([]);
  });
});

describe("only people (owner, after the QA panel)", () => {
  it("a no-reply or a service's receipts, mail marked as spam, one you said isn't a person: never in the search, Everyone or Open", async () => {
    const { backend, client, from, to } = await setup();
    await from("Figma", "no-reply@figma.com", { waiting: false });
    await from("Stripe", "receipts@stripe.com", { waiting: false });
    // a role address you've written to is someone's (plan 278's rule)
    await to("Acme support", "support@acme.test");
    await to("Spammy", "deals@spammy.test");
    await to("Rita", "rita@people.test");
    await from("Rita", "rita@people.test");
    await client.call("people.ready", {});
    const hits = async (query: string) => (await client.call("people.search", { query })).hits.map((h) => h.email);
    expect(await hits("figma")).toEqual([]);
    expect(await hits("stripe")).toEqual([]);
    expect(await hits("support")).toEqual(["support@acme.test"]);
    expect(await hits("spammy")).toEqual(["deals@spammy.test"]);
    // mail from them marked as spam: they're out
    (backend.autocomplete as unknown as { contacts: { markSpam(e: string[]): void } }).contacts.markSpam(["deals@spammy.test"]);
    expect(await hits("spammy")).toEqual([]);
    expect((await client.call("people.list", {})).everyone!.map((p) => p.email)).not.toContain("deals@spammy.test");
    // you said Rita isn't a person: out of Open, Everyone and the search; said she is again, back
    expect((await client.call("people.list", {})).open.map((p) => p.key)).toEqual(["rita@people.test"]);
    await client.call("people.setRule", { email: "rita@people.test", name: "Rita", person: false });
    const without = await client.call("people.list", {});
    expect(without.open).toEqual([]);
    expect(without.everyone!.map((p) => p.email)).not.toContain("rita@people.test");
    expect(await hits("rita")).toEqual([]);
    await client.call("people.setRule", { email: "receipts@stripe.com", name: "Stripe", person: true });
    expect(await hits("stripe")).toEqual(["receipts@stripe.com"]);
  });

  it("whose domain's icon may be asked for (the owner, 2026-12-18): someone you've written to or with something open, pinned or not; never a stranger, nor one marked as spam", async () => {
    const { backend, client, from, to } = await setup();
    await to("Rita", "rita@people.test");
    await from("Ana", "ana@open.test");
    const { account: work } = await backend.store.accounts.create({ kind: "gmail", email: "me@work.test", displayName: "Work", color: "brown", now: 0 });
    await from("Ana", "ana@open.test", { waiting: false, over: { accountId: work.id } });
    // only copied on a group email: they have a conversation, but neither of you wrote to the other
    await from("Rita", "rita@people.test", { waiting: false, over: { cc: [{ name: "Vic", email: "vic@copied.test" }] } });
    await to("Spammy", "deals@spammy.test");
    await client.call("people.ready", {});
    const everyone = ["rita@people.test", "ana@open.test", "vic@copied.test", "deals@spammy.test", "nobody@stranger.test"];
    for (const email of everyone) await client.call("people.pin", { email, name: "", on: true });
    (backend.autocomplete as unknown as { contacts: { markSpam(e: string[]): void } }).contacts.markSpam(["deals@spammy.test"]);
    const pages = async () => {
      const out: string[] = [];
      for (const email of everyone) if ((await client.call("people.person", { email }))?.site) out.push(email);
      return out;
    };
    const pinned = async () => (await client.call("people.list", {})).pinned!.filter((p) => p.site).map((p) => p.email).sort();
    expect((await client.call("people.person", { email: "vic@copied.test" }))!.conversations).toHaveLength(1);
    expect(await pages()).toEqual(["rita@people.test", "ana@open.test"]);
    expect(await pinned()).toEqual(["ana@open.test", "rita@people.test"]);
    // a search says the same, even in an account where nothing's open with them (Codex code review)
    const hit = async (query: string, accounts?: number[]) => (await client.call("people.search", { query, ...(accounts && { filter: { accounts } }) })).hits.map((h) => [h.email, h.open, h.site === true]);
    expect(await hit("ana")).toEqual([["ana@open.test", 1, true]]);
    expect(await hit("ana", [work.id])).toEqual([["ana@open.test", 0, true]]);
    expect(await hit("vic")).toEqual([["vic@copied.test", 0, false]]);
  });

  it("Everyone is sent again when a rule changes, though the renderer holds the index's version (Codex review)", async () => {
    const { client, to } = await setup();
    await to("Rita", "rita@people.test");
    await client.call("people.ready", {});
    const first = await client.call("people.list", {});
    expect(first.everyone!.map((p) => p.email)).toContain("rita@people.test");
    await client.call("people.setRule", { email: "rita@people.test", name: "Rita", person: false });
    const without = await client.call("people.list", { known: first.everyoneVersion });
    expect(without.everyone?.map((p) => p.email)).not.toContain("rita@people.test");
    await client.call("people.removeRule", { email: "rita@people.test" });
    const back = await client.call("people.list", { known: without.everyoneVersion });
    expect(back.everyone?.map((p) => p.email)).toContain("rita@people.test");
  });

  it("a role address is a person once you've written to it under any tag, as the facts judge it (Codex review)", async () => {
    const { client, from, to } = await setup();
    await to("Acme support", "support+ticket-12@acme.test");
    await from("Acme support", "support@acme.test");
    await client.call("people.ready", {});
    expect((await client.call("people.list", {})).open.map((p) => p.email)).toEqual(["support@acme.test"]);
  });
});

describe("one person", () => {
  it("their page marks which conversations they wrote in (a group email they were only on, not)", async () => {
    const { client, from } = await setup();
    const theirs = await from("Ana", "ana@people.test", { waiting: false });
    const group = await from("Björn", "bjorn@people.test", { waiting: false, over: { to: [{ name: "Me", email: "me@terno.test" }, { name: "Ana", email: "ana@people.test" }] } });
    const page = (await client.call("people.person", { email: "ana@people.test" }))!;
    expect(page.conversations.map((t) => t.id).sort()).toEqual([theirs, group].sort());
    expect(page.wrote).toEqual([theirs]);
  });

  it("a tagged address's own mail is theirs (Codex review)", async () => {
    const { client, from } = await setup();
    const theirs = await from("Ana", "ana+work@people.test", { waiting: false });
    expect((await client.call("people.person", { email: "ana+work@people.test" }))!.wrote).toEqual([theirs]);
  });

  it("a promise put off with Later stays on their page, saying when it's back", async () => {
    const { backend, client, account } = await setup({ followups: true });
    const m = msg({ accountId: account.id, from: { name: "Me", email: account.email }, to: [{ name: "Ana", email: "ana@people.test" }], isSent: true, inInbox: true, date: NOW - DAY, providerMsgId: "p-1", subject: "The deck" });
    const r = await backend.store.sync.ingest([m], { applyFilters: false, now: NOW, classifier: null, liveSent: { wanted: true } });
    const thread = await threadOf(backend.store, "p-1");
    await backend.store.followups.finish({ messageId: r.inserted[0]!, threadId: thread, fromScan: false, now: NOW, kept: [], model: "m", provider: "p", promptVersion: 1, clearGeneration: backend.store.followups.clearGeneration(), rows: [{ kind: "promise", item: 0, text: "send the deck", quote: "I'll send it", personName: "Ana", personEmail: "ana@people.test", dueAt: NOW - 1000, dated: false }] });
    backend.today.changed();
    const before = (await client.call("people.person", { email: "ana@people.test" }))!;
    expect(before.items.map((i) => i.kind === "today" && i.item.why.kind)).toEqual(["promise"]);
    const row = (await backend.store.followups.ofThread(thread))[0]!;
    await client.call("followups.act", { id: row.id, revision: row.revision, action: "later", dueAt: NOW + 3 * DAY });
    const after = (await client.call("people.person", { email: "ana@people.test" }))!;
    expect(after.items).toHaveLength(1);
    expect(after.items[0]!.kind === "today" && after.items[0]!.item.why.back).toBe(NOW + 3 * DAY);
  });

  it("the card's Last time: the newest conversation other than the one open, its summary of that one; the page reads none", async () => {
    const { backend, client, from } = await setup();
    const older = await from("Ana", "ana@people.test", { waiting: false });
    const newer = await from("Ana", "ana@people.test", { waiting: false });
    const read = vi.spyOn(backend.today, "summaryLine").mockResolvedValue({ summary: "Agreed on two milestones." });
    const card = (await client.call("people.person", { email: "ana@people.test", conversations: 2, except: newer }))!;
    expect(card).toMatchObject({ lastBetween: older, lastSummary: "Agreed on two milestones.", lastSummaryOf: older });
    expect(read).toHaveBeenCalledWith(older);
    read.mockClear();
    const page = (await client.call("people.person", { email: "ana@people.test" }))!;
    expect(page.lastSummaryOf).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });

  it("the card's Last time says whether you wrote it: never you for someone else's email they were on", async () => {
    const { client, from, to } = await setup();
    const open = await from("Ana", "ana@people.test", { waiting: false });
    // Björn wrote last, Ana on it: not you
    await from("Björn", "bjorn@people.test", { waiting: false, over: { to: [{ name: "Ana", email: "ana@people.test" }], date: NOW - 3 * DAY } });
    // (nor is it the last time you and Ana wrote each other: the card shows none, rather than Björn's, r06)
    const before = (await client.call("people.person", { email: "ana@people.test", conversations: 2, except: open }))!;
    expect(before.lastFromMe).toBeUndefined();
    expect(before.lastBetween).toBeUndefined();
    // you wrote her since
    const sent = await to("Ana", "ana@people.test");
    const card = (await client.call("people.person", { email: "ana@people.test", conversations: 3, except: open }))!;
    expect(card.lastBetween).toBe(sent);
    expect(card.lastFromMe).toBe(true);
  });

  it("each address's Last email is its page's: its newest conversation, never one in Trash", async () => {
    const { client, raw, from } = await setup();
    const older = await from("Ana", "ana@people.test", { waiting: false });
    const binned = await from("Ana", "ana@people.test", { waiting: false });
    raw.run("UPDATE threads SET in_trash = 1, in_inbox = 0 WHERE id = ?", binned);
    const page = (await client.call("people.person", { email: "ana@people.test" }))!;
    expect(page.conversations[0]!.id).toBe(older);
    const { last } = await client.call("people.lastEmails", { emails: ["ana@people.test", "nobody@people.test"] });
    expect(last).toEqual({ "ana@people.test": page.conversations[0]!.lastDate, "nobody@people.test": 0 });
  });

  it("their open items and recent conversations, never Spam or Trash, with whether there are more", async () => {
    const { client, raw, from } = await setup();
    const open = await from("Ana", "ana@people.test");
    const binned = await from("Ana", "ana@people.test", { waiting: false });
    raw.run("UPDATE threads SET in_trash = 1, in_inbox = 0 WHERE id = ?", binned);
    for (let i = 0; i < 3; i++) await from("Ana", "ana@people.test", { waiting: false });
    const page = (await client.call("people.person", { email: "ana@people.test", conversations: 2 }))!;
    expect(page.items).toHaveLength(1);
    expect(page.conversations).toHaveLength(2);
    expect(page.conversations.map((t) => t.id)).not.toContain(binned);
    expect(page.more).toBe(true);
    const all = (await client.call("people.person", { email: "ana@people.test" }))!;
    expect(all.conversations.map((t) => t.id)).toContain(open);
    expect(all.conversations.map((t) => t.id)).not.toContain(binned);
    expect(all.more).toBe(false);
  });
});

describe("whom an item is between you and", () => {
  const thread = { id: 1, fromName: "Gary", fromEmail: "gary@utility.test" } as never;
  it("a promise's person, a waiting conversation's sender, a person's request; a bill from a stranger is nobody's", () => {
    expect(personOf({ id: "p:1", thread, why: { kind: "promise", personEmail: "tom@x.test", personName: "Tom" } } as never, () => false)).toEqual({ email: "tom@x.test", name: "Tom" });
    expect(personOf({ id: "w:1", thread, why: { kind: "waiting" } } as never, () => false)).toEqual({ email: "gary@utility.test", name: "Gary" });
    const dated = (kind: string) => ({ id: "d:1", thread, why: { kind: "dated", item: { kind } }, from: { name: "Margaret", email: "m@insure.test" } }) as never;
    expect(personOf(dated("ask"), () => false)).toEqual({ name: "Margaret", email: "m@insure.test" });
    expect(personOf(dated("pay"), () => false)).toBeNull();
    expect(personOf(dated("pay"), (e) => e === "m@insure.test")).toEqual({ name: "Margaret", email: "m@insure.test" });
    expect(personOf({ id: "r:1", thread, why: { kind: "reminder" } } as never, () => true)).toBeNull();
  });
});

describe("People's filter (plan 287)", () => {
  /** a second account, and mail in it: from someone (waiting on you or not), or to someone */
  async function second(t: Awaited<ReturnType<typeof setup>>) {
    const { account } = await t.backend.store.accounts.create({ kind: "gmail", email: "work@terno.test", displayName: "Work", color: "brown", now: 0 });
    let n = 0;
    const me = { name: "Me", email: account.email };
    const from = (name: string, email: string, o: { waiting?: boolean; date?: number } = {}) => t.from(name, email, { waiting: o.waiting, over: { accountId: account.id, to: [me], ...(o.date ? { date: o.date } : {}) } });
    const to = async (name: string, email: string, date = NOW - 2 * DAY) => {
      const id = `ws-${n++}`;
      await t.backend.store.sync.ingest([msg({ accountId: account.id, date, from: me, to: [{ name, email }], subject: `To ${name}`, providerMsgId: id, isSent: true, isRead: true })], { applyFilters: false, now: NOW, classifier: null });
      return threadOf(t.backend.store, id);
    };
    return { work: account, from, to };
  }
  const ids = (list: readonly { email: string }[] | undefined) => (list ?? []).map((p) => p.email).sort();
  const threads = (p: { items: readonly PersonItemLike[] } | undefined) => (p?.items ?? []).map((i) => (i.kind === "today" ? i.item.thread.id : i.thread.id)).sort();
  type PersonItemLike = { kind: "today"; item: { thread: { id: number } } } | { kind: "awaiting"; thread: { id: number } };

  it("by account: Open's items, Everyone, the search, the page and the last emails are those accounts'; one gone is every account", async () => {
    const t = await setup();
    const w = await second(t);
    const ana1 = await t.from("Ana", "ana@people.test");
    const ana2 = await w.from("Ana", "ana@people.test");
    await w.from("Bob", "bob@people.test");
    await t.to("Marco", "marco@people.test");
    await w.to("Zoe", "zoe@people.test");
    expect(await t.client.call("people.ready", {})).toEqual({ index: "ready" });
    const home = { accounts: [t.account.id] };
    const work = { accounts: [w.work.id] };

    const inWork = await t.client.call("people.list", { filter: work });
    expect(inWork.open.map((p) => p.key).sort()).toEqual(["ana@people.test", "bob@people.test"]);
    expect(threads(inWork.open.find((p) => p.key === "ana@people.test"))).toEqual([ana2]);
    expect(ids(inWork.everyone)).toEqual(["zoe@people.test"]);
    const inHome = await t.client.call("people.list", { filter: home });
    expect(inHome.open.map((p) => p.key)).toEqual(["ana@people.test"]);
    expect(threads(inHome.open[0])).toEqual([ana1]);
    expect(ids(inHome.everyone)).toEqual(["marco@people.test"]);
    // both, and an account that's gone (as none: every account)
    expect(ids((await t.client.call("people.list", { filter: { accounts: [t.account.id, w.work.id] } })).everyone)).toEqual(["marco@people.test", "zoe@people.test"]);
    expect(ids((await t.client.call("people.list", { filter: { accounts: [999] } })).everyone)).toEqual(["marco@people.test", "zoe@people.test"]);
    // plan 356: an empty list asked for (every account out of the all-accounts Inbox) is nobody
    expect(await t.client.call("people.list", { filter: { accounts: [] } })).toMatchObject({ open: [], everyone: [] });
    expect((await t.client.call("people.search", { query: "people.test", filter: { accounts: [] } })).hits).toEqual([]);
    expect(await t.client.call("people.person", { email: "ana@people.test", filter: { accounts: [] } })).toBeNull();

    // the search finds whoever was seen in those accounts, each with what's open there
    const found = await t.client.call("people.search", { query: "people.test", filter: home });
    expect(ids(found.hits)).toEqual(["ana@people.test", "marco@people.test"]);
    expect(found.hits.find((h) => h.key === "ana@people.test")!.open).toBe(1);

    // the page: its items and conversations of those accounts; New message's account is the newest shown's
    const page = (await t.client.call("people.person", { email: "ana@people.test", filter: work }))!;
    expect(threads(page)).toEqual([ana2]);
    expect(page.conversations.map((c) => c.id)).toEqual([ana2]);
    const whole = (await t.client.call("people.person", { email: "ana@people.test" }))!;
    expect(whole.conversations.map((c) => c.id).sort()).toEqual([ana1, ana2].sort());
    const { last } = await t.client.call("people.lastEmails", { emails: ["ana@people.test", "marco@people.test"], filter: work });
    expect(last["ana@people.test"]).toBe(page.conversations[0]!.lastDate);
    expect(last["marco@people.test"]).toBe(0);
  });

  it("by date: whose last email is recent enough, Open and Everyone alike; a person's items aren't filtered by it", async () => {
    const t = await setup();
    const w = await second(t);
    // Ana: last email from Work, 20 days ago (waiting on you); Bob: Work, 2 days ago; Cara: written from Work 60 days ago
    const ana = await w.from("Ana", "ana@people.test", { date: NOW - 20 * DAY });
    await w.from("Bob", "bob@people.test", { date: NOW - 2 * DAY });
    await w.to("Cara", "cara@people.test", NOW - 60 * DAY);
    await w.to("Bob", "bob@people.test", NOW - 3 * DAY);
    await t.client.call("people.ready", {});
    const week = await t.client.call("people.list", { filter: { within: "week" } });
    expect(week.open.map((p) => p.key)).toEqual(["bob@people.test"]);
    expect(ids(week.everyone)).toEqual(["bob@people.test"]);
    const month = await t.client.call("people.list", { filter: { within: "month" } });
    expect(month.open.map((p) => p.key).sort()).toEqual(["ana@people.test", "bob@people.test"]);
    expect(ids(month.everyone)).toEqual(["bob@people.test"]);
    expect(ids((await t.client.call("people.list", { filter: { within: "quarter" } })).everyone)).toEqual(["bob@people.test", "cara@people.test"]);
    // her page is hers whole (the date chooses who's listed)
    expect(threads((await t.client.call("people.person", { email: "ana@people.test", filter: { within: "week" } }))!)).toEqual([ana]);
    // the search within the date
    expect(ids((await t.client.call("people.search", { query: "people.test", filter: { within: "week" } })).hits)).toEqual(["bob@people.test"]);
  });

  it("a page in two accounts is one search: the newest of both, with whether there are more (Codex code review)", async () => {
    const t = await setup();
    const w = await second(t);
    for (let i = 0; i < 3; i++) await t.from("Ana", "ana@people.test", { waiting: false });
    for (let i = 0; i < 3; i++) await w.from("Ana", "ana@people.test", { waiting: false });
    const both = { accounts: [t.account.id, w.work.id] };
    const page = (await t.client.call("people.person", { email: "ana@people.test", conversations: 4, filter: both }))!;
    expect(page.conversations).toHaveLength(4);
    expect(new Set(page.conversations.map((c) => c.accountId))).toEqual(new Set([t.account.id, w.work.id]));
    expect(page.more).toBe(true);
    expect((await t.client.call("people.person", { email: "ana@people.test", conversations: 6, filter: both }))!.more).toBe(false);
  });

  it("the date's cutoff is the hour's: a contact at its edge is in a fresh read and a held one alike (Codex code review)", async () => {
    const t = await setup();
    // written to 7 days ago less 5 minutes: inside Past week at 9:00, past its exact edge at 9:10
    await t.backend.store.sync.ingest([msg({ accountId: t.account.id, date: NOW - 7 * DAY + 5 * 60_000, from: { name: "Me", email: t.account.email }, to: [{ name: "Edge", email: "edge@people.test" }], subject: "Edge", providerMsgId: "edge-last", isSent: true, isRead: true })], { applyFilters: false, now: NOW, classifier: null });
    await t.client.call("people.ready", {});
    const week = { within: "week" as const };
    const first = await t.client.call("people.list", { filter: week });
    expect(ids(first.everyone)).toContain("edge@people.test");
    t.clock.now = NOW + 10 * 60_000;
    expect(ids((await t.client.call("people.list", { filter: week })).everyone)).toContain("edge@people.test");
    expect((await t.client.call("people.list", { known: first.everyoneVersion, filter: week })).everyone).toBeUndefined();
  });

  it("a rule changed while Everyone is read is never stamped on the list made without it (Codex code review)", async () => {
    const t = await setup();
    await t.to("Marco", "marco@people.test");
    await t.client.call("people.ready", {});
    const rules = t.backend.store.facts.rules;
    const list = rules.list.bind(rules);
    // the rules change as they're read, twice (another window's word on someone, landing mid-read): the second time
    // while Everyone's own read of them is on its way
    let reads = 0;
    const spy = vi.spyOn(rules, "list").mockImplementation(async () => {
      const r = await list();
      if (++reads <= 2) t.backend.people.rulesChanged();
      return r;
    });
    const read = await t.client.call("people.list", {});
    spy.mockRestore();
    // the next read with that version reads Everyone again (it was made with the rules before the change)
    expect((await t.client.call("people.list", { known: read.everyoneVersion })).everyone).toBeDefined();
  });

  it("a custom range: Open and Everyone by whose last email falls in it; another end is another Everyone; never with a period", async () => {
    const t = await setup();
    const w = await second(t);
    await w.from("Ana", "ana@people.test", { date: NOW - 20 * DAY });
    await w.from("Bob", "bob@people.test", { date: NOW - 2 * DAY });
    await w.to("Cara", "cara@people.test", NOW - 25 * DAY);
    await w.to("Bob", "bob@people.test", NOW - 3 * DAY);
    await t.client.call("people.ready", {});
    const a = { range: { from: NOW - 30 * DAY, to: NOW - 10 * DAY } };
    const b = { range: { from: NOW - 30 * DAY, to: NOW } };
    const inA = await t.client.call("people.list", { filter: a });
    expect(inA.open.map((p) => p.key)).toEqual(["ana@people.test"]);
    expect(ids(inA.everyone)).toEqual(["cara@people.test"]);
    // A's version asked with B: B's own list; then A again with its version: not sent again
    const inB = await t.client.call("people.list", { known: inA.everyoneVersion, filter: b });
    expect(ids(inB.everyone)).toEqual(["bob@people.test", "cara@people.test"]);
    expect((await t.client.call("people.list", { known: inA.everyoneVersion, filter: a })).everyone).toBeUndefined();
    await expect(t.client.call("people.list", { filter: { within: "week", range: a.range } })).rejects.toThrow();
    await expect(t.client.call("people.list", { filter: { range: { from: NOW, to: NOW - DAY } } })).rejects.toThrow();
  });

  it("Everyone's version is per filter: two windows on two filters don't make each other send it again", async () => {
    const t = await setup();
    const w = await second(t);
    await t.to("Marco", "marco@people.test");
    await w.to("Zoe", "zoe@people.test");
    await t.client.call("people.ready", {});
    const a = await t.client.call("people.list", { filter: { accounts: [t.account.id] } });
    const b = await t.client.call("people.list", { filter: { accounts: [w.work.id] } });
    expect(a.everyoneVersion).not.toBe(b.everyoneVersion);
    expect((await t.client.call("people.list", { known: a.everyoneVersion, filter: { accounts: [t.account.id] } })).everyone).toBeUndefined();
    expect((await t.client.call("people.list", { known: b.everyoneVersion, filter: { accounts: [w.work.id] } })).everyone).toBeUndefined();
    // another filter's version is no answer to this one
    expect(ids((await t.client.call("people.list", { known: a.everyoneVersion, filter: { accounts: [w.work.id] } })).everyone)).toEqual(["zoe@people.test"]);
  });
});

describe("people pinned to the top (plan 456)", () => {
  it("one person at a time, atomically: first, once per person, back where they were on Undo; past the cap refused; every window hears it", async () => {
    const t = await setup();
    const heard: number[] = [];
    t.client.on("settings", (s) => heard.push(s.peoplePinned.length));
    const pin = (email: string, on = true, at?: number) => t.client.call("people.pin", { email, name: email.split("@")[0]!, on, ...(at !== undefined && { at }) });
    expect((await pin("ana@people.test")).pins.map((p) => p.email)).toEqual(["ana@people.test"]);
    expect((await pin("bob@people.test")).pins.map((p) => p.email)).toEqual(["bob@people.test", "ana@people.test"]);
    // the same person however spelled: kept where they are
    expect(await pin("Ana+news@People.test")).toEqual({ pins: [{ email: "bob@people.test", name: "bob" }, { email: "ana@people.test", name: "ana" }], at: 1, changed: false });
    // unpinned: where they were, the record itself (for Undo); Undo puts them back there, one pinned meanwhile kept
    expect(await pin("ana+other@people.test", false)).toMatchObject({ at: 1, changed: true, pin: { email: "ana@people.test", name: "ana" } });
    expect(await pin("ana@people.test", false)).toMatchObject({ at: -1, changed: false });
    await pin("cy@people.test");
    expect((await pin("ana@people.test", true, 1)).pins.map((p) => p.email)).toEqual(["cy@people.test", "ana@people.test", "bob@people.test"]);
    await expect.poll(() => heard.at(-1)).toBe(3);
    for (let i = 3; i < PEOPLE_PINNED_MAX; i++) await pin(`p${i}@people.test`);
    await expect(pin("one-more@people.test")).rejects.toThrow(`You can pin up to ${PEOPLE_PINNED_MAX} people`);
    // a whole list (an import, another device) through the one normalizer: valid, once per person, at most the cap
    const s = await t.client.call("settings.update", { peoplePinned: [{ email: "x@people.test", name: "  X  " }, { email: "X@people.test", name: "again" }, { email: "nope", name: "" }] });
    expect(s.peoplePinned).toEqual([{ email: "x@people.test", name: "X" }]);
  });

  it("the list says who's pinned: never you, nobody in a filter of no account, what's open with them whatever its date", async () => {
    const t = await setup();
    const ana = await t.from("Ana Ruiz", "ana@people.test", { over: { date: NOW - 20 * DAY } });
    await t.to("Marco", "marco@people.test");
    await t.client.call("people.ready", {});
    // (Ana pinned as another spelling of her address: her row keeps it, Codex code review)
    for (const email of ["ana+work@people.test", "me@terno.test", "zoe@people.test"]) await t.client.call("people.pin", { email, name: "", on: true });
    const list = await t.client.call("people.list", { filter: { within: "week" } });
    // Ana's last email is older than the week: out of Open, still pinned with what's open with her
    expect(list.open.map((p) => p.key)).not.toContain("ana@people.test");
    expect(list.pinned!.map((p) => [p.key, p.name, p.open?.items.length ?? 0])).toEqual([
      ["zoe@people.test", "zoe@people.test", 0],
      ["ana@people.test", "Ana Ruiz", 1],
    ]);
    expect(list.pinned![1]!.open!.items[0]).toMatchObject({ kind: "today", item: { thread: { id: ana } } });
    expect(list.pinned![1]!.email).toBe("ana+work@people.test");
    expect(list.pinnedOut).toEqual(["me@terno.test"]);
    expect(await t.client.call("people.list", { filter: { accounts: [] } })).toMatchObject({ pinned: [], pinnedOut: ["zoe@people.test", "me@terno.test", "ana@people.test"] });
  });
});

describe("plan 456 (Codex critique #5): an export carries the pins, and its import brings them back", () => {
  it("round trip", async () => {
    const a = await setup();
    await a.client.call("people.pin", { email: "ana@people.test", name: "Ana", on: true });
    const file = await exportMailbox(a.backend);
    expect(file.settings.peoplePinned).toEqual([{ email: "ana@people.test", name: "Ana" }]);
    const b = await setup();
    await importMailbox(b.backend, JSON.parse(JSON.stringify(file)));
    expect((await b.client.call("app.bootstrap", {})).settings.peoplePinned).toEqual([{ email: "ana@people.test", name: "Ana" }]);
  });
});

describe("plan 559: people followups check reads feature flags without secrets", () => {
  it("reads one settings row and zero secrets on warm open(), omits owed items when hideAi is true, and requires strict boolean enabled", async () => {
    const t = await setup({ provider: "none" });
    setSetting(sqlDb(t.backend.store), "app", {
      localMailVersion: 1,
      ai: { provider: "fake", profiles: { fake: { model: "demo" } } },
      followups: { enabled: true, enabledAt: null, nudgeAfterDays: 3 },
    });
    const cara = await t.from("Cara", "cara@people.test", { waiting: false });
    t.owed(cara, "Cara", "cara@people.test");

    const open = (t.backend.people as unknown as { open(): Promise<{ email: string }[]> }).open.bind(t.backend.people);
    expect((await open()).map((p) => p.email)).toContain("cara@people.test");

    const db = sqlDb(t.backend.store);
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

    await open();
    for (const s of spies) s.mockRestore();
    expect(settingsKeys).toEqual(["app"]);
    expect(secretNames).toEqual([]);
    expect(totalSql).toBe(1);

    // hideAi hides owed items
    setSetting(db, "app", {
      localMailVersion: 1,
      ai: { provider: "fake", profiles: { fake: { model: "demo" } } },
      followups: { enabled: true, enabledAt: null, nudgeAfterDays: 3 },
      hideAi: true,
    });
    expect(await open()).toEqual([]);

    // malformed persisted followups (string "false" or null) must not enable owed rows
    for (const malformed of [null, { enabled: "false" }, {}]) {
      setSetting(db, "app", {
        localMailVersion: 1,
        ai: { provider: "fake", profiles: { fake: { model: "demo" } } },
        followups: malformed,
      });
      expect(await open()).toEqual([]);
    }
  });
});

describe("plan 565: people.lastEmails batches through store.threads.lastDatesByEmail", () => {
  for (const instantSearch of [true, false] as const) {
    it(`60 emails (30 matched, 30 unmatched) with instantSearch=${instantSearch}: 1 lastDatesByEmail, 0 searchText, 2 scope queries, 0 pendingBodies, 0 SUMMARY_COLUMNS`, async () => {
      const dir = mkdtempSync(join(tmpdir(), "terno-people-565-"));
      const backend = new Backend({
        dbPath: join(dir, "a.db"),
        version: "t",
        cipher: plaintextCipher,
        providers: demoRegistry,
        autoSync: false,
        demoAi: true,
        instantSearch,
        now: () => NOW,
      });
      await backend.store.ready;
      cleanups.push(async () => {
        await backend.stop();
        rmSync(dir, { recursive: true, force: true });
      });
      const [c, s] = createMemoryTransportPair();
      backend.connect(s, { clientId: "r", origin: "renderer" });
      const client = new RpcClient(c);
      const { account } = await backend.store.accounts.create({ kind: "gmail", email: "me@terno.test", displayName: "Me", color: "brown", now: 0 });
      await client.call("settings.update", { ai: { provider: "fake", model: "demo" } });

      const me = { name: "Me", email: account.email };
      await backend.store.sync.ingest(
        Array.from({ length: 30 }, (_, i) =>
          msg({
            accountId: account.id,
            date: NOW - DAY + i * 1000,
            from: { name: `Sender ${i}`, email: `sender${i}@people.test` },
            to: [me],
            subject: `Hello ${i}`,
            providerMsgId: `b565-${i}`,
          }),
        ),
        { applyFilters: false, now: NOW, classifier: null },
      );
      if (instantSearch) {
        const instant = (backend.store as unknown as { instant: { settled(): Promise<boolean> } }).instant;
        expect(await instant.settled()).toBe(true);
      }

      const emails = [
        ...Array.from({ length: 30 }, (_, i) => `sender${i}@people.test`),
        ...Array.from({ length: 30 }, (_, i) => `missing${i}@people.test`),
      ];

      const searchTextSpy = vi.spyOn(backend.store.threads, "searchText");
      const batchSpy = vi.spyOn(backend.store.threads, "lastDatesByEmail");
      const db = sqlDb(backend.store);
      const sqls: string[] = [];
      const origGet = db.get.bind(db);
      const origAll = db.all.bind(db);
      const origRun = db.run.bind(db);
      const origExec = db.exec.bind(db);
      const dbSpies = [
        vi.spyOn(db, "get").mockImplementation((sql, ...p) => { sqls.push(sql); return origGet(sql, ...p); }),
        vi.spyOn(db, "all").mockImplementation((sql, ...p) => { sqls.push(sql); return origAll(sql, ...p); }),
        vi.spyOn(db, "run").mockImplementation((sql, ...p) => { sqls.push(sql); return origRun(sql, ...p); }),
        vi.spyOn(db, "exec").mockImplementation((sql) => { sqls.push(sql); return origExec(sql); }),
      ];

      const { last } = await client.call("people.lastEmails", { emails });

      for (const spy of dbSpies) spy.mockRestore();
      expect(batchSpy).toHaveBeenCalledTimes(1);
      expect(searchTextSpy).toHaveBeenCalledTimes(0);

      for (let i = 0; i < 30; i++) {
        expect(last[`sender${i}@people.test`]).toBe(NOW - DAY + i * 1000);
        expect(last[`missing${i}@people.test`]).toBe(0);
      }

      const loadScopeQueries = sqls.filter((q) => q === "SELECT id, email, display_name FROM accounts" || q === "SELECT id, name FROM categories");
      const pendingBodies = sqls.filter((q) => q.includes("body_state != 'full'"));
      const summaryCols = sqls.filter((q) => q.includes("AS has_spam") || q.includes("group_concat(category_id)"));
      expect(loadScopeQueries).toHaveLength(2);
      expect(pendingBodies).toHaveLength(0);
      expect(summaryCols).toHaveLength(0);

      // Empty filter accounts returns {} without querying the store
      batchSpy.mockClear();
      expect(await client.call("people.lastEmails", { emails: ["sender0@people.test"], filter: { accounts: [] } })).toEqual({ last: {} });
      expect(batchSpy).toHaveBeenCalledTimes(0);

      // Duplicates are deduped before reaching the store
      const dup = await client.call("people.lastEmails", { emails: ["sender0@people.test", "sender0@people.test", "missing0@people.test"] });
      expect(dup.last).toEqual({ "sender0@people.test": NOW - DAY, "missing0@people.test": 0 });
      expect(batchSpy).toHaveBeenLastCalledWith(["sender0@people.test", "missing0@people.test"], { now: NOW });

      // Prototype property names (both matched and zero-filled) stay safe own properties
      await backend.store.sync.ingest(
        [msg({ accountId: account.id, date: NOW, from: { name: "Dev", email: "dev@people.test" }, to: [me], subject: "constructor note", providerMsgId: "b565-proto" })],
        { applyFilters: false, now: NOW, classifier: null },
      );
      if (instantSearch) {
        const instant = (backend.store as unknown as { instant: { settled(): Promise<boolean> } }).instant;
        expect(await instant.settled()).toBe(true);
      }
      const proto = await backend.people.lastEmails(["constructor", "__proto__", "toString"]);
      expect(Object.getOwnPropertyDescriptor(proto.last, "constructor")?.value).toBe(NOW);
      expect(Object.getOwnPropertyDescriptor(proto.last, "__proto__")?.value).toBe(0);
      expect(Object.getOwnPropertyDescriptor(proto.last, "toString")?.value).toBe(0);

      batchSpy.mockRestore();
      searchTextSpy.mockRestore();
    });
  }
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CalendarEventDraft } from "@terno/core";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import type { AiTasks } from "@terno/ai";
import { createAccount, sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import { msg } from "@terno/store/conformance";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Backend, plaintextCipher } from "./backend";

// Thursday October 22, 2026, 9:00 in Mexico City
const NOW = Date.UTC(2026, 9, 22, 15);
const ZONE = "America/Mexico_City";
const HOUR = 3_600_000;
const at = (day: number, hour: number, minute = 0) => Date.UTC(2026, 9, day, hour + 6, minute);
const ana = { name: "Ana Ruiz", email: "ana.ruiz@example.org" };
const sam = { name: "Sam", email: "sam@example.com" };
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
  vi.restoreAllMocks();
});

async function setup(o: { calendar?: boolean; ai?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "terno-scheduling-"));
  const backend = new Backend({ dbPath: join(dir, "terno.db"), version: "test", cipher: plaintextCipher, providers: demoRegistry, now: () => NOW, autoSync: false, iconTransport: null, demoAi: true });
  await backend.store.ready;
  const [c, s] = createMemoryTransportPair();
  backend.connect(s, { clientId: "window", origin: "renderer" });
  const client = new RpcClient(c);
  cleanups.push(async () => {
    await backend.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  });
  const account = createAccount(sqlDb(backend.store), { kind: "imap", email: sam.email, displayName: "Sam", color: "brown", providerConfig: { imap: { host: "imap.example.com", port: 993, secure: true, user: sam.email }, smtp: { host: "smtp.example.com", port: 465, secure: true, user: sam.email }, senderName: "Sam", appendToSent: false } }).id;
  if (o.calendar !== false) await client.call("settings.update", { calendarEnabled: true });
  if (o.ai) await client.call("settings.update", { ai: { provider: "fake", model: "demo" } });
  let n = 0;
  let root: string | null = null;
  /** the next message of the conversation, an hour after the last */
  const deliver = async (text: string, over: Partial<Parameters<typeof msg>[0]> = {}) => {
    const id = `m${++n}`;
    await backend.store.sync.ingest([msg({ accountId: account, providerMsgId: id, rfcMessageId: `${id}@x`, subject: n === 1 ? "Design review" : "Re: Design review", from: ana, to: [sam], date: NOW - (20 - n) * HOUR, bodyText: text, ...(root && { inReplyTo: root, references: [root] }), ...over })], { applyFilters: false, now: NOW, classifier: null });
    root ??= `${id}@x`;
    const m = (await backend.store.debug.snapshot()).messages.find((x) => x.providerMsgId === id)!;
    return { threadId: m.threadId as number, messageId: m.id as number };
  };
  const mine = (text: string, over: Partial<Parameters<typeof msg>[0]> = {}) => deliver(text, { from: sam, to: [ana], isSent: true, ...over });
  const read = async (threadId: number, accountIds?: number[]) => (await client.call("scheduling.read", { threadId, zone: ZONE, ...(accountIds && { accountIds }) })).view;
  const save = async (messageId: number, day: number, hour: number, over: Partial<CalendarEventDraft> = {}) => {
    const calendarId = (await client.call("calendar.state", {})).calendars[0]!.id;
    const local = (h: number) => `2026-10-${day}T${String(h).padStart(2, "0")}:00`;
    return (await client.call("calendar.save", { draft: { calendarId, title: "Design review", location: null, notes: null, start: { kind: "zoned", local: local(hour), zone: ZONE }, end: { kind: "zoned", local: local(hour + 1), zone: ZONE }, allDay: false, repeat: null, alerts: [], busy: true, sourceMessageId: messageId, ...over } })).event;
  };
  const connect = (origin: "renderer" | "dev" | "mcp") => {
    const [c2, s2] = createMemoryTransportPair();
    backend.connect(s2, { clientId: origin, origin });
    return new RpcClient(c2);
  };
  return { backend, client, connect, account, deliver, mine, read, save };
}

describe("what a conversation arranges (plan 511)", () => {
  it("an offered time is read on the message that offers it, with the meeting link and who to answer", async () => {
    const t = await setup();
    const { threadId, messageId } = await t.deliver("Hi Sam,\n\nCan we meet next week, Thursday October 29 at 3 PM, to go over the designs? https://meet.google.com/abc-defg-hij\n\nAna");
    expect(await t.read(threadId)).toMatchObject({ threadId, messageId, kind: "proposed", options: [{ startMs: at(29, 15), endMs: null }], answered: false, title: "Design review", meetingUrl: "https://meet.google.com/abc-defg-hij", person: ana, event: null });
  });

  it("says the name a booking is under, never the user's own (plan 523)", async () => {
    // its own words say the time in a table: the AI reads it, the name is the mail's
    const t = await setup({ ai: true });
    const time: AiTasks["readScheduling"] = async (input) => ({ about: "agreed", messageId: input.messages.at(-1)!.id, times: [{ startMs: at(28, 13), endMs: null, window: false, zone: null }], eventId: null, answered: false, sure: true, words: "1:00 PM", place: null, title: null });
    spyOnReading(t.backend, time);
    // a table's cells, as the restaurant sends it
    const booking = (name: string) => {
      const bodyHtml = `<h2>Reservation confirmed</h2><p>Thank you for booking with us.</p><table><tr><td><b>Name</b></td><td>${name}</td></tr><tr><td><b>Party</b></td><td>2 guests</td></tr><tr><td><b>Date</b></td><td>Wednesday, October 28, 2026</td></tr><tr><td><b>Time</b></td><td>1:00 PM</td></tr></table>`;
      return { from: { name: "Contramar Reservations", email: "reservations@example.org" }, subject: "Your reservation at Contramar is confirmed", bodyHtml, bodyText: bodyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() };
    };
    const view = async (on: typeof t, mail: Partial<Parameters<typeof msg>[0]>) => (await on.client.call("scheduling.read", { threadId: (await on.deliver("", mail)).threadId, zone: ZONE, ai: true })).view;
    expect(await view(t, booking("Brandt"))).toMatchObject({ options: [{ startMs: at(28, 13) }], name: "Brandt" });
    const own = await setup({ ai: true });
    spyOnReading(own.backend, time);
    expect(await view(own, { ...booking("Sam Rivers"), to: [{ name: "Sam Rivers", email: sam.email }] })).toMatchObject({ options: [{ startMs: at(28, 13) }], name: null });
    // nor when the mail is to the address alone: the account knows its name (Astra's review)
    const bare = await setup({ ai: true });
    spyOnReading(bare.backend, time);
    await bare.client.call("accounts.update", { id: bare.account, senderName: "Sam Rivers" });
    expect(await view(bare, { ...booking("Sam Rivers"), to: [{ name: "", email: sam.email }] })).toMatchObject({ options: [{ startMs: at(28, 13) }], name: null });
  });

  it("reads mail sent as HTML alone by its lines: what it answers isn't what it says, and its button's link is where they'd meet", async () => {
    const t = await setup();
    const html = (body: string) => ({ bodyText: body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), bodyHtml: body });
    const first = await t.deliver("", html('<div>Hi Sam,</div><div>Can we meet Thursday, October 29 at 3 PM at Cafe Nube?</div><div><a href="https://nam02.safelinks.protection.outlook.com/?url=https%3A%2F%2Fteams.microsoft.com%2Fl%2Fmeetup-join%2Fabc&amp;data=1">Join</a></div>'));
    expect(await t.read(first.threadId)).toMatchObject({ kind: "proposed", options: [{ startMs: at(29, 15) }], place: "Cafe Nube", meetingUrl: "https://teams.microsoft.com/l/meetup-join/abc" });
    const reply = await t.deliver("", html('<div>Sorry, Thursday is gone. Could we do Friday, October 30 at 10 AM?</div><div class="gmail_quote"><div>On Thu, Ana Ruiz &lt;ana.ruiz@example.org&gt; wrote:</div><blockquote>Can we meet Thursday, October 29 at 3 PM?</blockquote></div>'));
    expect(await t.read(first.threadId)).toMatchObject({ messageId: reply.messageId, kind: "proposed", options: [{ startMs: at(30, 10) }] });
    // nothing but history says nothing of its own
    const thanks = await t.deliver("", html('<div>Thanks!</div><blockquote>Could we do Friday, October 30 at 10 AM?</blockquote>'));
    expect((await t.read(first.threadId))?.messageId).not.toBe(thanks.messageId);
  });

  it("says a mail may change what's in the calendar when it can't tell how", async () => {
    const t = await setup();
    const first = await t.deliver("Can we meet Thursday, October 29 at 3 PM?");
    await t.save(first.messageId, 29, 15);
    const later = await t.deliver("We shall have to postpone; I'll come back to you with new dates.");
    expect(await t.read(first.threadId)).toMatchObject({ messageId: later.messageId, kind: "saved", unsure: true });
  });

  it("their yes to the user's time is agreed on their message", async () => {
    const t = await setup();
    await t.mine("Could we do Wednesday, October 28 at 10:00?");
    const { threadId, messageId } = await t.deliver("Works for me, thanks!\n\nOn Wed, Sam <sam@example.com> wrote:\n> Could we do Wednesday, October 28 at 10:00?");
    expect(await t.read(threadId)).toMatchObject({ messageId, kind: "agreed", options: [{ startMs: at(28, 10) }], answered: true });
  });

  it("an event in another Space's calendar isn't this one's to speak of or change (Astra's review)", async () => {
    const t = await setup();
    const { threadId, messageId } = await t.deliver("Can we meet Thursday, October 29 at 3 PM?");
    const { calendarId } = await t.save(messageId, 29, 15);
    const account = (await t.client.call("calendar.state", {})).calendars.find((c) => c.id === calendarId)!.accountId!;
    expect(await t.read(threadId, [account])).toMatchObject({ kind: "saved" });
    expect(await t.read(threadId, [account + 1])).toMatchObject({ kind: "proposed", event: null });
  });

  it("nothing with Calendar off, in Spam or Trash, from Promotions, or to a copy", async () => {
    const ask = "Can we meet Thursday, October 29 at 3 PM?";
    const off = await setup({ calendar: false });
    expect(await off.read((await off.deliver(ask)).threadId)).toBeNull();
    for (const over of [{ isSpam: true, inInbox: false }, { isTrash: true, inInbox: false }, { to: [{ name: "Bo", email: "bo@example.org" }], cc: [sam] }]) {
      const t = await setup();
      expect(await t.read((await t.deliver(ask, over)).threadId)).toBeNull();
    }
  });

  it("a list's mail says only what's booked, and no one reads an answer to a no-reply address", async () => {
    const t = await setup();
    const from = { name: "Clinic", email: "no-reply@clinic.example.org" };
    const { threadId } = await t.deliver("Your appointment with Dr. Patel is confirmed for October 29 at 9:30 AM.", { from, listId: "<clinic.example.org>" });
    expect(await t.read(threadId)).toMatchObject({ kind: "agreed", options: [{ startMs: at(29, 9, 30) }], person: null });
    const other = await setup();
    expect(await other.read((await other.deliver("Can we meet Thursday, October 29 at 3 PM?", { listId: "<team.example.org>" })).threadId)).toBeNull();
  });

  it("an event made from the conversation shows as saved, then as moved, then as cancelled", async () => {
    const t = await setup();
    const first = await t.deliver("Can we meet Thursday, October 29 at 3 PM?");
    const event = await t.save(first.messageId, 29, 15);
    expect(await t.read(first.threadId)).toMatchObject({ messageId: first.messageId, kind: "saved", answered: false, event: { id: event.id, startMs: at(29, 15), endMs: at(29, 16), plain: true } });
    await t.mine("Thursday at 3 works for me.");
    expect(await t.read(first.threadId)).toMatchObject({ kind: "saved", answered: true });
    const moved = await t.deliver("Sorry, can we move our call to Friday, October 30 at 10 AM?");
    expect(await t.read(first.threadId)).toMatchObject({ messageId: moved.messageId, kind: "moved", options: [{ startMs: at(30, 10) }], event: { id: event.id, startMs: at(29, 15) } });
    const gone = await t.deliver("Something came up, I have to cancel our call. Sorry!");
    expect(await t.read(first.threadId)).toMatchObject({ messageId: gone.messageId, kind: "cancelled", options: [], event: { id: event.id } });
    await t.client.call("calendar.delete", { id: event.id });
    expect(await t.read(first.threadId)).toBeNull();
  });

  it("an event that repeats isn't plain, and one already over is gone from the line", async () => {
    const t = await setup();
    const { threadId, messageId } = await t.deliver("The plan is attached.");
    expect(await t.read(threadId)).toBeNull();
    const past = await t.save(messageId, 20, 9);
    expect(await t.read(threadId)).toBeNull();
    await t.client.call("calendar.delete", { id: past.id });
    await t.save(messageId, 29, 9, { repeat: { freq: "weekly", interval: 1 } });
    expect(await t.read(threadId)).toMatchObject({ messageId, kind: "saved", event: { plain: false } });
  });

  it("a change to something never saved here is an offered time", async () => {
    const t = await setup();
    const { threadId } = await t.deliver("Can we move our call to Friday, October 30 at 10 AM?");
    expect(await t.read(threadId)).toMatchObject({ kind: "proposed", options: [{ startMs: at(30, 10) }], event: null });
  });
});

/** what the model was asked, by spying on the tasks `forTask` hands out; `answer` stands in for it */
function spyOnReading(backend: Backend, answer?: AiTasks["readScheduling"]) {
  const seen: Parameters<AiTasks["readScheduling"]>[0][] = [];
  const real = backend.aiService.forTask.bind(backend.aiService);
  vi.spyOn(backend.aiService, "forTask").mockImplementation(async (job, o) => {
    const tasks = await real(job, o);
    return { ...tasks, readScheduling: (input, signal) => (seen.push(input), answer ? answer(input, signal) : tasks.readScheduling(input, signal)) } as AiTasks;
  });
  return seen;
}
const SHOOT = "Hey! call time 6:30am sat at the quarry gate, wrap by 5. bring layers";

describe("what the user's AI reads of an unclear email (plan 514)", () => {
  it("reads one the rules can't settle when the reader asks, once: it's kept for every read after it", async () => {
    const t = await setup({ ai: true });
    const seen = spyOnReading(t.backend);
    const { threadId, messageId } = await t.deliver(SHOOT);
    expect(await t.client.call("scheduling.read", { threadId, zone: ZONE })).toEqual({ accountId: t.account, view: null, unclear: true });
    expect(seen).toHaveLength(0);
    const asked = await t.client.call("scheduling.read", { threadId, zone: ZONE, ai: true });
    expect(asked).toMatchObject({ unclear: false, view: { messageId, kind: "agreed", options: [{ startMs: at(24, 6, 30), endMs: at(24, 17) }], doubt: null } });
    expect(await t.client.call("scheduling.read", { threadId, zone: ZONE })).toEqual(asked);
    expect(await t.client.call("scheduling.read", { threadId, zone: ZONE, ai: true })).toEqual(asked);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ zone: ZONE, events: [], messages: [{ from: "Ana Ruiz", mine: false, text: SHOOT }] });
    // a new message is another conversation to read
    await t.mine("see you there");
    expect((await t.client.call("scheduling.read", { threadId, zone: ZONE })).unclear).toBe(true);
  });

  it("one the rules settle, no AI, the account's AI off, or another window than the reader's asks nothing", async () => {
    const clear = await setup({ ai: true });
    const seen = spyOnReading(clear.backend);
    const one = await clear.deliver("Can we meet Thursday, October 29 at 3 PM?");
    expect(await clear.client.call("scheduling.read", { threadId: one.threadId, zone: ZONE, ai: true })).toMatchObject({ unclear: false, view: { kind: "proposed" } });
    const none = await setup();
    expect((await none.client.call("scheduling.read", { threadId: (await none.deliver(SHOOT)).threadId, zone: ZONE, ai: true })).unclear).toBe(false);
    const off = await setup({ ai: true });
    spyOnReading(off.backend);
    await off.client.call("accounts.update", { id: off.account, ai: false });
    expect(await off.client.call("scheduling.read", { threadId: (await off.deliver(SHOOT)).threadId, zone: ZONE, ai: true })).toEqual({ accountId: off.account, view: null, unclear: false });
    const { threadId } = await clear.deliver(SHOOT, { rfcMessageId: "other@x", subject: "Shoot", inReplyTo: undefined, references: [] });
    expect((await clear.connect("dev").call("scheduling.read", { threadId, zone: ZONE, ai: true })).unclear).toBe(false);
    expect(seen).toHaveLength(0);
  });

  it("a model that fails leaves the rules' line, and isn't asked again at once", async () => {
    const t = await setup({ ai: true });
    const seen = spyOnReading(t.backend, async () => {
      throw new Error("down");
    });
    const { threadId } = await t.deliver(SHOOT);
    expect(await t.client.call("scheduling.read", { threadId, zone: ZONE, ai: true })).toEqual({ accountId: t.account, view: null, unclear: false });
    await t.client.call("scheduling.read", { threadId, zone: ZONE, ai: true });
    expect(seen).toHaveLength(1);
  });

  it("words that read two ways are quoted for the user to check; a doubtful cancellation removes nothing (Astra's critique)", async () => {
    const t = await setup({ ai: true });
    const first = await t.deliver("Can we meet Thursday, October 29 at 3 PM?");
    const event = await t.save(first.messageId, 29, 15);
    let reading: Awaited<ReturnType<AiTasks["readScheduling"]>> = null;
    spyOnReading(t.backend, async (input) => reading && { ...reading, messageId: input.messages.at(-1)!.id });
    const words = "can we do midnight saturday instead";
    reading = { about: "changed", messageId: 0, times: [{ startMs: at(31, 0), endMs: null, window: false, zone: null }], eventId: event.id, answered: false, sure: false, words, place: null, title: null };
    await t.deliver(`ok so ${words}? at 10 maybe`);
    expect((await t.client.call("scheduling.read", { threadId: first.threadId, zone: ZONE, ai: true })).view).toMatchObject({ kind: "moved", options: [{ startMs: at(24, 0) }, { startMs: at(31, 0) }], doubt: words, event: { id: event.id } });
    reading = { ...reading, about: "cancelled", times: [], words: "we may have to cancel" };
    await t.deliver("we may have to cancel, at 10 I'll know");
    expect((await t.client.call("scheduling.read", { threadId: first.threadId, zone: ZONE, ai: true })).view).toMatchObject({ kind: "saved", unsure: true, event: { id: event.id } });
  });

  it("a conversation a list's mail is in tells it nothing, not even its subject (Astra's review)", async () => {
    const t = await setup({ ai: true });
    const seen = spyOnReading(t.backend);
    const { threadId } = await t.deliver("This week's picks from the Quarry Club", { listId: "<club.example.org>", subject: "Quarry Club picks" });
    await t.deliver(SHOOT, { listId: undefined });
    expect((await t.client.call("scheduling.read", { threadId, zone: ZONE, ai: true })).unclear).toBe(false);
    expect(seen).toHaveLength(0);
  });

  it("an answer to the times that nothing read quotes the newest words for the user to check (plan 515)", async () => {
    const half = "go with the second one but make it half eight, traffic";
    const none = await setup();
    const { threadId } = await none.deliver("Could you do Tuesday, October 27 at 8 PM or Wednesday, October 28 at 8 PM?");
    await none.deliver(`${half}\n\nthanks`);
    expect(await none.read(threadId)).toMatchObject({ kind: "proposed", doubt: `${half} thanks` });
    // an answer with none of its words here yet offers no time as sure (Astra's review)
    const empty = await setup();
    const blank = await empty.deliver("Could you do Tuesday, October 27 at 8 PM or Wednesday, October 28 at 8 PM?");
    await empty.deliver("");
    expect(await empty.read(blank.threadId)).toBeNull();
    // a model that couldn't read it says no more than the rules
    const down = await setup({ ai: true });
    spyOnReading(down.backend, async () => {
      throw new Error("down");
    });
    const two = await down.deliver("Could you do Tuesday, October 27 at 8 PM or Wednesday, October 28 at 8 PM?");
    await down.deliver(half);
    expect((await down.client.call("scheduling.read", { threadId: two.threadId, zone: ZONE, ai: true })).view).toMatchObject({ kind: "proposed", doubt: half });
    // what it read takes the place of the quote
    const read = await setup({ ai: true });
    spyOnReading(read.backend, async (input) => ({ about: "agreed", messageId: input.messages.at(-1)!.id, times: [{ startMs: at(28, 20, 30), endMs: null, window: false, zone: null }], eventId: null, answered: false, sure: true, words: "make it half eight", place: null, title: null }));
    const three = await read.deliver("Could you do Tuesday, October 27 at 8 PM or Wednesday, October 28 at 8 PM?");
    await read.deliver(half);
    expect((await read.client.call("scheduling.read", { threadId: three.threadId, zone: ZONE, ai: true })).view).toMatchObject({ kind: "agreed", options: [{ startMs: at(28, 20, 30) }], doubt: null });
  });

  it("a change that's been pressed leaves nothing to read, and its Undo finds the reading it had (plan 522)", async () => {
    const t = await setup({ ai: true });
    const first = await t.deliver("Can we meet Thursday, October 29 at 3 PM?");
    const event = await t.save(first.messageId, 29, 15);
    const words = "how's fri the 30th looking, 11 sharp";
    const seen = spyOnReading(t.backend, async (input) => ({ about: "changed", messageId: input.messages.at(-1)!.id, times: [{ startMs: at(30, 11), endMs: null, window: false, zone: null }], eventId: event.id, answered: false, sure: true, words, place: null, title: null }));
    const change = await t.deliver(`${words}? cant thurs`);
    const read = async () => (await t.client.call("scheduling.read", { threadId: first.threadId, zone: ZONE, ai: true }));
    expect((await read()).view).toMatchObject({ kind: "moved", options: [{ startMs: at(30, 11) }] });
    expect(seen).toHaveLength(1);
    // what Update writes
    const draft = { calendarId: event.calendarId, title: "Design review", start: { kind: "zoned" as const, local: "2026-10-30T11:00", zone: ZONE }, end: { kind: "zoned" as const, local: "2026-10-30T12:00", zone: ZONE }, allDay: false, sourceMessageId: change.messageId };
    const { undo } = await t.client.call("calendar.save", { id: event.id, draft });
    expect(await read()).toMatchObject({ unclear: false, view: { kind: "saved", unsure: false, event: { id: event.id, startMs: at(30, 11) } } });
    // nor when no AI is asked: the older offer isn't back in its place
    expect((await t.client.call("scheduling.read", { threadId: first.threadId, zone: ZONE })).view).toMatchObject({ kind: "saved" });
    await t.client.call("calendar.undo", { token: undo });
    expect((await read()).view).toMatchObject({ kind: "moved", options: [{ startMs: at(30, 11) }], event: { startMs: at(29, 15) } });
    expect(seen).toHaveLength(1);
  });

  it("tells it of the events made from the conversation", async () => {
    const t = await setup({ ai: true });
    const seen = spyOnReading(t.backend);
    const first = await t.deliver("Can we meet Thursday, October 29 at 3 PM?");
    const event = await t.save(first.messageId, 29, 15);
    await t.deliver(SHOOT);
    await t.client.call("scheduling.read", { threadId: first.threadId, zone: ZONE, ai: true });
    expect(seen.at(-1)!.events).toMatchObject([{ id: event.id, title: "Design review", startMs: at(29, 15), endMs: at(29, 16), allDay: false }]);
  });
});

/** the fake model is a local one, which an early read never asks */
const cloud = (backend: Backend) => vi.spyOn(backend.aiService, "modelFor").mockResolvedValue({ model: "demo", local: false });

describe("an early read of mail just arrived (plan 519)", () => {
  it("reads someone's new unclear message with the AI, and opening it takes that reading", async () => {
    const t = await setup({ ai: true });
    const seen = spyOnReading(t.backend);
    cloud(t.backend);
    const { threadId, messageId } = await t.deliver(SHOOT);
    // nothing for a line: it's for opening it
    expect(await t.client.call("scheduling.read", { threadId, zone: ZONE, early: true })).toEqual({ accountId: null, view: null, unclear: false });
    expect(seen).toHaveLength(1);
    expect(await t.client.call("scheduling.read", { threadId, zone: ZONE })).toMatchObject({ unclear: false, view: { messageId, kind: "agreed" } });
    expect(seen).toHaveLength(1);
  });

  it("reads nothing the user sent, read, archived or keeps out of the window, nor an invitation's conversation (Astra's review)", async () => {
    const cases: [string, (t: Awaited<ReturnType<typeof setup>>) => Promise<{ threadId: number }>, number[]?][] = [
      ["own", (t) => t.mine(SHOOT)],
      ["read", (t) => t.deliver(SHOOT, { isRead: true })],
      ["archived", (t) => t.deliver(SHOOT, { inInbox: false })],
      ["invitation", (t) => t.deliver(SHOOT, { hasAttachments: true, attachments: [{ filename: "invite.ics", mime: "text/calendar", size: 10 }] })],
      ["another space", (t) => t.deliver(SHOOT), [999]],
      // the newest is in Trash: an older one isn't news (Astra's review)
      ["trashed newest", async (t) => (await t.deliver(SHOOT), t.deliver("thanks", { isTrash: true, inInbox: false }))],
      // an invitation further up than the twelve messages read (Astra's review)
      [
        "old invitation",
        async (t) => {
          await t.deliver("Invite", { hasAttachments: true, attachments: [{ filename: "invite.ics", mime: "text/calendar", size: 10 }] });
          for (let i = 0; i < 12; i++) await t.deliver(`note ${i}`);
          return t.deliver(SHOOT);
        },
      ],
    ];
    for (const [name, make, accountIds] of cases) {
      const t = await setup({ ai: true });
      const seen = spyOnReading(t.backend);
      cloud(t.backend);
      const { threadId } = await make(t);
      await t.client.call("scheduling.read", { threadId, zone: ZONE, early: true, ...(accountIds && { accountIds }) });
      expect(seen, name).toHaveLength(0);
    }
  });

  it("an account whose AI is off has none of its mail read for it, not even by the rules (Astra's review)", async () => {
    const t = await setup({ ai: true });
    cloud(t.backend);
    const { threadId } = await t.deliver(SHOOT);
    await t.client.call("accounts.update", { id: t.account, ai: false });
    const text = vi.spyOn(t.backend.store.aiSummaries, "text");
    await t.client.call("scheduling.read", { threadId, zone: ZONE, early: true });
    expect(text).not.toHaveBeenCalled();
  });

  it("a reading made with an event isn't another space's, without it (Astra's review)", async () => {
    const t = await setup({ ai: true });
    const seen = spyOnReading(t.backend);
    const first = await t.deliver("Can we meet Thursday, October 29 at 3 PM?");
    const { calendarId } = await t.save(first.messageId, 29, 15);
    const account = (await t.client.call("calendar.state", {})).calendars.find((c) => c.id === calendarId)!.accountId!;
    await t.deliver(SHOOT);
    await t.client.call("scheduling.read", { threadId: first.threadId, zone: ZONE, ai: true, accountIds: [account] });
    await t.client.call("scheduling.read", { threadId: first.threadId, zone: ZONE, ai: true, accountIds: [account + 1] });
    expect(seen.map((s) => s.events.length)).toEqual([1, 0]);
  });
});

describe("a request above a forward (plan 520)", () => {
  const FORWARDED = "Can you join this one?\n\n---------- Forwarded message ---------\nFrom: Rob <rob@example.org>\nDate: Wed, Oct 21, 2026 at 8:12 AM\nSubject: Panel\nTo: Ana <ana.ruiz@example.org>\n\nLet's meet Friday at 1pm for an hour.\n\nRob";

  it("offers the forward's time on the message that asks, with nothing left for the AI (Astra's critique)", async () => {
    const t = await setup({ ai: true });
    const seen = spyOnReading(t.backend);
    const { threadId, messageId } = await t.deliver(FORWARDED);
    const read = await t.client.call("scheduling.read", { threadId, zone: ZONE, ai: true });
    expect(read).toMatchObject({ unclear: false, view: { kind: "proposed", messageId, options: [{ startMs: at(23, 13), endMs: at(23, 14) }], person: { email: ana.email } } });
    expect(seen).toHaveLength(0);
    // the user's yes agrees to it, at its own length
    await t.mine("Sure, I'll join.");
    expect(await t.read(threadId)).toMatchObject({ kind: "agreed", options: [{ startMs: at(23, 13), endMs: at(23, 14) }] });
  });

  it("an event already made at its time is saved, and one at another time is never changed by it", async () => {
    const t = await setup();
    const first = await t.deliver("Can we meet Friday, October 23 at 1 PM?");
    await t.save(first.messageId, 23, 13);
    // forwarded after the event was made
    await t.deliver(FORWARDED, { date: NOW + HOUR });
    expect(await t.read(first.threadId)).toMatchObject({ kind: "saved" });
    const other = await setup();
    const ask = await other.deliver("Can we meet Thursday, October 29 at 3 PM?");
    const event = await other.save(ask.messageId, 29, 15);
    const forward = await other.deliver(FORWARDED, { date: NOW + HOUR });
    expect(await other.read(ask.threadId)).toMatchObject({ kind: "proposed", messageId: forward.messageId, event: null, options: [{ startMs: at(23, 13) }] });
    expect(event.id).toBeGreaterThan(0);
  });
});

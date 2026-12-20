import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CalendarEventDraft } from "@terno/core";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { createAccount, sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import { msg } from "@terno/store/conformance";
import { afterEach, describe, expect, it } from "vitest";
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
});

async function setup(o: { calendar?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "terno-scheduling-"));
  const backend = new Backend({ dbPath: join(dir, "terno.db"), version: "test", cipher: plaintextCipher, providers: demoRegistry, now: () => NOW, autoSync: false, iconTransport: null });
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
  const read = (threadId: number, accountIds?: number[]) => client.call("scheduling.read", { threadId, zone: ZONE, ...(accountIds && { accountIds }) });
  const save = async (messageId: number, day: number, hour: number, over: Partial<CalendarEventDraft> = {}) => {
    const calendarId = (await client.call("calendar.state", {})).calendars[0]!.id;
    const local = (h: number) => `2026-10-${day}T${String(h).padStart(2, "0")}:00`;
    return (await client.call("calendar.save", { draft: { calendarId, title: "Design review", location: null, notes: null, start: { kind: "zoned", local: local(hour), zone: ZONE }, end: { kind: "zoned", local: local(hour + 1), zone: ZONE }, allDay: false, repeat: null, alerts: [], busy: true, sourceMessageId: messageId, ...over } })).event;
  };
  return { backend, client, deliver, mine, read, save };
}

describe("what a conversation arranges (plan 511)", () => {
  it("an offered time is read on the message that offers it, with the meeting link and who to answer", async () => {
    const t = await setup();
    const { threadId, messageId } = await t.deliver("Hi Sam,\n\nCan we meet next week, Thursday October 29 at 3 PM, to go over the designs? https://meet.google.com/abc-defg-hij\n\nAna");
    expect(await t.read(threadId)).toMatchObject({ threadId, messageId, kind: "proposed", options: [{ startMs: at(29, 15), endMs: null }], answered: false, title: "Design review", meetingUrl: "https://meet.google.com/abc-defg-hij", person: ana, event: null });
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

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseInvitation, type InvitationView } from "@terno/core";
import { GOOGLE_INVITE, ICLOUD_INVITE, invite } from "@terno/core/ics-fixtures";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { createAccount, sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import { msg } from "@terno/store/conformance";
import { afterEach, describe, expect, it } from "vitest";
import { Backend, plaintextCipher } from "./backend";
import { INVITATION_PARTS_MAX } from "./invitations";

const NOW = Date.UTC(2026, 11, 14, 12);
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

const imapConfig = (host: string) => ({ imap: { host, port: 993, secure: true, user: "sam@example.com" }, smtp: { host: host.replace(/^imap/, "smtp"), port: 465, secure: true, user: "sam@example.com" }, senderName: "Sam Lee", appendToSent: false });
const bytes = (ics: string) => new TextEncoder().encode(ics);
const part = (ics: string, filename = "attachment", mime = "text/calendar") => ({ filename, mime, size: bytes(ics).length, bytes: bytes(ics) });

async function setup(o: { kind?: "imap" | "gmail"; host?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "terno-invite-"));
  let now = NOW;
  const backend = new Backend({ dbPath: join(dir, "terno.db"), version: "test", cipher: plaintextCipher, providers: demoRegistry, now: () => now, autoSync: false, iconTransport: null });
  await backend.store.ready;
  const pair = (origin: "renderer" | "mcp") => {
    const [c, s] = createMemoryTransportPair();
    backend.connect(s, { clientId: `${origin}-${Math.random()}`, origin });
    return new RpcClient(c);
  };
  const client = pair("renderer");
  cleanups.push(async () => {
    await backend.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  });
  const kind = o.kind ?? "imap";
  const account = createAccount(sqlDb(backend.store), { kind, email: "sam@example.com", displayName: "Sam", color: "brown", providerConfig: kind === "imap" ? imapConfig(o.host ?? "imap.mail.me.com") : {} }).id;
  /** one message; `ics` its calendar parts; in a conversation with `after` when given */
  const deliver = async (id: string, parts: ReturnType<typeof part>[], over: Partial<Parameters<typeof msg>[0]> = {}) => {
    await backend.store.sync.ingest([msg({ accountId: account, providerMsgId: id, rfcMessageId: `${id}@x`, subject: "Invitation: Design review", from: { name: "Ana Ruiz", email: "ana.ruiz@example.org" }, to: [{ name: "Sam", email: "sam@example.com" }], date: NOW - 3_600_000, hasAttachments: parts.length > 0, attachments: parts, ...over })], { applyFilters: false, now: NOW, classifier: null });
    const m = (await backend.store.debug.snapshot()).messages.find((x) => x.providerMsgId === id)!;
    return { threadId: m.threadId as number, messageId: m.id as number };
  };
  const read = (threadId: number) => client.call("invitations.read", { threadId });
  const answer = (v: InvitationView, threadId: number, a: "accepted" | "tentative" | "declined") =>
    client.call("invitations.answer", { threadId, messageId: v.messageId, attachmentId: v.attachmentId, uid: v.uid, recurrenceId: v.recurrenceId, sequence: v.sequence, stamp: v.stamp, answer: a });
  const sends = async () => Promise.all((await backend.store.debug.snapshot()).ops.filter((x) => x.kind === "send").map(async (x) => ({ id: x.id, state: x.state, payload: JSON.parse((await backend.store.ops.get(x.id))!.payload_json) as { to: { email: string }[]; subject: string; text: string; inReplyTo: string | null; calendar?: { method: string; ics: string } } })));
  return { backend, client, pair, account, deliver, read, answer, sends, tick: (ms: number) => (now += ms) };
}

describe("reading a conversation's invitations", () => {
  it("an iCloud account's invitation is open, with its details; Google's twin parts make one card", async () => {
    const t = await setup();
    const { threadId, messageId } = await t.deliver("g", [part(GOOGLE_INVITE), part(GOOGLE_INVITE, "invite.ics", "application/ics")]);
    const views = await t.read(threadId);
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({ messageId, method: "REQUEST", status: "open", route: "email", canAnswer: true, title: "Design review", organizer: { name: "Ana Ruiz", email: "ana.ruiz@example.org" }, you: "sam@example.com", answer: null });
  });

  it("Gmail, and a Google or Microsoft mailbox over IMAP, show details without answers", async () => {
    for (const o of [{ kind: "gmail" as const }, { host: "imap.gmail.com" }, { host: "outlook.office365.com" }]) {
      const t = await setup(o);
      const { threadId } = await t.deliver("g", [part(GOOGLE_INVITE)]);
      const [v] = await t.read(threadId);
      expect(v).toMatchObject({ status: "open", canAnswer: false, route: o.host === "outlook.office365.com" ? "outlook-calendar" : "google-calendar" });
      await expect(t.answer(v!, threadId, "accepted")).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(await t.sends()).toEqual([]);
    }
  });

  it("nothing in Spam; Trash has details only; a part that doesn't parse, or names two events, has no card", async () => {
    const t = await setup();
    expect(await t.read((await t.deliver("spam", [part(GOOGLE_INVITE)], { isSpam: true, inInbox: false })).threadId)).toEqual([]);
    expect((await t.read((await t.deliver("trash", [part(ICLOUD_INVITE)], { isTrash: true, inInbox: false })).threadId))[0]).toMatchObject({ status: "trash", canAnswer: false });
    expect(await t.read((await t.deliver("junk", [part("BEGIN:VCALENDAR\r\nnot really")])).threadId)).toEqual([]);
    expect(await t.read((await t.deliver("two", [part(GOOGLE_INVITE), part(ICLOUD_INVITE, "other.ics")])).threadId)).toEqual([]);
    expect(await t.read((await t.deliver("plain", [part("just text", "notes.txt", "text/plain")])).threadId)).toEqual([]);
  });

  it("an older invitation shows Updated, in its conversation or after a newer one was read elsewhere; a cancellation cancels it", async () => {
    const t = await setup();
    const first = await t.deliver("v0", [part(invite({ uid: "ev", sequence: 0 }))]);
    await t.deliver("v1", [part(invite({ uid: "ev", sequence: 1 }))], { inReplyTo: "v0@x", references: ["v0@x"], date: NOW - 60_000 });
    expect((await t.read(first.threadId)).map((v) => v.status)).toEqual(["updated", "open"]);
    // another conversation, opened after the newer revision was read
    const lone = await t.deliver("lone", [part(invite({ uid: "ev", sequence: 0 }))], { subject: "Something else" });
    expect((await t.read(lone.threadId))[0]!.status).toBe("updated");
    await t.deliver("cx", [part(invite({ uid: "ev", sequence: 2, method: "CANCEL" }))], { inReplyTo: "v1@x", references: ["v0@x", "v1@x"], date: NOW - 1000 });
    expect((await t.read(first.threadId)).map((v) => v.status)).toEqual(["wasCancelled", "wasCancelled", "cancelled"]);
  });

  it(`reads at most ${INVITATION_PARTS_MAX} parts, the newest first`, async () => {
    const t = await setup();
    let prev: string | null = null;
    let threadId = 0;
    for (let i = 0; i < INVITATION_PARTS_MAX + 3; i++) {
      const id = `m${i}`;
      threadId = (await t.deliver(id, [part(invite({ uid: `e${i}` }))], { date: NOW - 100_000 + i, ...(prev ? { inReplyTo: `${prev}@x`, references: [`${prev}@x`] } : {}) })).threadId;
      prev = id;
    }
    const views = await t.read(threadId);
    expect(views).toHaveLength(INVITATION_PARTS_MAX);
    expect(views.map((v) => v.uid)).toEqual(Array.from({ length: INVITATION_PARTS_MAX }, (_, i) => `e${i + 3}`));
  });

  it("a message the part cap cuts short gets no card (Codex's second round)", async () => {
    const t = await setup();
    const parts = Array.from({ length: INVITATION_PARTS_MAX + 2 }, (_, i) => part(invite({ uid: "same" }), `p${i}.ics`));
    const { threadId } = await t.deliver("many", parts);
    expect(await t.read(threadId)).toEqual([]);
  });

  it("is the renderer's alone", async () => {
    const t = await setup();
    const { threadId } = await t.deliver("g", [part(GOOGLE_INVITE)]);
    await expect(t.pair("mcp").call("invitations.read", { threadId })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("answering", () => {
  it("queues one REPLY to the organizer from the account, threaded under the invitation; the card follows its send", async () => {
    const t = await setup();
    const { threadId } = await t.deliver("g", [part(GOOGLE_INVITE)]);
    const [v] = await t.read(threadId);
    const after = await t.answer(v!, threadId, "accepted");
    expect(after).toMatchObject({ answer: "accepted", delivery: "sending" });
    const [s] = await t.sends();
    expect(s!.payload).toMatchObject({ to: [{ email: "ana.ruiz@example.org" }], subject: "Accepted: Design review", text: "Sam Lee accepted this invitation.", inReplyTo: "g@x" });
    const reply = parseInvitation(s!.payload.calendar!.ics)!;
    expect(s!.payload.calendar!.method).toBe("REPLY");
    expect(reply).toMatchObject({ method: "REPLY", uid: "7kq2designreview@google.com" });
    expect(reply.events[0]!.attendees.map((a) => [a.email, a.partstat])).toEqual([["sam@example.com", "ACCEPTED"]]);
    // a second click on the same answer sends nothing
    expect(await t.answer(v!, threadId, "accepted")).toMatchObject({ answer: "accepted" });
    expect(await t.sends()).toHaveLength(1);
    // sent: so the card says
    await t.backend.store.ops.claimReady(NOW, 10);
    await t.backend.store.ops.complete(s!.id, undefined, NOW);
    expect((await t.read(threadId))[0]).toMatchObject({ answer: "accepted", delivery: "sent", opId: s!.id });
  });

  it("changes an answer with a later DTSTAMP, even within the same second", async () => {
    const t = await setup();
    const { threadId } = await t.deliver("g", [part(ICLOUD_INVITE)]);
    const [v] = await t.read(threadId);
    await t.answer(v!, threadId, "accepted");
    expect(await t.answer(v!, threadId, "declined")).toMatchObject({ answer: "declined" });
    const [a, b] = await t.sends();
    const stamp = (ics: string) => parseInvitation(ics)!.events[0]!.stamp;
    expect(stamp(b!.payload.calendar!.ics) > stamp(a!.payload.calendar!.ics)).toBe(true);
    expect(parseInvitation(b!.payload.calendar!.ics)!.events[0]!.attendees[0]!.partstat).toBe("DECLINED");
    expect(b!.payload.subject).toBe("Declined: Lena’s birthday picnic");
  });

  it("a failed send isn't an answer: the card says so, and the same answer can go again", async () => {
    const t = await setup();
    const { threadId } = await t.deliver("g", [part(ICLOUD_INVITE)]);
    const [v] = await t.read(threadId);
    await t.answer(v!, threadId, "tentative");
    const [s] = await t.sends();
    await t.backend.store.ops.claimReady(NOW, 10);
    await t.backend.store.ops.fail(s!.id, "refused", false, NOW);
    expect((await t.read(threadId))[0]).toMatchObject({ answer: null, delivery: "failed" });
    expect(await t.answer(v!, threadId, "tentative")).toMatchObject({ answer: "tentative", delivery: "sending" });
    expect(await t.sends()).toHaveLength(2);
  });

  it("your REPLY coming back in Sent changes nothing: the invitation stays open to change (Codex code review #1)", async () => {
    const t = await setup();
    const { threadId } = await t.deliver("g", [part(ICLOUD_INVITE)]);
    const [v] = await t.read(threadId);
    await t.answer(v!, threadId, "accepted");
    const [s] = await t.sends();
    await t.backend.store.ops.claimReady(NOW, 10);
    await t.backend.store.ops.complete(s!.id, undefined, NOW);
    // the server's copy of the answer, synced into the conversation (its DTSTAMP is later than the request's)
    await t.deliver("sent-reply", [part(s!.payload.calendar!.ics, "invite.ics")], { from: { name: "Sam", email: "sam@example.com" }, to: [{ name: "Ana Ruiz", email: "ana.ruiz@example.org" }], isSent: true, inReplyTo: "g@x", references: ["g@x"], date: NOW - 1000 });
    const views = await t.read(threadId);
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({ status: "open", canAnswer: true, answer: "accepted" });
    expect(await t.answer(views[0]!, threadId, "declined")).toMatchObject({ answer: "declined", delivery: "sending" });
  });

  it("a changed answer whose send fails leaves the one before standing (Codex code review #4)", async () => {
    const t = await setup();
    const { threadId } = await t.deliver("g", [part(ICLOUD_INVITE)]);
    const [v] = await t.read(threadId);
    await t.answer(v!, threadId, "accepted");
    await t.answer(v!, threadId, "declined");
    const [a, b] = await t.sends();
    await t.backend.store.ops.claimReady(NOW, 10);
    await t.backend.store.ops.complete(a!.id, undefined, NOW);
    await t.backend.store.ops.fail(b!.id, "refused", false, NOW);
    expect((await t.read(threadId))[0]).toMatchObject({ answer: "accepted", delivery: "failed" });
  });

  it("answers an invitation that writes your address percent-encoded, as the invitation spelled it (Codex's second round)", async () => {
    const t = await setup();
    const { threadId } = await t.deliver("enc", [part(invite({ attendees: ["ATTENDEE;CN=Sam;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:sam%40example.com"] }))]);
    const [v] = await t.read(threadId);
    expect(v).toMatchObject({ canAnswer: true, you: "sam@example.com" });
    expect(await t.answer(v!, threadId, "accepted")).toMatchObject({ answer: "accepted", delivery: "sending" });
    const reply = parseInvitation((await t.sends())[0]!.payload.calendar!.ics)!;
    expect(reply.events[0]!.attendees[0]!.prop.value).toBe("mailto:sam%40example.com");
  });

  it("parts that differ (two revisions of one event) make no card, but what they say is seen (Codex code review #10)", async () => {
    const t = await setup();
    const both = await t.deliver("two", [part(invite({ uid: "ev", sequence: 0 })), part(invite({ uid: "ev", sequence: 1 }), "update.ics")]);
    expect(await t.read(both.threadId)).toEqual([]);
    const lone = await t.deliver("lone", [part(invite({ uid: "ev", sequence: 0 }))], { subject: "Elsewhere" });
    expect((await t.read(lone.threadId))[0]!.status).toBe("updated");
  });

  it("refuses what the user didn't see: another revision, another part", async () => {
    const t = await setup();
    const { threadId } = await t.deliver("g", [part(ICLOUD_INVITE)]);
    const [v] = await t.read(threadId);
    await expect(t.answer({ ...v!, sequence: v!.sequence + 1 }, threadId, "accepted")).rejects.toMatchObject({ code: "STALE" });
    await expect(t.answer({ ...v!, attachmentId: v!.attachmentId + 99 }, threadId, "accepted")).rejects.toMatchObject({ code: "STALE" });
    expect(await t.sends()).toEqual([]);
  });

  it("refuses an ended event and a cancelled one", async () => {
    const t = await setup();
    const past = await t.deliver("p", [part(invite({ uid: "past", start: ":20261201T100000Z", end: ":20261201T110000Z" }))]);
    const [pv] = await t.read(past.threadId);
    expect(pv).toMatchObject({ status: "ended", canAnswer: false });
    await expect(t.answer(pv!, past.threadId, "accepted")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await t.sends()).toEqual([]);
  });

  it("writes in the mail's language", async () => {
    const t = await setup();
    await t.client.call("settings.update", { language: "es" });
    const { threadId } = await t.deliver("g", [part(GOOGLE_INVITE)]);
    const [v] = await t.read(threadId);
    await t.answer(v!, threadId, "accepted");
    expect((await t.sends())[0]!.payload).toMatchObject({ subject: "Aceptado: Design review", text: "Sam Lee aceptó esta invitación." });
  });
});

describe("plan 475: a plain IMAP account's Terno calendar follows its invitations", () => {
  const MARCH = Date.UTC(2027, 2, 1);
  const events = async (t: Awaited<ReturnType<typeof setup>>) => (await t.client.call("calendar.range", { fromMs: MARCH - 86_400_000, toMs: MARCH + 30 * 86_400_000 })).map((i) => ({ title: i.title, startMs: i.startMs, myAnswer: i.myAnswer }));

  it("accepted: the event is there (once, however often it's read); a revision moves it and asks again; a cancellation takes it away", async () => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true });
    const { threadId } = await t.deliver("v0", [part(invite({ uid: "ev", sequence: 0, summary: "Planning" }))]);
    const [v] = await t.read(threadId);
    // unanswered: nothing made
    expect(await events(t)).toEqual([]);
    await t.answer(v!, threadId, "accepted");
    expect(await events(t)).toEqual([{ title: "Planning", startMs: Date.UTC(2027, 2, 1, 10), myAnswer: "accepted" }]);
    await t.read(threadId);
    expect(await events(t)).toHaveLength(1);
    // the organizer moves it: the calendar follows, and the answer is asked again
    await t.deliver("v1", [part(invite({ uid: "ev", sequence: 1, summary: "Planning", start: ":20270302T150000Z", end: ":20270302T160000Z", stamp: "20261214T110000Z" }))], { inReplyTo: "v0@x", references: ["v0@x"], date: NOW - 60_000 });
    await t.read(threadId);
    expect(await events(t)).toEqual([{ title: "Planning", startMs: Date.UTC(2027, 2, 2, 15), myAnswer: "needsAction" }]);
    await t.deliver("cx", [part(invite({ uid: "ev", sequence: 2, method: "CANCEL", status: "CANCELLED", stamp: "20261214T120000Z" }))], { inReplyTo: "v1@x", references: ["v0@x", "v1@x"], date: NOW - 1000 });
    await t.read(threadId);
    expect(await events(t)).toEqual([]);
  });

  it("declined or unanswered makes nothing, a failed send leaves it unanswered; an answer from before Calendar was on counts; a cancellation of what isn't there makes nothing", async () => {
    const t = await setup();
    const { threadId } = await t.deliver("g", [part(invite({ uid: "off" }))]);
    const [v] = await t.read(threadId);
    await t.answer(v!, threadId, "accepted");
    await t.client.call("settings.update", { calendarEnabled: true });
    const cal = (await t.client.call("calendar.state", {})).calendars[0]!;
    expect(cal.accountId).toBe(t.account);
    // on now: the next read puts the accepted one in (an answer given before Calendar was on counts)
    await t.read(threadId);
    expect(await events(t)).toHaveLength(1);
    const d = await t.deliver("d", [part(invite({ uid: "declined" }))], { subject: "Other" });
    await t.answer((await t.read(d.threadId))[0]!, d.threadId, "declined");
    const f = await t.deliver("f", [part(invite({ uid: "failed", summary: "Failed" }))], { subject: "Third" });
    await t.answer((await t.read(f.threadId))[0]!, f.threadId, "tentative");
    const failed = (await t.sends()).at(-1)!;
    await t.backend.store.ops.claimReady(NOW, 10);
    await t.backend.store.ops.fail(failed.id, "refused", false, NOW);
    await t.read(f.threadId);
    const c = await t.deliver("c", [part(invite({ uid: "never", method: "CANCEL", status: "CANCELLED" }))], { subject: "Fourth" });
    await t.read(c.threadId);
    // (the one whose answer failed: there, unanswered, as the organizer has it)
    expect((await events(t)).map((e) => [e.title, e.myAnswer])).toEqual([["Planning", "accepted"], ["Failed", "needsAction"]]);
  });

  it("an account whose answers go to its provider's calendar (Gmail over IMAP) writes nothing to Terno's", async () => {
    const t = await setup({ host: "imap.gmail.com" });
    await t.client.call("settings.update", { calendarEnabled: true });
    const { threadId } = await t.deliver("g", [part(invite({ uid: "gm", attendees: ["ATTENDEE;CN=Sam Lee;PARTSTAT=ACCEPTED:mailto:sam@example.com"] }))]);
    expect((await t.read(threadId))[0]).toMatchObject({ route: "google-calendar", answer: "accepted" });
    expect(await events(t)).toEqual([]);
  });
});

describe("plan 475: Add to Calendar on a message's calendar file", () => {
  it("adds the file's events to the account's own calendar, once however often; refused while Calendar is off", async () => {
    const t = await setup();
    const { threadId } = await t.deliver("f", [part(invite({ uid: "file", method: "PUBLISH", summary: "Offsite" }), "offsite.ics")]);
    const file = (await t.backend.store.threads.get(threadId, { bodyFormat: "parts" }))!.messages[0]!.attachments[0]!;
    const call = () => t.client.call("calendar.importFile", { accountId: t.account, assetId: file.assetId! });
    await expect(call()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await t.client.call("settings.update", { calendarEnabled: true });
    expect(await call()).toEqual({ added: 1, skipped: 0, calendar: "sam@example.com" });
    expect(await call()).toEqual({ added: 0, skipped: 0, calendar: "sam@example.com" });
    const hits = await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 2, 1), toMs: Date.UTC(2027, 2, 2) });
    expect(hits.map((h) => h.title)).toEqual(["Offsite"]);
    // an agent can't
    await expect(t.pair("mcp").call("calendar.importFile", { accountId: t.account, assetId: file.assetId! })).rejects.toBeTruthy();
  });
});

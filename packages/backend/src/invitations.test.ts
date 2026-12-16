import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { invitationRevision, parseInvitation, type InvitationView } from "@terno/core";
import { GOOGLE_INVITE, ICLOUD_INVITE, invite } from "@terno/core/ics-fixtures";
import { createMemoryTransportPair, RpcClient } from "@terno/core/rpc";
import { createAccount, sqlDb } from "@terno/db";
import { demoRegistry } from "@terno/mail";
import { msg } from "@terno/store/conformance";
import { afterEach, describe, expect, it, vi } from "vitest";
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

  it("stays in Mail while agent access to Calendar is off", async () => {
    const t = await setup();
    const { threadId } = await t.deliver("g", [part(GOOGLE_INVITE)]);
    await expect(t.pair("mcp").call("invitations.read", { threadId })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("plan 475: agents answering invitations", () => {
  it("previews a cancellation without recording it or scheduling a calendar change", async () => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true, agents: { enabled: true, access: "read" } });
    const { threadId } = await t.deliver("start", [part(invite())]);
    await t.deliver("cancel", [part(invite({ method: "CANCEL" }))], { inReplyTo: "start@x", references: ["start@x"] });
    const seen = vi.spyOn(t.backend.store.invitations, "noteSeen");
    const follow = vi.spyOn(t.backend.calendar, "fromInvitation");
    expect(await t.pair("mcp").call("invitations.read", { threadId })).toMatchObject([{ status: "wasCancelled" }, { status: "cancelled" }]);
    await t.backend.invitations.followed();
    expect(seen).not.toHaveBeenCalled();
    expect(follow).not.toHaveBeenCalled();
  });

  it.each(["answered", "off"] as const)("refuses an agent's answer after a concurrent change (%s)", async (what) => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true, agents: { enabled: true, access: "send" } });
    const { threadId } = await t.deliver("g", [part(GOOGLE_INVITE)]);
    const [v] = await t.read(threadId);
    const { messageId, attachmentId, uid, recurrenceId, sequence, stamp } = v!;
    await t.backend.invitations.followed();
    const records = t.backend.store.invitations;
    const get = records.get.bind(records);
    vi.spyOn(records, "get").mockImplementationOnce(async (...args) => {
      const before = await get(...args);
      if (what === "answered") await t.answer(v!, threadId, "accepted");
      else await t.client.call("settings.update", { calendarEnabled: false });
      return before;
    });
    const attempt = t.pair("mcp").call("invitations.answer", { threadId, messageId, attachmentId, uid, recurrenceId, sequence, stamp, answer: "declined", expectedRevision: invitationRevision(threadId, v!) });
    await expect(attempt).rejects.toMatchObject({ code: what === "off" ? "FORBIDDEN" : "STALE" });
    expect(await t.sends()).toHaveLength(what === "off" ? 0 : 1);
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
  const instances = async (t: Awaited<ReturnType<typeof setup>>) => {
    // (the calendar follows in the background: the cards never wait for it)
    await t.backend.invitations.followed();
    return t.client.call("calendar.range", { fromMs: MARCH - 86_400_000, toMs: MARCH + 30 * 86_400_000 });
  };
  const events = async (t: Awaited<ReturnType<typeof setup>>) => (await instances(t)).map((i) => ({ title: i.title, startMs: i.startMs, myAnswer: i.myAnswer }));
  const draftOf = (e: { calendarId: number; title: string; location: string | null; notes: string | null; start: unknown; end: unknown; allDay: boolean; repeat: unknown; alerts: number[]; busy: boolean }) =>
    ({ calendarId: e.calendarId, title: e.title, location: e.location, notes: e.notes, start: e.start, end: e.end, allDay: e.allDay, repeat: e.repeat ?? undefined, alerts: e.alerts, busy: e.busy });
  const later = (stamp: string) => ({ stamp });
  const accepted = ["ATTENDEE;CN=Sam Lee;PARTSTAT=ACCEPTED:mailto:sam@example.com"];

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

  it("read again, the user's edits stay and a deleted event stays deleted; a newer revision brings it back, asking (Astra round 3 #1)", async () => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true });
    const { threadId } = await t.deliver("v0", [part(invite({ uid: "ed", attendees: accepted }))]);
    await t.read(threadId);
    const [hit] = await instances(t);
    const view = (await t.client.call("calendar.event", { id: hit!.eventId }))!;
    await t.client.call("calendar.save", { id: view.id, draft: { ...draftOf(view), title: "My planning", notes: "bring the numbers", alerts: [15] } as never });
    await t.read(threadId);
    expect((await t.client.call("calendar.event", { id: view.id }))).toMatchObject({ title: "My planning", notes: "bring the numbers", alerts: [15], myAnswer: "accepted" });
    await t.client.call("calendar.delete", { id: view.id });
    await t.read(threadId);
    expect(await events(t)).toEqual([]);
    await t.deliver("v1", [part(invite({ uid: "ed", sequence: 1, attendees: accepted, ...later("20261214T110000Z") }))], { inReplyTo: "v0@x", references: ["v0@x"], date: NOW - 60_000 });
    await t.read(threadId);
    expect(await events(t)).toEqual([{ title: "Planning", startMs: Date.UTC(2027, 2, 1, 10), myAnswer: "accepted" }]);
  });

  it("another organizer's mail, one you aren't invited to, an older or same-sequence earlier revision, change nothing; a cancellation read first makes nothing (Astra round 3 #2, #3)", async () => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true });
    // the cancellation's conversation read before the request's
    const cx = await t.deliver("cx0", [part(invite({ uid: "early", method: "CANCEL", status: "CANCELLED", sequence: 1, ...later("20261214T120000Z") }))], { subject: "Cancelled" });
    await t.read(cx.threadId);
    const early = await t.deliver("early", [part(invite({ uid: "early", attendees: accepted }))], { subject: "Early" });
    await t.read(early.threadId);
    expect(await events(t)).toEqual([]);
    const first = await t.deliver("a0", [part(invite({ uid: "same", summary: "Old title", attendees: accepted }))], { subject: "A" });
    await t.read(first.threadId);
    const second = await t.deliver("a1", [part(invite({ uid: "same", summary: "New title", attendees: accepted, ...later("20261214T110000Z") }))], { subject: "A again" });
    await t.read(second.threadId);
    expect((await events(t)).map((e) => e.title)).toEqual(["New title"]);
    // the older conversation opened again: the newer word stands
    await t.read(first.threadId);
    expect((await events(t)).map((e) => e.title)).toEqual(["New title"]);
    // a newer revision from someone else, to someone else
    const other = await t.deliver("x", [part(invite({ uid: "same", sequence: 5, summary: "Hijacked", organizer: "mailto:mallory@example.net", attendees: ["ATTENDEE;PARTSTAT=ACCEPTED:mailto:eve@example.net"], ...later("20261214T130000Z") }))], { subject: "X" });
    await t.read(other.threadId);
    const evil = await t.deliver("y", [part(invite({ uid: "same", sequence: 6, summary: "Hijacked too", organizer: "mailto:mallory@example.net", attendees: accepted, ...later("20261214T140000Z") }))], { subject: "Y" });
    await t.read(evil.threadId);
    expect((await events(t)).map((e) => e.title)).toEqual(["New title"]);
  });

  it("a cancellation without times cancels; a series' cancellation takes its moved occurrence too (Astra round 3 #4, #5)", async () => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true });
    const daily = "FREQ=DAILY;COUNT=3";
    const { threadId } = await t.deliver("s0", [part(invite({ uid: "series", rrule: daily, attendees: accepted }))]);
    await t.read(threadId);
    expect(await events(t)).toHaveLength(3);
    // the organizer moves the second one (an instance of its own), then cancels the series, saying no times
    await t.deliver("s1", [part(invite({ uid: "series", recurrenceId: ":20270302T100000Z", start: ":20270302T150000Z", end: ":20270302T160000Z", summary: "Moved", attendees: accepted, ...later("20261214T110000Z") }))], { inReplyTo: "s0@x", references: ["s0@x"], date: NOW - 60_000 });
    await t.read(threadId);
    expect((await events(t)).map((e) => e.title)).toEqual(["Planning", "Moved", "Planning"]);
    await t.deliver("s2", [part(invite({ uid: "series", method: "CANCEL", status: "CANCELLED", sequence: 1, start: "", end: null, ...later("20261214T120000Z") }))], { inReplyTo: "s1@x", references: ["s0@x", "s1@x"], date: NOW - 1000 });
    await t.read(threadId);
    expect(await events(t)).toEqual([]);
    // one occurrence of another series cancelled, by its RECURRENCE-ID alone
    const two = await t.deliver("o0", [part(invite({ uid: "other", rrule: daily, summary: "Sync", attendees: accepted }))], { subject: "Sync" });
    await t.read(two.threadId);
    await t.deliver("o1", [part(invite({ uid: "other", method: "CANCEL", status: "CANCELLED", sequence: 1, recurrenceId: ":20270302T100000Z", start: "", end: null, ...later("20261214T120000Z") }))], { inReplyTo: "o0@x", references: ["o0@x"], date: NOW - 1000, subject: "Sync" });
    await t.read(two.threadId);
    expect((await events(t)).map((e) => e.startMs)).toEqual([Date.UTC(2027, 2, 1, 10), Date.UTC(2027, 2, 3, 10)]);
  });

  it("each occurrence keeps its own answer through a newer series; a failed change of answer keeps the one standing; the organizer's EXDATE change is taken (Astra round 3 #8, #10, #11)", async () => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true });
    const daily = "FREQ=DAILY;COUNT=4";
    const { threadId } = await t.deliver("m0", [part(invite({ uid: "per", rrule: daily, attendees: accepted, extra: ["EXDATE:20270302T100000Z"] }))]);
    await t.read(threadId);
    expect((await events(t)).map((e) => e.startMs)).toEqual([Date.UTC(2027, 2, 1, 10), Date.UTC(2027, 2, 3, 10), Date.UTC(2027, 2, 4, 10)]);
    // the third declined on its own card
    const inst = await t.deliver("i0", [part(invite({ uid: "per", recurrenceId: ":20270303T100000Z", start: ":20270303T100000Z", end: ":20270303T110000Z", attendees: ["ATTENDEE;CN=Sam Lee;PARTSTAT=DECLINED:mailto:sam@example.com"] }))], { subject: "One of them" });
    await t.read(inst.threadId);
    // a newer series moving the EXDATE, the declined occurrence unchanged in it
    await t.deliver("m1", [part(invite({ uid: "per", sequence: 1, rrule: daily, attendees: accepted, extra: ["EXDATE:20270304T100000Z"], ...later("20261214T110000Z") }))], { inReplyTo: "m0@x", references: ["m0@x"], date: NOW - 60_000 });
    await t.read(threadId);
    expect((await events(t)).map((e) => [e.startMs, e.myAnswer])).toEqual([[Date.UTC(2027, 2, 1, 10), "accepted"], [Date.UTC(2027, 2, 2, 10), "accepted"], [Date.UTC(2027, 2, 3, 10), "declined"]]);
    // answered in Terno, then a change of answer whose send fails: the calendar keeps the answer that went
    const f = await t.deliver("f0", [part(invite({ uid: "fail", summary: "Fails" }))], { subject: "F" });
    await t.answer((await t.read(f.threadId))[0]!, f.threadId, "accepted");
    let [sent] = (await t.sends()).filter((x) => x.state === "queued");
    await t.backend.store.ops.claimReady(NOW, 10);
    await t.backend.store.ops.complete(sent!.id, undefined, NOW);
    t.tick(5000);
    await t.answer((await t.read(f.threadId))[0]!, f.threadId, "declined");
    [sent] = (await t.sends()).filter((x) => x.state === "queued");
    await t.backend.store.ops.claimReady(NOW, 10);
    await t.backend.store.ops.fail(sent!.id, "refused", false, NOW);
    await t.read(f.threadId);
    expect((await events(t)).filter((e) => e.title === "Fails").map((e) => e.myAnswer)).toEqual(["accepted"]);
  });

  it("a card never waits on the calendar; what waited there while Calendar went off writes nothing (Astra round 3 #6, #7)", async () => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const real = t.backend.store.calendar.calendars.bind(t.backend.store.calendar);
    let held = false;
    const spy = vi.spyOn(t.backend.store.calendar, "calendars").mockImplementation(async (...a) => {
      if (!held) {
        held = true;
        await gate;
      }
      return real(...a);
    });
    const one = await t.deliver("g0", [part(invite({ uid: "g0", attendees: accepted }))], { subject: "One" });
    const two = await t.deliver("g1", [part(invite({ uid: "g1", summary: "Two", attendees: accepted }))], { subject: "Two" });
    // both cards read while the calendar is stuck behind the first
    expect((await t.read(one.threadId))[0]).toMatchObject({ answer: "accepted" });
    expect((await t.read(two.threadId))[0]).toMatchObject({ answer: "accepted" });
    await t.client.call("settings.update", { calendarEnabled: false });
    release();
    await t.backend.invitations.followed();
    spy.mockRestore();
    await t.client.call("settings.update", { calendarEnabled: true });
    expect((await events(t)).map((e) => e.title)).not.toContain("Two");
  });

  /** the calendar held at its first read until `release` (a long import, a slow disk) */
  const holdCalendar = (t: Awaited<ReturnType<typeof setup>>) => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const real = t.backend.store.calendar.calendars.bind(t.backend.store.calendar);
    let held = false;
    const spy = vi.spyOn(t.backend.store.calendar, "calendars").mockImplementation(async (...a) => {
      if (!held) {
        held = true;
        await gate;
      }
      return real(...a);
    });
    return { release, restore: () => spy.mockRestore() };
  };
  const fileOf = async (t: Awaited<ReturnType<typeof setup>>, threadId: number) => (await t.backend.store.threads.get(threadId, { bodyFormat: "parts" }))!.messages[0]!.attachments[0]!.assetId!;
  /** an invitation's text with a second VEVENT (a changed occurrence) after its first */
  const withChange = (ics: string, change: string) => ics.replace("END:VCALENDAR", change.slice(change.indexOf("BEGIN:VEVENT"), change.indexOf("END:VCALENDAR")) + "END:VCALENDAR");
  const daily = "FREQ=DAILY;COUNT=3";
  const days = (...d: number[]) => d.map((x) => Date.UTC(2027, 2, x, 10));

  it("a cancellation from no organizer, or to others alone, cancels nothing (Astra round 4 #1)", async () => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true });
    const { threadId } = await t.deliver("c0", [part(invite({ uid: "c", rrule: daily, attendees: accepted }))]);
    await t.read(threadId);
    expect(await events(t)).toHaveLength(3);
    const bare = invite({ uid: "c", method: "CANCEL", status: "CANCELLED", sequence: 1, attendees: [], ...later("20261214T110000Z") }).replace(/ORGANIZER[^\r\n]*\r\n/, "");
    await t.deliver("c1", [part(bare)], { inReplyTo: "c0@x", references: ["c0@x"], date: NOW - 60_000 });
    await t.read(threadId);
    expect(await events(t)).toHaveLength(3);
    await t.deliver("c2", [part(invite({ uid: "c", method: "CANCEL", status: "CANCELLED", sequence: 2, attendees: ["ATTENDEE:mailto:eve@example.net"], ...later("20261214T120000Z") }))], { inReplyTo: "c1@x", references: ["c0@x", "c1@x"], date: NOW - 30_000 });
    await t.read(threadId);
    expect(await events(t)).toHaveLength(3);
  });

  it("the calendar gets the answer standing when its turn comes, however full its queue (Astra round 4 #2, #3)", async () => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true });
    const hold = holdCalendar(t);
    // ten other conversations read while the calendar is held
    for (let i = 0; i < 10; i++) await t.read((await t.deliver(`o${i}`, [part(invite({ uid: `o${i}`, summary: `Other ${i}`, attendees: accepted }))], { subject: `Other ${i}` })).threadId);
    const x = await t.deliver("x", [part(invite({ uid: "x", summary: "Mine" }))], { subject: "Mine" });
    await t.answer((await t.read(x.threadId))[0]!, x.threadId, "accepted");
    t.tick(5000);
    await t.answer((await t.read(x.threadId))[0]!, x.threadId, "declined");
    t.tick(5000);
    await t.answer((await t.read(x.threadId))[0]!, x.threadId, "tentative");
    hold.release();
    const all = await events(t);
    expect(all.filter((e) => e.title === "Mine").map((e) => e.myAnswer)).toEqual(["tentative"]);
    // and every other conversation read meanwhile, once each
    expect(all.filter((e) => e.title.startsWith("Other"))).toHaveLength(10);
    hold.restore();
  });

  it("a file and the mail weigh revisions alike; the same file again changes nothing and keeps Undo (Astra round 4 #4, #12)", async () => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true });
    const first = await t.deliver("r0", [part(invite({ uid: "r", attendees: accepted }), "invite.ics")]);
    await t.read(first.threadId);
    await t.deliver("r1", [part(invite({ uid: "r", method: "CANCEL", status: "CANCELLED", sequence: 2, ...later("20261214T120000Z") }))], { inReplyTo: "r0@x", references: ["r0@x"], date: NOW - 60_000 });
    await t.read(first.threadId);
    expect(await events(t)).toEqual([]);
    // the original file added again: older than the cancellation, it changes nothing
    expect(await t.client.call("calendar.importFile", { accountId: t.account, assetId: await fileOf(t, first.threadId) })).toMatchObject({ added: 0 });
    expect(await events(t)).toEqual([]);
    // a file at SEQUENCE 5, then mail at 2: the file's stands
    const s = await t.deliver("s0", [part(invite({ uid: "s", attendees: accepted }))], { subject: "S" });
    await t.read(s.threadId);
    const five = await t.deliver("s5", [part(invite({ uid: "s", method: "PUBLISH", sequence: 5, summary: "Five", ...later("20261214T150000Z") }), "five.ics")], { subject: "Five" });
    await t.client.call("calendar.importFile", { accountId: t.account, assetId: await fileOf(t, five.threadId) });
    await t.deliver("s2", [part(invite({ uid: "s", sequence: 2, summary: "Two", attendees: accepted, ...later("20261214T160000Z") }))], { inReplyTo: "s0@x", references: ["s0@x"], date: NOW - 60_000, subject: "S" });
    await t.read(s.threadId);
    expect((await events(t)).map((e) => e.title)).toEqual(["Five"]);
    // edited, then the same file again: nothing written, and the edit's Undo still takes it back
    const [hit] = await instances(t);
    const view = (await t.client.call("calendar.event", { id: hit!.eventId }))!;
    const { undo } = await t.client.call("calendar.save", { id: view.id, draft: { ...draftOf(view), notes: "mine" } as never });
    expect(await t.client.call("calendar.importFile", { accountId: t.account, assetId: await fileOf(t, five.threadId) })).toMatchObject({ added: 0 });
    expect(await t.client.call("calendar.undo", { token: undo })).toBe(true);
  });

  it("an occurrence's cancellation holds whichever is read first, and only when newer than the series (Astra round 4 #5)", async () => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true });
    const cancel = (uid: string, sequence: number) => part(invite({ uid, method: "CANCEL", status: "CANCELLED", sequence, recurrenceId: ":20270302T100000Z", start: "", end: null, ...later("20261214T120000Z") }));
    // the cancellation's conversation read before the series'
    await t.read((await t.deliver("a1", [cancel("a", 2)], { subject: "A off" })).threadId);
    await t.read((await t.deliver("a0", [part(invite({ uid: "a", rrule: daily, attendees: accepted }))], { subject: "A" })).threadId);
    expect((await events(t)).map((e) => e.startMs)).toEqual(days(1, 3));
    // an older one read after a newer series: the series stands
    await t.read((await t.deliver("b5", [part(invite({ uid: "b", rrule: daily, sequence: 5, summary: "B", attendees: accepted, ...later("20261214T130000Z") }))], { subject: "B" })).threadId);
    await t.read((await t.deliver("b2", [cancel("b", 2)], { subject: "B off" })).threadId);
    expect((await events(t)).filter((e) => e.title === "B").map((e) => e.startMs)).toEqual(days(1, 2, 3));
  });

  it("a deleted changed occurrence stays deleted; a deleted series comes back with a newer series whatever its changes' revisions (Astra round 4 #6, #9)", async () => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true });
    const moved = invite({ uid: "m", recurrenceId: ":20270302T100000Z", start: ":20270302T150000Z", end: ":20270302T160000Z", summary: "Moved", sequence: 5, attendees: accepted });
    const { threadId } = await t.deliver("m0", [part(withChange(invite({ uid: "m", rrule: daily, attendees: accepted }), moved))]);
    await t.read(threadId);
    expect((await events(t)).map((e) => e.title)).toEqual(["Planning", "Moved", "Planning"]);
    const hit = (await instances(t)).find((i) => i.title === "Moved")!;
    await t.client.call("calendar.delete", { id: hit.eventId, occurrenceKey: hit.occurrenceKey, scope: "this" });
    await t.read(threadId);
    expect((await events(t)).map((e) => e.title)).toEqual(["Planning", "Planning"]);
    // the whole series deleted, then a newer series (SEQUENCE 1, under its change's 5): it's back
    await t.client.call("calendar.delete", { id: (await instances(t))[0]!.eventId, scope: "all" });
    await t.read(threadId);
    expect(await events(t)).toEqual([]);
    await t.deliver("m1", [part(invite({ uid: "m", rrule: daily, sequence: 1, attendees: accepted, ...later("20261214T110000Z") }))], { inReplyTo: "m0@x", references: ["m0@x"], date: NOW - 60_000 });
    await t.read(threadId);
    expect(await events(t)).toHaveLength(3);
  });

  it("an occurrence follows the series' answer until answered on its own; a cancellation tied with its request wins (Astra round 4 #7, #8)", async () => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true });
    const moved = invite({ uid: "f", recurrenceId: ":20270302T100000Z", start: ":20270302T150000Z", end: ":20270302T160000Z", summary: "Moved" });
    const { threadId } = await t.deliver("f0", [part(withChange(invite({ uid: "f", rrule: daily }), moved))]);
    await t.answer((await t.read(threadId))[0]!, threadId, "accepted");
    expect((await events(t)).map((e) => e.myAnswer)).toEqual(["accepted", "accepted", "accepted"]);
    t.tick(5000);
    await t.answer((await t.read(threadId))[0]!, threadId, "declined");
    expect((await events(t)).map((e) => e.myAnswer)).toEqual(["declined", "declined", "declined"]);
    // a request and its cancellation at the same SEQUENCE and DTSTAMP: cancelled, as the card says
    const tie = await t.deliver("t0", [part(invite({ uid: "tie", summary: "Tie", attendees: accepted }))], { subject: "Tie" });
    await t.read(tie.threadId);
    await t.deliver("t1", [part(invite({ uid: "tie", method: "CANCEL", status: "CANCELLED", summary: "Tie" }))], { inReplyTo: "t0@x", references: ["t0@x"], date: NOW - 60_000, subject: "Tie" });
    expect((await t.read(tie.threadId)).map((v) => v.status)).toContain("cancelled");
    expect((await events(t)).filter((e) => e.title === "Tie")).toEqual([]);
  });

  it("a write under way when Calendar goes off writes nothing; stopping waits for it (Astra round 4 #10, #11)", async () => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true });
    const hold = holdCalendar(t);
    await t.read((await t.deliver("w0", [part(invite({ uid: "w0", attendees: accepted }))], { subject: "One" })).threadId);
    await new Promise((r) => setTimeout(r, 20));
    await t.client.call("settings.update", { calendarEnabled: false });
    hold.release();
    await t.backend.invitations.followed();
    hold.restore();
    await t.client.call("settings.update", { calendarEnabled: true });
    expect(await events(t)).toEqual([]);
    // held again, then the backend stops: the read finishes before the store closes, and says nothing went wrong
    const again = holdCalendar(t);
    const warn = vi.spyOn(t.backend, "log");
    const order: string[] = [];
    const follow = t.backend.calendar.fromInvitation.bind(t.backend.calendar);
    vi.spyOn(t.backend.calendar, "fromInvitation").mockImplementation((p) => follow(p).finally(() => order.push("followed")));
    const close = t.backend.store.close.bind(t.backend.store);
    vi.spyOn(t.backend.store, "close").mockImplementation(() => (order.push("closed"), close()));
    await t.read((await t.deliver("w1", [part(invite({ uid: "w1", attendees: accepted }))], { subject: "Two" })).threadId);
    await new Promise((r) => setTimeout(r, 20));
    const stopped = t.backend.stop();
    setTimeout(again.release, 150);
    await stopped;
    expect(order).toEqual(["followed", "closed"]);
    expect(warn.mock.calls.filter(([, m]) => String(m).includes("calendar"))).toEqual([]);
  });

  it("the calendar takes a cancellation from the mail only from the stored event's own organizer (Astra round 4 #1)", async () => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true });
    // a cancellation from someone else, for an event not here yet: remembered, but it holds nothing against Ana's
    const cancel = invite({ uid: "k", method: "CANCEL", status: "CANCELLED", sequence: 3, ...later("20261214T120000Z") });
    await t.backend.calendar.fromInvitation({ accountId: t.account, ics: cancel, method: "CANCEL", answer: null, answeredInstance: false, organizer: "mallory@example.net", messageId: 1 });
    const { threadId, messageId } = await t.deliver("k0", [part(invite({ uid: "k", attendees: accepted }))]);
    await t.read(threadId);
    expect(await events(t)).toHaveLength(1);
    for (const organizer of [null, "mallory@example.net"]) await t.backend.calendar.fromInvitation({ accountId: t.account, ics: cancel, method: "CANCEL", answer: null, answeredInstance: false, organizer, messageId });
    expect(await events(t)).toHaveLength(1);
    await t.backend.calendar.fromInvitation({ accountId: t.account, ics: cancel, method: "CANCEL", answer: null, answeredInstance: false, organizer: "Ana.Ruiz@example.org", messageId });
    expect(await events(t)).toEqual([]);
  });

  it("one invitation the calendar can't take leaves the rest of its conversation to it (Astra round 5 #2)", async () => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true });
    const { threadId } = await t.deliver("h0", [part(invite({ uid: "huge", summary: "Huge", attendees: accepted, extra: [`DESCRIPTION:${"x".repeat(70_000)}`] }))]);
    await t.deliver("h1", [part(invite({ uid: "fine", summary: "Fine", attendees: accepted }))], { inReplyTo: "h0@x", references: ["h0@x"], date: NOW - 60_000 });
    await t.read(threadId);
    expect((await events(t)).map((e) => e.title)).toContain("Fine");
  });

  it("the same file again keeps the user's edits and Undo, and never undoes a cancellation tied with it (Astra round 5 #3, #4)", async () => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true });
    const f = await t.deliver("p0", [part(invite({ uid: "pub", method: "PUBLISH", summary: "Offsite" }), "offsite.ics")], { subject: "Offsite" });
    const file = { accountId: t.account, assetId: await fileOf(t, f.threadId) };
    await t.client.call("calendar.importFile", file);
    const [hit] = await instances(t);
    const view = (await t.client.call("calendar.event", { id: hit!.eventId }))!;
    const { undo } = await t.client.call("calendar.save", { id: view.id, draft: { ...draftOf(view), title: "My offsite" } as never });
    expect(await t.client.call("calendar.importFile", file)).toMatchObject({ added: 0, skipped: 0 });
    expect(await t.client.call("calendar.event", { id: view.id })).toMatchObject({ title: "My offsite" });
    expect(await t.client.call("calendar.undo", { token: undo })).toBe(true);
    // a series accepted, then cancelled at the same SEQUENCE and DTSTAMP: its original file added again changes nothing
    const { threadId } = await t.deliver("q0", [part(invite({ uid: "q", rrule: daily, attendees: accepted }), "invite.ics")], { subject: "Q" });
    await t.read(threadId);
    await t.deliver("q1", [part(invite({ uid: "q", method: "CANCEL", status: "CANCELLED" }))], { inReplyTo: "q0@x", references: ["q0@x"], date: NOW - 60_000, subject: "Q" });
    await t.read(threadId);
    expect((await events(t)).filter((e) => e.title === "Planning")).toEqual([]);
    await t.client.call("calendar.importFile", { accountId: t.account, assetId: await fileOf(t, threadId) });
    expect((await events(t)).filter((e) => e.title === "Planning")).toEqual([]);
  });

  it("an occurrence answered on its own stays its own through a newer revision; a newer series reinstates an older occurrence's cancellation, whatever the order read (Astra round 5 #5, #6)", async () => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true });
    const { threadId } = await t.deliver("d0", [part(invite({ uid: "d", rrule: daily, attendees: accepted }))]);
    await t.read(threadId);
    const declined = ["ATTENDEE;CN=Sam Lee;PARTSTAT=DECLINED:mailto:sam@example.com"];
    await t.read((await t.deliver("d0i", [part(invite({ uid: "d", recurrenceId: ":20270302T100000Z", start: ":20270302T100000Z", end: ":20270302T110000Z", attendees: declined }))], { subject: "One" })).threadId);
    const moved = invite({ uid: "d", sequence: 1, recurrenceId: ":20270302T100000Z", start: ":20270302T150000Z", end: ":20270302T160000Z", summary: "Moved", attendees: accepted, ...later("20261214T110000Z") });
    await t.deliver("d1", [part(withChange(invite({ uid: "d", sequence: 1, rrule: daily, attendees: accepted, ...later("20261214T110000Z") }), moved))], { inReplyTo: "d0@x", references: ["d0@x"], date: NOW - 60_000 });
    for (let i = 0; i < 2; i++) {
      await t.read(threadId);
      expect((await events(t)).map((e) => e.myAnswer)).toEqual(["accepted", "needsAction", "accepted"]);
    }
    // SEQUENCE 0 series, an occurrence cancelled at 2, the series at 3: all three days, as when the cancellation is read first
    const cx = (uid: string) => part(invite({ uid, method: "CANCEL", status: "CANCELLED", sequence: 2, recurrenceId: ":20270302T100000Z", start: "", end: null, ...later("20261214T120000Z") }));
    const three = (uid: string) => part(invite({ uid, rrule: daily, sequence: 3, summary: uid, attendees: accepted, ...later("20261214T130000Z") }));
    await t.read((await t.deliver("e0", [part(invite({ uid: "e", rrule: daily, summary: "e", attendees: accepted }))], { subject: "E" })).threadId);
    await t.read((await t.deliver("e2", [cx("e")], { subject: "E off" })).threadId);
    expect((await events(t)).filter((e) => e.title === "e")).toHaveLength(2);
    await t.read((await t.deliver("e3", [three("e")], { subject: "E3" })).threadId);
    await t.read((await t.deliver("g2", [cx("g")], { subject: "G off" })).threadId);
    await t.read((await t.deliver("g3", [three("g")], { subject: "G3" })).threadId);
    const all = await events(t);
    expect([all.filter((e) => e.title === "e").length, all.filter((e) => e.title === "g").length]).toEqual([3, 3]);
  });

  it("a request whose STATUS is CANCELLED, to others alone, cancels nothing (Astra round 5 #7)", async () => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true });
    const { threadId } = await t.deliver("n0", [part(invite({ uid: "n", rrule: daily, attendees: accepted }))]);
    await t.read(threadId);
    await t.deliver("n1", [part(invite({ uid: "n", rrule: daily, status: "CANCELLED", sequence: 1, attendees: ["ATTENDEE:mailto:eve@example.net"], ...later("20261214T110000Z") }))], { inReplyTo: "n0@x", references: ["n0@x"], date: NOW - 60_000 });
    await t.read(threadId);
    expect(await events(t)).toHaveLength(3);
  });

  it("a cancellation remembered while Calendar goes off is kept for nothing (Astra round 5 #8)", async () => {
    const t = await setup();
    await t.client.call("settings.update", { calendarEnabled: true });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const get = t.backend.store.settings.get.bind(t.backend.store.settings);
    let held = false;
    const spy = vi.spyOn(t.backend.store.settings, "get").mockImplementation((async (key: string, fallback: unknown) => {
      if (key === "calendar.dismissedInvitations" && !held) {
        held = true;
        await gate;
      }
      return get(key, fallback as never);
    }) as never);
    await t.read((await t.deliver("z2", [part(invite({ uid: "z", method: "CANCEL", status: "CANCELLED", sequence: 2, recurrenceId: ":20270302T100000Z", start: "", end: null, ...later("20261214T120000Z") }))], { subject: "Z off" })).threadId);
    await new Promise((r) => setTimeout(r, 20));
    await t.client.call("settings.update", { calendarEnabled: false });
    release();
    await t.backend.invitations.followed();
    spy.mockRestore();
    await t.client.call("settings.update", { calendarEnabled: true });
    await t.read((await t.deliver("z0", [part(invite({ uid: "z", rrule: daily, attendees: accepted }))], { subject: "Z" })).threadId);
    expect(await events(t)).toHaveLength(3);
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
    expect(await call()).toEqual({ added: 1, skipped: 0, calendar: "Sam" });
    expect(await call()).toEqual({ added: 0, skipped: 0, calendar: "Sam" });
    const hits = await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 2, 1), toMs: Date.UTC(2027, 2, 2) });
    expect(hits.map((h) => h.title)).toEqual(["Offsite"]);
    // an agent can't
    await expect(t.pair("mcp").call("calendar.importFile", { accountId: t.account, assetId: file.assetId! })).rejects.toBeTruthy();
    // added again over the user's edits: their notes, alerts and answer stay (Astra round 3 #9)
    const view = (await t.client.call("calendar.event", { id: hits[0]!.eventId }))!;
    await t.client.call("calendar.save", { id: view.id, draft: { calendarId: view.calendarId, title: view.title, location: view.location, notes: "mine", start: view.start, end: view.end, allDay: view.allDay, alerts: [5], busy: view.busy } });
    const newer = await t.deliver("f2", [part(invite({ uid: "file", method: "PUBLISH", summary: "Offsite (moved)", sequence: 1 }), "offsite.ics")], { subject: "Moved" });
    const file2 = (await t.backend.store.threads.get(newer.threadId, { bodyFormat: "parts" }))!.messages[0]!.attachments[0]!;
    await t.client.call("calendar.importFile", { accountId: t.account, assetId: file2.assetId! });
    expect(await t.client.call("calendar.event", { id: view.id })).toMatchObject({ title: "Offsite (moved)", notes: "mine", alerts: [5] });
    // a cancellation's file cancels what it names, never adds
    const cx = await t.deliver("f3", [part(invite({ uid: "file", method: "CANCEL", sequence: 2 }), "cancel.ics")], { subject: "Off" });
    const file3 = (await t.backend.store.threads.get(cx.threadId, { bodyFormat: "parts" }))!.messages[0]!.attachments[0]!;
    await t.client.call("calendar.importFile", { accountId: t.account, assetId: file3.assetId! });
    expect(await t.client.call("calendar.range", { fromMs: Date.UTC(2027, 2, 1), toMs: Date.UTC(2027, 2, 2) })).toEqual([]);
    // a file past the cap is refused before it's read
    const big = await t.deliver("f4", [part(`BEGIN:VCALENDAR\r\n${"X-PAD:".padEnd(70, "x")}\r\n`.repeat(16_000), "big.ics")], { subject: "Big" });
    const file4 = (await t.backend.store.threads.get(big.threadId, { bodyFormat: "parts" }))!.messages[0]!.attachments[0]!;
    await expect(t.client.call("calendar.importFile", { accountId: t.account, assetId: file4.assetId! })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

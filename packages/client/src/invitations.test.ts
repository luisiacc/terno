/**
 * Plans 464 and 467: one read a conversation however many of its messages carry an invitation, again only when one of
 * them changes or an answer's send moves on, and an answer's view as the backend gives it back; on a fake connection, as
 * every host uses it.
 */
import type { InvitationView } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeEach, describe, expect, it } from "vitest";
import { cell } from "./autosaved-list";
import { conversationInvitationKey, invitationKey, invitationLine, invitations, NO_INVITATIONS, pendingKey, type Invitations, type InvitationsState } from "./invitations";
import type { RpcLike } from "./rpc";

const calls: { method: string; params: Record<string, unknown> }[] = [];
const listeners = new Map<string, (payload: unknown) => void>();
let reply: (method: string, params: Record<string, unknown>) => unknown = () => [];
const rpc = {
  call: async (method: string, params: Record<string, unknown>) => {
    calls.push({ method, params });
    return reply(method, params);
  },
  on: (event: string, fn: (payload: unknown) => void) => {
    listeners.set(event, fn);
    return () => listeners.delete(event);
  },
} as unknown as RpcLike;

const view = (over: Partial<InvitationView> = {}): InvitationView => ({
  messageId: 1, attachmentId: 10, method: "REQUEST", uid: "u1", recurrenceId: null, sequence: 0, stamp: "20261214T100000Z", title: "Review", start: null, end: null, repeats: null, location: null,
  organizer: { name: "Ana", email: "ana@example.com" }, you: "sam@example.com", status: "open", route: "email", canAnswer: true, answer: null, earlierAnswer: null, delivery: null, opId: null, ...over,
});
const tick = () => new Promise((r) => setTimeout(r, 0));
const reads = () => calls.filter((c) => c.method === "invitations.read").length;
const ics = { id: 10, filename: "invite.ics", mime: "text/calendar", size: 900, assetId: "a1" };

let state = cell<InvitationsState>(NO_INVITATIONS);
let said: string[] = [];
let engine: Invitations;

beforeEach(() => {
  setLocale("en", en);
  calls.length = 0;
  listeners.clear();
  said = [];
  state = cell<InvitationsState>(NO_INVITATIONS);
  engine = invitations({
    rpc,
    onAttach: (fn) => {
      listeners.set("attach", fn as (payload: unknown) => void);
      return () => listeners.delete("attach");
    },
    state,
    sent: (answer, name) => said.push(`sent ${answer} ${name}`),
    error: (message) => said.push(`error ${message}`),
  });
  reply = () => [view()];
});

describe("the invitations engine", () => {
  it("keys a message by its calendar parts and place, and gives none to a message without one", () => {
    expect(invitationKey({ id: 1, attachments: [{ id: 3, filename: "a.pdf", mime: "application/pdf", size: 1 }] })).toBeNull();
    const key = invitationKey({ id: 1, attachments: [ics] });
    expect(key).not.toBeNull();
    expect(invitationKey({ id: 1, attachments: [ics], isTrash: true })).not.toBe(key);
    // a conversation's: every message's parts, so a folded one changing changes it (plan 467, Codex's critique 5)
    const pdf = { id: 2, attachments: [{ id: 3, filename: "a.pdf", mime: "application/pdf", size: 1 }] };
    expect(conversationInvitationKey([pdf])).toBeNull();
    const both = conversationInvitationKey([{ id: 1, attachments: [ics] }, { id: 2, attachments: [{ ...ics, id: 11, assetId: undefined }] }]);
    expect(conversationInvitationKey([{ id: 1, attachments: [ics] }, { id: 2, attachments: [{ ...ics, id: 11, assetId: "a2" }] }])).not.toBe(both);
  });

  it("reads a conversation once for all of its messages, and again each time it shows (Codex code review #7)", async () => {
    engine.watch(7);
    engine.watch(7);
    await tick();
    expect(reads()).toBe(1);
    expect(state.get().byThread.get(7)).toHaveLength(1);
    // shown again (back from Trash, reopened after a cancellation was read elsewhere): what's kept shows, then what's true
    reply = () => [view({ status: "wasCancelled", canAnswer: false })];
    engine.watch(7);
    expect(state.get().byThread.get(7)?.[0]?.status).toBe("open");
    await tick();
    expect(reads()).toBe(2);
    expect(state.get().byThread.get(7)?.[0]?.status).toBe("wasCancelled");
  });

  it("keeps one read in flight a conversation; one asked meanwhile follows it, and the newest is what shows (Codex code review #8)", async () => {
    let release: (() => void) | null = null;
    let n = 0;
    reply = () => {
      const i = ++n;
      return i === 1 ? new Promise((r) => (release = () => r([view({ sequence: 1 })]))) : [view({ sequence: 2 })];
    };
    engine.watch(7);
    await tick();
    engine.watch(7);
    await tick();
    expect(reads()).toBe(1);
    release!();
    await tick();
    await tick();
    expect(reads()).toBe(2);
    expect(state.get().byThread.get(7)?.[0]?.sequence).toBe(2);
  });

  it("a send that settles while a read is out (before any card names its op) is read again (Codex's second round)", async () => {
    let release: (() => void) | null = null;
    let n = 0;
    reply = () => (++n === 1 ? new Promise((r) => (release = () => r([view({ answer: "accepted", delivery: "sending", opId: "op-9" })]))) : [view({ answer: "accepted", delivery: "sent", opId: "op-9" })]);
    engine.watch(7);
    await tick();
    listeners.get("op")?.({ id: "op-9", kind: "send", state: "succeeded" });
    release!();
    await tick();
    await tick();
    expect(reads()).toBe(2);
    expect(state.get().byThread.get(7)?.[0]?.delivery).toBe("sent");
  });

  it("a read that began before an answer never shows over the answer's card (Codex's second round)", async () => {
    let release: (() => void) | null = null;
    let n = 0;
    reply = (method) => {
      if (method === "invitations.answer") return view({ answer: "accepted", delivery: "sending", opId: "op-9" });
      n++;
      if (n === 1) return [view()];
      if (n === 2) return new Promise((r) => (release = () => r([view()])));
      throw new Error("offline");
    };
    engine.watch(7);
    await tick();
    // shown again: a read goes out, then the answer comes back before it
    engine.watch(7);
    await tick();
    await engine.answer(7, view(), "accepted");
    release!();
    await tick();
    await tick();
    expect(state.get().byThread.get(7)?.[0]).toMatchObject({ answer: "accepted", delivery: "sending" });
  });

  it("reads every conversation on screen again after a reconnection (Codex's second round)", async () => {
    engine.watch(7);
    await tick();
    listeners.get("attach")?.(undefined);
    await tick();
    expect(reads()).toBe(2);
  });

  it("reads nothing for a conversation no one shows: not after a send, a reconnection or an answer, and again once it shows (plan 467, Codex's code review, 1)", async () => {
    reply = (method) => (method === "invitations.answer" ? view({ answer: "accepted", delivery: "sending", opId: "op-1" }) : [view({ opId: "op-1", delivery: "sending", answer: "accepted" })]);
    const release = engine.watch(7);
    await tick();
    expect(reads()).toBe(1);
    // the answer goes, and the reader is left at once: the answer's view still shows if it comes back
    const going = engine.answer(7, view(), "accepted");
    release();
    await going;
    listeners.get("op")?.({ id: "op-1", kind: "send", state: "succeeded" });
    listeners.get("attach")?.(undefined);
    await tick();
    expect(reads()).toBe(1);
    expect(state.get().byThread.get(7)?.[0]?.answer).toBe("accepted");
    engine.watch(7);
    await tick();
    expect(reads()).toBe(2);
  });

  it("asks in one render are one read, and an unfolded message's ask later is another (plan 467, Codex's code review, 2)", async () => {
    // the conversation and its open line watch together
    engine.watch(7);
    engine.watch(7);
    await tick();
    await tick();
    expect(reads()).toBe(1);
    // a folded message with a part opens: what's true now (a read that failed before is tried again)
    engine.watch(7);
    await tick();
    expect(reads()).toBe(2);
  });

  it("starts no read asked for just before it stopped or was let go (plan 467, Codex's code review, 1)", async () => {
    engine.watch(7);
    engine.stop();
    await tick();
    expect(reads()).toBe(0);
  });

  it("keeps every conversation on screen past the bound", async () => {
    engine.watch(1);
    for (let id = 2; id <= 20; id++) engine.watch(id)();
    await tick();
    expect(state.get().byThread.has(1)).toBe(true);
    expect(state.get().byThread.size).toBeLessThanOrEqual(12);
  });

  it("reads again when a send a card shows moves on, not for other sends", async () => {
    reply = () => [view({ opId: "op-1", delivery: "sending", answer: "accepted" })];
    engine.watch(7);
    await tick();
    listeners.get("op")?.({ id: "op-2", kind: "send", state: "succeeded" });
    await tick();
    expect(reads()).toBe(1);
    listeners.get("op")?.({ id: "op-1", kind: "send", state: "failed" });
    await tick();
    expect(reads()).toBe(2);
  });

  it("keeps a bounded few conversations, once let go", async () => {
    for (let id = 1; id <= 20; id++) engine.watch(id)();
    await tick();
    expect(state.get().byThread.size).toBeLessThanOrEqual(12);
    expect(state.get().byThread.has(20)).toBe(true);
  });

  it("takes the card an answer gives back, says where the answer goes, and reads again after (a send that settled first is caught)", async () => {
    engine.watch(7);
    await tick();
    // the send fails before the card ever knew its op: the read after the answer says so
    reply = (method) => (method === "invitations.answer" ? view({ answer: "accepted", delivery: "sending", opId: "op-1" }) : [view({ answer: null, delivery: "failed", opId: "op-1" })]);
    await engine.answer(7, view(), "accepted");
    expect(calls.find((c) => c.method === "invitations.answer")).toMatchObject({ params: { threadId: 7, messageId: 1, attachmentId: 10, uid: "u1", recurrenceId: null, sequence: 0, stamp: "20261214T100000Z", answer: "accepted" } });
    expect(said).toEqual(["sent accepted Ana"]);
    await tick();
    expect(state.get().byThread.get(7)?.[0]?.delivery).toBe("failed");
  });

  it("says a refusal in the backend's words and reads the card again", async () => {
    engine.watch(7);
    await tick();
    reply = (method) => {
      if (method === "invitations.answer") throw new Error("This invitation changed. Look at it again.");
      return [view({ sequence: 1 })];
    };
    await engine.answer(7, view(), "declined");
    await tick();
    expect(said).toEqual(["error This invitation changed. Look at it again."]);
    expect(state.get().byThread.get(7)?.[0]?.sequence).toBe(1);
  });
  it("shows an answer on its way at once, takes no other for it until it settles, and drops it after (Codex's critique 7)", async () => {
    engine.watch(7);
    await tick();
    let release: (() => void) | null = null;
    reply = (method) => (method === "invitations.answer" ? new Promise((r) => (release = () => r(view({ answer: "accepted", delivery: "sending", opId: "op-1" })))) : [view({ answer: "accepted", delivery: "sending", opId: "op-1" })]);
    const first = engine.answer(7, view(), "accepted");
    expect(state.get().pending.get(pendingKey(7, view()))).toBe("accepted");
    await engine.answer(7, view(), "declined");
    expect(calls.filter((c) => c.method === "invitations.answer")).toHaveLength(1);
    release!();
    await first;
    expect(state.get().pending.size).toBe(0);
  });

  it("a stopped engine (the phone's mailbox switched) says nothing of an answer that settles after, and shows nothing (Codex's critique 2)", async () => {
    engine.watch(7);
    await tick();
    let release: (() => void) | null = null;
    reply = (method) => (method === "invitations.answer" ? new Promise((r) => (release = () => r(view({ answer: "accepted", delivery: "sending" })))) : [view()]);
    const going = engine.answer(7, view(), "accepted");
    engine.stop();
    release!();
    await going;
    await tick();
    expect(said).toEqual([]);
    expect(state.get()).toEqual(NO_INVITATIONS);
    engine.watch(7);
    await tick();
    expect(state.get().byThread.size).toBe(0);
  });
});

describe("invitationLine: what a line says, on every host (plan 464, the owner's review)", () => {
  const START = Date.UTC(2027, 2, 1, 15);
  const at = (over: Partial<InvitationView> = {}) => view({ start: { kind: "instant", ms: START, wall: START, zone: "UTC", label: null }, ...over });
  const message = { from: { name: "Ana", email: "Ana@Example.com" }, attachments: [ics], isSpam: false, isTrash: false };
  const line = (v: InvitationView, m: Partial<typeof message> = {}, picked: Parameters<typeof invitationLine>[2] = null) => invitationLine(v, { ...message, ...m }, picked);

  it("a line where email is the answer, none where Google or Outlook hold the invitation, nor in the states the email says itself", () => {
    expect(line(at())).toMatchObject({ canAnswer: true, answer: null, overtaken: null, notes: [] });
    expect(line(at({ route: "google-calendar", canAnswer: false }))).toBeNull();
    expect(line(at({ route: "outlook-calendar", canAnswer: false }))).toBeNull();
    // a connected calendar answers it (plan 475 §6.1): a line only while it's answerable, never an overtaken one
    expect(line(at({ route: "google-calendar", canAnswer: true, answer: "accepted" }))).toMatchObject({ canAnswer: true, answer: "accepted" });
    expect(line(at({ route: "google-calendar", canAnswer: false, status: "updated" }))).toBeNull();
    for (const status of ["cancelled", "ended", "organizer", "notInvited", "unanswerable", "trash"] as const) expect(line(at({ status, canAnswer: false }))).toBeNull();
  });

  it("an update or cancellation since in place of the answers, for a guest only (plan 464's review, 4)", () => {
    expect(line(at({ status: "updated", canAnswer: false }))).toMatchObject({ canAnswer: false, overtaken: "This invitation was updated. Answer the newest one." });
    expect(line(at({ status: "wasCancelled", canAnswer: false }))?.overtaken).toBe("This event was cancelled.");
    expect(line(at({ status: "updated", canAnswer: false, you: null }))).toBeNull();
  });

  it("an answer that didn't surely go stays, without asking to pick again once nothing can be picked (plan 464's review, 1 and 3)", () => {
    expect(line(at({ status: "ended", canAnswer: false, answer: "accepted", delivery: "failed" }))?.notes).toEqual(["Your answer wasn’t sent."]);
    expect(line(at({ status: "trash", canAnswer: false, answer: "accepted", delivery: "uncertain" }))?.notes).toEqual(["Terno isn’t sure your answer was sent. Check Sent."]);
    expect(line(at({ answer: "accepted", delivery: "failed" }))?.notes).toEqual(["Your answer wasn’t sent. Pick it again to retry."]);
    // an answer on its way from this screen says nothing of the last one's failure
    expect(line(at({ answer: "accepted", delivery: "failed" }), {}, "declined")).toMatchObject({ answer: "declined", notes: [] });
  });

  it("says where the answer goes when the organizer isn't the sender (plan 464's review, 2)", () => {
    expect(line(at({ organizer: { name: "Sam Lee", email: "sam@example.org" } }))?.notes).toEqual(["Your answer goes to Sam Lee (sam@example.org)."]);
    expect(line(at({ organizer: { name: null, email: "sam@example.org" } }))?.notes).toEqual(["Your answer goes to sam@example.org."]);
  });

  it("goes by the message's place now, not the last read's: nothing in Spam, no answers in Trash (plan 467, Codex's critique 6)", () => {
    expect(line(at(), { isSpam: true })).toBeNull();
    expect(line(at(), { isTrash: true })).toBeNull();
    expect(line(at({ answer: "accepted", delivery: "failed" }), { isTrash: true })).toMatchObject({ canAnswer: false, notes: ["Your answer wasn’t sent."] });
    // in Trash an update or a cancellation since isn't news: only an answer that didn't surely go (Codex's code review, 5)
    for (const status of ["updated", "wasCancelled"] as const) {
      expect(line(at({ status, canAnswer: false }), { isTrash: true })).toBeNull();
      expect(line(at({ status, canAnswer: false, answer: "accepted", delivery: "failed" }), { isTrash: true })).toMatchObject({ overtaken: null, notes: ["Your answer wasn’t sent."] });
    }
  });

  it("nothing for a part the message no longer has, whatever the last read kept (plan 467, Codex's code review, 3)", () => {
    expect(line(at(), { attachments: [] })).toBeNull();
    expect(line(at(), { attachments: [{ ...ics, id: 11 }] })).toBeNull();
    expect(line(at(), { attachments: [{ ...ics, mime: "application/pdf", filename: "a.pdf" }] })).toBeNull();
  });
});

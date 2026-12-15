// @vitest-environment jsdom
/**
 * Plan 463 in the window: one read a conversation however many of its messages carry an invitation, again only when
 * one of them changes or an answer's send moves on, and an answer's card as the backend gives it back.
 */
import type { InvitationView } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.hoisted(() => {
  (globalThis as Record<string, unknown>).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
});

const calls: { method: string; params: Record<string, unknown> }[] = [];
const listeners = new Map<string, (payload: unknown) => void>();
let reply: (method: string, params: Record<string, unknown>) => unknown = () => [];
vi.mock("~/rpc/connection", () => ({
  client: {
    call: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      return reply(method, params);
    },
    onAttach: (fn: () => void) => {
      listeners.set("attach", fn as (payload: unknown) => void);
      return () => {};
    },
    on: (event: string, fn: (payload: unknown) => void) => {
      listeners.set(event, fn);
      return () => {};
    },
  },
}));

const { answerInvitation, invitationKey, needInvitations, resetInvitations, useInvitations } = await import("./invitations");
const { useSnack, resetSnacks } = await import("./snack");

const view = (over: Partial<InvitationView> = {}): InvitationView => ({
  messageId: 1, attachmentId: 10, method: "REQUEST", uid: "u1", recurrenceId: null, sequence: 0, stamp: "20261214T100000Z", title: "Review", start: null, end: null, repeats: null, location: null,
  organizer: { name: "Ana", email: "ana@example.com" }, you: "sam@example.com", status: "open", route: "email", canAnswer: true, answer: null, earlierAnswer: null, delivery: null, opId: null, ...over,
});
const tick = () => new Promise((r) => setTimeout(r, 0));
const reads = () => calls.filter((c) => c.method === "invitations.read").length;
const ics = { id: 10, filename: "invite.ics", mime: "text/calendar", size: 900, assetId: "a1" };

beforeEach(() => {
  setLocale("en", en);
  calls.length = 0;
  resetInvitations();
  resetSnacks();
  reply = () => [view()];
});

describe("invitation cards in the window", () => {
  it("keys a message by its calendar parts and place, and gives none to a message without one", () => {
    expect(invitationKey({ id: 1, attachments: [{ id: 3, filename: "a.pdf", mime: "application/pdf", size: 1 }] })).toBeNull();
    const key = invitationKey({ id: 1, attachments: [ics] });
    expect(key).not.toBeNull();
    expect(invitationKey({ id: 1, attachments: [ics], isTrash: true })).not.toBe(key);
  });

  it("reads a conversation once for all of its messages, and again each time it shows (Codex code review #7)", async () => {
    needInvitations(7);
    needInvitations(7);
    await tick();
    expect(reads()).toBe(1);
    expect(useInvitations.getState().byThread.get(7)).toHaveLength(1);
    // shown again (back from Trash, reopened after a cancellation was read elsewhere): what's kept shows, then what's true
    reply = () => [view({ status: "wasCancelled", canAnswer: false })];
    needInvitations(7);
    expect(useInvitations.getState().byThread.get(7)?.[0]?.status).toBe("open");
    await tick();
    expect(reads()).toBe(2);
    expect(useInvitations.getState().byThread.get(7)?.[0]?.status).toBe("wasCancelled");
  });

  it("keeps one read in flight a conversation; one asked meanwhile follows it, and the newest is what shows (Codex code review #8)", async () => {
    let release: (() => void) | null = null;
    let n = 0;
    reply = () => {
      const i = ++n;
      return i === 1 ? new Promise((r) => (release = () => r([view({ sequence: 1 })]))) : [view({ sequence: 2 })];
    };
    needInvitations(7);
    await tick();
    needInvitations(7);
    await tick();
    expect(reads()).toBe(1);
    release!();
    await tick();
    await tick();
    expect(reads()).toBe(2);
    expect(useInvitations.getState().byThread.get(7)?.[0]?.sequence).toBe(2);
  });

  it("a send that settles while a read is out (before any card names its op) is read again (Codex's second round)", async () => {
    let release: (() => void) | null = null;
    let n = 0;
    reply = () => (++n === 1 ? new Promise((r) => (release = () => r([view({ answer: "accepted", delivery: "sending", opId: "op-9" })]))) : [view({ answer: "accepted", delivery: "sent", opId: "op-9" })]);
    needInvitations(7);
    await tick();
    listeners.get("op")?.({ id: "op-9", kind: "send", state: "succeeded" });
    release!();
    await tick();
    await tick();
    expect(reads()).toBe(2);
    expect(useInvitations.getState().byThread.get(7)?.[0]?.delivery).toBe("sent");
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
    needInvitations(7);
    await tick();
    // shown again: a read goes out, then the answer comes back before it
    needInvitations(7);
    await tick();
    await answerInvitation(7, view(), "accepted");
    release!();
    await tick();
    await tick();
    expect(useInvitations.getState().byThread.get(7)?.[0]).toMatchObject({ answer: "accepted", delivery: "sending" });
  });

  it("reads every conversation kept again after a reconnection (Codex's second round)", async () => {
    needInvitations(7);
    await tick();
    listeners.get("attach")?.(undefined);
    await tick();
    expect(reads()).toBe(2);
  });

  it("reads again when a send a card shows moves on, not for other sends", async () => {
    reply = () => [view({ opId: "op-1", delivery: "sending", answer: "accepted" })];
    needInvitations(7);
    await tick();
    listeners.get("op")?.({ id: "op-2", kind: "send", state: "succeeded" });
    await tick();
    expect(reads()).toBe(1);
    listeners.get("op")?.({ id: "op-1", kind: "send", state: "failed" });
    await tick();
    expect(reads()).toBe(2);
  });

  it("keeps a bounded few conversations", async () => {
    for (let id = 1; id <= 20; id++) needInvitations(id);
    await tick();
    expect(useInvitations.getState().byThread.size).toBeLessThanOrEqual(12);
    expect(useInvitations.getState().byThread.has(20)).toBe(true);
  });

  it("takes the card an answer gives back, says where the answer goes, and reads again after (a send that settled first is caught)", async () => {
    needInvitations(7);
    await tick();
    // the send fails before the card ever knew its op: the read after the answer says so
    reply = (method) => (method === "invitations.answer" ? view({ answer: "accepted", delivery: "sending", opId: "op-1" }) : [view({ answer: null, delivery: "failed", opId: "op-1" })]);
    await answerInvitation(7, view(), "accepted");
    expect(calls.find((c) => c.method === "invitations.answer")).toMatchObject({ params: { threadId: 7, messageId: 1, attachmentId: 10, uid: "u1", recurrenceId: null, sequence: 0, stamp: "20261214T100000Z", answer: "accepted" } });
    expect(useSnack.getState().current?.message).toBe("Accepted. Sending your answer to Ana.");
    await tick();
    expect(useInvitations.getState().byThread.get(7)?.[0]?.delivery).toBe("failed");
  });

  it("says a refusal in the backend's words and reads the card again", async () => {
    needInvitations(7);
    await tick();
    reply = (method) => {
      if (method === "invitations.answer") throw new Error("This invitation changed. Look at it again.");
      return [view({ sequence: 1 })];
    };
    await answerInvitation(7, view(), "declined");
    await tick();
    expect(useSnack.getState().current?.message).toBe("This invitation changed. Look at it again.");
    expect(useInvitations.getState().byThread.get(7)?.[0]?.sequence).toBe(1);
  });
});

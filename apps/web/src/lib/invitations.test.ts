// @vitest-environment jsdom
/**
 * Plans 464 and 466: the web as a host of the shared invitations engine (whose rules are `@terno/client/invitations`'s
 * tests): its store, its snack, and a reconnection reading again through the client's own `onAttach`, bound.
 */
import type { InvitationView } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
    // a method that reads `this`, as the client's does (Codex's critique 8)
    onAttach(this: { attached: Set<() => void> }, fn: () => void) {
      this.attached.add(fn);
      return () => this.attached.delete(fn);
    },
    attached: new Set<() => void>(),
    on: (event: string, fn: (payload: unknown) => void) => {
      listeners.set(event, fn);
      return () => {};
    },
  },
}));

const { client } = (await import("~/rpc/connection")) as unknown as { client: { attached: Set<() => void> } };
const { answerInvitation, useInvitations, useInvitationsRead } = await import("./invitations");
const { useSnack, resetSnacks } = await import("./snack");

const view = (over: Partial<InvitationView> = {}): InvitationView => ({
  messageId: 1, attachmentId: 10, method: "REQUEST", uid: "u1", recurrenceId: null, sequence: 0, stamp: "20261214T100000Z", title: "Review", start: null, end: null, repeats: null, location: null,
  organizer: { name: "Ana", email: "ana@example.com" }, you: "sam@example.com", status: "open", route: "email", canAnswer: true, answer: null, earlierAnswer: null, delivery: null, opId: null, ...over,
});
const tick = () => new Promise((r) => setTimeout(r, 0));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const root = createRoot(document.createElement("div"));
/** a conversation with a calendar part on screen */
function Reader() {
  useInvitationsRead(7, "k");
  return null;
}
const open = () => act(async () => root.render(createElement(Reader)));
afterEach(() => act(() => root.render(null)));
const reads = () => calls.filter((c) => c.method === "invitations.read").length;

beforeEach(() => {
  setLocale("en", en);
  calls.length = 0;
  resetSnacks();
  reply = () => [view()];
});

describe("invitations in the window", () => {
  it("keeps what's shown in its store, and reads again after a reconnection", async () => {
    await open();
    await tick();
    expect(useInvitations.getState().byThread.get(7)).toHaveLength(1);
    expect(client.attached.size).toBe(1);
    for (const fn of client.attached) fn();
    await tick();
    expect(reads()).toBe(2);
  });

  it("says an answer on its way, and a refusal in the backend's words, in the snack", async () => {
    await open();
    await tick();
    reply = (method) => (method === "invitations.answer" ? view({ answer: "accepted", delivery: "sending", opId: "op-1" }) : [view()]);
    await answerInvitation(7, view(), "accepted");
    expect(useSnack.getState().current?.message).toBe("Accepted. Sending your answer to Ana.");
    reply = (method) => {
      if (method === "invitations.answer") throw new Error("This invitation changed. Look at it again.");
      return [view()];
    };
    await answerInvitation(7, view(), "declined");
    expect(useSnack.getState().current?.message).toBe("This invitation changed. Look at it again.");
  });
});

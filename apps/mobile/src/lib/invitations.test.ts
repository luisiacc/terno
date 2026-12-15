// @vitest-environment jsdom
import { NO_INVITATIONS, type InvitationsState } from "@terno/client/invitations";
import type { RpcLike } from "@terno/client/rpc";
import type { InvitationView } from "@terno/core";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

/**
 * Plan 467: the phone as the shared engine's host, its hooks mounted for real (Codex's code review, 8). It reads when
 * the reader is really opened and in front, again when it comes back, never on a re-render, and lets go when it leaves
 * (review, 1). Its one engine is the open mailbox's (Codex's critique 2): another mailbox's client starts its own and
 * stops the last, a switch stops it, and nothing of one mailbox shows, or is said, in the next.
 */
const said: string[] = [];
vi.mock("../ui/snack-store", () => ({ snack: { show: (text: string) => said.push(text), error: (text: string) => said.push(`error ${text}`) } }));

const { answerInvitation, stopInvitations, useInvitations, useInvitationsRead } = await import("./invitations");

const view = (over: Partial<InvitationView> = {}): InvitationView => ({
  messageId: 1, attachmentId: 10, method: "REQUEST", uid: "u1", recurrenceId: null, sequence: 0, stamp: "20261214T100000Z", title: "Review", start: null, end: null, repeats: null, location: null,
  organizer: { name: "Ana", email: "ana@example.com" }, you: "sam@example.com", status: "open", route: "email", canAnswer: true, answer: null, earlierAnswer: null, delivery: null, opId: null, ...over,
});
const tick = () => new Promise((r) => setTimeout(r, 0));

function fakeClient(reply: (method: string) => unknown) {
  const calls: string[] = [];
  const listeners = new Set<(payload: unknown) => void>();
  const rpc = {
    call: async (method: string) => (calls.push(method), reply(method)),
    on: (_: string, fn: (payload: unknown) => void) => (listeners.add(fn), () => listeners.delete(fn)),
  } as unknown as RpcLike;
  const reads = () => calls.filter((c) => c === "invitations.read").length;
  return { rpc, calls, reads, listeners, op: (id: string) => listeners.forEach((fn) => fn({ id, kind: "send", state: "succeeded" })) };
}

let shown: InvitationsState = NO_INVITATIONS;
/** a conversation's reader: what it reads (`keyed`, `active`) and what it shows */
function Reader({ rpc, threadId, keyed = "k1", active = true }: { rpc: RpcLike; threadId: number; keyed?: string | null; active?: boolean }) {
  useInvitationsRead(rpc, threadId, keyed, active);
  shown = useInvitations(rpc);
  return null;
}

let root: Root;
const render = (props: Parameters<typeof Reader>[0]) => act(async () => root.render(createElement(Reader, props)));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  stopInvitations();
  said.length = 0;
  shown = NO_INVITATIONS;
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(() => root.unmount()));

it("reads when really opened and in front (never a preview: Codex's critique 3), not on a re-render, and again back in front (critique 4)", async () => {
  const a = fakeClient(() => [view()]);
  await render({ rpc: a.rpc, threadId: 7, active: false });
  await tick();
  expect(a.reads()).toBe(0);
  await render({ rpc: a.rpc, threadId: 7 });
  await tick();
  expect(a.reads()).toBe(1);
  expect(shown.byThread.get(7)).toHaveLength(1);
  await render({ rpc: a.rpc, threadId: 7 });
  await tick();
  expect(a.reads()).toBe(1);
  // behind another screen, then back
  await render({ rpc: a.rpc, threadId: 7, active: false });
  await render({ rpc: a.rpc, threadId: 7 });
  await tick();
  expect(a.reads()).toBe(2);
  // a message's parts changed
  await render({ rpc: a.rpc, threadId: 7, keyed: "k2" });
  await tick();
  expect(a.reads()).toBe(3);
});

it("lets go when it leaves: a send that moves on after reads nothing (Codex's code review, 1)", async () => {
  const a = fakeClient(() => [view({ opId: "op-1", delivery: "sending", answer: "accepted" })]);
  await render({ rpc: a.rpc, threadId: 7 });
  await tick();
  a.op("op-1");
  await tick();
  expect(a.reads()).toBe(2);
  await act(async () => root.render(null));
  a.op("op-1");
  await tick();
  expect(a.reads()).toBe(2);
});

it("shows nothing of another mailbox's, and another mailbox's engine stops the last and its listening", async () => {
  const a = fakeClient(() => [view()]);
  const b = fakeClient(() => [view({ messageId: 2 })]);
  await render({ rpc: a.rpc, threadId: 7 });
  await tick();
  expect(a.listeners.size).toBe(1);
  await render({ rpc: b.rpc, threadId: 9 });
  await tick();
  expect(a.listeners.size).toBe(0);
  expect(shown.byThread.has(7)).toBe(false);
  expect(shown.byThread.get(9)?.[0]?.messageId).toBe(2);
});

it("a switch stops it: an answer that settles after says nothing in the next mailbox (Codex's critique 2)", async () => {
  let release: (() => void) | null = null;
  const a = fakeClient((method) => (method === "invitations.answer" ? new Promise((r) => (release = () => r(view({ answer: "accepted", delivery: "sending" })))) : [view()]));
  await render({ rpc: a.rpc, threadId: 7 });
  await tick();
  const going = answerInvitation(a.rpc, 7, view(), "accepted");
  act(() => stopInvitations());
  release!();
  await going;
  await tick();
  expect(said).toEqual([]);
  expect(shown).toBe(NO_INVITATIONS);
  expect(a.listeners.size).toBe(0);
});

it("says an answer on its way in the snack", async () => {
  const a = fakeClient((method) => (method === "invitations.answer" ? view({ answer: "accepted", delivery: "sending" }) : [view()]));
  await render({ rpc: a.rpc, threadId: 7 });
  await tick();
  await act(() => answerInvitation(a.rpc, 7, view(), "accepted"));
  expect(said).toEqual(["Accepted. Sending your answer to Ana."]);
});

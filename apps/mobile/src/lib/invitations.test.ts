import { NO_INVITATIONS } from "@terno/client/invitations";
import type { RpcLike } from "@terno/client/rpc";
import type { InvitationView } from "@terno/core";
import { beforeEach, expect, it, vi } from "vitest";

/**
 * Plan 466 (Codex's critique 2): the phone's one engine is the open mailbox's. Another mailbox's client starts its own
 * and stops the last; a switch stops it; nothing of one mailbox shows, or is said, in the next.
 */
const said: string[] = [];
vi.mock("../ui/snack-store", () => ({ snack: { show: (text: string) => said.push(text), error: (text: string) => said.push(`error ${text}`) } }));
// the hooks are React's; the engine under them is what's checked, through the functions they call
const effects: (() => void)[] = [];
vi.mock("react", async (actual) => ({ ...(await actual<typeof import("react")>()), useEffect: (fn: () => void) => effects.push(fn), useSyncExternalStore: (_: unknown, get: () => unknown) => get() }));

const { answerInvitation, stopInvitations, useInvitations, useInvitationsRead } = await import("./invitations");

const view = (over: Partial<InvitationView> = {}): InvitationView => ({
  messageId: 1, attachmentId: 10, method: "REQUEST", uid: "u1", recurrenceId: null, sequence: 0, stamp: "20261214T100000Z", title: "Review", start: null, end: null, repeats: null, location: null,
  organizer: { name: "Ana", email: "ana@example.com" }, you: "sam@example.com", status: "open", route: "email", canAnswer: true, answer: null, earlierAnswer: null, delivery: null, opId: null, ...over,
});
const tick = () => new Promise((r) => setTimeout(r, 0));
const ics = [{ id: 1, attachments: [{ id: 10, filename: "invite.ics", mime: "text/calendar", size: 9, assetId: "a" }], isTrash: false, isSpam: false }];

function fakeClient(reply: (method: string) => unknown) {
  const calls: string[] = [];
  const rpc = { call: async (method: string) => (calls.push(method), reply(method)), on: () => () => {} } as unknown as RpcLike;
  return { rpc, calls };
}

/** what the reader's effect does, run now */
function read(rpc: RpcLike, threadId: number, active = true) {
  effects.length = 0;
  useInvitationsRead(rpc, threadId, ics, active);
  for (const fn of effects) fn();
}

beforeEach(() => {
  stopInvitations();
  said.length = 0;
});

it("reads only when really opened and in front (never a preview: Codex's critique 3)", async () => {
  const a = fakeClient(() => [view()]);
  read(a.rpc, 7, false);
  await tick();
  expect(a.calls).toEqual([]);
  read(a.rpc, 7);
  await tick();
  expect(a.calls).toEqual(["invitations.read"]);
  expect(useInvitations(a.rpc).byThread.get(7)).toHaveLength(1);
});

it("shows nothing of another mailbox's, and another mailbox's engine stops the last", async () => {
  const a = fakeClient(() => [view()]);
  const b = fakeClient(() => [view({ messageId: 2 })]);
  read(a.rpc, 7);
  await tick();
  expect(useInvitations(b.rpc)).toBe(NO_INVITATIONS);
  read(b.rpc, 9);
  await tick();
  expect(useInvitations(a.rpc)).toBe(NO_INVITATIONS);
  expect(useInvitations(b.rpc).byThread.get(9)?.[0]?.messageId).toBe(2);
});

it("a switch stops it: an answer that settles after says nothing in the next mailbox (Codex's critique 2)", async () => {
  let release: (() => void) | null = null;
  const a = fakeClient((method) => (method === "invitations.answer" ? new Promise((r) => (release = () => r(view({ answer: "accepted", delivery: "sending" })))) : [view()]));
  read(a.rpc, 7);
  await tick();
  const going = answerInvitation(a.rpc, 7, view(), "accepted");
  stopInvitations();
  release!();
  await going;
  await tick();
  expect(said).toEqual([]);
  expect(useInvitations(a.rpc)).toBe(NO_INVITATIONS);
});

it("says an answer on its way in the snack", async () => {
  const a = fakeClient((method) => (method === "invitations.answer" ? view({ answer: "accepted", delivery: "sending" }) : [view()]));
  read(a.rpc, 7);
  await tick();
  await answerInvitation(a.rpc, 7, view(), "accepted");
  expect(said).toEqual(["Accepted. Sending your answer to Ana."]);
});

// @vitest-environment jsdom
import type { InvitationAnswer, InvitationView } from "@terno/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// the store is the real one, set by hand: no backend, no read in flight, so an absent line is a decision, not a wait
const answered = vi.fn(async () => {});
const watched = vi.fn();
vi.mock("~/lib/invitations", async (real) => ({ ...(await real<typeof import("~/lib/invitations")>()), answerInvitation: answered, useInvitationsRead: watched }));

const { useInvitations } = await import("~/lib/invitations");
const { InvitationCards } = await import("./invitation-card");

const host = document.createElement("div");
document.body.append(host);
const root = createRoot(host);
afterEach(() => {
  act(() => root.render(null));
  answered.mockClear();
  watched.mockClear();
});

const START = Date.UTC(2027, 2, 1, 15);
const view = (over: Partial<InvitationView> = {}): InvitationView => ({
  messageId: 1, attachmentId: 11, method: "REQUEST", uid: "e1@example.org", recurrenceId: null, sequence: 0, stamp: "20261214T100000Z",
  title: "Roadmap review", start: { kind: "instant", ms: START, wall: START, zone: "UTC", label: null }, end: null, repeats: null, location: null,
  organizer: { name: "Ana Ruiz", email: "ana.ruiz@example.org" }, you: "luis@icloud.com",
  status: "open", route: "email", canAnswer: true, answer: null, earlierAnswer: null, delivery: null, opId: null,
  ...over,
});
const message = { id: 1, threadId: 7, from: { name: "Ana Ruiz", email: "Ana.Ruiz@example.org" }, attachments: [{ id: 11, filename: "invite.ics", mime: "text/calendar", size: 900, assetId: "a1" }], isTrash: false, isSpam: false } as never;

function show(v: InvitationView, pending: ReadonlyMap<string, InvitationAnswer> = new Map()) {
  act(() => useInvitations.setState({ byThread: new Map([[7, [v]]]), pending }));
  act(() => root.render(<InvitationCards message={message} />));
  const line = host.querySelector<HTMLElement>('[data-testid="invitation-card"]');
  const notes = [...host.querySelectorAll('[data-testid="invitation-note"]')].map((n) => n.textContent);
  return { line, notes, answers: host.querySelector('[role="group"]') };
}

it("plans 464 and 467: a line drawn from what was read, as the shared rules say (their cases: @terno/client/invitations' tests)", () => {
  const mine = show(view());
  expect(mine.line).not.toBeNull();
  expect(mine.answers?.getAttribute("aria-label")).toBe("Your answer");
  expect(mine.notes).toEqual([]);
  expect(show(view({ route: "google-calendar", canAnswer: false })).line).toBeNull();
  const updated = show(view({ status: "updated", canAnswer: false }));
  expect(updated.answers).toBeNull();
  expect(updated.notes).toEqual(["This invitation was updated. Answer the newest one."]);
  expect(show(view({ organizer: { name: "Sam Lee", email: "sam@example.org" } })).notes).toEqual(["Your answer goes to Sam Lee (sam@example.org)."]);
});

it("a message with a calendar part reads its conversation as it shows (unfolded), keyed by its own parts (plan 467, Codex's code review, 2)", () => {
  show(view());
  expect(watched).toHaveBeenLastCalledWith(7, expect.stringContaining("11/a1"));
});

it("an answer on its way shows at once and takes no other (plan 467, Codex's critique 7)", () => {
  const going = show(view(), new Map([["7:1:11", "tentative"]]));
  const pressed = [...going.answers!.querySelectorAll<HTMLElement>("button")].map((b) => b.getAttribute("aria-pressed"));
  expect(pressed).toEqual(["false", "true", "false"]);
  act(() => going.answers!.querySelector<HTMLElement>('[data-testid="invitation-declined"]')!.click());
  expect(answered).not.toHaveBeenCalled();
  // settled: a pick answers, the same one again doesn't
  const idle = show(view({ answer: "accepted" }));
  act(() => idle.answers!.querySelector<HTMLElement>('[data-testid="invitation-accepted"]')!.click());
  expect(answered).not.toHaveBeenCalled();
  act(() => idle.answers!.querySelector<HTMLElement>('[data-testid="invitation-declined"]')!.click());
  expect(answered).toHaveBeenCalledTimes(1);
});

it("the full message and its inert original have distinct tip anchors", () => {
  show(view());
  act(() => root.render(<><div inert><InvitationCards message={message} /></div><InvitationCards message={message} /></>));
  const anchors = [...host.querySelectorAll<HTMLElement>("[data-invitation]")].map((el) => el.dataset.invitation);
  expect(new Set(anchors).size).toBe(2);
});

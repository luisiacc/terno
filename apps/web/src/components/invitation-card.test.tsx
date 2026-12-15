// @vitest-environment jsdom
import type { InvitationView } from "@terno/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// the store is the real one, set by hand: no backend, no read in flight, so an absent line is a decision, not a wait
vi.mock("~/lib/invitations", async (real) => ({ ...(await real<typeof import("~/lib/invitations")>()), needInvitations: vi.fn(), answerInvitation: vi.fn(async () => {}) }));

const { useInvitations } = await import("~/lib/invitations");
const { InvitationCards } = await import("./invitation-card");

const host = document.createElement("div");
document.body.append(host);
const root = createRoot(host);
afterEach(() => act(() => root.render(null)));

const START = Date.UTC(2027, 2, 1, 15);
const view = (over: Partial<InvitationView> = {}): InvitationView => ({
  messageId: 1, attachmentId: 11, method: "REQUEST", uid: "e1@example.org", recurrenceId: null, sequence: 0, stamp: "20261214T100000Z",
  title: "Roadmap review", start: { kind: "instant", ms: START, wall: START, zone: "UTC", label: null }, end: null, repeats: null, location: null,
  organizer: { name: "Ana Ruiz", email: "ana.ruiz@example.org" }, you: "luis@icloud.com",
  status: "open", route: "email", canAnswer: true, answer: null, earlierAnswer: null, delivery: null, opId: null,
  ...over,
});
const message = { id: 1, threadId: 7, from: { name: "Ana Ruiz", email: "Ana.Ruiz@example.org" }, isTrash: false, isSpam: false, attachments: [{ id: 11, filename: "invite.ics", mime: "text/calendar", size: 400, contentId: null, assetId: null }] } as never;

function show(v: InvitationView) {
  act(() => useInvitations.setState({ byThread: new Map([[7, [v]]]) }));
  act(() => root.render(<InvitationCards message={message} />));
  const line = host.querySelector<HTMLElement>('[data-testid="invitation-card"]');
  const notes = [...host.querySelectorAll('[data-testid="invitation-note"]')].map((n) => n.textContent);
  return { line, notes, answers: host.querySelector('[role="group"]') };
}

it("plan 464, the owner's review: a line where email is the answer, none where Google or Outlook hold the invitation", () => {
  const mine = show(view());
  expect(mine.line).not.toBeNull();
  expect(mine.answers?.getAttribute("aria-label")).toBe("Your answer");
  // the sender is the organizer (case aside): nothing more to say
  expect(mine.notes).toEqual([]);
  expect(show(view({ route: "google-calendar", canAnswer: false })).line).toBeNull();
  expect(show(view({ route: "outlook-calendar", canAnswer: false })).line).toBeNull();
  // the states the email says itself
  for (const status of ["cancelled", "ended", "organizer", "notInvited", "unanswerable", "trash"] as const) expect(show(view({ status, canAnswer: false })).line).toBeNull();
});

it("an update or cancellation since replaces the answers, for a guest only (Codex review #4)", () => {
  const updated = show(view({ status: "updated", canAnswer: false }));
  expect(updated.answers).toBeNull();
  expect(updated.notes).toEqual(["This invitation was updated. Answer the newest one."]);
  // forwarded to someone not on the guest list: nothing to answer, so nothing to say
  expect(show(view({ status: "updated", canAnswer: false, you: null })).line).toBeNull();
  expect(show(view({ status: "wasCancelled", canAnswer: false, you: null })).line).toBeNull();
});

it("an answer that didn't surely go stays visible after the event ends or moves to Trash, without asking to pick again (Codex review #1, #3)", () => {
  const ended = show(view({ status: "ended", canAnswer: false, answer: "accepted", delivery: "failed" }));
  expect(ended.line).not.toBeNull();
  expect(ended.answers).toBeNull();
  expect(ended.notes).toEqual(["Your answer wasn’t sent."]);
  expect(show(view({ status: "trash", canAnswer: false, answer: "accepted", delivery: "uncertain" })).notes).toEqual(["Terno isn’t sure your answer was sent. Check Sent."]);
  // still answerable: pick again
  expect(show(view({ answer: "accepted", delivery: "failed" })).notes).toEqual(["Your answer wasn’t sent. Pick it again to retry."]);
  // the update's own line, then the failure
  expect(show(view({ status: "updated", canAnswer: false, answer: "accepted", delivery: "failed" })).notes).toEqual(["This invitation was updated. Answer the newest one.", "Your answer wasn’t sent."]);
});

it("an answer that goes to someone other than the sender says where, before it's picked (Codex review #2)", () => {
  const assistant = show(view({ organizer: { name: "Sam Lee", email: "sam@example.org" } }));
  expect(assistant.notes).toEqual(["Your answer goes to Sam Lee (sam@example.org)."]);
  expect(show(view({ organizer: { name: null, email: "sam@example.org" } })).notes).toEqual(["Your answer goes to sam@example.org."]);
});

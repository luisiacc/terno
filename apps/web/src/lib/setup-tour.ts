import type { ReplyAnswerKind } from "@terno/core";
import type { SampleMailbox } from "@terno/client/first-run-sample";

/**
 * Plan 501: what pressing things in setup's picture does: a small state of its own, over the sample morning. Never a store,
 * never the backend: nothing here can reach real mail. `inbox` is the app without Pro; "What matters" comes with its step.
 */
export interface Tour {
  view: "inbox" | "matters";
  /** the open conversation (none in "What matters" until a line is pressed) */
  open: number | null;
  /** pressed, so read: the first email is open from the start and still counts as unread until then */
  read: ReadonlySet<number>;
  /** the answer picked for the open email, and what became of the reply */
  reply: { kind: ReplyAnswerKind; used: boolean } | "dismissed" | null;
  /** the last press: its own line under the picture (`hint`) */
  after: "missed" | "rest" | null;
}

export type TourPress =
  | { type: "view"; view: Tour["view"] }
  | { type: "open"; id: number }
  | { type: "answer"; kind: ReplyAnswerKind }
  | { type: "use" }
  | { type: "dismiss" }
  /** the automated messages' one line: they're in the Inbox, with the rest */
  | { type: "rest" }
  /** a control that isn't part of the sample */
  | { type: "miss" };

/** Where a step's picture starts: the Inbox with its first email beside it, or "What matters" with its three lines. */
export function startTour(view: Tour["view"], sample: SampleMailbox): Tour {
  return { view, open: view === "inbox" ? sample.open.thread.id : null, read: new Set(), reply: null, after: null };
}

export function pressTour(tour: Tour, press: TourPress, sample: SampleMailbox): Tour {
  const first = sample.open.thread.id;
  switch (press.type) {
    case "view":
      return press.view === tour.view ? { ...tour, open: press.view === "matters" ? null : tour.open, reply: null, after: null } : { ...tour, view: press.view, open: press.view === "matters" ? null : (tour.open ?? first), reply: null, after: null };
    case "rest":
      return { ...tour, view: "inbox", open: tour.open ?? first, reply: null, after: "rest" };
    case "open":
      return { ...tour, open: press.id, read: new Set(tour.read).add(press.id), reply: press.id === tour.open ? tour.reply : null, after: null };
    case "answer":
      return { ...tour, reply: { kind: press.kind, used: false }, after: null };
    case "use":
      return typeof tour.reply === "object" && tour.reply ? { ...tour, reply: { ...tour.reply, used: true }, after: null } : tour;
    case "dismiss":
      return { ...tour, reply: "dismissed", after: null };
    case "miss":
      return { ...tour, after: "missed" };
  }
}

export type TourHint = "email" | "line" | "answer" | "written" | "used" | "rest" | "missedEmail" | "missedLine";

/** The line under the picture: what can be pressed here, said before it is, and only what this step shows. */
export function tourHint(tour: Tour, { ai, answers }: { ai: boolean; answers: boolean }): TourHint {
  if (tour.after === "missed") return ai ? "missedLine" : "missedEmail";
  if (tour.after === "rest") return "rest";
  if (ai && answers && tour.reply !== "dismissed") return !tour.reply ? "answer" : tour.reply.used ? "used" : "written";
  return tour.view === "matters" ? "line" : "email";
}

/**
 * The control drawn at a point of a picture that takes no presses itself (it's inert, and scaled): the deepest element whose
 * box holds it. `within`: only what's in an inert part (a live picture's own controls answer for themselves). Never a copy
 * fading out over it (lib/setup-motion.ts).
 */
export function drawnAt(root: ParentNode, x: number, y: number, within = "*"): Element | null {
  let found: Element | null = null;
  for (const el of root.querySelectorAll(within)) {
    const r = el.getBoundingClientRect();
    if (!el.closest("[data-setup-ghost]") && r.width && r.height && x >= r.left && x < r.right && y >= r.top && y < r.bottom) found = el;
  }
  return found;
}

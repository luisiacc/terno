// @vitest-environment jsdom
/** Plan 501: setup's picture that can be tried: where each press leads, what its line says, and what a point of it is. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { sampleMailbox } from "@terno/client/first-run-sample";
import { drawnAt, pressTour, startTour, tourHint, type Tour, type TourPress } from "./setup-tour";

const sample = sampleMailbox(Date.UTC(2026, 11, 18, 9));
const [bill, maya] = sample.matters.rows.map((r) => r.threadId) as [number, number, number];
const first = sample.open.thread.id;
const walk = (from: Tour, ...presses: TourPress[]) => presses.reduce((t, p) => pressTour(t, p, sample), from);

describe("the tour", () => {
  it("starts on the Inbox with its first email beside it, still unread; “What matters” with its lines alone", () => {
    expect(startTour("inbox", sample)).toEqual({ view: "inbox", open: first, read: new Set(), reply: null, after: null });
    expect(startTour("matters", sample)).toMatchObject({ view: "matters", open: null });
  });

  it("an email opened is read, and stays read", () => {
    const t = walk(startTour("inbox", sample), { type: "open", id: bill }, { type: "open", id: maya });
    expect(t).toMatchObject({ open: maya, read: new Set([bill, maya]) });
  });

  it("an answer writes its reply; used or dismissed, then another email starts over; the same one pressed again keeps it", () => {
    const answered = walk(startTour("matters", sample), { type: "open", id: maya }, { type: "answer", kind: "yes" });
    expect(answered.reply).toEqual({ kind: "yes", used: false });
    expect(walk(answered, { type: "open", id: maya }).reply).toEqual(answered.reply);
    expect(walk(answered, { type: "use" }).reply).toEqual({ kind: "yes", used: true });
    expect(walk(answered, { type: "dismiss" }).reply).toBe("dismissed");
    expect(walk(answered, { type: "open", id: bill }).reply).toBeNull();
    // nothing written, nothing to use
    const none = walk(startTour("matters", sample), { type: "open", id: maya });
    expect(walk(none, { type: "use" })).toBe(none);
  });

  it("the automated line leads to the Inbox they're in; “What matters” comes back to its lines", () => {
    const rest = walk(startTour("matters", sample), { type: "rest" });
    expect(rest).toMatchObject({ view: "inbox", open: first, after: "rest" });
    expect(walk(rest, { type: "view", view: "matters" })).toMatchObject({ view: "matters", open: null, after: null });
    // pressed while already there: closes the open email, as the sidebar does
    expect(walk(startTour("matters", sample), { type: "open", id: maya }, { type: "view", view: "matters" })).toMatchObject({ open: null });
  });
});

describe("the line under the picture", () => {
  const hint = (t: Tour, ai: boolean, answers = false) => tourHint(t, { ai, answers });
  it("says what can be pressed in this step and never names what the step doesn't show", () => {
    const inbox = startTour("inbox", sample);
    expect(hint(inbox, false)).toBe("email");
    expect(hint(inbox, false, true)).toBe("email");
    expect(hint(walk(inbox, { type: "miss" }), false)).toBe("missedEmail");
    const matters = startTour("matters", sample);
    expect(hint(matters, true)).toBe("line");
    expect(hint(walk(matters, { type: "miss" }), true)).toBe("missedLine");
    expect(hint(walk(matters, { type: "rest" }), true)).toBe("rest");
  });
  it("follows the reply: pick, written, used; dismissed, it's the lines again", () => {
    const open = walk(startTour("matters", sample), { type: "open", id: maya });
    const written = walk(open, { type: "answer", kind: "no" });
    expect([open, written, walk(written, { type: "use" }), walk(written, { type: "dismiss" })].map((t) => hint(t, true, true))).toEqual(["answer", "written", "used", "line"]);
  });
  it("a press after a missed one clears it", () => {
    expect(walk(startTour("inbox", sample), { type: "miss" }, { type: "open", id: bill }).after).toBeNull();
  });
});

describe("drawnAt", () => {
  afterEach(() => { document.body.innerHTML = ""; vi.restoreAllMocks(); });
  it("is the deepest element drawn at a point; only within the part asked for; nothing where nothing is", () => {
    document.body.innerHTML = `<div id="root"><button id="live"></button><div inert><button id="still"><i id="glyph"></i></button></div></div>`;
    const boxes: Record<string, [number, number, number, number]> = { live: [0, 0, 10, 10], still: [20, 0, 20, 10], glyph: [22, 2, 4, 4] };
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const [x, y, w, h] = boxes[this.id] ?? [0, 0, 0, 0];
      return new DOMRect(x, y, w, h);
    });
    const root = document.getElementById("root")!;
    expect(drawnAt(root, 23, 3)?.id).toBe("glyph");
    expect(drawnAt(root, 35, 5)?.id).toBe("still");
    expect(drawnAt(root, 5, 5)?.id).toBe("live");
    expect(drawnAt(root, 5, 5, "[inert] *")).toBeNull();
    // the right and bottom edges belong to what's next
    expect(drawnAt(root, 40, 5)).toBeNull();
  });
});

/**
 * Plan 473 (and plan 24 before it): Back and Forward through places and List's pages, against a fake history with
 * the browser's asynchronous back() and forward() (their popstate comes later, when the test says) and fake timers.
 */
import { describe, expect, it } from "vitest";
import { createNavHistory, DIGEST_ID, REPLACE_DEBOUNCE_MS, TRAVERSAL_FALLBACK_MS, WRITE_BUDGET, WRITE_WINDOW_MS, entryOf, type EntryState, type Shown } from "./nav-history";
import type { Place } from "./place";

const MAILBOX = "/?mailbox=a";
const BASE: Place = { view: "inbox", accountId: null, categoryId: null, reviewCategoryId: null, folder: null, gmailTab: null, inboxPill: "main", reminders: false, followups: false, putAway: false, today: false, people: false, soloAccountId: null, spaceId: null };
/** a category's place (n) or the Inbox (0) */
const P = (n = 0): Place => (n ? { ...BASE, categoryId: n } : BASE);
const F = (folder: string): Place => ({ ...BASE, view: "all", accountId: 2, folder });
const key = (p: Place) => JSON.stringify([p.view, p.accountId, p.categoryId, null, null, ...(p.folder ? [p.folder] : []), ""]);

function harness(o: { hash?: string; state?: unknown; throwOnWrite?: boolean; below?: unknown[] } = {}) {
  const entries: { state: unknown; url: string }[] = [...(o.below ?? []).map((state) => ({ state, url: "" })), { state: o.state ?? null, url: o.hash ?? "" }];
  let at = entries.length - 1;
  let pages = true;
  let held = false;
  let refuse = o.throwOnWrite ?? false;
  const calls: string[] = [];
  const timers = new Map<number, { fn: () => void; due: number }>();
  let now = 0;
  let nextTimer = 1;
  const opened: number[] = [];
  const restored: { place: Place; list: string; position: string | null }[] = [];
  let closed = 0;
  /** places gone, by category (0: the Inbox) */
  const gone = new Set<number>();
  /** where each list is, as the test says (`live`: measured now) */
  const positions = new Map<string, string>();
  /** a back() or forward() whose popstate hasn't been delivered yet */
  let pendingPop = false;
  const history = {
    get state() {
      return entries[at]!.state;
    },
    pushState(state: unknown, _u: string, url?: string) {
      if (refuse) throw new DOMException("too many", "SecurityError");
      calls.push(`push ${url ?? "-"}`);
      entries.splice(at + 1, entries.length, { state, url: url ?? entries[at]!.url });
      at++;
    },
    replaceState(state: unknown, _u: string, url?: string) {
      if (refuse) throw new DOMException("too many", "SecurityError");
      calls.push(`replace ${url ?? "-"}`);
      entries[at] = { state, url: url ?? entries[at]!.url };
    },
    back() {
      calls.push("back");
      if (at === 0) return;
      at--;
      pendingPop = true;
    },
    forward() {
      calls.push("forward");
      if (at === entries.length - 1) return;
      at++;
      pendingPop = true;
    },
    go(delta: number) {
      calls.push(`go ${delta}`);
      if (at + delta < 0 || at + delta >= entries.length) return;
      at += delta;
      pendingPop = true;
    },
  };
  // the app: what it shows follows what the machine asks of it, as lib/page does (synchronously, back into sync)
  let app: Shown = { page: "list", id: null, list: key(BASE), place: BASE, placeList: key(BASE) };
  const h = createNavHistory<string>({
    history,
    mailbox: MAILBOX,
    hash: () => entries[at]!.url,
    // (as lib/page: the app's change comes straight back into sync; Split shows no page)
    open: (id) => {
      opened.push(id);
      if (pages) app = { ...app, page: "thread", id };
      h.sync(app);
    },
    close: () => {
      closed++;
      app = { ...app, page: "list", id: null };
      h.sync(app);
    },
    restore: (place, list, position) => {
      restored.push({ place, list, position });
      app = { page: "list", id: null, list: key(place), place, placeList: key(place) };
      h.sync(app);
    },
    valid: (p) => !gone.has(p.categoryId ?? 0),
    pages: () => pages,
    list: () => app.list,
    held: () => held,
    position: (list) => positions.get(list) ?? null,
    setTimer: (fn, ms) => {
      const id = nextTimer++;
      timers.set(id, { fn, due: now + ms });
      return id;
    },
    clearTimer: (id) => void timers.delete(id as number),
    now: () => now,
  });
  const advance = (ms: number) => {
    now += ms;
    for (const [id, t] of [...timers].sort((a, b) => a[1].due - b[1].due)) {
      if (t.due > now) continue;
      timers.delete(id);
      t.fn();
    }
  };
  /** the browser delivers the popstate of the back() or forward() in flight */
  const deliver = () => {
    if (!pendingPop) throw new Error("no popstate pending");
    pendingPop = false;
    h.onPop(entries[at]!.state);
  };
  /** the user presses the browser's Back or Forward */
  const browser = (delta: -1 | 1) => {
    at += delta;
    h.onPop(entries[at]!.state);
  };
  /** the app shows this (a page over the place it's in, or another place) */
  const show = (next: Partial<Shown>, visit = false) => {
    const place = next.place ?? app.place;
    app = { ...app, ...next, place, list: next.list ?? key(place), placeList: next.placeList ?? key(place) };
    h.sync(app, visit);
  };
  const visit = (place: Place) => show({ place, page: "list", id: null }, true);
  const thread = (id: number) => show({ page: "thread", id });
  const list = () => show({ page: "list", id: null });
  const top = (): EntryState | null => entryOf(entries[at]!.state, MAILBOX);
  h.boot({ list: key(BASE), place: BASE, placeList: key(BASE) }, true);
  calls.length = 0;
  /** the browser loses the entry below (a reload's): nothing to go back to */
  const dropBelow = () => {
    entries.splice(0, 1);
    at--;
  };
  const split = () => {
    pages = false;
    if (app.page !== "list") show({ page: "list", id: null });
  };
  const hold = (on: boolean) => void (held = on);
  const refuseWrites = (on: boolean) => void (refuse = on);
  return { h, calls, entries, dropBelow, split, hold, refuseWrites, opened, restored, gone, positions, advance, deliver, browser, show, visit, thread, list, top, get app() { return app; }, get at() { return at; }, get closed() { return closed; }, get pending() { return pendingPop; } };
}

describe("List's pages (plan 24, kept)", () => {
  it("opening pushes one entry over its place; closing goes back over it (no second list entry)", () => {
    const t = harness();
    t.thread(5);
    expect(t.calls).toEqual(["push #/thread/5"]);
    expect(t.top()).toMatchObject({ kind: "thread", id: 5, idx: 1, list: key(BASE) });
    t.list();
    expect(t.calls.at(-1)).toBe("back");
    t.deliver();
    // the popstate of our own back() changes nothing in the app
    expect([t.closed, t.opened, t.at]).toEqual([0, [], 0]);
  });

  it("j and k replace the entry once the moves pause (at most one call per 300 ms)", () => {
    const t = harness();
    t.thread(1);
    for (let id = 2; id <= 40; id++) {
      t.thread(id);
      t.advance(30);
    }
    expect(t.calls).toEqual(["push #/thread/1"]);
    t.advance(REPLACE_DEBOUNCE_MS);
    expect(t.calls).toEqual(["push #/thread/1", "replace #/thread/40"]);
    expect(t.entries).toHaveLength(2);
  });

  it("closing drops a replace still waiting: it never lands on the place's entry", () => {
    const t = harness();
    t.thread(1);
    t.thread(2);
    t.list();
    t.deliver();
    t.advance(REPLACE_DEBOUNCE_MS * 2);
    expect(t.calls).toEqual(["push #/thread/1", "back"]);
    expect(t.top()?.kind).toBe("place");
  });

  it("open → Esc → open before the popstate lands: the push waits for it, then lands above the place", () => {
    const t = harness();
    t.thread(1);
    t.list();
    t.thread(2);
    expect(t.calls).toEqual(["push #/thread/1", "back"]);
    expect(t.h.inspect().traversing).toBe(true);
    t.deliver();
    expect(t.calls).toEqual(["push #/thread/1", "back", "push #/thread/2"]);
    expect([t.entries.length, t.at]).toEqual([2, 1]);
  });

  it("open → close → open → close, all before the first popstate: nothing is pushed once it lands (Codex review)", () => {
    const t = harness();
    t.thread(1);
    t.list();
    t.thread(2);
    t.list();
    t.deliver();
    expect(t.calls).toEqual(["push #/thread/1", "back"]);
    expect(t.top()?.kind).toBe("place");
    expect(t.h.inspect()).toMatchObject({ traversing: false, shown: { page: "list" } });
  });

  it("a back() whose popstate never comes is over after the fallback", () => {
    const t = harness();
    t.thread(3);
    // the browser loses the place below (a reload's): the back() goes nowhere
    t.dropBelow();
    t.list();
    expect(t.calls.at(-1)).toBe("back");
    t.thread(4);
    t.advance(TRAVERSAL_FALLBACK_MS);
    expect(t.h.inspect().traversing).toBe(false);
    expect(t.calls.at(-1)).toBe("push #/thread/4");
  });

  it("the browser's Back closes, its Forward reopens the same thread over the same list", () => {
    const t = harness();
    t.thread(7);
    t.browser(-1);
    expect(t.closed).toBe(1);
    t.browser(1);
    expect(t.opened).toEqual([7]);
    // and what the app then shows (the same thread) writes nothing
    t.thread(7);
    expect(t.calls).toEqual(["push #/thread/7"]);
  });

  it("j → Back (or ×) → Forward within 300 ms: Forward reopens the one it was on, though its entry was never written (plan 590)", () => {
    const t = harness();
    t.thread(1);
    t.thread(2);
    t.browser(-1);
    t.browser(1);
    expect(t.opened).toEqual([2]);
    expect(t.top()).toMatchObject({ kind: "thread", id: 2 });
    // closed by the app itself (×, Esc)
    t.thread(3);
    t.list();
    t.deliver();
    t.browser(1);
    expect(t.opened.at(-1)).toBe(3);
  });

  it("the list filtered beside an open page (Unread): its entry follows, so Forward opens it again after a close (plan 590)", () => {
    const t = harness();
    t.show({ page: "thread", id: 7 });
    t.show({ list: "unread" });
    expect(t.top()).toMatchObject({ kind: "thread", id: 7, list: "unread" });
    t.show({ page: "list", id: null, list: "unread" });
    t.deliver();
    t.browser(1);
    expect(t.opened).toEqual([7]);
  });

  it("a Forward onto a page over another list of the place (its search's) is skipped: the list stays (R6)", () => {
    const t = harness();
    t.show({ page: "thread", id: 7, list: "results" });
    t.browser(-1);
    t.show({ list: key(BASE) });
    t.browser(1);
    expect(t.opened).toEqual([]);
    // nothing further: the entry becomes the list's place
    t.advance(TRAVERSAL_FALLBACK_MS);
    expect(t.top()).toMatchObject({ kind: "place", place: BASE });
    expect(entryOf({ ...t.top()!, mailbox: "/?mailbox=b" }, MAILBOX)).toBeNull();
  });

  it("a new message replaces a conversation's entry, so leaving it lands on the list (R1); a Forward to it lands on the list", () => {
    const t = harness();
    t.thread(1);
    t.show({ page: "compose", id: null });
    expect(t.calls).toEqual(["push #/thread/1", "replace #/compose"]);
    t.list();
    t.deliver();
    expect(t.at).toBe(0);
    t.browser(1);
    expect(t.opened).toEqual([]);
    t.advance(TRAVERSAL_FALLBACK_MS);
    expect(t.top()?.kind).toBe("place");
  });

  it("What matters' digest is a page of its own: Forward opens it again (not a thread with no id)", () => {
    const t = harness();
    t.thread(DIGEST_ID);
    expect(t.calls).toEqual(["push #/digest"]);
    expect(t.top()).toMatchObject({ kind: "digest" });
    t.browser(-1);
    t.browser(1);
    expect(t.opened).toEqual([DIGEST_ID]);
    // a newsletter opened from it is the same page's entry
    t.thread(42);
    expect(t.calls.at(-1)).toBe("replace #/thread/42");
  });

  it("nothing is written while the app stays on one place's list (a search's or a filter's list included)", () => {
    const t = harness();
    t.list();
    t.show({ list: "other" });
    t.advance(10_000);
    expect(t.calls).toEqual([]);
  });
});

describe("Back through places (plan 473)", () => {
  it("a visit pushes its place; the app correcting where it is rewrites the step; going where you are writes nothing", () => {
    const t = harness();
    t.visit(P(3));
    expect(t.calls).toEqual(["push -"]);
    expect(t.top()).toMatchObject({ kind: "place", idx: 1, place: P(3) });
    t.show({ place: P(4) });
    expect(t.calls).toEqual(["push -", "replace -"]);
    expect([t.entries.length, t.top()?.place]).toEqual([2, P(4)]);
    t.visit(P(4));
    expect(t.calls).toHaveLength(2);
  });

  it("Back and Forward restore each place where its own visit was left (two visits to one mailbox, two positions)", () => {
    const t = harness();
    t.positions.set(key(BASE), "inbox at A");
    t.visit(P(5));
    t.positions.set(key(P(5)), "sent");
    t.positions.set(key(BASE), "inbox at B");
    t.visit(BASE);
    t.positions.set(key(BASE), "inbox at B, later");
    expect(t.h.back()).toBe(true);
    t.deliver();
    expect(t.restored.at(-1)).toMatchObject({ place: P(5), position: "sent" });
    expect(t.h.back()).toBe(true);
    t.deliver();
    expect(t.restored.at(-1)).toMatchObject({ place: BASE, position: "inbox at A" });
    // the first step: no Back out of the app
    expect(t.h.back()).toBe(false);
    t.h.forward();
    t.deliver();
    expect(t.restored.at(-1)).toMatchObject({ place: P(5) });
    t.h.forward();
    t.deliver();
    expect(t.restored.at(-1)).toMatchObject({ place: BASE, position: "inbox at B, later" });
    expect(t.calls.filter((c) => c.startsWith("push"))).toHaveLength(2);
  });

  it("Inbox → a folder → a conversation → Sent leaves Inbox, folder, Sent: the page closes first, its pop awaited", () => {
    const t = harness();
    t.visit(P(2));
    t.thread(9);
    // the click on Sent: the page goes with the place, in one write
    t.show({ place: P(5), page: "list", id: null }, true);
    expect(t.calls.slice(-1)).toEqual(["back"]);
    // a conversation opened in Sent before the pop lands waits too, a visit still
    t.thread(11);
    t.deliver();
    expect(t.entries.map((e) => entryOf(e.state, MAILBOX)?.kind)).toEqual(["place", "place", "place", "thread"]);
    expect(t.entries.map((e) => entryOf(e.state, MAILBOX)?.place.categoryId)).toEqual([null, 2, 5, 5]);
    // List: two Backs from it to the folder, Split one
    t.browser(-1);
    expect(t.closed).toBe(1);
    t.browser(-1);
    expect(t.restored.at(-1)?.place).toEqual(P(2));
  });

  it("a Back from a place over a page (the place's own conversation open) closes the page; Back again goes to the place before", () => {
    const t = harness();
    t.visit(P(2));
    t.thread(4);
    t.browser(-1);
    expect([t.closed, t.restored.length]).toEqual([1, 0]);
    t.browser(-1);
    expect(t.restored.at(-1)?.place).toEqual(BASE);
  });

  it("a place gone since is skipped the way you were going; at the first step, the app stays", () => {
    const t = harness();
    t.visit(P(2));
    t.visit(P(3));
    t.gone.add(2);
    t.h.back();
    t.deliver();
    // P(2) gone: on to the Inbox below it, in the same Back
    expect(t.calls.at(-1)).toBe("back");
    t.deliver();
    expect(t.restored.map((r) => r.place)).toEqual([BASE]);
    // the Inbox gone too, and it's the first entry: the app stays, the entry rewritten as where it is
    const u = harness();
    u.visit(P(2));
    u.gone.add(0);
    u.h.back();
    u.deliver();
    expect(u.restored).toEqual([]);
    expect(u.top()).toMatchObject({ idx: 0, place: P(2) });
  });

  it("a step that's where the app already is (Esc out of Review rewrote one) is skipped too", () => {
    const t = harness();
    t.visit(P(7));
    // Esc out of Review back to the Inbox: the step is rewritten, not pushed
    t.show({ place: BASE });
    t.h.back();
    t.deliver();
    // the Inbox below is where it is: one more step (none: the first entry), and the app stays
    expect(t.restored).toEqual([]);
    expect(t.h.inspect().traversing).toBe(false);
  });

  it("Forward with nothing valid above: after the fallback, the entry it's on becomes where the app is", () => {
    const t = harness();
    t.visit(P(2));
    t.browser(-1);
    t.gone.add(2);
    t.browser(1);
    expect(t.calls.at(-1)).toBe("forward");
    t.advance(TRAVERSAL_FALLBACK_MS);
    expect(t.top()).toMatchObject({ idx: 1, place: BASE });
    expect(t.h.inspect().traversing).toBe(false);
  });

  it("a visit while a traversal is on its way stays a visit once it lands", () => {
    const t = harness();
    t.thread(1);
    t.list();
    t.show({ place: P(3) }, true);
    t.show({ place: P(4) });
    t.deliver();
    expect(t.top()).toMatchObject({ kind: "place", idx: 1, place: P(4) });
    expect(t.entries).toHaveLength(2);
  });

  it("a folder renamed while elsewhere: Back to it restores it under its new key", () => {
    const t = harness();
    t.visit(F("Work"));
    t.visit(BASE);
    t.h.refolder(2, "Work", "Job");
    t.h.back();
    t.deliver();
    expect(t.restored.at(-1)).toMatchObject({ place: F("Job"), list: key(F("Job")) });
    expect(t.top()).toMatchObject({ place: F("Job") });
  });

  it("the folder you're in renamed under its open page: the page stays, its entry follows (plan 107)", () => {
    const t = harness();
    t.visit(F("Work"));
    t.thread(7);
    t.show({ place: F("Job"), page: "thread", id: 7 });
    expect(t.calls.at(-1)).toBe("replace #/thread/7");
    expect(t.top()).toMatchObject({ kind: "thread", place: F("Job") });
    t.h.refolder(2, "Work", "Job");
    // Back: the place below (written as Work) is this one, translated: the page closes, nothing restored
    t.browser(-1);
    expect([t.closed, t.restored.length]).toEqual([1, 0]);
  });

  it("Back, the folder renamed (refolder, the place moved, relist: lib/folders' order), then Forward: the conversation reopens over it (round 16 #3)", () => {
    const t = harness();
    t.visit(F("Work"));
    t.thread(7);
    t.browser(-1);
    const rename = (from: string, to: string) => {
      t.h.refolder(2, from, to);
      t.show({ place: F(to) });
      t.h.relist(key(F(from)), key(F(to)));
    };
    rename("Work", "Job");
    t.browser(1);
    expect(t.opened).toEqual([7]);
    expect(t.top()).toMatchObject({ kind: "thread", list: key(F("Job")), place: F("Job") });
    // renamed twice, and back to an earlier name: still followed (round 17 #4, round 21 #3)
    t.browser(-1);
    rename("Job", "Next");
    rename("Next", "Work");
    t.browser(1);
    expect(t.opened).toEqual([7, 7]);
  });

  it("a folder made again under a renamed one's old name: its own new entries aren't translated (round 21 #4)", () => {
    const t = harness();
    t.h.refolder(2, "Work", "Job");
    t.visit(F("Work"));
    t.thread(9);
    t.browser(-1);
    t.browser(1);
    expect(t.opened).toEqual([9]);
  });

  it("an entry of another mailbox, another build's or garbage is not this tab's", () => {
    const t = harness();
    t.thread(3);
    const e = t.top()!;
    for (const state of [{ ...e, mailbox: "/?mailbox=b" }, { ...e, terno: 1 }, { ...e, id: -4 }, { ...e, id: 2 ** 60 }, { ...e, idx: -1 }, { ...e, place: { ...BASE, view: "nope" } }, "#/thread/3", null]) expect(entryOf(state, MAILBOX)).toBeNull();
  });

  it("every write shares one budget: past it a place's push becomes the step it's on, and the top is written once there's room", () => {
    const t = harness();
    // (boot's seeding was the first)
    for (let i = 1; i < WRITE_BUDGET; i++) t.visit(P(i));
    expect(t.entries).toHaveLength(WRITE_BUDGET);
    t.visit(P(999));
    // no write: the Back step is lost, never the app's place
    expect(t.entries).toHaveLength(WRITE_BUDGET);
    t.advance(WRITE_WINDOW_MS);
    expect(t.top()).toMatchObject({ place: P(999), idx: WRITE_BUDGET - 1 });
    // Back from there is the place before it
    t.h.back();
    t.deliver();
    expect(t.restored.at(-1)?.place).toEqual(P(WRITE_BUDGET - 2));
  });

  it("a write the browser refuses (a SecurityError) breaks nothing", () => {
    const t = harness({ throwOnWrite: true });
    expect(() => {
      t.visit(P(2));
      t.thread(3);
      t.list();
    }).not.toThrow();
  });
});

describe("what the Codex code review found (plan 473)", () => {
  const old = (o: Partial<EntryState>): EntryState => ({ terno: 2, kind: "place", place: BASE, list: key(BASE), idx: 0, key: "o", mailbox: MAILBOX, renames: 5, doc: "before-the-reload", ...o });

  it("#1 a push the browser refused moves nothing: Back from there never leaves the app", () => {
    const t = harness();
    t.refuseWrites(true);
    t.visit(P(2));
    expect(t.h.back()).toBe(false);
    expect(t.calls).not.toContain("back");
    // the step it's on says the place, once a write gets through
    t.refuseWrites(false);
    t.visit(P(3));
    expect(t.h.back()).toBe(true);
    t.deliver();
    expect(t.restored.at(-1)?.place).toEqual(P(2));
  });

  it("#2 a place picked while Back is on its way wins: pushed from where Back landed, nothing restored over it", () => {
    const t = harness();
    t.visit(P(5));
    t.h.back();
    t.visit(P(9));
    t.deliver();
    expect(t.restored).toEqual([]);
    expect(t.entries.map((e) => entryOf(e.state, MAILBOX)?.place.categoryId)).toEqual([null, 9]);
    expect(t.top()).toMatchObject({ idx: 1, place: P(9) });
  });

  it("#3 a place picked while a skip is on its way wins too", () => {
    const t = harness();
    t.visit(P(2));
    t.visit(P(3));
    t.gone.add(2);
    t.h.back();
    t.deliver();
    expect(t.pending).toBe(true);
    t.visit(P(7));
    t.deliver();
    expect(t.restored).toEqual([]);
    expect(t.top()).toMatchObject({ idx: 1, place: P(7) });
    expect(t.app.place).toEqual(P(7));
  });

  it("#4 a page whose push the budget held back is pushed when it next changes, never written over its place", () => {
    const t = harness();
    for (let i = 1; i < WRITE_BUDGET; i++) t.visit(P(i));
    t.thread(3);
    expect(t.top()?.kind).toBe("place");
    t.advance(WRITE_WINDOW_MS);
    t.show({ page: "compose", id: null });
    expect(t.top()).toMatchObject({ kind: "compose", idx: WRITE_BUDGET });
    expect(entryOf(t.entries.at(-2)!.state, MAILBOX)).toMatchObject({ kind: "place", place: P(WRITE_BUDGET - 1) });
    t.list();
    t.deliver();
    expect(t.top()).toMatchObject({ kind: "place", place: P(WRITE_BUDGET - 1) });
  });

  it("#5 a search holds: the browser's Back to another place is put back (only Esc leaves it); its page still closes", () => {
    const t = harness();
    t.visit(P(5));
    t.hold(true);
    t.browser(-1);
    expect(t.calls.at(-1)).toBe("go 1");
    t.deliver();
    expect([t.restored.length, t.at, t.h.inspect().traversing]).toEqual([0, 1, false]);
    t.show({ page: "thread", id: 4, list: "results" });
    t.browser(-1);
    expect(t.closed).toBe(1);
  });

  it("#7 Forward onto a List page after switching to Split doesn't open it (and never bounces back and forth)", () => {
    const t = harness();
    t.thread(7);
    t.browser(-1);
    t.split();
    const writes = t.calls.length;
    t.browser(1);
    expect(t.opened).toEqual([]);
    t.advance(TRAVERSAL_FALLBACK_MS);
    expect(t.calls.slice(writes).filter((c) => c === "back")).toEqual([]);
    expect(t.top()?.kind).toBe("place");
  });

  it("#8 a place the budget held back is that step's when it comes back, not the entry on top when there's room", () => {
    const t = harness();
    for (let i = 1; i < WRITE_BUDGET; i++) t.visit(P(i));
    t.visit(P(999));
    t.h.back();
    t.deliver();
    expect(t.restored.at(-1)?.place).toEqual(P(WRITE_BUDGET - 2));
    t.advance(WRITE_WINDOW_MS);
    expect(t.top()?.place).toEqual(P(WRITE_BUDGET - 2));
    t.h.forward();
    t.deliver();
    expect(t.restored.at(-1)?.place).toEqual(P(999));
  });

  it("#9 a folder renamed after a reload: the entries the reload left follow it too", () => {
    const t = harness({ below: [old({ place: F("Work"), list: key(F("Work")), idx: 0 })], state: old({ idx: 1, key: "p" }) });
    t.h.refolder(2, "Work", "Job");
    expect(t.h.back()).toBe(true);
    t.deliver();
    expect(t.restored.at(-1)).toMatchObject({ place: F("Job"), list: key(F("Job")) });
  });
});

describe("what the Codex re-check found (plan 473)", () => {
  it("#1 a place held back by a refused write is its place entry's only: the page above it keeps its own list", () => {
    const t = harness();
    t.thread(4);
    t.list();
    t.deliver();
    t.refuseWrites(true);
    t.visit(P(5));
    t.refuseWrites(false);
    // Forward onto the Inbox's conversation from Sent: another list, not opened over Sent
    t.browser(1);
    expect(t.opened).toEqual([]);
  });

  it("#2 a skip's fallback keeps a place picked meanwhile, a visit still", () => {
    const t = harness();
    t.visit(P(2));
    t.browser(-1);
    t.gone.add(2);
    t.h.forward();
    t.deliver();
    t.visit(P(8));
    t.advance(TRAVERSAL_FALLBACK_MS);
    expect(t.top()).toMatchObject({ place: P(8), idx: 2 });
    t.h.back();
    t.deliver();
    expect(t.restored.at(-1)?.place).toEqual(BASE);
  });

  it("#4 the browser's Back during a search, over a page whose push was refused, is put back exactly", () => {
    const t = harness();
    t.visit(P(5));
    t.hold(true);
    t.refuseWrites(true);
    t.show({ page: "thread", id: 4, list: "results" });
    t.refuseWrites(false);
    t.browser(-1);
    expect(t.calls.at(-1)).toBe("go 1");
    t.deliver();
    expect(t.at).toBe(1);
  });

  it("#5 a rename while Back is on its way doesn't take Back's landing: the place below is restored", () => {
    const t = harness();
    t.visit(F("Work"));
    t.h.back();
    t.h.refolder(2, "Work", "Job");
    t.show({ place: F("Job") });
    t.deliver();
    expect(t.restored.at(-1)?.place).toEqual(BASE);
    expect(t.entries.map((e) => entryOf(e.state, MAILBOX)?.place.folder ?? null)).toEqual([null, "Work"]);
  });

  it("#6 a visit made over an open page (focusing the account it's in) is a step: the page closes over, the place is pushed, the page comes back", () => {
    const t = harness();
    t.thread(4);
    t.show({ place: { ...BASE, soloAccountId: 1 } }, true);
    expect(t.calls.at(-1)).toBe("back");
    t.deliver();
    expect(t.entries.map((e) => entryOf(e.state, MAILBOX)?.kind)).toEqual(["place", "place", "thread"]);
    expect(entryOf(t.entries[1]!.state, MAILBOX)?.place.soloAccountId).toBe(1);
  });

  it("#8 j after a refused open: the debounced write gives the page its entry", () => {
    const t = harness();
    t.refuseWrites(true);
    t.thread(1);
    t.refuseWrites(false);
    t.thread(2);
    t.advance(REPLACE_DEBOUNCE_MS);
    expect(t.top()).toMatchObject({ kind: "thread", id: 2, idx: 1 });
    expect(entryOf(t.entries[0]!.state, MAILBOX)?.kind).toBe("place");
  });
});

describe("boot (plan 24, plan 473)", () => {
  const thread12 = (o: Partial<EntryState> = {}): EntryState => ({ terno: 2, kind: "thread", id: 12, place: P(4), list: "old", idx: 3, key: "k", mailbox: MAILBOX, renames: 0, doc: "other", ...o });
  const boot = (state: unknown, pages = true, hash = "") => {
    const entries = [{ state, url: hash }];
    const calls: string[] = [];
    const history = {
      get state() {
        return entries[0]!.state;
      },
      pushState() {
        calls.push("push");
      },
      replaceState(s: unknown, _u: string, url?: string) {
        calls.push(`replace ${url ?? "-"}`);
        entries[0] = { state: s, url: url ?? hash };
      },
      back() {},
      forward() {},
      go() {},
    };
    const h = createNavHistory({ history, mailbox: MAILBOX, hash: () => entries[0]!.url, open() {}, close() {}, restore() {}, valid: () => true, pages: () => pages, list: () => key(BASE), held: () => false, position: () => null, setTimer: () => 0, clearTimer() {}, now: () => 0 });
    const id = h.boot({ list: key(BASE), place: BASE, placeList: key(BASE) }, pages);
    return { id, calls, entry: entryOf(entries[0]!.state, MAILBOX), h };
  };

  it("a reload on a conversation of this mailbox reopens it in List, over the place the app opens on, at its step", () => {
    const own = boot(thread12());
    expect(own.id).toBe(12);
    expect(own.entry).toMatchObject({ kind: "thread", id: 12, idx: 3, list: key(BASE), place: BASE });
    // Split has no pages: the step is the place's
    const split = boot(thread12(), false);
    expect(split.id).toBeNull();
    expect(split.entry).toMatchObject({ kind: "place", idx: 3, place: BASE });
  });

  it("the first entry is seeded with the place before the first list load: a plain address stays as it is, anything else goes back to the base", () => {
    const plain = boot(null);
    expect(plain.calls).toEqual(["replace -"]);
    expect(plain.entry).toMatchObject({ kind: "place", idx: 0, place: BASE });
    for (const state of [thread12({ id: -4 }), thread12({ mailbox: "/?mailbox=b" }), "#/thread/3"]) {
      const t = boot(state, true, "#/thread/3");
      expect(t.id).toBeNull();
      expect(t.calls).toEqual(["replace #/"]);
      expect(t.entry).toMatchObject({ kind: "place", idx: 0 });
    }
    // a new message's entry: its step, as the place's
    expect(boot(thread12({ kind: "compose", id: undefined }), true, "#/compose").entry).toMatchObject({ kind: "place", idx: 3 });
  });
});

describe("plan 581: a step the app takes first, the browser after it", () => {
  const three = () => {
    const t = harness();
    t.visit(P(1));
    t.visit(P(2));
    t.calls.length = 0;
    return t;
  };

  it("Back is there at once, where that visit was left; its popstate changes nothing more", () => {
    const t = harness();
    t.positions.set(key(P(1)), "row 7");
    t.visit(P(1));
    t.visit(P(2));
    t.calls.length = 0;
    expect(t.h.neighbour(-1)).toEqual({ place: P(1), list: key(P(1)), position: "row 7" });
    expect(t.h.step(-1)).toBe(true);
    expect([t.app.place, t.calls, t.restored]).toEqual([P(1), ["go -1"], [{ place: P(1), list: key(P(1)), position: "row 7" }]]);
    t.deliver();
    expect([t.restored.length, t.at, t.top()?.place, t.h.inspect().traversing]).toEqual([1, 1, P(1), false]);
    // Forward again: the entry ahead is still there
    expect(t.h.step(1)).toBe(true);
    t.deliver();
    expect([t.app.place, t.at, t.entries.length]).toEqual([P(2), 2, 3]);
  });

  it("two quick Backs are two places back, before the browser has landed on the first; Back and Forward are none", () => {
    const t = three();
    expect([t.h.step(-1), t.h.step(-1), t.app.place]).toEqual([true, true, P(0)]);
    t.deliver();
    expect(t.calls).toEqual(["go -1", "go -1"]);
    t.deliver();
    expect([t.at, t.app.place, t.h.inspect().traversing]).toEqual([0, P(0), false]);
    t.h.step(1);
    t.h.step(-1);
    t.deliver();
    t.deliver();
    expect([t.at, t.app.place, t.h.inspect().traversing]).toEqual([0, P(0), false]);
  });

  it("a visit made before the browser lands goes on from the place stepped to", () => {
    const t = three();
    t.h.step(-1);
    t.visit(P(3));
    // (nowhere to step from until it's written)
    expect(t.h.step(-1)).toBe(false);
    t.deliver();
    expect(t.entries.map((e) => entryOf(e.state, MAILBOX)?.place)).toEqual([P(0), P(1), P(3)]);
    expect([t.at, t.app.place]).toEqual([2, P(3)]);
  });

  it("a popstate later than its fallback takes the app no further", () => {
    const t = three();
    t.h.step(-1);
    t.advance(TRAVERSAL_FALLBACK_MS);
    t.deliver();
    expect([t.app.place, t.at, t.pending, t.restored.length]).toEqual([P(1), 1, false, 1]);
  });

  it("says nothing of a page's entry, a place gone, or under a search: the browser's own way then", () => {
    const t = three();
    t.gone.add(1);
    expect([t.h.neighbour(-1), t.h.step(-1)]).toEqual([null, false]);
    t.gone.clear();
    t.hold(true);
    expect(t.h.step(-1)).toBe(false);
    t.hold(false);
    t.thread(9);
    expect([t.h.neighbour(-1), t.h.step(-1)]).toEqual([null, false]);
    expect(t.calls.filter((c) => c.startsWith("go"))).toEqual([]);
  });

  it("a folder renamed since its entry was written: the entry stepped to says its name now, for a reload to read", () => {
    const t = harness();
    t.visit(F("Old"));
    t.visit(P(1));
    t.h.refolder(2, "Old", "New");
    expect(t.h.step(-1)).toBe(true);
    expect(t.app.place).toEqual(F("New"));
    t.deliver();
    expect(t.top()).toMatchObject({ place: F("New"), list: key(F("New")) });
  });
});

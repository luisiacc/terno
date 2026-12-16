import { EVENT_NOTICE_THREAD, type MailNotice } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { describe, expect, it, vi } from "vitest";
import { ALERTS_HANDED, calendarAlerts } from "./calendar-alerts";
import type { PostedNotice } from "./lifecycle-native";
import { parseNoticeData } from "./notices";

setLocale("en", en);

/** Plan 475 stage 5: the Calendar's alerts handed to iOS as the app leaves, and taken back as it returns, against fakes. */

const STARTS = new Date(2027, 2, 4, 9, 0).getTime();
const notice = (subject: string): MailNotice => ({ id: "x", kind: "event", count: 1, threadId: EVENT_NOTICE_THREAD, senders: [], senderCount: 0, subject, snippet: "", startsAt: STARTS, allDay: false });

function fakes(o: { pending?: string[]; refuse?: string } = {}) {
  const posted: PostedNotice[] = [];
  let pending = [...(o.pending ?? [])];
  const port = {
    // (as iOS: one posted under an id still waiting replaces it)
    post: vi.fn(async (n: PostedNotice) => {
      if (n.id === o.refuse) throw new Error("refused");
      posted.push(n);
      pending = [...pending.filter((id) => id !== n.id), n.id];
    }),
    pending: vi.fn(async () => pending),
    removePending: vi.fn((ids: string[]) => void (pending = pending.filter((id) => !ids.includes(id)))),
  };
  const calls: [string, unknown][] = [];
  const answers: Record<string, unknown> = {
    "calendar.handOff": { alerts: [{ id: "calendar-1-a-10", at: STARTS - 600_000, notice: notice("Standup") }, { id: "calendar-2-b-0", at: STARTS + 3_600_000, notice: notice("Lunch") }] },
  };
  const listeners = new Set<(v: unknown) => void>();
  const rpc = {
    call: vi.fn(async (method: string, params: unknown) => (calls.push([method, params]), answers[method] ?? { ok: true })),
    on: vi.fn((event: string, l: (v: unknown) => void) => {
      if (event === "calendar") listeners.add(l);
      return () => void listeners.delete(l);
    }),
  };
  /** the calendars changed (a check behind other apps brought an event) */
  const changed = () => listeners.forEach((l) => l({}));
  return { port, posted, pending: () => pending, rpc, calls, changed, listening: () => listeners.size };
}

describe("the Calendar's alerts behind other apps (plan 475 stage 5)", () => {
  it("leaving: each alert coming due is iOS's at its moment, as its notification says it, opening the Calendar on its day; then the backend hears iOS has them", async () => {
    const f = fakes();
    const alerts = calendarAlerts(f.port, { open: () => f.rpc as never, opened: async () => f.rpc as never });
    await alerts.left();
    expect(f.calls[0]).toEqual(["calendar.handOff", { max: ALERTS_HANDED }]);
    expect(f.posted.map((n) => [n.id, n.at, n.title, n.thread, n.category])).toEqual([
      ["calendar-1-a-10", STARTS - 600_000, "Standup", "calendar", ""],
      ["calendar-2-b-0", STARTS + 3_600_000, "Lunch", "calendar", ""],
    ]);
    expect(f.posted[0]!.subtitle).toBe("Starts at 9:00 AM");
    expect(parseNoticeData(f.posted[0]!.data)).toEqual({ target: { to: "calendar", day: STARTS } });
    expect(f.calls.at(-1)).toEqual(["calendar.handed", { alerts: [{ id: "calendar-1-a-10", at: STARTS - 600_000 }, { id: "calendar-2-b-0", at: STARTS + 3_600_000 }] }]);
  });

  it("an alert iOS refused leaves them all the backend's (said twice at worst, never lost)", async () => {
    const f = fakes({ refuse: "calendar-2-b-0" });
    const alerts = calendarAlerts(f.port, { open: () => f.rpc as never, opened: async () => f.rpc as never });
    await alerts.left();
    expect(f.calls.map(([m]) => m)).toEqual(["calendar.handOff"]);
  });

  it("an earlier hand-off still waiting is replaced, never added to; nothing else waiting is touched", async () => {
    const f = fakes({ pending: ["calendar-old", "other-1"] });
    const alerts = calendarAlerts(f.port, { open: () => f.rpc as never, opened: async () => f.rpc as never });
    await alerts.left();
    expect(f.pending()).toEqual(["other-1", "calendar-1-a-10", "calendar-2-b-0"]);
  });

  it("coming back: once the backend is ready, what iOS hasn't shown is taken away, and the backend hears which and when (Astra's review of stage 5's phone tab, #3)", async () => {
    const f = fakes();
    let ready!: (rpc: never) => void;
    const opening = new Promise<never>((r) => (ready = r));
    let clock = STARTS - 700_000;
    const alerts = calendarAlerts(f.port, { open: () => f.rpc as never, opened: () => opening, now: () => clock });
    await alerts.left();
    const back = alerts.back();
    await new Promise((r) => setTimeout(r, 0));
    // the mailbox still opening: iOS keeps them (Standup may come due and show meanwhile)
    expect(f.pending()).toEqual(["calendar-1-a-10", "calendar-2-b-0"]);
    clock = STARTS - 500_000;
    ready(f.rpc as never);
    await back;
    expect(f.pending()).toEqual([]);
    expect(f.calls.at(-1)).toEqual(["calendar.takeBack", { at: STARTS - 500_000, pending: ["calendar-1-a-10", "calendar-2-b-0"] }]);
  });

  it("while away, a change to the calendar hands off again (replacing what iOS holds); back, it no longer does (Astra's review of stage 5's phone tab, #8)", async () => {
    const f = fakes({ pending: ["other-1"] });
    const alerts = calendarAlerts(f.port, { open: () => f.rpc as never, opened: async () => f.rpc as never });
    await alerts.left();
    f.changed();
    f.changed();
    await alerts.left().then(() => alerts.back());
    // (two changes at once: one more hand-off; the second left() replaced it again)
    expect(f.calls.filter(([m]) => m === "calendar.handOff")).toHaveLength(3);
    expect(f.calls.filter(([m]) => m === "calendar.handed")).toHaveLength(3);
    expect(f.listening()).toBe(0);
    expect(f.pending()).toEqual(["other-1"]);
    f.changed();
    await alerts.back();
    expect(f.calls.filter(([m]) => m === "calendar.handOff")).toHaveLength(3);
  });

  it("the sample mail open as the app comes back: what iOS holds stays iOS's (yours' backend counts it so)", async () => {
    const f = fakes();
    const alerts = calendarAlerts(f.port, { open: () => f.rpc as never, opened: async () => null });
    await alerts.left();
    await alerts.back();
    expect(f.pending()).toEqual(["calendar-1-a-10", "calendar-2-b-0"]);
    expect(f.calls.map(([m]) => m)).toEqual(["calendar.handOff", "calendar.handed"]);
  });

  it("the sample mail (or nothing open) hands nothing and opens nothing as the app leaves", async () => {
    const f = fakes();
    const opened = vi.fn(async () => null);
    const alerts = calendarAlerts(f.port, { open: () => null, opened });
    await alerts.left();
    expect(f.calls).toEqual([]);
    expect(opened).not.toHaveBeenCalled();
    await alerts.back();
    expect(f.calls).toEqual([]);
  });

  it("one at a time, in the order the app went and came: a quick return waits for the hand-off before it", async () => {
    const f = fakes();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const call = f.rpc.call.getMockImplementation()!;
    f.rpc.call.mockImplementation(async (m: string, p: unknown) => (m === "calendar.handOff" ? (await held, call(m, p)) : call(m, p)));
    const alerts = calendarAlerts(f.port, { open: () => f.rpc as never, opened: async () => f.rpc as never });
    const left = alerts.left();
    const back = alerts.back();
    release();
    await Promise.all([left, back]);
    expect(f.calls.map(([m]) => m)).toEqual(["calendar.handOff", "calendar.handed", "calendar.takeBack"]);
    expect(f.pending()).toEqual([]);
  });

  it("a change heard while the first hand-off is still posting brings another after it, never lost (Astra's verification of the phone tab's fixes, #5)", async () => {
    const f = fakes();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const post = f.port.post.getMockImplementation()!;
    f.port.post.mockImplementationOnce(async (n: PostedNotice) => (await held, post(n)));
    const alerts = calendarAlerts(f.port, { open: () => f.rpc as never, opened: async () => f.rpc as never });
    const left = alerts.left();
    await vi.waitFor(() => expect(f.port.post).toHaveBeenCalled());
    f.changed();
    release();
    await left;
    await alerts.left().then(() => alerts.back());
    // the first, the one the change brought, and the second leave's
    expect(f.calls.filter(([m]) => m === "calendar.handOff")).toHaveLength(3);
  });

  it("a hand-off replacing another keeps in iOS what's still to come: suspended before it posts, nothing still to come is missing (Astra's verification of the phone tab's fixes, #6)", async () => {
    const f = fakes({ pending: ["calendar-1-a-10", "calendar-gone", "other-1"] });
    // (suspended: iOS never answers the first post)
    f.port.post.mockImplementation(() => new Promise<void>(() => {}));
    const alerts = calendarAlerts(f.port, { open: () => f.rpc as never, opened: async () => f.rpc as never });
    void alerts.left();
    await vi.waitFor(() => expect(f.port.post).toHaveBeenCalled());
    expect(f.pending()).toEqual(["calendar-1-a-10", "other-1"]);
  });

  it("a check behind other apps ending, on a launch that never went behind others: the alerts are handed, and a change after that hands them again; a hand-off that doesn't end in time lets the check end", async () => {
    const f = fakes();
    const alerts = calendarAlerts(f.port, { open: () => f.rpc as never, opened: async () => f.rpc as never });
    expect(await alerts.checked(5000)).toBe(true);
    expect(f.calls.map(([m]) => m)).toEqual(["calendar.handOff", "calendar.handed"]);
    expect(f.listening()).toBe(1);
    f.changed();
    await alerts.back();
    expect(f.calls.filter(([m]) => m === "calendar.handOff")).toHaveLength(2);
    // (iOS slow to take them: the check's time runs out first)
    f.port.post.mockImplementation(() => new Promise<void>(() => {}));
    expect(await alerts.checked(10)).toBe(false);
  });
});

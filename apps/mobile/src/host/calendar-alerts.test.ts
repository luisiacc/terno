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
    post: vi.fn(async (n: PostedNotice) => {
      if (n.id === o.refuse) throw new Error("refused");
      posted.push(n);
      pending.push(n.id);
    }),
    pending: vi.fn(async () => pending),
    removePending: vi.fn((ids: string[]) => void (pending = pending.filter((id) => !ids.includes(id)))),
  };
  const calls: [string, unknown][] = [];
  const answers: Record<string, unknown> = {
    "calendar.handOff": { alerts: [{ id: "calendar-1-a-10", at: STARTS - 600_000, notice: notice("Standup") }, { id: "calendar-2-b-0", at: STARTS + 3_600_000, notice: notice("Lunch") }], upTo: STARTS + 86_400_000 },
  };
  const rpc = { call: vi.fn(async (method: string, params: unknown) => (calls.push([method, params]), answers[method] ?? { ok: true })), on: vi.fn() };
  return { port, posted, pending: () => pending, rpc, calls };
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
    expect(f.calls.at(-1)).toEqual(["calendar.handed", { upTo: STARTS + 86_400_000 }]);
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

  it("coming back: what iOS hasn't shown is taken away before the backend takes the alerts back", async () => {
    const f = fakes();
    const alerts = calendarAlerts(f.port, { open: () => f.rpc as never, opened: async () => f.rpc as never });
    await alerts.left();
    void alerts.back();
    await alerts.back();
    expect(f.pending()).toEqual([]);
    expect(f.calls.filter(([m]) => m === "calendar.takeBack")).toHaveLength(2);
    expect(f.port.removePending.mock.invocationCallOrder[0]!).toBeLessThan(f.rpc.call.mock.invocationCallOrder.at(-1)!);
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
});

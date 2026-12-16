import type { EventInput, EventRecord } from "@terno/store";
import { describe, expect, it } from "vitest";
import { appliedRevision, compareRevision, keepPersonal, planCancel, planRequest, withOccurrenceStarts, type Incoming } from "./scheduling";

const T = Date.UTC(2027, 2, 1, 10);
const row = (over: Partial<EventRecord> = {}): EventRecord => ({
  id: 1,
  syncId: "s1",
  calendarId: 3,
  remoteId: null,
  uid: "u",
  recurrenceId: "",
  start: { kind: "utc", ms: T } as never,
  end: { kind: "utc", ms: T + 3_600_000 } as never,
  allDay: false,
  firstMs: T,
  rrule: "RRULE:FREQ=DAILY;COUNT=3",
  untilMs: null,
  expandedTo: null,
  status: "confirmed",
  myAnswer: "accepted",
  busy: true,
  title: "Planning",
  location: null,
  organizer: "mailto:ann@example.com",
  etag: null,
  sequence: 0,
  sourceMessageId: 9,
  detail: { invitation: { sequence: 0, stampMs: 100 } },
  createdAt: 0,
  updatedAt: 0,
  ...over,
});
const incoming = (sequence: number, stampMs: number, over: Partial<EventInput> = {}): Incoming => ({
  input: { syncId: "new", calendarId: 3, uid: "u", organizer: "ann@example.com", start: { kind: "utc", ms: T } as never, end: { kind: "utc", ms: T + 3_600_000 } as never, allDay: false, firstMs: T, title: "Planning", now: 0, ...over },
  revision: { sequence, stampMs },
});
const inputOf = (r: EventRecord): EventInput => ({ ...r, now: 0 }) as EventInput;
const base = { answered: null, answer: null, messageId: 10, dismissed: new Map(), inputOf };
const NONE = { master: null, overrides: [], patches: [], exclude: [], drop: [], remember: [] };

describe("plan 475: invitation revisions", () => {
  it("orders by SEQUENCE, then DTSTAMP; a row no invitation wrote is older than any stamp", () => {
    expect(compareRevision({ sequence: 1, stampMs: 0 }, { sequence: 0, stampMs: 9 })).toBeGreaterThan(0);
    expect(compareRevision({ sequence: 0, stampMs: 5 }, { sequence: 0, stampMs: 9 })).toBeLessThan(0);
    expect(compareRevision({ sequence: 0, stampMs: 9 }, { sequence: 0, stampMs: 9 })).toBe(0);
    expect(appliedRevision(row({ detail: {}, sequence: 2 }))).toEqual({ sequence: 2, stampMs: -Infinity });
  });

  it("an older revision of a stored component is left out; the same one changes only its answer; a newer one replaces it, the user's notes and alerts kept", () => {
    const stored = [row({ detail: { invitation: { sequence: 1, stampMs: 100 }, notes: "mine", alerts: [10] }, title: "My title" })];
    expect(planRequest({ ...base, stored, incoming: [incoming(0, 500, { title: "Older" })] })).toEqual(NONE);
    expect(planRequest({ ...base, stored, incoming: [incoming(1, 50, { title: "Older stamp" })] }).master).toBeNull();
    const same = planRequest({ ...base, stored, incoming: [incoming(1, 100)], answered: "", answer: "declined" });
    expect(same.master).toBeNull();
    expect(same.patches).toEqual([expect.objectContaining({ id: 1, title: "My title", myAnswer: "declined" })]);
    const newer = planRequest({ ...base, stored, incoming: [incoming(2, 0, { title: "Moved" })] });
    expect(newer.master).toMatchObject({ id: 1, syncId: "s1", title: "Moved", myAnswer: "needsAction", sourceMessageId: 10, detail: { notes: "mine", alerts: [10], invitation: { sequence: 2, stampMs: 0 } } });
  });

  it("an answer to one occurrence never becomes the series' (each component keeps its own)", () => {
    const stored = [row(), row({ id: 2, recurrenceId: "20270302T100000Z", myAnswer: "declined" })];
    const plan = planRequest({ ...base, stored, answered: "20270302T100000Z", answer: "declined", incoming: [incoming(1, 0), incoming(1, 0, { recurrenceId: "20270302T100000Z" })] });
    expect(plan.master?.myAnswer).toBe("needsAction");
    expect(plan.overrides.map((o) => o.myAnswer)).toEqual(["declined"]);
    // the series answered, a change new with it takes the series' answer
    const fresh = planRequest({ ...base, stored: [], answered: "", answer: "accepted", incoming: [incoming(0, 0), incoming(0, 0, { recurrenceId: "20270302T100000Z" })] });
    expect([fresh.master?.myAnswer, ...fresh.overrides.map((o) => o.myAnswer)]).toEqual(["accepted", "accepted"]);
  });

  it("nothing stored: only accepted or maybe makes it, and never one deleted at that revision or later", () => {
    const one = [incoming(1, 100)];
    expect(planRequest({ ...base, stored: [], incoming: one, answered: "", answer: "declined" }).master).toBeNull();
    expect(planRequest({ ...base, stored: [], incoming: one, answered: "", answer: "tentative" }).master).toMatchObject({ myAnswer: "tentative" });
    expect(planRequest({ ...base, stored: [], incoming: one, answered: "", answer: "accepted", dismissed: new Map([["", { sequence: 1, stampMs: 100 }]]) }).master).toBeNull();
    expect(planRequest({ ...base, stored: [], incoming: [incoming(2, 0)], answered: "", answer: "accepted", dismissed: new Map([["", { sequence: 1, stampMs: 100 }]]) }).master).not.toBeNull();
  });

  it("a whole cancellation takes every newer row; an occurrence's takes its own row or adds a cancelled change; an older one, nothing", () => {
    const stored = [row(), row({ id: 2, recurrenceId: "20270302T100000Z" })];
    const whole = planCancel({ stored, whole: { sequence: 1, stampMs: 0 }, occurrences: [], organizer: null, messageId: 10, inputOf });
    expect(whole.patches.map((p) => [p.id, p.status])).toEqual([[1, "cancelled"], [2, "cancelled"]]);
    expect(planCancel({ stored, whole: { sequence: 0, stampMs: 50 }, occurrences: [], organizer: null, messageId: 10, inputOf }).patches).toEqual([]);
    const occ = planCancel({ stored, whole: null, occurrences: [incoming(1, 0, { recurrenceId: "20270302T100000Z" }), incoming(1, 0, { recurrenceId: "20270303T100000Z" })], organizer: null, messageId: 10, inputOf });
    expect(occ.patches.map((p) => p.id)).toEqual([2]);
    expect(occ.overrides).toEqual([expect.objectContaining({ recurrenceId: "20270303T100000Z", status: "cancelled" })]);
    // nothing stored: nothing made, the cancellation remembered
    expect(planCancel({ stored: [], whole: { sequence: 9, stampMs: 0 }, occurrences: [], organizer: null, messageId: 10, inputOf })).toEqual({ ...NONE, remember: [{ recurrenceId: "", revision: { sequence: 9, stampMs: 0, cancelled: true, organizer: null } }] });
  });

  it("keeps the row's identity, answer, notes and alerts over a file's copy; the organizer's EXDATEs come from the copy", () => {
    const kept = keepPersonal({ ...incoming(1, 0).input, rrule: "RRULE:FREQ=DAILY\nEXDATE:20270304T100000Z", detail: { exdates: 1 } }, row({ detail: { notes: "n", alerts: [5], exdates: 0 } }));
    expect(kept).toMatchObject({ id: 1, syncId: "s1", myAnswer: "accepted", rrule: "RRULE:FREQ=DAILY\nEXDATE:20270304T100000Z", detail: { notes: "n", alerts: [5], exdates: 1 } });
  });

  it("gives a cancelled occurrence with only a RECURRENCE-ID its start, leaving the rest alone", () => {
    const ics = "BEGIN:VEVENT\r\nUID:u\r\nRECURRENCE-ID;TZID=Europe/Madrid:20270302T100000\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:v\r\nDTSTART:20270301T100000Z\r\nEND:VEVENT";
    expect(withOccurrenceStarts(ics)).toBe(
      "BEGIN:VEVENT\r\nUID:u\r\nRECURRENCE-ID;TZID=Europe/Madrid:20270302T100000\r\nDTSTART;TZID=Europe/Madrid:20270302T100000\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:v\r\nDTSTART:20270301T100000Z\r\nEND:VEVENT",
    );
  });

  it("a cancellation read before its series leaves its slot out of it, a deletion doesn't; a series' answer reaches only the occurrences not answered on their own (Astra round 4 #5, #7)", () => {
    const later = new Map([["20270302T100000Z", { sequence: 2, stampMs: 0, cancelled: true as const, organizer: "ann@example.com" }], ["20270303T100000Z", { sequence: 9, stampMs: 0 }]]);
    expect(planRequest({ ...base, stored: [], incoming: [incoming(0, 0)], answered: "", answer: "accepted", dismissed: later }).exclude).toEqual(["20270302T100000Z"]);
    expect(planRequest({ ...base, stored: [], incoming: [incoming(3, 0)], answered: "", answer: "accepted", dismissed: later }).exclude).toEqual([]);
    const stored = [row(), row({ id: 2, recurrenceId: "20270302T100000Z" }), row({ id: 3, recurrenceId: "20270303T100000Z", detail: { invitation: { sequence: 0, stampMs: 100 }, ownAnswer: true } })];
    const plan = planRequest({ ...base, stored, incoming: [incoming(0, 100)], answered: "", answer: "declined" });
    expect(plan.patches.map((p) => [p.id, p.myAnswer])).toEqual([[1, "declined"], [2, "declined"]]);
    // its own card answered: its own from then on
    const own = planRequest({ ...base, stored, incoming: [incoming(0, 100, { recurrenceId: "20270302T100000Z" })], answered: "20270302T100000Z", answer: "tentative" });
    expect(own.patches).toEqual([expect.objectContaining({ id: 2, myAnswer: "tentative", detail: expect.objectContaining({ ownAnswer: true }) })]);
  });

  it("a cancellation tied with the stored revision cancels; a newer one of a cancelled row moves its revision on; nothing older (Astra round 4 #8)", () => {
    expect(planCancel({ stored: [row()], whole: { sequence: 0, stampMs: 100 }, occurrences: [], organizer: null, messageId: 10, inputOf }).patches.map((p) => p.status)).toEqual(["cancelled"]);
    const cancelled = [row({ status: "cancelled" })];
    expect(planCancel({ stored: cancelled, whole: { sequence: 0, stampMs: 100 }, occurrences: [], organizer: null, messageId: 10, inputOf }).patches).toEqual([]);
    expect(planCancel({ stored: cancelled, whole: { sequence: 1, stampMs: 0 }, occurrences: [], organizer: null, messageId: 10, inputOf }).patches.map((p) => p.detail?.invitation)).toEqual([{ sequence: 1, stampMs: 0 }]);
  });
});

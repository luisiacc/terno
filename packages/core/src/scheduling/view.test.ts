import { describe, expect, it } from "vitest";
import type { ConversationScheduling } from "./conversation";
import { withEvents, type ScheduledEvent } from "./view";

const THU = Date.UTC(2026, 9, 29, 19), FRI = Date.UTC(2026, 9, 30, 14), HOUR = 3_600_000;
const option = (startMs: number, endMs: number | null = null, window = false) => ({ startMs, endMs, window, zone: null });
const event = (over: Partial<ScheduledEvent> = {}): ScheduledEvent => ({ id: 1, calendarId: 1, title: "Design review", startMs: THU, endMs: THU + HOUR, allDay: false, messageId: 1, plain: true, updatedMs: 0, ...over });
const order = (id: number) => id;
const proposed: ConversationScheduling = { kind: "proposed", messageId: 2, options: [option(THU), option(FRI)] };
const moved: ConversationScheduling = { kind: "moved", messageId: 2, options: [option(FRI)], from: null, answered: false };
const cancelled: ConversationScheduling = { kind: "cancelled", messageId: 2, byUser: false, at: null };

describe("a conversation's words beside the events made from it (plan 511)", () => {
  it("an older word than the event's last change is old news: a later message moved it there (plan 514, the test team's A2)", () => {
    // "Thu 11 is confirmed" (message 2), then "Thursday now needs to be 4", pressed: the event is at 4, changed after message 2
    const confirmed: ConversationScheduling = { kind: "moved", messageId: 2, options: [option(THU - 4 * HOUR, THU - 3 * HOUR)], from: { startMs: THU - 2 * DAY, allDay: true }, answered: true };
    const sentAt = (id: number) => id * HOUR;
    expect(withEvents(confirmed, [event({ updatedMs: 3 * HOUR })], order, sentAt)).toMatchObject({ kind: "saved", event: { id: 1 } });
    // changed before it, it says a time of its own
    expect(withEvents(confirmed, [event({ updatedMs: HOUR })], order, sentAt)).toMatchObject({ kind: "agreed", event: null });
  });

  it("a move already made from its message is saved, at the time read or the one the user put right (Astra's review)", () => {
    // read as Friday at 9 from the event's own time; the user made it Friday at 11 and pressed Update, which set it from message 2
    const read: ConversationScheduling = { kind: "moved", messageId: 2, options: [option(FRI - HOUR)], from: { startMs: FRI + 2 * HOUR, allDay: false }, answered: false };
    expect(withEvents(read, [event({ startMs: FRI + 2 * HOUR, endMs: FRI + 3 * HOUR, messageId: 2 })], order)).toMatchObject({ kind: "saved", event: { id: 1 } });
    expect(withEvents(read, [event({ startMs: FRI + 2 * HOUR, endMs: FRI + 3 * HOUR })], order)).toMatchObject({ kind: "moved", event: { id: 1 } });
  });

  it("says what's offered when nothing is saved, and that it's saved when it is", () => {
    expect(withEvents(proposed, [], order)).toMatchObject({ kind: "proposed", options: [{ startMs: THU }, { startMs: FRI }], event: null });
    expect(withEvents(proposed, [event()], order)).toMatchObject({ kind: "saved", messageId: 2, answered: false, event: { id: 1 } });
    // a time picked inside a window they offered
    expect(withEvents({ ...proposed, options: [option(THU - HOUR, THU + 2 * HOUR, true)] }, [event()], order)).toMatchObject({ kind: "saved" });
    expect(withEvents(null, [event()], order)).toMatchObject({ kind: "saved", messageId: 1 });
    expect(withEvents(null, [], order)).toBeNull();
  });

  it("a change or a cancellation needs the one event it can mean, saved before it", () => {
    expect(withEvents(moved, [event()], order)).toMatchObject({ kind: "moved", messageId: 2, event: { id: 1 } });
    expect(withEvents(cancelled, [event()], order)).toMatchObject({ kind: "cancelled", event: { id: 1 } });
    for (const events of [[], [event(), event({ id: 2, startMs: THU + DAY })], [event({ messageId: 3 })]]) {
      expect(withEvents(moved, events, order)).toMatchObject({ kind: "proposed", options: [{ startMs: FRI }], event: null });
      expect(withEvents(cancelled, events, order)).toBeNull();
    }
    // Astra's review: called by a time that isn't the event's, it's about something else; by its own, it's that one of several
    const monday = { startMs: THU - 3 * DAY, allDay: false };
    expect(withEvents({ ...moved, from: monday }, [event()], order)).toMatchObject({ kind: "proposed", event: null });
    // and the one event there is isn't said to stand, either
    expect(withEvents({ ...cancelled, at: monday }, [event()], order)).toMatchObject({ kind: "saved", unsure: true, messageId: 2 });
    expect(withEvents({ kind: "unsure", messageId: 2 }, [event()], order)).toMatchObject({ kind: "saved", unsure: true, messageId: 2 });
    expect(withEvents({ ...moved, from: { startMs: THU, allDay: false } }, [event(), event({ id: 2, startMs: THU + DAY, endMs: THU + DAY + HOUR })], order)).toMatchObject({ kind: "moved", event: { id: 1 } });
    expect(withEvents({ ...cancelled, at: { startMs: THU - 15 * HOUR, allDay: true } }, [event(), event({ id: 2, startMs: THU + DAY, endMs: THU + DAY + HOUR })], order)).toMatchObject({ kind: "cancelled", event: { id: 1 } });
    expect(withEvents({ ...moved, answered: true }, [], order)).toMatchObject({ kind: "agreed", answered: true });
    expect(withEvents(moved, [event({ startMs: FRI })], order)).toMatchObject({ kind: "saved" });
  });
});
const DAY = 24 * HOUR;

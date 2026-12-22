/** Plan 281 (owner, 2026-11-26): an item What matters keeps under Coming up reads as not yet on a person's page and row. */
import type { PersonItem, ThreadSummary, TodayWhy } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { describe, expect, it } from "vitest";
import { itemParts, itemWhen, personRow, waited } from "./people";

setLocale("en", en);

const NOW = new Date(2026, 10, 26, 19).getTime();
const thread = { id: 1, subject: "Renueva el agente residente", fromName: "Gonzalo", fromEmail: "gonzalo@x.test", lastDate: NOW - 13 * 86_400_000 } as ThreadSummary;
const renewal = (why: Partial<TodayWhy>): PersonItem => ({
  kind: "today",
  item: { id: "dated:31", thread, why: { kind: "dated", text: "Renew the registered agent", dueAt: new Date(2027, 0, 12, 23, 59).getTime(), came: thread.lastDate, item: { id: 31, revision: 0, kind: "renew", dueDay: "2027-01-12", timed: false, dated: true }, ...why } },
});

describe("itemWhen", () => {
  it("not yet without a Later: What matters' own when, under Later; put off: when it's back; shown now: open", () => {
    const ahead = itemWhen(renewal({ ahead: new Date(2027, 0, 5, 9).getTime() }), NOW);
    expect(ahead.later).toBe(true);
    expect(ahead.text).toBe("Jan 12, 2027");
    const back = new Date(2026, 11, 30, 9).getTime();
    expect(itemWhen(renewal({ ahead: back, back }), NOW)).toMatchObject({ later: true, text: expect.stringMatching(/^Back/) });
    expect(itemWhen(renewal({}), NOW).later).toBe(false);
  });
});

describe("a person's row (plan 397 §5: the phone's, in the desktop's words)", () => {
  const waiting = (subject: string, came: number): PersonItem => ({ kind: "today", item: { id: `w:${subject}`, thread: { ...thread, subject, waitingSince: came }, why: { kind: "waiting", text: "" } } as never });

  it("the first thing open now, how long it's waited, and how many more", () => {
    const row = personRow({ items: [waiting("The lease", NOW - 2 * 86_400_000), waiting("Keys", NOW)] }, NOW)!;
    expect(row).toMatchObject({ label: "Waiting on you", text: "The lease", more: 1 });
    expect(row.when).toMatchObject({ text: "2 days", said: "Open for 2 days" });
    expect(personRow({ items: [] }, NOW)).toBeNull();
  });

  it("one put off shows only when it's all there is, with when it's back", () => {
    const back = new Date(2026, 11, 30, 9).getTime();
    const row = personRow({ items: [renewal({ ahead: back, back })] }, NOW)!;
    expect(row.when?.text).toMatch(/^Back/);
    expect(row.more).toBe(0);
    expect(itemParts(row.item).label).toBe("To do");
  });

  it("plan 537: everything its Done takes is said, never only the first", () => {
    const item = renewal({ text: "Answer Gonzalo about Friday", with: [{ source: "dated", id: 32, revision: 0 }] });
    (item as Extract<PersonItem, { kind: "today" }>).item.also = [{ kind: "ask", text: "Answer Gonzalo about which number to call", dueDay: "2026-11-26", dueAt: NOW, timed: false, dated: false }];
    expect(itemParts(item).text).toBe("Answer Gonzalo about Friday. Also: Answer Gonzalo about which number to call");
  });

  it("waits by the calendar", () => {
    expect(waited(NOW - 3 * 3_600_000, NOW).text).toBe("Today");
    expect(waited(NOW - 20 * 86_400_000, NOW).text).toBe("2 weeks");
  });
});

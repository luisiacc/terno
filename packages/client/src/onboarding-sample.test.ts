import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { afterEach, describe, expect, it } from "vitest";
import { unlinkedClaims } from "./ask-citations";
import { proSampleCast } from "./first-run-pro-sample";
import { onboardingSample } from "./onboarding-sample";

afterEach(() => setLocale("en", en));

const DAY = 86_400_000;

describe("the phone's onboarding sample (plan 386)", () => {
  it("is dated relative to now: built a week apart, every date moves by the week", () => {
    const now = Date.UTC(2026, 11, 11, 12);
    const a = onboardingSample(now);
    const b = onboardingSample(now + 7 * DAY);
    expect(b.inbox.map((x) => x.lastDate - (now + 7 * DAY))).toEqual(a.inbox.map((x) => x.lastDate - now));
    expect(b.feed.map((r) => r.entry!.thread.lastDate - (now + 7 * DAY))).toEqual(a.feed.map((r) => r.entry!.thread.lastDate - now));
    const due = (s: typeof a, at: number) => s.feed.flatMap((r) => (r.entry!.why.dueAt !== undefined ? [r.entry!.why.dueAt - at] : []));
    expect(due(b, now + 7 * DAY)).toEqual(due(a, now));
    expect(due(a, now)).toHaveLength(2);
    expect([...a.inbox.map((x) => x.lastDate), ...a.feed.map((r) => r.entry!.thread.lastDate)].every((d) => d < now)).toBe(true);
  });

  it("page 1: three Inbox rows, two unread and one read; page 2: three feed rows in three tones and a card with two pills", () => {
    const s = onboardingSample(Date.UTC(2026, 11, 11, 12));
    expect(s.inbox).toHaveLength(3);
    expect(s.inbox.map((x) => x.unread)).toEqual([true, true, false]);
    expect(s.feed.map((r) => r.group)).toEqual(["missed", "today", "waiting"]);
    expect(s.feed.every((r) => r.entry && r.entry.thread.id < 0)).toBe(true);
    expect(s.card.reply.body).toBeNull();
    expect(s.card.reply.answers.map((a) => a.kind)).toEqual(["yes", "no"]);
    expect(s.card.summary.threadId).toBe(s.card.reply.threadId);
  });

  it("is written in the user's language", () => {
    setLocale("es", es);
    const s = onboardingSample();
    expect(s.card.reply.answers.map((a) => a.label)).toEqual(["Allí estaré", "No puedo ir"]);
    expect(s.inbox[0]!.subject).toBe("¿Cenamos el viernes?");
    for (const text of [s.card.summary.summary, ...s.feed.map((r) => r.entry!.why.text ?? "")]) expect(text).not.toMatch(/^firstRun\./);
  });
});

describe("page 2's reel (plan 398)", () => {
  it("forty-three Inbox rows, all unread (plan 463: the page says 43 unread); seven are the three What matters rows' mail, three, two and two, the first of each its own conversation", () => {
    const s = onboardingSample(Date.UTC(2026, 11, 11, 12));
    expect(s.reel).toHaveLength(43);
    expect(new Set(s.reel.map((r) => r.id)).size).toBe(43);
    expect(s.reel.every((r) => r.unread)).toBe(true);
    const groups = s.feed.map((f) => s.reel.filter((r) => r.rowId === f.id));
    expect(groups.map((g) => g.length)).toEqual([3, 2, 2]);
    expect(s.reel.filter((r) => r.rowId !== null)).toHaveLength(7);
    for (const [i, f] of s.feed.entries()) {
      const thread = f.entry!.thread;
      expect(groups[i]!.every((r) => r.from === thread.fromName)).toBe(true);
      expect(groups[i]![0]!.subject).toBe(thread.subject);
    }
    // where the stream settles, all seven are in its last thirteen rows
    expect(s.reel.findIndex((r) => r.rowId !== null)).toBeGreaterThanOrEqual(s.reel.length - 13);
    expect(s.reel.every((r) => r.subject && !r.subject.startsWith("firstRun."))).toBe(true);
  });

  it("is written in the user's language", () => {
    const english = onboardingSample().reel.map((r) => r.subject);
    setLocale("es", es);
    const spanish = onboardingSample().reel.map((r) => r.subject);
    expect(spanish.every((x) => x && !x.startsWith("firstRun."))).toBe(true);
    expect(spanish.filter((x, i) => x !== english[i]).length).toBe(43);
  });
});

describe("page 3's two questions (plan 497)", () => {
  for (const [locale, words] of [["en", en], ["es", es]] as const) {
    it(`finds the flight in page 1's email, every claim cited, and writes to Jonas, in ${locale}`, () => {
      setLocale(locale, words);
      const s = onboardingSample(Date.UTC(2026, 11, 11, 12));
      const { find, write } = s.ask;
      const trip = s.inbox.find((x) => x.id === find.source.threadId)!;
      expect([find.source.subject, find.source.fromName, find.source.date]).toEqual([trip.subject, trip.fromName, trip.lastDate]);
      // what the answer says is in that email
      const facts = [...find.answer.matchAll(/K7Q2PX|B12|9:05|Thursday|jueves/g)].map((m) => m[0]);
      expect(facts).toHaveLength(4);
      for (const fact of facts) expect(trip.snippet).toContain(fact);
      expect(unlinkedClaims({ id: 1, answer: find.answer, status: "done", sources: [find.source] } as never)).toBe(false);
      // the request names who it's to, and the draft says no more than the request and the flight
      expect(write.question).toContain(write.name);
      expect(write.to.name.startsWith(write.name)).toBe(true);
      expect(write.body).toContain(write.name);
      expect(write.body).toContain("9:05");
      for (const text of [find.question, find.answer, write.question, write.subject, write.body]) expect(text).not.toMatch(/^mobile\.|\{/);
    });
  }
});

describe("the Pro sample's cast (plan 297, moved by plan 386)", () => {
  it("negative ids, its feed rows' conversations listed", () => {
    const cast = proSampleCast(Date.UTC(2026, 11, 11, 12));
    expect(Object.values(cast.threads).every((x) => x.id < 0)).toBe(true);
    expect(cast.feed.rows.every((r) => cast.feed.threads.has(r.threadId))).toBe(true);
    expect(cast.summary.summary.items.every((i) => cast.summary.messages.some((m) => m.id === i.messageId))).toBe(true);
  });
});

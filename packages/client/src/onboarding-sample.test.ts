import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { afterEach, describe, expect, it } from "vitest";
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

describe("the Pro sample's cast (plan 297, moved by plan 386)", () => {
  it("negative ids, its feed rows' conversations listed", () => {
    const cast = proSampleCast(Date.UTC(2026, 11, 11, 12));
    expect(Object.values(cast.threads).every((x) => x.id < 0)).toBe(true);
    expect(cast.feed.rows.every((r) => cast.feed.threads.has(r.threadId))).toBe(true);
    expect(cast.summary.summary.items.every((i) => cast.summary.messages.some((m) => m.id === i.messageId))).toBe(true);
  });
});

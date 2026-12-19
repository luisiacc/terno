import { setLocale, t } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import es from "@terno/i18n/locales/es";
import { afterEach, describe, expect, it } from "vitest";
import { todayLead } from "./feed";
import { sampleMailbox } from "./first-run-sample";

afterEach(() => setLocale("en", en));

describe("the first-run sample mailbox (plans 98, 501)", () => {
  it("an ordinary morning: forty-three unread emails, three that need you and forty automated, as setup's words say", () => {
    const { threads, matters } = sampleMailbox();
    expect(threads.filter((x) => x.unread)).toHaveLength(43);
    expect(threads).toHaveLength(43);
    expect(matters.rows).toHaveLength(3);
    expect(matters.automated).toHaveLength(40);
    // who waits for a reply, and nobody else: the rest are automated mail
    expect(threads.filter((x) => x.person).map((x) => x.fromName)).toEqual(["Maya Chen", "Daniel Ortiz"]);
    expect(matters.automated.some((x) => x.person)).toBe(false);
    expect(todayLead(matters.counts)).toEqual({ due: expect.stringContaining("1 missed and 1 for today"), waiting: expect.stringContaining("1 waiting on you") });
  });

  it("negative, unique ids (no store can match one), dated in the past, newest first", () => {
    const now = Date.UTC(2026, 9, 31, 12);
    const { threads, categories, open, bodies } = sampleMailbox(now);
    const ids = threads.map((x) => x.id);
    expect(ids.every((id) => id < 0)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    expect(categories.every((c) => c.id < 0)).toBe(true);
    expect(threads.every((x) => x.lastDate < now && x.lastDate > now - 86_400_000)).toBe(true);
    expect(threads.map((x) => x.lastDate)).toEqual(threads.map((x) => x.lastDate).sort((a, b) => b - a));
    // every category a thread names is one the preview has
    expect(threads.flatMap((x) => x.categoryIds).every((id) => categories.some((c) => c.id === id))).toBe(true);
    expect(open.thread).toBe(threads[0]);
    expect(threads.every((x) => bodies.get(x.id))).toBe(true);
  });

  it("a line of “What matters” and its Inbox row are one email", () => {
    const { threads, matters } = sampleMailbox();
    for (const row of matters.rows) {
      const thread = threads.find((x) => x.id === row.threadId)!;
      expect(row.entry!.thread).toBe(thread);
      expect(matters.threads.get(row.threadId)).toBe(thread);
      expect(row.entry!.why.came).toBe(thread.lastDate);
    }
  });

  it("is written in the user's language", () => {
    expect(sampleMailbox().open.thread.subject).toBe("Dinner on Friday?");
    const english = sampleMailbox().threads;
    setLocale("es", es);
    const { threads, categories, open, bodies } = sampleMailbox();
    expect(open.thread.subject).toBe("¿Cenamos el viernes?");
    expect(open.body).toContain("Reservo mesa para seis.");
    expect(categories.map((c) => c.name)).toEqual(["Viajes", "Trabajo"]);
    for (const [i, x] of threads.entries()) {
      expect(x.subject).not.toBe(english[i]!.subject);
      for (const text of [x.subject, x.snippet, x.fromName, bodies.get(x.id)!]) expect(text).not.toMatch(/firstRun\./);
    }
    expect(t("firstRun.sample.lumio.body")).toContain("184,20 €");
  });
});

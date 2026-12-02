import { describe, expect, it } from "vitest";
import { buildFeedback, createFeedbackSender, emailOk, FEEDBACK_MAX_CHARS, FEEDBACK_PER_HOUR, feedbackRoom, validateFeedback, type FeedbackEvent, type FeedbackSender } from "./feedback";
import type { DiagContext } from "./types";

const context: DiagContext = { version: "0.1.0", build: "0.1.0+abc1234", channel: "production", session: "s", os: "darwin", osVersion: "15.2", locale: "es-ES", arch: "arm64", uptimeS: 30, accounts: { imap: 1, gmail: 2 } };

describe("validateFeedback", () => {
  it("takes each kind, trims the message and the email, and drops anything else", () => {
    for (const kind of ["comment", "feature", "problem"]) expect(validateFeedback({ kind, message: "  hi  " })).toEqual({ kind, message: "hi" });
    expect(validateFeedback({ kind: "problem", message: "Search is slow", email: " me@example.com ", installId: "x", crumbs: [] })).toEqual({ kind: "problem", message: "Search is slow", email: "me@example.com" });
    // an empty email is no email
    expect(validateFeedback({ kind: "comment", message: "ok", email: "  " })).toEqual({ kind: "comment", message: "ok" });
  });

  it("refuses an unknown kind, a blank message, a bad email, and what isn't an object", () => {
    expect(validateFeedback({ kind: "praise", message: "hi" })).toBeNull();
    expect(validateFeedback({ kind: "comment", message: " \n\t " })).toBeNull();
    expect(validateFeedback({ kind: "comment", message: 3 })).toBeNull();
    expect(validateFeedback({ kind: "comment", message: "hi", email: 7 })).toBeNull();
    expect(validateFeedback({ kind: "comment", message: "hi", email: "not an email" })).toBeNull();
    for (const bad of [null, undefined, "text", 1, []]) expect(validateFeedback(bad)).toBeNull();
  });

  it("holds Sentry's limits: code points, and the serialized context's bytes", () => {
    expect(validateFeedback({ kind: "comment", message: "a".repeat(FEEDBACK_MAX_CHARS) })).not.toBeNull();
    expect(validateFeedback({ kind: "comment", message: "a".repeat(FEEDBACK_MAX_CHARS + 1) })).toBeNull();
    // 4,000 emoji are 4,000 code points (8,000 UTF-16 units) but 16,000 bytes: too big for Relay
    const emoji = "😀".repeat(FEEDBACK_MAX_CHARS);
    expect([...emoji]).toHaveLength(FEEDBACK_MAX_CHARS);
    expect(validateFeedback({ kind: "comment", message: emoji })).toBeNull();
    // quotes escape to two bytes each in the JSON Relay counts: 3,800 of them fit by count, not by bytes
    expect(feedbackRoom('"'.repeat(3800))).toBeLessThan(0);
    expect(validateFeedback({ kind: "comment", message: '"'.repeat(3800) })).toBeNull();
  });
});

describe("feedbackRoom", () => {
  it("counts down from the limit, goes negative when over, and the email takes room too", () => {
    expect(feedbackRoom("")).toBe(FEEDBACK_MAX_CHARS);
    expect(feedbackRoom("hello")).toBe(FEEDBACK_MAX_CHARS - 5);
    expect(feedbackRoom("a".repeat(FEEDBACK_MAX_CHARS + 12))).toBe(-12);
    // over by bytes, it counts characters of this text's width: 2,000 emoji are 134 emoji too many (review: not 534)
    expect(feedbackRoom("😀".repeat(2000))).toBe(-134);
    expect(feedbackRoom("😀".repeat(1866))).toBeGreaterThanOrEqual(0);
    const long = "é".repeat(3700);
    expect(feedbackRoom(long, "")).toBeGreaterThan(feedbackRoom(long, "someone@example.com"));
  });
});

describe("emailOk", () => {
  it("accepts one plausible address or nothing", () => {
    for (const ok of ["", "a@b.co", "first.last+tag@mail.example.org"]) expect(emailOk(ok)).toBe(true);
    for (const bad of ["a", "a@b", "a@@b.co", "a b@c.de", "@b.co", "a@.co", `${"x".repeat(250)}@b.co`]) expect(emailOk(bad)).toBe(false);
  });
});

describe("buildFeedback", () => {
  it("is the message and this copy's identity, nothing that ties it to error reports", () => {
    const event = buildFeedback({ kind: "feature", message: "Snooze to a date", email: "me@example.com" }, { id: "f".repeat(32), ts: 1_700_000_000_123, context });
    expect(event).toEqual({
      event_id: "f".repeat(32),
      timestamp: 1_700_000_000.123,
      platform: "javascript",
      level: "info",
      release: "terno@0.1.0+abc1234",
      environment: "production",
      tags: { type: "feature", channel: "production", locale: "es-ES" },
      contexts: {
        app: { app_version: "0.1.0", build: "0.1.0+abc1234" },
        os: { name: "macOS", version: "15.2" },
        feedback: { message: "Snooze to a date", contact_email: "me@example.com", source: "settings" },
      },
    });
    // no install id, accounts, uptime, breadcrumbs or user
    expect(JSON.stringify(event)).not.toMatch(/install|accounts|uptime|crumb|"user"|arm64/);
  });

  it("leaves the contact out when there's none, and names a build without a commit by its version", () => {
    const event = buildFeedback({ kind: "comment", message: "Lovely" }, { id: "1".repeat(32), ts: 0, context: { ...context, build: "0.1.0", osVersion: undefined, locale: undefined, os: "web" } });
    expect(event.contexts.feedback).toEqual({ message: "Lovely", source: "settings" });
    expect(event.release).toBe("terno@0.1.0");
    expect(event.contexts.os).toEqual({ name: "Web" });
    expect(event.tags).toEqual({ type: "comment", channel: "production" });
  });
});

describe("createFeedbackSender", () => {
  function host(answer: () => { sent: true } | { sent: false; reason: string } = () => ({ sent: true })) {
    const sent: FeedbackEvent[] = [];
    let n = 0;
    let now = 1_000_000;
    let gate: FeedbackSender;
    // a reporter that asks the gate as the real one does
    const reporter = {
      async sendFeedback(e: FeedbackEvent) {
        if (!gate.allows(e.event_id)) return { sent: false as const, reason: "policy" };
        sent.push(e);
        return answer();
      },
    };
    gate = createFeedbackSender({ reporter: () => reporter, context: () => context, newId: () => String(++n).padStart(32, "0"), now: () => now });
    return { gate, sent, tick: (ms: number) => (now += ms) };
  }

  it("sends a valid message once, and that approval can't be reused", async () => {
    const h = host();
    expect(await h.gate.send({ kind: "comment", message: "Nice" })).toEqual({ status: "sent" });
    expect(h.sent).toHaveLength(1);
    expect(h.gate.allows(h.sent[0]!.event_id)).toBe(false);
    // nothing else is ever allowed by the gate: an id nobody sent
    expect(h.gate.allows("f".repeat(32))).toBe(false);
  });

  it("refuses what doesn't validate without touching the pipe, and says when there's no pipe", async () => {
    const h = host();
    expect(await h.gate.send({ kind: "comment", message: "  " })).toEqual({ status: "invalid" });
    expect(h.sent).toHaveLength(0);
    const none = createFeedbackSender({ reporter: () => null, context: () => context, newId: () => "1".repeat(32) });
    expect(await none.send({ kind: "comment", message: "hi" })).toEqual({ status: "unavailable" });
  });

  it("maps the pipe's answers, and a throw, to what the form shows", async () => {
    let answer: { sent: true } | { sent: false; reason: string } = { sent: false, reason: "error" };
    const h = host(() => answer);
    expect(await h.gate.send({ kind: "problem", message: "x" })).toEqual({ status: "failed" });
    answer = { sent: false, reason: "timeout" };
    expect(await h.gate.send({ kind: "problem", message: "x" })).toEqual({ status: "failed" });
    answer = { sent: false, reason: "rate" };
    expect(await h.gate.send({ kind: "problem", message: "x" })).toEqual({ status: "rate" });
    const throwing = createFeedbackSender({ reporter: () => ({ sendFeedback: () => Promise.reject(new Error("ipc")) }), context: () => context, newId: () => "1".repeat(32) });
    expect(await throwing.send({ kind: "problem", message: "x" })).toEqual({ status: "failed" });
  });

  it("one at a time: a send while another is on its way never reaches the pipe (review: overlapping sends passed the cap)", async () => {
    let release!: () => void;
    const h = host(() => ({ sent: true }));
    const held = createFeedbackSender({
      reporter: () => ({ sendFeedback: async (e: FeedbackEvent) => (h.sent.push(e), await new Promise<void>((r) => (release = r)), { sent: true as const }) }),
      context: () => context,
      newId: () => "a".repeat(32),
    });
    const first = held.send({ kind: "comment", message: "one" });
    const results = await Promise.all(Array.from({ length: 11 }, (_, i) => held.send({ kind: "comment", message: `m${i}` })));
    expect(results.every((r) => r.status === "rate")).toBe(true);
    release();
    expect(await first).toEqual({ status: "sent" });
    expect(h.sent).toHaveLength(1);
  });

  it(`sends at most ${FEEDBACK_PER_HOUR} an hour; failed sends don't count`, async () => {
    let ok = false;
    const h = host(() => (ok ? { sent: true } : { sent: false, reason: "error" }));
    await h.gate.send({ kind: "comment", message: "offline" });
    ok = true;
    for (let i = 0; i < FEEDBACK_PER_HOUR; i++) expect(await h.gate.send({ kind: "comment", message: `m${i}` })).toEqual({ status: "sent" });
    expect(await h.gate.send({ kind: "comment", message: "one more" })).toEqual({ status: "rate" });
    expect(h.sent).toHaveLength(FEEDBACK_PER_HOUR + 1);
    h.tick(3_600_001);
    expect(await h.gate.send({ kind: "comment", message: "later" })).toEqual({ status: "sent" });
  });
});

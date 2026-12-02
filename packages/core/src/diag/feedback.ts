/**
 * Plan 332: feedback the user writes in Settings → About, as Sentry's User Feedback. Unlike a report (report.ts), the
 * message is free text: it's the user's own, sent only by their click. Around it goes only what says which copy it
 * came from (version, build, channel, system, language), by allowlist: no install id, no breadcrumbs, no records, so a
 * message (perhaps with an email) is never tied to this copy's anonymous error reports.
 */
import { OS_NAME } from "./report";
import type { DiagContext } from "./types";

export const FEEDBACK_KINDS = ["comment", "feature", "problem"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

export interface FeedbackInput {
  kind: FeedbackKind;
  message: string;
  /** a reply address the user typed; never filled from their accounts */
  email?: string;
}

/** Sentry refuses (never cuts) a message over 4,096 code points; ours stops a little short. */
export const FEEDBACK_MAX_CHARS = 4000;
/** Relay keeps 8,192 bytes for the whole feedback context; this leaves room for its other fields. */
export const FEEDBACK_MAX_BYTES = 7500;
const EMAIL_MAX = 254;

/** One plausible address: something@domain.tld, no spaces, no second @. */
const EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

export type FeedbackResult = { status: "sent" } | { status: "failed" | "rate" | "invalid" | "unavailable" };

export interface FeedbackEvent {
  event_id: string;
  timestamp: number;
  platform: "javascript";
  level: "info";
  release: string;
  environment: string;
  tags: Record<string, string>;
  contexts: {
    app: { app_version: string; build: string };
    os: { name: string; version?: string };
    feedback: { message: string; contact_email?: string; source: "settings" };
  };
}

const codePoints = (s: string) => {
  let n = 0;
  for (const _ of s) n++;
  return n;
};
const utf8 = (s: string) => new TextEncoder().encode(s).length;

/** The context as it will be serialized: its bytes are what Relay counts (JSON escaping included). */
function contextBytes(message: string, email: string): number {
  return utf8(JSON.stringify({ message, ...(email ? { contact_email: email } : {}), source: "settings" }));
}

export function emailOk(email: string): boolean {
  return email === "" || (email.length <= EMAIL_MAX && EMAIL.test(email));
}

/**
 * How many characters are left before the message no longer fits (negative: how many to take out). The smaller of the
 * two limits: the code points Sentry counts, and the bytes the serialized context takes, turned into characters at
 * this text's own width (2,000 emoji over by 534 bytes are 134 emoji too many, not 534).
 */
export function feedbackRoom(message: string, email = ""): number {
  const text = message.trim();
  const chars = codePoints(text);
  const perChar = chars ? Math.max(1, (utf8(JSON.stringify(text)) - 2) / chars) : 1;
  const bytes = FEEDBACK_MAX_BYTES - contextBytes(text, email.trim());
  const fromBytes = bytes >= 0 ? Math.floor(bytes / perChar) : -Math.ceil(-bytes / perChar);
  return Math.min(FEEDBACK_MAX_CHARS - chars, fromBytes);
}

/** What the renderer handed over, checked: a known kind, a message that's there and fits, an address or nothing. Null otherwise. */
export function validateFeedback(raw: unknown): FeedbackInput | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { kind?: unknown; message?: unknown; email?: unknown };
  if (typeof r.kind !== "string" || !(FEEDBACK_KINDS as readonly string[]).includes(r.kind)) return null;
  if (typeof r.message !== "string") return null;
  if (r.email !== undefined && typeof r.email !== "string") return null;
  const message = r.message.trim();
  const email = (r.email ?? "").trim();
  if (!message || !emailOk(email) || feedbackRoom(message, email) < 0) return null;
  return { kind: r.kind as FeedbackKind, message, ...(email ? { email } : {}) };
}

/** The event Sentry's User Feedback takes, from a validated input and this copy's context. */
export function buildFeedback(input: FeedbackInput, o: { id: string; ts: number; context: DiagContext }): FeedbackEvent {
  const ctx = o.context;
  const tags: Record<string, string> = { type: input.kind, channel: ctx.channel };
  if (ctx.locale) tags.locale = ctx.locale;
  return {
    event_id: o.id,
    timestamp: Math.round(o.ts) / 1000,
    platform: "javascript",
    level: "info",
    release: ctx.build.includes("+") ? `terno@${ctx.build}` : `terno@${ctx.version}`,
    environment: ctx.channel,
    tags,
    contexts: {
      app: { app_version: ctx.version, build: ctx.build },
      os: ctx.osVersion ? { name: OS_NAME[ctx.os], version: ctx.osVersion } : { name: OS_NAME[ctx.os] },
      feedback: { message: input.message, ...(input.email ? { contact_email: input.email } : {}), source: "settings" },
    },
  };
}

/** At most this many messages an hour from one run: a renderer can't turn the feedback pipe into a firehose. */
export const FEEDBACK_PER_HOUR = 10;
const HOUR_MS = 3_600_000;

export interface FeedbackHost {
  /** the pipe, made on first use; null in a build with nowhere to send */
  reporter(): FeedbackReporter | null;
  /** this copy's context at send time (main's knows the OS version) */
  context(): DiagContext;
  newId(): string;
  now?(): number;
}

/** The part of the envelope reporter feedback uses. */
export interface FeedbackReporter {
  sendFeedback(event: FeedbackEvent): Promise<{ sent: true } | { sent: false; reason: string }>;
}

export interface FeedbackSender {
  send(raw: unknown): Promise<FeedbackResult>;
  /**
   * The reporter's consent boundary for a feedback item: only the one message a send approved, once. The user's click
   * is the consent (the error-reports setting is about automatic reports, not about what they write and send).
   */
  allows(eventId: string): boolean;
}

/** Both hosts' feedback: validate, build, approve that one id, send, and say what happened. */
export function createFeedbackSender(host: FeedbackHost): FeedbackSender {
  const approved = new Set<string>();
  /** the hour's slots, taken before a request goes (so overlapping sends can't all pass the check) */
  const sentAt: number[] = [];
  let inFlight = false;
  const now = () => host.now?.() ?? Date.now();
  return {
    async send(raw) {
      const input = validateFeedback(raw);
      if (!input) return { status: "invalid" };
      const reporter = host.reporter();
      if (!reporter) return { status: "unavailable" };
      // one at a time, from every window: a second while one is on its way waits for the user to try again
      if (inFlight) return { status: "rate" };
      const t = now();
      while (sentAt.length && sentAt[0]! <= t - HOUR_MS) sentAt.shift();
      if (sentAt.length >= FEEDBACK_PER_HOUR) return { status: "rate" };
      const event = buildFeedback(input, { id: host.newId(), ts: t, context: host.context() });
      approved.add(event.event_id);
      sentAt.push(t);
      inFlight = true;
      let sent = false;
      try {
        const r = await reporter.sendFeedback(event);
        sent = r.sent;
        if (r.sent) return { status: "sent" };
        return { status: r.reason === "rate" ? "rate" : r.reason === "policy" ? "unavailable" : "failed" };
      } catch {
        return { status: "failed" };
      } finally {
        approved.delete(event.event_id);
        inFlight = false;
        // a send that didn't go gives its slot back (offline retries don't use up the hour)
        if (!sent) sentAt.splice(sentAt.lastIndexOf(t), 1);
      }
    },
    allows(eventId) {
      return approved.delete(eventId);
    },
  };
}

import type { Address } from "./types";
import type { WritingChecks, WritingUsed } from "./writing/contract";

/** Plan 144: a reply prepared when a conversation that waits for one is opened. A cached suggestion, never a draft. */

export const REPLY_STATES = ["skipped", "failed", "ready", "dismissed", "used"] as const;
export type ReplyState = (typeof REPLY_STATES)[number];
export const REPLY_BODY_MAX = 20_000;
export const REPLY_BODIES_MAX = 200;
/** a decision outlives the words: evicting one would pay again, or bring a dismissed reply back (revision 8) */
export const REPLY_DECISIONS_MAX = 5000;

/**
 * Plan 339: the ways the user could answer a reply that turns on their choice: the positive answer, the negative one,
 * another. At most one of each, in that order. A pill writes the reply with that answer, in the composer.
 */
export const REPLY_ANSWER_KINDS = ["yes", "no", "other"] as const;
export type ReplyAnswerKind = (typeof REPLY_ANSWER_KINDS)[number];
/** a pill's words: the answer said short */
export const REPLY_ANSWER_LABEL_MAX = 40;

export interface ReplyAnswerOffer {
  kind: ReplyAnswerKind;
  label: string;
}

/**
 * Plan 339 (Astra's review): a pill's words as shown, or null when they can't be trusted to show what they say: one line,
 * its spaces single, no closing period, no bracket (a gap the model left), no direction overrides that would show other
 * words than the ones read, at most `REPLY_ANSWER_LABEL_MAX` characters.
 */
export function cleanAnswerLabel(raw: string): string | null {
  if (/[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/u.test(raw)) return null;
  const label = raw.replace(/\s+/gu, " ").trim().replace(/[.。]+$/u, "").trim();
  return label && label.length <= REPLY_ANSWER_LABEL_MAX && !/[[\]]/.test(label) ? label : null;
}

/**
 * Plan 339: the answers kept, in the order of their kinds. One of each kind, no two that read the same, and only as a
 * choice: a yes and a no both (the owner's basis), with another way beside them if there is one. A card with one side
 * only would decide for them (Fable's review), so it's none, and the reply is written with its gap as before.
 */
export function keptOffers(offers: readonly { kind: unknown; label: unknown }[]): ReplyAnswerOffer[] {
  const out: ReplyAnswerOffer[] = [];
  for (const o of offers) {
    const kind = REPLY_ANSWER_KINDS.find((k) => k === o.kind);
    const label = typeof o.label === "string" ? cleanAnswerLabel(o.label) : null;
    if (!kind || !label || out.some((x) => x.kind === kind || x.label.toLocaleLowerCase() === label.toLocaleLowerCase())) continue;
    out.push({ kind, label });
  }
  if (!out.some((o) => o.kind === "yes") || !out.some((o) => o.kind === "no")) return [];
  return out.sort((a, b) => REPLY_ANSWER_KINDS.indexOf(a.kind) - REPLY_ANSWER_KINDS.indexOf(b.kind));
}

/**
 * Plan 339 (plan 267): the answers as a store reads them back. A kind it doesn't know, a second of one kind or words out
 * of bounds read as no answer, never an error; what's kept is in the order of its kinds.
 */
export function readReplyAnswers(json: string | null | undefined): ReplyAnswerOffer[] {
  if (!json) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return [];
  }
  return Array.isArray(raw) ? keptOffers(raw.map((a) => (a && typeof a === "object" ? (a as { kind: unknown; label: unknown }) : { kind: null, label: null }))) : [];
}

/** Plan 339: none stored as NULL. */
export const replyAnswersJson = (answers: readonly ReplyAnswerOffer[]): string | null => (answers.length ? JSON.stringify(answers.map(({ kind, label }) => ({ kind, label }))) : null);

export interface PreparedReply {
  /** one generated reply, for good: an old Undo can't reach a newer row of the same thread */
  rowId: string;
  threadId: number;
  /** any change to the thread hides it */
  sourceStamp: string;
  /** recipients, signature, instructions, model: what the words also depend on (revision 7) */
  generationKey: string;
  answeringMessageId: number;
  state: ReplyState;
  body: string | null;
  used: WritingUsed | null;
  checks: WritingChecks | null;
  to: Address[];
  cc: Address[];
  model: string | null;
  provider: string | null;
  promptVersion: number | null;
  generatedAt: number;
  /** every change of state moves it: a stale window's action is refused */
  revision: number;
  /** plan 339: the ways to answer the check offered; none when the reply doesn't turn on a choice that's theirs */
  answers: ReplyAnswerOffer[];
}

export interface RepliesSetting {
  enabled: boolean;
}

export type AiPrepareReply =
  /** nothing to show, and nothing was sent */
  | { status: "none" }
  /** the newest message's body isn't here yet: it goes on when it is */
  | { status: "waitingBody"; messageId: number }
  /** underway: `aiReply` says the rest */
  | { status: "started" }
  | { status: "ready"; row: PreparedReply };

export type AiReplyEvent = { threadId: number; phase: "writing"; text: string } | { threadId: number; phase: "ready"; row: PreparedReply } | { threadId: number; phase: "none" }
  /** Clear AI data, in every window: nothing shown outlives it */
  | { threadId: 0; phase: "cleared" };

export type ReplyAction = "use" | "restore" | "dismiss" | "undismiss";

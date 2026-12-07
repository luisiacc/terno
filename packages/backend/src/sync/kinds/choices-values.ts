import { addressKey, isDatedKind, muteKey, type DatedMute, type DatedMuteOn } from "@terno/core";

/**
 * Plan 348 §1: the per-sender and per-choice records, their kinds and values. One record per value, newest clock wins; an
 * unmute, an unshow, a rule reset and a sender back in the digest are values (a clear), never deletions, so a device that
 * missed both the change and its undo still ends where the person left it. Every value says when it was set (`at`), which
 * is what a first join's union compares.
 */

/** Plan 348's per-sender choices: seeded and first-joined together (a union with the app's limits, not "the account wins") */
export const CHOICES_FAMILY = "choices";

/** a sender's What matters visibility: muted (with its name), always shown, or neither; and when last unmuted */
export const SENDER_VIS = "senderVis";
/** a whole kind of item muted, or not */
export const MUTE = "mute";
/** one kind from one sender muted, or not (`pairKey`) */
export const MUTE_PAIR = "mutePair";
/** a sender counts as a person, not a person, or no rule */
export const PERSON = "person";
/** a sender isn't a newsletter, or is again */
export const NOT_NEWSLETTER = "notNewsletter";
/** a filter offer dismissed (its learning key) */
export const OFFER_DISMISSED = "offerDismissed";

export type SenderVis = "muted" | "shown" | "none";

export interface SenderVisValue {
  vis: SenderVis;
  name?: string;
  /** a shown sender's address as given (the key is its `addressKey`) */
  email?: string;
  at: number;
  /** mail from them before this stays unread (as `whatMatters:unmutedAt` keeps it on one device) */
  unmutedAt?: number;
}

export interface OnValue {
  on: boolean;
  at: number;
  name?: string;
  email?: string;
}

export type PersonRuleValue = "person" | "notPerson" | "none";

export interface PersonValue {
  rule: PersonRuleValue;
  email?: string;
  name?: string;
  at: number;
}

export interface DismissedValue {
  dismissed: true;
  at: number;
}

/** A record to write: kind, stable key and value. */
export type ChoiceRecord = readonly [kind: string, key: string, value: unknown];

/** a mute as its record (a sender's is their visibility) */
export function muteRecord(m: DatedMute): ChoiceRecord {
  if (m.on === "sender") return [SENDER_VIS, m.key, { vis: "muted", name: m.name, at: m.at } satisfies SenderVisValue];
  if (m.on === "kind") return [MUTE, m.key, { on: true, at: m.at } satisfies OnValue];
  return [MUTE_PAIR, m.key, { on: true, name: m.name, at: m.at } satisfies OnValue];
}

/** a mute ended (`key` as `muteKey` normalizes it); a sender's says when, so their mail from before stays unread everywhere */
export function unmuteRecord(on: DatedMuteOn, key: string, at: number, unmutedAt: number | null): ChoiceRecord {
  if (on === "sender") return [SENDER_VIS, key, { vis: "none", at, ...(unmutedAt !== null ? { unmutedAt } : {}) } satisfies SenderVisValue];
  return [on === "kind" ? MUTE : MUTE_PAIR, key, { on: false, at } satisfies OnValue];
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const time = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** a sender's key as every per-sender table keys it; null for anything else */
export const senderKey = (key: string): string | null => (muteKey("sender", key) === key ? key : null);

/** The values another device wrote, checked as the commands would (null: not one this build can apply). */
export function readSenderVis(text: string): SenderVisValue | null {
  const v = parse(text);
  if (!isObject(v) || (v.vis !== "muted" && v.vis !== "shown" && v.vis !== "none")) return null;
  const at = time(v.at) ?? 0;
  const unmutedAt = time(v.unmutedAt);
  return { vis: v.vis, at, name: str(v.name) ?? "", email: str(v.email), ...(unmutedAt !== undefined ? { unmutedAt } : {}) };
}

export function readOn(text: string): OnValue | null {
  const v = parse(text);
  if (!isObject(v) || typeof v.on !== "boolean") return null;
  return { on: v.on, at: time(v.at) ?? 0, name: str(v.name) ?? "", email: str(v.email) };
}

export function readPerson(text: string): PersonValue | null {
  const v = parse(text);
  if (!isObject(v) || (v.rule !== "person" && v.rule !== "notPerson" && v.rule !== "none")) return null;
  return { rule: v.rule, at: time(v.at) ?? 0, name: str(v.name) ?? "", email: str(v.email) };
}

export function readDismissed(text: string): DismissedValue | null {
  const v = parse(text);
  return isObject(v) && v.dismissed === true ? { dismissed: true, at: time(v.at) ?? 0 } : null;
}

/** a kind's key, or a pair's normalized one; null for anything else */
export const kindKey = (key: string): string | null => (isDatedKind(key) ? key : null);
export const pairKeyOf = (key: string): string | null => (muteKey("pair", key) === key ? key : null);
/** an address that names this sender key (a record may carry none: its key is then the address) */
export const addressFor = (key: string, email: string | undefined): string => (email && addressKey(email) === key ? email : key);

import type { AccountKind } from "@terno/core";
import type { Permission } from "../host/lifecycle-native";

/**
 * Plan 540 stage 1: when the phone asks to notify: a step of setup, or for a phone that wasn't asked there, one pop-up over
 * What matters or the Inbox; iOS's own prompt follows only a press. With Pro the same press turns on faster mail checks (what those
 * share is in Settings, beside their switch); Pro that came later asks once more, for those alone. The record is this
 * phone's (`Documents/notify.json`), like the permission it stands for.
 */
export interface AskRecord {
  /** Turn On or Not Now was pressed, or the pop-up closed */
  answered: boolean;
  /** the same, of faster checks for a phone that notifies already */
  fasterAnswered: boolean;
}

export const NO_ASK: AskRecord = { answered: false, fasterAnswered: false };

/** the record as the file has it (plan 381's too, whose `answered` was Turn On); anything unreadable is a phone never asked */
export function askRecordOf(text: string | null): AskRecord {
  if (!text) return NO_ASK;
  try {
    const v = JSON.parse(text) as Partial<AskRecord> | null;
    return { answered: v?.answered === true, fasterAnswered: v?.fasterAnswered === true };
  } catch {
    return NO_ASK;
  }
}

/** Faster checks can be offered: push works here, it's off, and an account's provider can say its mail changed */
export const fasterOffered = (o: { push: boolean; on: boolean; accounts: readonly { kind: AccountKind }[] }): boolean => o.push && !o.on && o.accounts.some((a) => a.kind === "gmail" || a.kind === "outlook");

export type Ask = "notify" | "faster";

/** the pop-up's question, if any: to notify; or, notified already, to check faster */
export function asksOf(o: { record: AskRecord; permission: Permission | null; notifications: boolean; faster: boolean }): Ask | null {
  if (o.permission === "notDetermined") return o.record.answered ? null : "notify";
  const allowed = o.permission === "granted" || o.permission === "provisional";
  return allowed && o.notifications && o.faster && !o.record.fasterAnswered ? "faster" : null;
}

/**
 * Setup's own step (before Add your mail) asks while iOS has no answer and the person gave none. Show Setup Again shows it
 * whatever was answered, unless iOS refused, where Turn On could do nothing; never over the sample mail.
 */
export function asksInSetup(o: { preview: boolean; sample: boolean; permission: Permission | null; record: AskRecord }): boolean {
  if (o.sample || o.permission === null || o.permission === "denied") return false;
  return o.preview || (o.permission === "notDetermined" && !o.record.answered);
}

/** where the pop-up may come up: What matters or the Inbox themselves, never over a mail being read, Settings or setup */
export const asksOver = (segments: readonly string[]): boolean => segments.length === 2 && segments[0] === "(tabs)" && (segments[1] === "(matters)" || segments[1] === "mail");

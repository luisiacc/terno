import type { AccountKind } from "@terno/core";
import type { Permission } from "../host/lifecycle-native";

/**
 * Plan 540 stage 1: when the phone asks to notify. Once as the first account's mail opens (the whole-page step), and for
 * anyone who hasn't answered it, a card where new mail is looked at; iOS's own prompt follows only a press. With Pro the
 * same press turns on faster mail checks, whose sharing it says; Pro that came later offers them once, on the card. The
 * record is this phone's (`Documents/notify.json`), like the permission it stands for.
 */
export interface AskRecord {
  /** Turn On or Not Now was pressed, on the step or the card */
  answered: boolean;
  /** faster checks were turned on, or their card closed */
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

/** the step, as Welcome gives way to the first account's mail */
export const stepAsks = (o: { record: AskRecord; permission: Permission | null }): boolean => o.permission === "notDetermined" && !o.record.answered;

/** Faster checks can be offered: push works here, it's off, and an account's provider can say its mail changed */
export const fasterOffered = (o: { push: boolean; on: boolean; accounts: readonly { kind: AccountKind }[] }): boolean => o.push && !o.on && o.accounts.some((a) => a.kind === "gmail" || a.kind === "outlook");

/** the card's question, if any: to notify; or, notified already, to check faster */
export function cardAsks(o: { record: AskRecord; permission: Permission | null; notifications: boolean; faster: boolean }): "notify" | "faster" | null {
  if (o.permission === "notDetermined") return o.record.answered ? null : "notify";
  const allowed = o.permission === "granted" || o.permission === "provisional";
  return allowed && o.notifications && o.faster && !o.record.fasterAnswered ? "faster" : null;
}

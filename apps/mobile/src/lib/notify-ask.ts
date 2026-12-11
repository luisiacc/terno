import type { Permission } from "../host/lifecycle-native";

/**
 * Plan 381 §5: when the phone offers notifications, never at launch: once yours has an account whose first download is
 * done and the person is looking at a list of it (the Mail tab or What matters). Offered at most `MAX_OFFERS` times, on
 * separate launches, and never again once answered (Turn On, or iOS's own prompt answered from Settings). The record is
 * this phone's (`Documents/notify.json`), like the permission it stands for.
 */
export const MAX_OFFERS = 3;

export interface AskRecord {
  /** times the offer was shown */
  offers: number;
  /** Turn On was pressed: iOS's prompt followed */
  answered: boolean;
}

export const NO_ASK: AskRecord = { offers: 0, answered: false };

/** the record as the file has it; anything unreadable is a phone never asked */
export function askRecordOf(text: string | null): AskRecord {
  if (!text) return NO_ASK;
  try {
    const v = JSON.parse(text) as Partial<AskRecord> | null;
    const offers = Number.isSafeInteger(v?.offers) && (v!.offers as number) >= 0 ? (v!.offers as number) : 0;
    return { offers, answered: v?.answered === true };
  } catch {
    return NO_ASK;
  }
}

export function shouldOffer(o: { record: AskRecord; permission: Permission | null; synced: boolean; onList: boolean; offeredThisLaunch: boolean }): boolean {
  return o.permission === "notDetermined" && o.synced && o.onList && !o.offeredThisLaunch && !o.record.answered && o.record.offers < MAX_OFFERS;
}

/** the Mail tab's lists and What matters: where new mail is what the person is looking at */
export function onAList(pathname: string): boolean {
  return pathname === "/" || pathname === "/mail" || pathname === "/mail/list";
}

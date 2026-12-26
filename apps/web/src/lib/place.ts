/**
 * Plan 473: a place, as Back and Forward know it: where the sidebar is (a mailbox, a folder, a category, a Gmail tab,
 * Review, Reminders, Follow-ups, Put away, What matters, People), with the account focus and the space it's in. It is
 * apart from `navigate()` (which takes partial destinations) and from `listKey()` (which carries a list's filter, a
 * search and a preview): a place is whole, so restoring one writes every part, nulls included.
 */
import { VIEWS, separatesTabs } from "@terno/core";
import { isInboxPill } from "@terno/client/inbox-pills";
import { followupsOffered, todayAvailable, aiFeaturesOffered } from "@terno/client/ai-offer";
import { spaceAccounts, switchableSpaces } from "~/state/space-scope";
import type { AppState } from "~/state/app";

// plan 576: List's Inbox pill is a place too, as an account's Gmail tab is (it is kept where no pills show, and does nothing there)
export type Place = Pick<AppState, "view" | "accountId" | "categoryId" | "reviewCategoryId" | "folder" | "gmailTab" | "inboxPill" | "reminders" | "followups" | "putAway" | "today" | "people" | "soloAccountId" | "spaceId">;

export const PLACE_KEYS = ["view", "accountId", "categoryId", "reviewCategoryId", "folder", "gmailTab", "inboxPill", "reminders", "followups", "putAway", "today", "people", "soloAccountId", "spaceId"] as const satisfies readonly (keyof Place)[];

export function placeOf(s: Place): Place {
  return { view: s.view, accountId: s.accountId, categoryId: s.categoryId, reviewCategoryId: s.reviewCategoryId, folder: s.folder, gmailTab: s.gmailTab, inboxPill: s.inboxPill, reminders: s.reminders, followups: s.followups, putAway: s.putAway, today: s.today, people: s.people, soloAccountId: s.soloAccountId, spaceId: s.spaceId };
}

export const samePlace = (a: Place, b: Place): boolean => PLACE_KEYS.every((k) => a[k] === b[k]);

const id = (v: unknown) => v === null || (typeof v === "number" && Number.isSafeInteger(v) && v > 0);

/** A place read back from a history entry (anything else, another build's or garbage, is null). */
export function parsePlace(v: unknown): Place | null {
  if (!v || typeof v !== "object") return null;
  const p = v as Record<string, unknown>;
  if (typeof p.view !== "string" || !(VIEWS as readonly string[]).includes(p.view)) return null;
  if (![p.accountId, p.categoryId, p.reviewCategoryId, p.soloAccountId].every(id)) return null;
  if (!(p.folder === null || typeof p.folder === "string") || !(p.gmailTab === null || typeof p.gmailTab === "string") || !(p.spaceId === null || typeof p.spaceId === "string")) return null;
  if (![p.reminders, p.followups, p.putAway, p.today, p.people].every((b) => typeof b === "boolean")) return null;
  // plan 483: a category is its Inbox or its Archived (an entry from before was its All Mail: its Inbox now)
  // plan 576: an entry from before the pills (or another build's pill) is Important
  const place = placeOf({ ...(p as unknown as Place), inboxPill: isInboxPill(p.inboxPill) ? p.inboxPill : "main" });
  return place.categoryId !== null && place.view !== "archive" ? { ...place, view: "inbox" } : place;
}

type Validity = Pick<AppState, "accounts" | "categories" | "folders" | "spaces" | "settings" | "devAi">;

/**
 * Is the place still there: its space, account, category and folder, its Gmail tab kept apart, its feature offered
 * (What matters, People, Follow-ups)? A place that isn't is skipped on the way back (plan 473 #10).
 */
export function placeValid(p: Place, s: Validity): boolean {
  if (p.spaceId !== null && !switchableSpaces(s).some((x) => x.id === p.spaceId)) return false;
  const ids = spaceAccounts({ ...s, spaceId: p.spaceId });
  const account = (a: number | null) => a === null || (s.accounts.some((x) => x.id === a) && (ids === null || ids.includes(a)));
  if (!account(p.accountId) || !account(p.soloAccountId)) return false;
  const category = (c: number | null) => c === null || s.categories.some((x) => x.id === c);
  if (!category(p.categoryId) || !category(p.reviewCategoryId)) return false;
  if (p.folder !== null && !s.folders.some((f) => f.accountId === p.accountId && f.key === p.folder && f.selectable)) return false;
  if (p.gmailTab !== null) {
    const a = s.accounts.find((x) => x.id === p.accountId);
    if (!a || !separatesTabs(a)) return false;
  }
  return featureOffered(p, s);
}

/** The place's feature (What matters, People, Follow-ups) is offered now; a place of mail always is. */
export function featureOffered(p: Pick<Place, "today" | "people" | "followups">, s: Pick<AppState, "accounts" | "settings" | "devAi">): boolean {
  if (p.today && !todayAvailable(s)) return false;
  if (p.people && !aiFeaturesOffered(s)) return false;
  return !p.followups || followupsOffered(s);
}

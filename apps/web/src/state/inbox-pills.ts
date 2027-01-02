import { pillPlace, tabAccountsIn, type InboxPill } from "@terno/client/inbox-pills";
import type { InboxPart, InboxPartsResult, ListFilter } from "@terno/core";
import { t } from "@terno/i18n";
import { create } from "zustand";
import { savePills, withPill } from "~/lib/pill-memory";
import { mailboxKey, offersPeoplePill, saveListFilters, withFilter } from "~/lib/unread-filter";
import { client } from "~/rpc/connection";
import { getApp, inPlainInbox, markVisit, ownList, setApp, useApp, type AppState } from "./app";
import { spaceAccounts, spaceKey } from "./space-scope";

/**
 * Plans 576, 578: the Inbox's pills (Important, Newsletters, Promotions, All), the phone's (plan 419) on the desktop, in
 * Split and List alike. The pill chosen is `AppState.inboxPill`; it narrows the list only where the pills show, which this module
 * decides once for every reader (the list's key, its request and select-all's scope, the shared list rules, the header).
 */

/** A pill's name (Promotions is Gmail's tab's word, as everywhere): its button's, and its select-all's scope's */
export const pillLabel = (pill: InboxPill): string =>
  t(pill === "main" ? "list.pills.important" : pill === "people" ? "list.filter.people" : pill === "newsletters" ? "list.pills.newsletters" : pill === "promotions" ? "view.tab.promotions" : "list.pills.all");

/** What a select-all in a pill is called (its banner, its bar): the pill's name (Codex's review, 10); All is the Inbox itself, and From people it filtered */
export const pillScopeName = (s: Parameters<typeof listPill>[0]): string | undefined => {
  const pill = listPill(s);
  return pill === null || pill === "all" || pill === "people" ? undefined : pillLabel(pill);
};

type PillInput = Pick<AppState, "view" | "accountId" | "categoryId" | "reviewCategoryId" | "folder" | "gmailTab" | "query" | "reminders" | "followups" | "putAway" | "today" | "people" | "actionPreview" | "inboxPill" | "accounts" | "spaces" | "spaceId" | "settings" | "supportedFilters">;

/** The accounts the scope's Promotions covers, as the backend resolves them (one account, a space's, or all accounts') */
export const promotionsAccounts = (s: Pick<PillInput, "accountId" | "accounts" | "spaces" | "spaceId" | "settings">) =>
  tabAccountsIn(s.accounts, s.accountId !== null ? [s.accountId] : spaceAccounts(s), "promotions");

/**
 * The pill the list is, or null where there are none: anywhere but the plain Inbox (a category, a folder, a Gmail
 * tab, Review, an own list, a search), and under an action preview (its own list and header: Codex's critique, 9).
 * Promotions where no account in scope has it reads as Important, and so does From people where the design hasn't it (plan 591).
 */
export function listPill(s: PillInput): InboxPill | null {
  if (s.actionPreview !== null || ownList(s) || !inPlainInbox(s)) return null;
  if (s.inboxPill === "people") return offersPeoplePill(s) ? "people" : "main";
  return s.inboxPill === "promotions" && promotionsAccounts(s).length === 0 ? "main" : s.inboxPill;
}

/**
 * The pills shown, in order: Promotions only where an account in scope has it (Codex's critique, 6), From people only in
 * Lumen (plan 591), early so a narrow column still shows it.
 */
export function shownPills(s: Parameters<typeof promotionsAccounts>[0] & Pick<PillInput, "supportedFilters">): InboxPill[] {
  return ["main", ...(offersPeoplePill(s) ? ["people" as const] : []), "newsletters", ...(promotionsAccounts(s).length > 0 ? ["promotions" as const] : []), "all"];
}

/** The list's place as the shared rules read it (`staysInView`, `inPlainInbox`): a pill's part, or Promotions' tab */
export function listPlace<S extends PillInput>(s: S): S & { inboxPart?: InboxPart } {
  const pill = listPill(s);
  return pill ? { ...s, ...pillPlace(pill) } : s;
}

/** True while `choosePill` writes (state/list reads it as it's told): the list it brings opens nothing in Split */
export const pillChoice = { now: false };

/**
 * A pill chosen: a Back step (plan 473, Codex's critique, 7), and, in the same write, another list's selection: nothing
 * open, checked or selected all (its rows are where they were left; in Split nothing opens until it's asked for; a new message just sent
 * leaves the pane, its Undo in the dock).
 * Plan 578: All is all of it, so choosing it also turns off the Inbox's quick filter, already there (what's open stays) or
 * not; From people is a filter itself, so it does too (plan 591). `filter`: the quick filter to have there instead.
 */
export function choosePill(pill: InboxPill, filter?: ListFilter): void {
  const s = getApp();
  const next = pillWrites(s, pill, filter);
  if (next.listFilters && next.listFilters !== s.listFilters) saveListFilters(next.listFilters);
  if (shows(s, pill)) return next.inboxPills === s.inboxPills && !next.listFilters && !next.inboxPill ? undefined : setApp(next);
  markVisit();
  pillChoice.now = true;
  setApp(next);
  pillChoice.now = false;
}

/** The pill is the one shown (Important also while From people, chosen in Lumen, waits for its style: plan 591). */
const shows = (s: AppState, pill: InboxPill): boolean => (listPill(s) ?? s.inboxPill) === pill;

/** What choosing a pill writes (plan 581: also asked before it's chosen). */
export function pillWrites(s: AppState, pill: InboxPill, filter?: ListFilter): Partial<AppState> {
  const here = shows(s, pill), settles = s.inboxPill !== pill ? { inboxPill: pill } : {};
  const key = mailboxKey(s), on = s.listFilters.get(key);
  // (one set under From people, in a search from it, was never this Inbox's: it doesn't come back with the next pill)
  const to = filter ?? (pill === "all" || pill === "people" || listPill(s) === "people" ? undefined : on);
  const refilters = to !== on;
  // plan 579: remembered as this Inbox's, also when it's the one shown already (a notice went to Important by itself)
  const inboxPills = withPill(s.inboxPills, s, pill);
  if (here && !refilters) return { inboxPills, ...settles };
  const listFilters = refilters ? withFilter(s.listFilters, key, to) : s.listFilters;
  const afresh = { inboxPills, listFilters, checked: new Set<number>(), anchorId: null, scope: null };
  return here ? { ...afresh, ...settles } : { ...afresh, inboxPill: pill, selectedId: null, readerOpen: false, heldView: null };
}

/** Plan 579: a place Back or Forward brings (a page reloaded on the way too): that Inbox is left on the pill it shows. */
export function leftOnPill(s: PillInput & Pick<AppState, "inboxPills">, place: Partial<PillInput>): Partial<Pick<AppState, "inboxPills">> {
  const m = { ...s, ...place, actionPreview: null, query: "" };
  const pill = listPill(m);
  return pill ? { inboxPills: withPill(s.inboxPills, m, pill) } : {};
}

/**
 * Promotions gone from the pills (no account in scope keeps it apart any more) gives way to Important and is forgotten there,
 * as the phone's (plan 419's review, 6): it never comes back by itself. The app's correction, not a Back step.
 */
export function settlePill(s: PillInput & Pick<AppState, "inboxPills"> = getApp()): void {
  if (s.inboxPill === "promotions" && listPill(s) === "main") setApp({ inboxPill: "main", inboxPills: withPill(s.inboxPills, s, null) });
}
useApp.subscribe((s, prev) => {
  // (however its Inbox is come back to: an unavailable Promotions left there would return by itself)
  settlePill(s);
  if (s.inboxPills !== prev.inboxPills) savePills(s.inboxPills);
});

/** The read's scope: the account, or the space's accounts (none: every account's) */
function partsScope(s: Pick<AppState, "accountId" | "accounts" | "spaces" | "spaceId" | "settings">): { accountId?: number; accounts?: number[] } {
  if (s.accountId !== null) return { accountId: s.accountId };
  const ids = spaceAccounts(s);
  return ids ? { accounts: [...ids] } : {};
}
const partsKey = (s: Pick<AppState, "accountId" | "accounts" | "spaces" | "spaceId" | "settings">): string => `${s.accountId ?? ""}|${spaceKey(s)}`;

/** The pills' unread, by the lists' own rules (`counts.inboxParts`), for the scope `key` names; null until it answers */
export const useInboxParts = create<{ key: string; parts: InboxPartsResult | null }>(() => ({ key: "", parts: null }));

/** The counts for the scope on screen (none from another scope, even for a moment) */
export function useScopeParts(): InboxPartsResult | null {
  const key = useApp(partsKey);
  return useInboxParts((p) => (p.key === key ? p.parts : null));
}

// one read at a time; an event during it asks once more after it (Codex's critique, 12), unless nobody watches by then
const reading: { busy: boolean; again: boolean; watchers: number } = { busy: false, again: false, watchers: 0 };

function readParts(): void {
  if (reading.busy) {
    reading.again = true;
    return;
  }
  const s = getApp();
  const key = partsKey(s);
  reading.busy = true;
  void client.call("counts.inboxParts", partsScope(s)).then(
    (parts) => {
      if (partsKey(getApp()) === key) useInboxParts.setState({ key, parts });
    },
    () => { /* the last numbers stay; the next counts event or reconnection asks again */ },
  ).finally(() => {
    reading.busy = false;
    if (reading.again) {
      reading.again = false;
      readParts();
    }
  });
}

/**
 * While the pills show (no work before, plan 576 §5): the counts now, again on the backend's throttled `counts` event and
 * on a reconnection, and when the scope changes. Returns the way to stop.
 */
export function watchInboxParts(): () => void {
  reading.watchers++;
  readParts();
  const offCounts = client.on("counts", readParts);
  const offAttach = client.onAttach(readParts);
  const offScope = useApp.subscribe((s, prev) => {
    if (partsKey(s) !== partsKey(prev)) readParts();
  });
  return () => {
    offCounts();
    offAttach();
    offScope();
    if (--reading.watchers === 0) reading.again = false;
  };
}

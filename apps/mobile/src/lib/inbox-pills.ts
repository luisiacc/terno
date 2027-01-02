import type { InboxPill as AnyPill } from "@terno/client/inbox-pills";
import { t } from "@terno/i18n";
import type { PillTab } from "../ui/pill-tabs";

/** Plan 419 §2: the Inbox's pills: the Inbox without its newsletters, Newsletters, Gmail's Promotions, and All (shared with the desktop, plan 576; From people is its Lumen's alone, 591) */
export type InboxPill = Exclude<AnyPill, "people">;

/** the pills' unread, as `counts.inboxParts` answers (each by its list's own rules) */
export interface InboxParts {
  main: number;
  newsletters: number;
  promotions: number;
  all: number;
}

/**
 * The pills shown, in order, with their unread (none while the counts are coming). Promotions only where an account in
 * the scope has Gmail's tab and separates it (`promotions`); its mail is in the Inbox otherwise.
 */
export function inboxPills(parts: InboxParts | null, promotions: boolean): PillTab<InboxPill>[] {
  const pill = (key: InboxPill, label: string): PillTab<InboxPill> => ({ key, label, count: parts?.[key] ?? 0 });
  return [pill("main", t("view.inbox")), pill("newsletters", t("mobile.mail.newsletters")), ...(promotions ? [pill("promotions", t("view.tab.promotions"))] : []), pill("all", t("mobile.mail.all"))];
}

/** The pill chosen, and those shown since the scope (`key`) last changed: kept mounted, so their pages and places stay. */
export interface PillState {
  key: string;
  pill: InboxPill;
  shown: InboxPill[];
  /** the Inbox opens counted when this was chosen (`mailAccount.opens`) */
  opens: number;
}

export const pillsAt = (key: string, opens: number): PillState => ({ key, pill: "main", shown: ["main"], opens });

/**
 * The state as the screen draws it now (Astra's review of plan 419, 6, 7): Back from Ask or a notification chooses Inbox
 * without dropping the other lists in that scope. A new scope mounts only the chosen pill. A pill gone (Promotions,
 * once no account separates it) gives way to Inbox, and is forgotten, so it never comes back by itself. The chosen pill
 * is always mounted. The same object when nothing changed.
 */
export function settlePills(s: PillState, key: string, opens: number, available: readonly InboxPill[]): PillState {
  const pill = opens === s.opens && available.includes(s.pill) ? s.pill : "main";
  let shown = s.key === key ? s.shown.filter((x) => available.includes(x)) : [pill];
  if (!shown.includes(pill)) shown = [...shown, pill];
  return s.key === key && opens === s.opens && pill === s.pill && shown.length === s.shown.length ? s : { key, pill, shown, opens };
}

/** A pill chosen: shown from now on, beside those already mounted */
export const choosePill = (s: PillState, next: InboxPill): PillState => ({ ...s, pill: next, shown: s.shown.includes(next) ? s.shown : [...s.shown, next] });

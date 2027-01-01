import type { Command, ThreadAction } from "@terno/core";
import { t } from "@terno/i18n";
import { AlarmClock, Archive, FolderInput, Inbox, Mail, MailOpen, OctagonAlert, ShieldCheck, Star, StarOff, Tag, Trash2, type Icon } from "@terno/ui/icons";
import { useShallow } from "zustand/react/shallow";
import { act, targetRows } from "~/lib/actions";
import { actionView, placeActions } from "~/lib/places";
import { backToInbox, placedItems } from "~/lib/put-away";
import { openRemind } from "~/lib/reminders";
import { getApp, inSeparateTab, setApp, useApp } from "~/state/app";
import { listPill, listPlace } from "~/state/inbox-pills";
import { useList } from "~/state/list";
import { groupsOf, useReviewGroups } from "~/state/review-groups";

export type SelectionActionId = "not-spam" | "inbox" | "archive" | "trash" | "read" | "unread" | "star" | "remind" | "move" | "category" | "spam";

export interface SelectionAction {
  id: SelectionActionId;
  label: string;
  icon: Icon;
  /** its shortcut's command, only where the key does what the label says to this selection */
  command?: Command;
  run: () => void;
  disabled?: boolean;
  tone?: "lead" | "danger";
}

/** The menu's destructive row, on a quiet or secondary button: red text and icon, the red's wash under the pointer */
export const DANGER =
  // (pressed through `press`, as the button's own press: plan 173, so the base's neutral press doesn't win over the red)
  "text-destructive hover:bg-destructive/10 hover:text-destructive press:bg-destructive/10 aria-expanded:text-destructive dark:hover:bg-destructive/20 dark:press:bg-destructive/20 [&_svg:not([class*='text-'])]:text-destructive hover:[&_svg:not([class*='text-'])]:text-destructive unavailable:text-muted-foreground unavailable:[&_svg:not([class*='text-'])]:text-muted-foreground";
/** A key and an icon on the primary, as on Send */
export const LEAD = "[&_kbd]:bg-primary-foreground/15 [&_kbd]:text-primary-foreground [&_svg:not([class*='text-'])]:text-primary-foreground";

/**
 * What's selected (two or more conversations, List's first one, or "all N" of a view) and what can be done with it, once
 * for the two places that show it: Split's panel in the reader pane and List's bar at the foot of the list (plan 573).
 * In the row menu's order (plan 158): where it goes, what it's marked, spam last.
 */
export function useSelection() {
  // plan 323: what an action takes, a folded To sort row's every thread with it (Codex code review #6)
  useReviewGroups((s) => s.groups);
  const count = useApp((s) => s.scope?.count ?? (s.reviewCategoryId === null ? s.checked.size : groupsOf([...s.checked]).length));
  const scope = useApp((s) => s.scope);
  // re-read when a row changes under the selection (mail read elsewhere) and when the selection does (a same-size one too).
  // Read through the store, never as a bare call: React Compiler keeps what a call with no arguments answered first
  const loaded = useList((s) => s.items).length;
  const rows = useApp(useShallow((s) => (s.scope ? [] : targetRows())));
  const checked = useApp((s) => s.checked);
  // plan 64: in a search (it looks everywhere) the selected rows' places decide, not the sidebar
  const view = useApp((s) => actionView(s.view, s.query, rows));
  // plan 64: a search's checked rows can span places: each action for the rows it fits ("select all N": the view's)
  const searching = useApp((s) => s.query.trim() !== "");
  const accounts = useApp((s) => s.accounts);
  const places = searching && !scope ? placeActions(rows, (r) => inSeparateTab(r, accounts)) : null;
  // plan 86: Promotions or Social: Move to Inbox takes them out of the tab (plan 576: the Promotions pill is that tab's)
  const gmailTab = useApp((s) => listPlace(s).gmailTab ?? null);
  // plan 576: the Newsletters and All pills hold a tab's rows beside the Inbox's: Move to Inbox for those (only they move)
  const pills = useApp((s) => listPill(s) !== null);
  const tabbedChecked = pills && !scope && rows.some((r) => inSeparateTab(r, accounts));
  const putAway = useApp((s) => s.putAway && !s.query.trim());
  // only what would change something, as in the row menu ("select all N" holds rows it hasn't loaded: both)
  const anyUnread = scope !== null || rows.some((r) => r.unread);
  const anyRead = scope !== null || rows.some((r) => !r.unread);
  const allStarred = scope === null && rows.length > 0 && rows.every((r) => r.starred);
  const run = (a: ThreadAction) => () => void act(a);

  const inbox = (label: string, icon: Icon = Inbox, action: ThreadAction = "moveToInbox"): SelectionAction => ({ id: "inbox", label, icon, run: run(action) });
  const archive = (disabled?: boolean): SelectionAction => ({ id: "archive", label: t("actions.archive"), icon: Archive, command: "thread.archive", run: run("archive"), tone: "lead", disabled });
  const actions: SelectionAction[] = [];
  if (places) {
    if (places.notSpam.length > 0) actions.push({ id: "not-spam", label: t("actions.notSpam"), icon: ShieldCheck, run: run("notSpam") });
    if (places.toInbox.length > 0) actions.push(inbox(t(places.restoreOnly ? "actions.restoreToInbox" : "actions.moveToInbox")));
    actions.push(archive(places.archive.length === 0));
  } else if (putAway && !scope) {
    // plan 282: what's put away goes back together, with one Undo
    actions.push({ ...inbox(t("putAway.action.back")), run: () => void backToInbox(placedItems([...getApp().checked])), tone: "lead" });
  } else if (view === "spam") actions.push(inbox(t("actions.notSpam"), ShieldCheck, "notSpam"));
  else if (view === "trash" || view === "archive") actions.push(inbox(t("actions.moveToInbox")));
  else {
    if (gmailTab || tabbedChecked) actions.push(inbox(t("actions.moveToInbox")));
    actions.push(archive());
  }
  actions.push({ id: "trash", label: t("actions.trash"), icon: Trash2, command: "thread.trash", run: run("trash"), tone: "danger", disabled: places ? places.trash.length === 0 : view === "trash" });
  if (anyUnread) actions.push({ id: "read", label: t("actions.markRead"), icon: MailOpen, command: "thread.markRead", run: run("markRead") });
  // (⌘⇧U marks read while anything is unread: beside Mark as read it isn't this one's key)
  if (anyRead) actions.push({ id: "unread", label: t("actions.markUnread"), icon: Mail, command: anyUnread ? undefined : "thread.toggleRead", run: run("markUnread") });
  actions.push(
    // (of "all N" the key stars or unstars by the loaded rows alone, so it isn't said there)
    { id: "star", label: t(allStarred ? "actions.unstar" : "actions.star"), icon: allStarred ? StarOff : Star, command: scope ? undefined : "thread.star", run: run(allStarred ? "unstar" : "star") },
    // a "select all N" has no ids to set it on (the row menu's rule)
    { id: "remind", label: t("remind.menu"), icon: AlarmClock, command: "thread.remind", run: () => openRemind({ kind: "always" }), disabled: scope !== null },
    { id: "move", label: t("actions.moveTo"), icon: FolderInput, command: "thread.move", run: () => setApp({ dialog: "categoryPicker", pickerMode: "move" }), disabled: scope !== null },
    { id: "category", label: t("actions.category"), icon: Tag, command: "thread.category", run: () => setApp({ dialog: "categoryPicker", pickerMode: "toggle" }) },
    { id: "spam", label: t("actions.markSpam"), icon: OctagonAlert, command: "thread.spam", run: run("spam"), disabled: places ? places.spam.length === 0 : view === "spam" },
  );
  return {
    count,
    title: scope ? t("selection.scope", { count, label: scope.label }) : t("selection.count", { count }),
    actions,
    /** the loaded rows selected (none for "all N") */
    rows,
    /** rows left to select (counted as rows: a folded To sort row is one, whatever it holds) */
    more: !scope && checked.size < loaded,
  };
}

/** Plan 573: what's used most, in the order List's bar shows it. Fixed: a button that moves is one pressed by mistake. */
const FIRST: readonly SelectionActionId[] = ["not-spam", "inbox", "archive", "trash", "move", "read", "unread"];

/** List's bar: what it shows, and what waits behind its ⋯ (Mark as unread too, while there's something to mark read); `most`: as many as a narrow list's bar has room for. */
export function splitActions(actions: readonly SelectionAction[], most = Infinity): { first: SelectionAction[]; rest: SelectionAction[] } {
  const reads = actions.some((a) => a.id === "read");
  const first = FIRST.flatMap((id) => (id === "unread" && reads ? [] : (actions.find((a) => a.id === id) ?? []))).slice(0, most);
  return { first, rest: actions.filter((a) => !first.includes(a)) };
}

import type { Reminder, ReminderKind } from "@terno/core";
import { t } from "@terno/i18n";
import type { ReminderInfo, RemindersSnapshot } from "@terno/core/rpc";
import { create } from "zustand";
import { useReminders } from "~/state/reminders";
import { client } from "~/rpc/connection";
import { registerUndo, snack } from "~/lib/snack";
import { noteExplicitOpen, onExplicitOpen } from "~/lib/open-dwell";
import { readerShown } from "~/lib/page";
import { getApp, inPlainInbox, setApp, useApp } from "~/state/app";
import { currentTargets } from "~/lib/select";
import { leaveTop } from "~/lib/actions";
import { inboxTop, letGoOfTop, reloadList, useList } from "~/state/list";

/**
 * Plan 87: the reminders as the windows see them (the backend's snapshot:
 * at startup and on its `reminders` event), and what the UI does with them:
 * set and clear (with Undo), and the opening that ends a due one.
 */
export { anyDue, useReminders } from "~/state/reminders";
/** the Inbox's top as it stands: which are due and when (a new time reorders it) */
const dueIds = (m: ReadonlyMap<number, ReminderInfo>) => [...m.values()].filter((r) => r.due).map((r) => `${r.threadId}@${r.dueAt}`).sort().join();

/** A snapshot from the backend; the lists that show reminders follow what changed in them. */
export function applyReminders(snapshot: RemindersSnapshot): void {
  const before = useReminders.getState();
  const byThread = new Map(snapshot.reminders.map((r) => [r.threadId, r]));
  useReminders.setState({ byThread, due: snapshot.reminders.filter((r) => r.due).length, loaded: true });
  const s = getApp();
  // the Inbox's top is the due ones; the Reminders list is all of them (their order is their times); the first
  // snapshot, after a first page that didn't know of it, brings the top
  // the first snapshot at startup comes before the first list (boot waits for it): nothing to reload yet
  if (!before.loaded && useList.getState().itemsKey === "") return;
  const changed = s.reminders ? JSON.stringify(snapshot.reminders) !== JSON.stringify([...before.byThread.values()]) : inPlainInbox(s) && dueIds(byThread) !== dueIds(before.byThread);
  if (changed) void reloadList({ keepSelection: true });
}

export async function loadReminders(): Promise<void> {
  applyReminders(await client.call("reminders.list", {}));
}

// ───────────────────────────── when ─────────────────────────────

import { reminderWhen } from "@terno/client/when";
export { presetLabel, presetWhen, reminderShort, reminderWhen } from "@terno/client/when";

// ───────────────────────────── set and clear ─────────────────────────────

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Sets one reminder on these threads; a snack says when, with Undo (z) back to exactly what they had. */
export async function setReminder(threadIds: readonly number[], dueAt: number, kind: ReminderKind): Promise<boolean> {
  if (threadIds.length === 0) return false;
  let r: { rows: Reminder[]; replaced: Reminder[] };
  try {
    r = await client.call("reminders.set", { threadIds: [...threadIds], dueAt, kind });
  } catch (error) {
    snack.error(t("remind.failed"), { description: errorText(error) });
    return false;
  }
  // a new time puts it off, it doesn't finish with it: the open one goes to its place, the cursor staying on it (the
  // owner, 2026-12-06; clearing it moves on)
  letGoOfTop(threadIds);
  announceSet(r.rows, r.replaced, dueAt, kind);
  return true;
}

/** The snack for reminders just set, its Undo back to exactly what was there (plan 446: Ask's sets one too). */
/** `about`: the one conversation's subject, where nothing on screen says which (plan 446: set from a sentence in Ask) */
export function announceSet(rows: readonly Reminder[], replaced: readonly Reminder[], dueAt: number, kind: ReminderKind, about?: { subject: string; from?: string }): void {
  // set from a sentence (`about`), nothing on screen shows it went either: Undo says so (ask446-r02)
  const undo = registerUndo(() => client.call("reminders.restore", { drop: [...rows], put: [...replaced] }).then(() => { if (about) snack(t("remind.snack.undone")); }));
  const when = reminderWhen(dueAt);
  // whose too, when it isn't the user's: a subject alone repeats (ask446-r03)
  const subject = about?.subject.trim();
  const said = subject && rows.length === 1 && kind !== "noReply" ? (about?.from ? t("remind.snack.setAboutFrom", { subject, from: about.from, when }) : t("remind.snack.setAbout", { subject, when })) : t(kind === "noReply" ? "remind.snack.setNoReply" : "remind.snack.set", { count: rows.length, when });
  snack.success(said, {
    action: { label: t("common.undo"), name: t("remind.undoSet"), undo },
  });
}

export async function clearReminder(threadIds: readonly number[]): Promise<void> {
  let cleared: Reminder[];
  try {
    cleared = (await client.call("reminders.clear", { threadIds: [...threadIds] })).cleared;
  } catch (error) {
    snack.error(t("remind.clearFailed"), { description: errorText(error) });
    return;
  }
  if (cleared.length === 0) return;
  const lifted = leaveTop(cleared.map((r) => r.threadId));
  const run = () => client.call("reminders.restore", { drop: [], put: cleared }).then(() => undefined);
  const undo = registerUndo(() => (lifted ? lifted.undo(run) : run()));
  snack.success(t("remind.snack.cleared", { count: cleared.length }), { action: { label: t("common.undo"), name: t("remind.undoClear"), undo } });
}

// ───────────────────────────── opening ends a due one ─────────────────────────────

export { OPEN_DWELL_MS } from "~/lib/open-dwell";

/**
 * The user opened this conversation (a click, Enter, j/k, a notification): if its reminder is due, it ends once the
 * conversation stayed on screen for the dwell. A reload's first-row pick and the move to the next row after an archive
 * never call this: those aren't the user looking at it.
 */
export const noteOpen = noteExplicitOpen;

onExplicitOpen({
  opened: (id) => {
    const seen = useReminders.getState().byThread.get(id);
    return seen?.due ? seen : null;
  },
  settled: (id, snapshot) => {
    const seen = snapshot as NonNullable<ReturnType<typeof useReminders.getState>["byThread"] extends ReadonlyMap<number, infer V> ? V : never>;
    const now = useReminders.getState().byThread.get(id);
    if (now?.dueAt !== seen.dueAt || now.setAt !== seen.setAt || now.kind !== seen.kind) return;
    // the one it saw, exactly: one set meanwhile (another window) stays
    const { threadId, dueAt, kind, setAt } = seen;
    void client.call("reminders.clear", { threadIds: [id], dueOnly: true, exact: [{ threadId, dueAt, kind, setAt }] }).catch(() => {});
  },
});

/** The selection left a conversation the Inbox's top held only because it was open (its reminder ended): it goes to its place. */
useApp.subscribe((s, prev) => {
  // (only the Reminders part holds an opened row: Pinned's rows stay where they are, plan 179)
  if (prev.selectedId === null || s.selectedId === prev.selectedId || inboxTop.ids.indexOf(prev.selectedId) < inboxTop.pinned) return;
  if (useReminders.getState().byThread.get(prev.selectedId)?.due) return;
  if (inPlainInbox(s)) void reloadList({ keepSelection: true });
});

// ───────────────────────────── the picker ─────────────────────────────

/** the reader's bell popover (h opens it while the reader shows the conversation) */
export const useRemindPopover = create<{ open: boolean }>(() => ({ open: false }));

/**
 * The picker for these threads (default: the selection), or for the open
 * conversation in the reader's popover. A "select all N" has no ids to set
 * reminders on: nothing opens.
 */
export function openRemind(o: { kind?: ReminderKind; custom?: boolean; ids?: number[]; start?: number } = {}): void {
  let ids = o.ids;
  if (!ids) {
    const target = currentTargets();
    if ("scope" in target) return;
    ids = target.ids;
  }
  if (ids.length === 0) return;
  const s = getApp();
  if (!o.ids && !o.custom && ids.length === 1 && ids[0] === s.selectedId && readerShown() && document.querySelector("[data-testid=action-remind]")) {
    useRemindPopover.setState({ open: true });
    return;
  }
  setApp({ dialog: "remind", remindTarget: { ids, kind: o.kind, custom: o.custom ?? false, ...(o.start !== undefined ? { start: o.start } : {}) } });
}

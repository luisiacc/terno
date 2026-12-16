import { mostUrgent, type FollowupRow } from "@terno/core";
import type { FollowupsSnapshot } from "@terno/core";
import { t } from "@terno/i18n";
import { followupsOffered } from "~/lib/ai";
import type { LeftRows } from "~/lib/actions";
import type { Acted } from "~/lib/dated";
import { onExplicitOpen } from "~/lib/open-dwell";
import { registerUndo, snack } from "~/lib/snack";
import { client } from "~/rpc/connection";
import { getApp, navigate, useApp } from "~/state/app";
import { useFollowups } from "~/state/followups";
import { followupSaid } from "@terno/client/today-actions";
import { countsLate, followupLine } from "@terno/client/followups";
import { reloadList } from "~/state/list";

/**
 * Plan 142: what the windows know of follow-ups (the backend's snapshot, at startup and on its `followups` event), and
 * what the UI does with them. One line of the row and the thread's, in words of the app's language.
 */
export function applyFollowups(snapshot: FollowupsSnapshot): void {
  const before = useFollowups.getState();
  const byThread = new Map<number, FollowupRow[]>();
  for (const r of snapshot.rows) byThread.set(r.threadId, [...(byThread.get(r.threadId) ?? []), r]);
  const late = new Set(snapshot.rows.filter(countsLate).map((r) => r.threadId));
  useFollowups.setState({ rows: snapshot.rows, byThread, late, due: late.size, loaded: true });
  const s = getApp();
  // (the first snapshot moves nothing: the Follow-ups list reads the backend itself)
  if (!before.loaded) return;
  // a promise's Later (plan 204, the fifth panel round) moves its place in the list, not its moment
  // (not `inboxState`: opening one marks it seen, which moves nothing in the list)
  const key = (rows: readonly FollowupRow[]) => JSON.stringify(rows.map((r) => [r.id, r.state, r.dueAt, r.deferredUntil]));
  // only the Follow-ups list shows them as rows (plan 350: never the Inbox's top)
  if (s.followups && key(before.rows) !== key(snapshot.rows)) void reloadList({ keepSelection: true });
}

export async function loadFollowups(): Promise<void> {
  applyFollowups(await client.call("followups.list", {}));
}

/** The words (a row's line, when it comes back, late or not) moved to @terno/client (plan 380), so the phone says them alike. */
export * from "@terno/client/followups";

const on = () => followupsOffered(getApp());

/** What a row says: its most urgent, and how many more. */
export function rowLine(rows: readonly FollowupRow[] | undefined, now = Date.now(), offered = on()): string | null {
  if (!rows?.length || !offered) return null;
  // (the second QA round: the row shows who owes a promise of theirs, so its line doesn't name them again)
  const line = followupLine(mostUrgent(rows)!, now, { bare: true });
  return rows.length > 1 ? `${line} +${rows.length - 1}` : line;
}

/**
 * Done, Dismiss and Later, each with Undo that puts the exact row back. A promise's snack names it as Today's do ("Done:
 * send the contract", the fourth panel round); a nudge's keeps its own words.
 */
/** Resolves to false when it failed, else its Undo (plan 355: a row's tick unticks again when it wasn't, or with it). */
export async function actOnFollowup(row: FollowupRow, action: "done" | "dismiss" | "later", dueAt?: number, left?: LeftRows): Promise<Acted> {
  try {
    const { undoId } = await client.call("followups.act", { id: row.id, revision: row.revision, action, ...(dueAt !== undefined ? { dueAt } : {}) });
    const run = () => client.call("followups.undo", { undoId: undoId! }).then(() => undefined);
    // plan 210 (iteration 2): What matters' rows it took out come back with its Undo
    const undo = undoId === null ? null : registerUndo(() => (left ? left.undo(run) : run()));
    // plan 280: a promise of theirs is done, or wasn’t one
    const said = followupSaid(row, action, dueAt);
    snack.success(said, undo ? { action: { label: t("common.undo"), name: t("followup.undo"), undo } } : {});
    return { undo };
  } catch (error) {
    left?.failed();
    const e = error as { message?: string };
    snack.error(e.message ?? t("followup.actFailed"));
    return false;
  }
}

/** Opening marks a due one seen (not done) once it stayed on screen: a promise seen isn't announced. What's hidden (plan 147) isn't seen: it stays for when it shows again. */
onExplicitOpen({
  opened: (id) => (on() && useFollowups.getState().byThread.get(id)?.some((r) => r.inboxState === "onTop") ? true : null),
  settled: (id) => void client.call("followups.seen", { threadId: id }).catch(() => {}),
});

/** Plan 142 §8: off hides the list and the lines at once, here and in every window: the Follow-ups list leaves for the Inbox. */
useApp.subscribe((s, prev) => {
  if (!prev.settings) return;
  const now = followupsOffered(s);
  if (followupsOffered(prev) === now) return;
  if (!now && s.followups) navigate({ view: "inbox" }, "auto");
});

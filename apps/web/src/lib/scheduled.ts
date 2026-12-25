import { t } from "@terno/i18n";
import type { ScheduledElsewhere, ScheduledInfo, ScheduledSnapshot } from "@terno/core/rpc";
import { create } from "zustand";
import { client } from "~/rpc/connection";
import { forgetScheduledDrafts, loadDrafts, scheduledDrafts, useDrafts } from "~/lib/drafts";
import { reminderAt, reminderShort, reminderWhen } from "~/lib/when";
import { registerUndo, snack } from "~/lib/snack";
import { pinnedKey, pinning } from "~/lib/pinned-draft-state";
import { getApp, getSelectionWriteRevision, setApp, useApp } from "~/state/app";
import { openStoredDraft } from "~/lib/compose";
import { playSendSound, primeSendSound } from "~/lib/sounds";
import { heldById, settleHeld } from "~/lib/held-sends";

/**
 * Plan 94: the scheduled sends as the windows see them (the backend's
 * snapshot: at startup and on its `scheduled` event), and what the UI does
 * with them: a new time, Send now, and Edit (a draft again, opened).
 */

interface ScheduledState {
  items: readonly ScheduledInfo[];
  byDraft: ReadonlyMap<number, ScheduledInfo>;
  /** plan 371: sends another device scheduled, kept here too (Don't send only) */
  elsewhere: readonly ScheduledElsewhere[];
}

const NONE: readonly ScheduledElsewhere[] = [];

export const useScheduled = create<ScheduledState>(() => ({ items: [], byDraft: new Map(), elsewhere: NONE }));

scheduledDrafts.has = (id) => useScheduled.getState().byDraft.has(id);

/** failures already said in this window (the ack may not have landed yet) */
const said = new Set<string>();

/**
 * Plan 435: when it goes, as every line that describes a scheduled send says it ("Tomorrow at 8:00 AM", the snack's and
 * the picker's words), and its condition after it, in the one short form: "unless they reply". In parts, for a line that
 * sets its own separators between them (the reader's "Reply scheduled · … · …").
 */
export const scheduledParts = (s: Pick<ScheduledInfo, "sendAt" | "unlessReply">): string[] =>
  s.unlessReply ? [reminderAt(s.sendAt), t("sendLater.unlessReplyShort")] : [reminderAt(s.sendAt)];

/**
 * …compact, for the drafts strip's rows, where the subject needs the room (rating round 2: "Re: Si…" at 1100 px): "Tomorrow
 * 8:00 AM · if no reply", the same phrase as a row says a date (`reminderShort`). Its name says it whole (`scheduledLabel`).
 */
export const scheduledWhenShort = (s: Pick<ScheduledInfo, "sendAt" | "unlessReply">): string =>
  s.unlessReply ? `${reminderShort(s.sendAt)} · ${t("sendLater.unlessReplyStrip")}` : reminderShort(s.sendAt);

/** the row's name: to whom and when, with its condition (plan 435) */
export const scheduledLabel = (s: Pick<ScheduledInfo, "sendAt" | "unlessReply">, recipients: string, elsewhere = false): string =>
  elsewhere
    ? t(s.unlessReply ? "sendLater.elsewhereItemUnlessReply" : "sendLater.elsewhereItem", { recipients, when: reminderWhen(s.sendAt) })
    : t(s.unlessReply ? "sendLater.itemUnlessReply" : "sendLater.item", { recipients, when: reminderWhen(s.sendAt) });

export function applyScheduled(snapshot: ScheduledSnapshot): void {
  const before = useScheduled.getState().byDraft;
  const byDraft = new Map(snapshot.items.map((s) => [s.draftId, s]));
  useScheduled.setState({ items: snapshot.items, byDraft, elsewhere: snapshot.elsewhere?.length ? snapshot.elsewhere : NONE });
  // unscheduled (in any window) or given back: a draft again here too. Its `drafts` event may have come first,
  // while the id was still excluded from hydration; a sent one is simply not there to load
  if ([...before.keys()].some((id) => !byDraft.has(id))) void loadDrafts().catch(() => {});
  // scheduled in another window: it leaves this one's composers (its edits, if any, win instead)
  const compose = getApp().compose?.key;
  const gone = forgetScheduledDrafts();
  if (compose && gone.includes(compose)) setApp({ compose: null });
  // plan 182: a hold that couldn't go is a listed send now, or a draft again: nothing is coming for its card
  for (const id of [...byDraft.keys(), ...snapshot.failed.map((f) => f.draftId)]) if (heldById(id)) settleHeld(id);
  const fresh = snapshot.failed.filter((f) => !said.has(f.id));
  if (fresh.length === 0) return;
  for (const f of fresh) {
    said.add(f.id);
    const open = { label: t("sendLater.openDraft"), name: t("sendLater.openDraft"), onClick: () => void openDraftById(f.draftId) };
    // plan 435: not a failure but the condition doing its work; the line says who replied and where the draft is
    if (f.kind === "replied") {
      snack(f.message, { duration: 12_000, action: open });
      continue;
    }
    snack.error(t("sendLater.failed", { subject: f.subject || t("compose.untitled") }), {
      description: f.message,
      duration: 12_000,
      action: open,
    });
  }
  void client.call("scheduled.ackFailed", { ids: fresh.map((f) => f.id) }).catch(() => {});
}

export async function loadScheduled(): Promise<void> {
  applyScheduled(await client.call("scheduled.list", {}));
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Where the user is when an Undo or Edit begins: the backend's answer and the draft's loading take a moment, and if
 * they've opened, pinned or started writing something else by then, that's theirs; the draft comes back without taking
 * its place (Codex series review). Focus is read at the end, not followed: the snack gives it back as it goes.
 */
function ownership(): { current(): boolean; stop(): void } {
  const app = getApp(), revision = getSelectionWriteRevision(), pinned = pinnedKey();
  const active = typeof document === "undefined" ? null : document.activeElement;
  let moved = false;
  const stop = useApp.subscribe((state) => { if (state.compose !== app.compose || state.dialog !== app.dialog) moved = true; });
  const writing = () => {
    const now = typeof document === "undefined" ? null : document.activeElement;
    return Boolean(now && now !== active && now.closest("input, textarea, select, [contenteditable=true], [role=dialog], [data-draft-key], [data-recipient-field]"));
  };
  return { current: () => !moved && getSelectionWriteRevision() === revision && pinnedKey() === pinned && !writing(), stop };
}

/** A draft back from the backend (unscheduled, given back), opened in the composer: unless the user has moved on since `owner` began. */
async function openDraftById(draftId: number, pinned = false, owner?: ReturnType<typeof ownership>): Promise<void> {
  try {
    await loadDrafts();
    const d = Object.values(useDrafts.getState().drafts).find((x) => x.id === draftId);
    if (!d) return;
    if (owner && !owner.current()) {
      snack(t("compose.undoSendKept"));
      return;
    }
    owner?.stop();
    // sent from the pinned card: back on the card, with the reader left where it is
    if (pinned && pinning.pin(d.key)) return;
    await openStoredDraft(d.key);
  } finally {
    owner?.stop();
  }
}

/** Plan 371: another device's send, not sent after all (it can be cancelled here, never edited). */
export async function cancelElsewhere(sendId: string): Promise<void> {
  try {
    const { ok } = await client.call("scheduled.cancelElsewhere", { sendId });
    if (!ok) snack(t("sendLater.alreadyGone"));
  } catch (error) {
    snack.error(t("sendLater.dontSendFailed", { error: errorText(error) }));
  }
}

/** Not scheduled anymore: a draft again, opened to edit (Undo of a schedule, "Edit message"). */
export async function editScheduled(draftId: number): Promise<boolean> {
  const owner = ownership();
  try {
    // plan 371 (Astra's review 3): shared with other devices and Terno can't be reached: it won't be sent, and the
    // draft comes back once the cancel is done there
    if ((await client.call("scheduled.cancel", { draftId })).pending) {
      owner.stop();
      snack(t("sendLater.cancelling"));
      return false;
    }
  } catch (error) {
    owner.stop();
    snack.error(t("sendLater.editFailed"), { description: errorText(error) });
    return false;
  }
  // the snapshot may come after this: the hydration mustn't wait for it to know it's a draft again
  const byDraft = new Map(useScheduled.getState().byDraft);
  byDraft.delete(draftId);
  useScheduled.setState({ items: [...byDraft.values()], byDraft });
  await openDraftById(draftId, false, owner);
  return true;
}

/** one send as this window lists it, replaced */
function replaceItem(next: ScheduledInfo): void {
  const items = useScheduled.getState().items.map((s) => (s.draftId === next.draftId ? next : s));
  useScheduled.setState({ items, byDraft: new Map(items.map((s) => [s.draftId, s])) });
}

/** plan 435 (B1): each send's switch presses, one after another, so the last one pressed is the one that's kept */
const turning = new Map<number, Promise<void>>();
/** …and, while they run, the condition the backend last took (the start, then each press it took) */
const taken = new Map<number, boolean>();

/**
 * Plan 435 (the owner's pick B1): a scheduled reply's Don't send if they reply, turned in its own menu. Shown at once
 * (the switch, the menu's header, the reader's line and the strip follow, as the backend will say it: turned off, nor
 * is it held for a check). Presses go to the backend in order, each with what it asked for, so a quick on-then-off
 * ends off (Codex's code review). Refused, the last press puts back what the backend last took, with a word, unless
 * something newer has spoken since (a snapshot, another press).
 */
export function setScheduledUnlessReply(draftId: number, on: boolean): Promise<void> {
  const was = useScheduled.getState().byDraft.get(draftId);
  if (!was || !!was.unlessReply === on) return turning.get(draftId) ?? Promise.resolve();
  if (!turning.has(draftId)) taken.set(draftId, !!was.unlessReply);
  const { unlessReply: _on, checking: _held, ...rest } = was;
  const next: ScheduledInfo = on ? { ...rest, unlessReply: true } : rest;
  replaceItem(next);
  const run = (turning.get(draftId) ?? Promise.resolve()).then(async () => {
    try {
      await client.call("scheduled.unlessReply", { draftId, on });
      taken.set(draftId, on);
    } catch (error) {
      const last = turning.get(draftId) === run;
      if (last && useScheduled.getState().byDraft.get(draftId) === next) replaceItem(taken.get(draftId) ? { ...rest, unlessReply: true } : rest);
      snack.error(t("sendLater.unlessReplyFailed"), { description: errorText(error) });
    }
  });
  turning.set(draftId, run);
  void run.finally(() => {
    if (turning.get(draftId) !== run) return;
    turning.delete(draftId);
    taken.delete(draftId);
  });
  return run;
}

/** A new moment (Send now: this one); a snack says when, with Undo back to the one before. */
export async function rescheduleScheduled(draftId: number, sendAt: number, now = false): Promise<void> {
  const was = useScheduled.getState().byDraft.get(draftId);
  const before = was?.sendAt;
  if (now) primeSendSound();
  try {
    await client.call("scheduled.reschedule", { draftId, sendAt, ...(now && { now: true as const }) });
  } catch (error) {
    snack.error(t("sendLater.rescheduleFailed"), { description: errorText(error) });
    return;
  }
  if (now) {
    // plan 170 (Codex critique #4): Send now is a send
    playSendSound();
    sendingSnack();
    return;
  }
  const undo = before === undefined ? undefined : registerUndo(async () => {
    try {
      await client.call("scheduled.reschedule", { draftId, sendAt: before, expectedSendAt: sendAt });
    } catch (error) {
      const e = error as { code?: string; details?: { reason?: string } } | null;
      if (e?.code === "NOT_FOUND") return void snack(t("sendLater.alreadyGone"));
      if (e?.code === "STALE") {
        const reason = e.details?.reason;
        if (reason === "past") return void snack(t("sendLater.undoPast"));
        if (reason === "moved") return void snack(t("sendLater.undoMoved"));
        if (reason === "cancelling") return void snack(t("sendLater.cancelling"));
      }
      throw error;
    }
  });
  // its condition stays with it, and says so as when it was first scheduled (Codex's code review)
  snack.success(t(was?.unlessReply ? "sendLater.scheduledUnlessReply" : "sendLater.scheduled", { when: reminderWhen(sendAt) }), undo && { action: { label: t("common.undo"), name: t("sendLater.undoReschedule"), undo } });
}

/** How long "Sending…" stays for a result that isn't coming soon (offline, a long retry): a send's own deadline. Its result takes the dock whenever it comes. */
const SENDING_MS = 30_000;

/** A spinner until it's sent: "Message sent" takes its place, with the check (send-warning). */
export function sendingSnack(id?: string): void {
  snack.loading(t("compose.sending"), { ...(id ? { id } : {}), duration: SENDING_MS });
}

/**
 * Plan 158: Undo of Send's window: cancels the backend's hold. It either wins, and the draft is back as it was saved, or
 * the message has already gone, and it says so. False if it had already gone. Anything else that goes wrong is Undo's to
 * say, with a retry. (Plan 182: what shows the window is `held-sends`.)
 */
export async function cancelHeldSend(draftId: number, pinned: boolean, cancelled?: () => void): Promise<boolean> {
  const owner = ownership();
  try {
    await client.call("scheduled.cancel", { draftId });
  } catch (error) {
    owner.stop();
    if ((error as { code?: string } | null)?.code !== "NOT_FOUND") throw error;
    snack(t("compose.undoSendTooLate"));
    return false;
  }
  // plan 182 (Codex critique #7): it's taken back, whatever reopening it does: a retry would only find it gone
  cancelled?.();
  try {
    await openDraftById(draftId, pinned, owner);
  } catch {
    snack(t("compose.undoSendKept"));
  }
  return true;
}

/** Scheduled from a composer (lib/compose's send): the snack, with Undo back to the draft. */
export function scheduledSnack(draftId: number, sendAt: number, unlessReply = false): void {
  const undo = registerUndo(() => editScheduled(draftId).then(() => undefined));
  // plan 435: the condition is said where the time is, so the person knows it was taken
  snack.success(t(unlessReply ? "sendLater.scheduledUnlessReply" : "sendLater.scheduled", { when: reminderWhen(sendAt) }), { action: { label: t("common.undo"), name: t("sendLater.undo"), undo } });
}

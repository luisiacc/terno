import { addressKey } from "@terno/core";
import { notNewsletterThreads } from "@terno/client/today-actions";
import { t } from "@terno/i18n";
import { client } from "~/rpc/connection";
import { deferred, undoAction } from "~/lib/actions";
import { leaveView } from "~/lib/categorize";
import { registerUndo, snack } from "~/lib/snack";
import { getApp, setApp } from "~/state/app";
import { listKey, reloadList, useList } from "~/state/list";

/**
 * Plan 576 §6: Not a newsletter, from List's Newsletters pill (a row's menu, or the reader opened from it): the sender goes on
 * plan 166's list, which the digest follows too, and their conversations go back to Important. The row leaves at once,
 * as a filing that leaves the list does (the cursor steps on); once the backend names the sender, their other rows here
 * leave with it, so the cursor never lands on one that's going (Codex's critique, 5), only while the list is still the
 * one it was done in (Codex's review, 5). Its Undo is the last one from the start, as every action's (z right after it),
 * plan 166's exact one, and puts the cursor back on the conversation (Codex's review, 6).
 */
export async function notNewsletterFromList(threadId: number): Promise<void> {
  const key = listKey();
  leaveView([threadId]);
  const steppedTo = getApp().selectedId;
  const answer = deferred<Awaited<ReturnType<typeof notNewsletterThreads>>>();
  const undo = registerUndo(() =>
    answer.promise.then(async (done) => {
      if (!done) return;
      await done.undo();
      await reloadList({ keepSelection: true });
      // back where it was, unless the cursor was moved since
      if (listKey() === key && getApp().selectedId === steppedTo && useList.getState().index.has(threadId)) setApp({ selectedId: threadId });
    }),
  );
  try {
    const done = await notNewsletterThreads(client, [threadId]);
    answer.resolve(done);
    if (done && listKey() === key) {
      const keys = new Set(done.emails.map(addressKey));
      const theirs = useList.getState().items.filter((r) => r.fromEmail && keys.has(addressKey(r.fromEmail))).map((r) => r.id);
      if (theirs.length) leaveView(theirs);
    }
    if (listKey() === key) void reloadList({ keepSelection: true });
    // undone with z before the answer came: nothing to say
    if (!done || undo.state !== "ready") return;
    snack.success(t("list.pills.notNewsletterDone", { sender: done.sender }), { duration: 8000, action: undoAction(undo, t("list.pills.notNewsletterUndo", { sender: done.sender })) });
  } catch {
    answer.resolve(null);
    // the row comes back where it was
    if (listKey() === key) void reloadList({ keepSelection: true });
    snack.error(t("list.pills.notNewsletterFailed"));
  }
}

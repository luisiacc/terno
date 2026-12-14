import { localized } from "@terno/client/account-status";
import type { RpcLike } from "@terno/client/rpc";
import type { OpInfo, ScheduledFailure, ScheduledSnapshot } from "@terno/core/rpc";
import { t } from "@terno/i18n";

/**
 * Plan 397 §4 (Astra's step 4 review, 8): a held or scheduled send the backend couldn't send went back to Drafts; the
 * phone says so, once each, with Open draft, and tells the backend it was seen (`scheduled.ackFailed`). Read at start
 * and from every `scheduled` event. Plan 449 (Codex 9): one at a time, each acknowledged once its notice has gone, so a
 * second never takes the place of one not seen yet; `show` resolves when its notice has gone.
 */
export function watchScheduledFailures(rpc: RpcLike, show: (f: ScheduledFailure) => void | Promise<void>): () => void {
  const said = new Set<string>();
  let live = true;
  let queue = Promise.resolve();
  const take = (snapshot: ScheduledSnapshot) => {
    if (!live) return;
    for (const f of snapshot.failed) {
      if (said.has(f.id)) continue;
      said.add(f.id);
      queue = queue.then(async () => {
        if (!live) return;
        await Promise.resolve(show(f)).catch(() => {});
        if (live) void rpc.call("scheduled.ackFailed", { ids: [f.id] }).catch(() => {});
      });
    }
  };
  rpc.call("scheduled.list", {}).then(take, () => {});
  const off = rpc.on("scheduled", take);
  return () => {
    live = false;
    off();
  };
}

/**
 * Plan 449 (Codex 9): how a scheduled send's end is said. Someone replied first: not a failure, the condition doing its
 * work, in the backend's words. Anything else: it couldn't be sent, and why.
 */
export function failureText(f: ScheduledFailure): { text: string; error: boolean } {
  if (f.kind === "replied") return { text: f.message, error: false };
  const head = t("sendLater.failed", { subject: f.subject || t("compose.untitled") });
  return { text: f.message ? `${head} ${f.message}` : head, error: true };
}

/**
 * Plan 449 (Codex 9): a queued send that then failed, may not have gone, or waits for its account's sign-in, as the
 * desktop's boot says it: once each (a sign-in once per account, until it's said again on a new launch). Never retried here.
 */
export function watchSendOps(rpc: RpcLike, say: (text: string, error: boolean) => void): () => void {
  const parked = new Set<number>();
  const ended = new Set<string>();
  return rpc.on("op", (op: OpInfo) => {
    if (op.kind !== "send") return;
    if (op.awaitingAuth && !parked.has(op.accountId)) {
      parked.add(op.accountId);
      say(t("mobile.sendLater.waitsForSignIn"), false);
    }
    if ((op.state === "unknown" || op.state === "failed") && !ended.has(op.id)) {
      ended.add(op.id);
      const summary = localized(op.summary, op.summaryI18n);
      if (op.state === "unknown") say(`${t("actions.send.unknown", { summary })} ${t("actions.send.unknownHint")}`, true);
      else say([t("actions.send.failed", { summary }), localized(op.lastError, op.lastErrorI18n)].filter(Boolean).join(" "), true);
    }
  });
}

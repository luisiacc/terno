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
    // only those still waiting to be seen are remembered (Codex review 9: bounded by the backend's list)
    const waiting = new Set(snapshot.failed.map((f) => f.id));
    for (const id of said) if (!waiting.has(id)) said.delete(id);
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

/** A notice for the phone's snack: its words, whether it's an error, and a way on (Open draft) */
export interface Notice {
  text: string;
  error: boolean;
  action?: { label: string; run: () => Promise<unknown> };
  /** plan 448: an Undo (a reminder Ask set): its only way back, so it too waits until it can be seen */
  undo?: () => Promise<unknown>;
}

/**
 * Plan 449 (Codex review 8): the notices of sends, one at a time and each until it was seen: `present` shows one and says
 * whether it was (`seen`), or went unseen (`replaced`: another took its place, the app left the front), when it's shown
 * again, a few times at most. Resolves when it's done with.
 */
export function noticeQueue(present: (n: Notice) => Promise<"seen" | "replaced">, tries = 3): (n: Notice) => Promise<void> {
  let chain = Promise.resolve();
  return (n) => {
    const mine = chain.then(async () => {
      for (let i = 0; i < tries; i++) if ((await present(n).catch(() => "seen" as const)) === "seen") return;
    });
    chain = mine;
    return mine;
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

/** the send ops already said on this phone (kept across launches, the last few hundred) */
export interface OpsSaid {
  has(id: string): boolean;
  add(id: string): void;
}

/**
 * Plan 449 (Codex 9; Codex review 3): a queued send that then failed, may not have gone, or waits for its account's
 * sign-in, as the desktop's boot says it. Read from the backend's list at start (a send that ended in a background check,
 * or a quit's recovery, said no `op` to anyone) and from each `op` after: an end once ever (`said`), a sign-in once per
 * account a launch. Never retried here.
 */
const WEEK_MS = 7 * 86_400_000;

export function watchSendOps(rpc: RpcLike, say: (text: string, error: boolean) => void | Promise<void>, said: OpsSaid, now: () => number = Date.now): () => void {
  const parked = new Set<number>();
  let live = true;
  const take = (op: OpInfo) => {
    if (!live || op.kind !== "send") return;
    if (op.awaitingAuth && !parked.has(op.accountId)) {
      parked.add(op.accountId);
      void say(t("mobile.sendLater.waitsForSignIn"), false);
    }
    if ((op.state === "unknown" || op.state === "failed") && !said.has(op.id)) {
      said.add(op.id);
      const summary = localized(op.summary, op.summaryI18n);
      if (op.state === "unknown") void say(`${t("actions.send.unknown", { summary })} ${t(op.nativeSmtp ? "smtpSender.unknown" : "actions.send.unknownHint")}`, true);
      else void say([t("actions.send.failed", { summary }), localized(op.lastError, op.lastErrorI18n)].filter(Boolean).join(" "), true);
    }
  };
  const off = rpc.on("op", take);
  // the last week's: one from long before isn't news (a first launch with this said none)
  rpc.call("ops.list", {}).then((ops) => ops.filter((op) => op.createdAt > now() - WEEK_MS).forEach(take), () => {});
  return () => {
    live = false;
    off();
  };
}

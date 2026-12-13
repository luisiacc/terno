import { rowExplains, type RowMatch, type ThreadSummary } from "@terno/core";
import type { RpcLike } from "./rpc";

/**
 * Plan 158, shared by plan 428: the sentence a search's result matched in, for the rows on screen whose own words (sender,
 * subject, preview) don't show why they're there. Asked once the rows on screen hold still a moment, a few at a time and
 * one ask at a time, each row once. Rows in Spam or Trash aren't read for it. Nothing is lost when an ask fails: the row
 * keeps its own line. One asker per question: a new question is a new asker, and the old one's answers are dropped (the
 * backend aborts its ask in flight: latest wins). What explains a row is what the app's row shows (`shown`, plan 428's
 * Codex review, 2). An ask ending while the rows on screen are still settling waits for them (review, 4).
 */

export const EXCERPT_SETTLE_MS = 120;
/** the most the backend takes at once (threads.excerpts) */
export const EXCERPT_ASK_MAX = 10;

export interface ExcerptAsker {
  /** the rows on screen now: those not looked at yet are asked about once they hold still */
  want(rows: readonly ThreadSummary[]): void;
  stop(): void;
}

type Timer = { set: (run: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
const TIMER: Timer = { set: (run, ms) => setTimeout(run, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

/** the desktop's row: the sender's name, the subject, the preview */
const ROW_WORDS = (t: ThreadSummary): string[] => [t.fromName, t.subject, t.snippet];

export function excerptAsker(rpc: Pick<RpcLike, "call">, query: string, match: RowMatch, push: (byThread: ReadonlyMap<number, string>) => void, options: { shown?: (row: ThreadSummary) => readonly string[]; timer?: Timer } = {}): ExcerptAsker {
  const { shown = ROW_WORDS, timer = TIMER } = options;
  let live = true;
  let busy = false;
  let handle: unknown = null;
  let wanted: number[] = [];
  const asked = new Set<number>();
  let byThread: ReadonlyMap<number, string> = new Map();

  const ask = () => {
    handle = null;
    if (!live || busy) return;
    const threadIds = wanted.slice(0, EXCERPT_ASK_MAX);
    wanted = wanted.slice(EXCERPT_ASK_MAX);
    if (!threadIds.length) return;
    for (const id of threadIds) asked.add(id);
    busy = true;
    rpc.call("threads.excerpts", { query, threadIds }).then(
      ({ excerpts }) => {
        if (!live || !excerpts.length) return;
        byThread = new Map([...byThread, ...excerpts.map((e) => [e.threadId, e.text] as const)]);
        push(byThread);
      },
      // nothing lost: the row keeps its own line
      () => {},
    ).finally(() => {
      busy = false;
      // rows that came while it ran wait for their window
      if (handle === null) ask();
    });
  };

  return {
    want(rows) {
      if (!live) return;
      wanted = [];
      for (const t of rows) {
        // a scroll shows the same rows again: each is looked at once
        if (asked.has(t.id)) continue;
        if (t.inSpam || t.inTrash || rowExplains(match, shown(t))) asked.add(t.id);
        else wanted.push(t.id);
      }
      if (handle !== null) timer.clear(handle);
      handle = wanted.length ? timer.set(ask, EXCERPT_SETTLE_MS) : null;
    },
    stop() {
      live = false;
      if (handle !== null) timer.clear(handle);
      handle = null;
      wanted = [];
    },
  };
}

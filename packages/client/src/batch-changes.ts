import type { RpcMessage, Transport } from "@terno/core/rpc";

/**
 * Plan 425 (Codex review, 1) and plan 547: the screens' side of a transport (the phone's and the desktop's), with a
 * download's `changed` gathered. A first download or a backfill says `changed` once per slice and per body (every few
 * milliseconds, marked `background` by the engine), and each one has every screen ask again. Here the first comes at once
 * and the ones after it, within `ms`, come at the window's end as one: the union of their conversations, `views` if any
 * said it. A change that names no conversation (every one) comes beside it, never in its place: the desktop drops the
 * conversations it has cached by their ids. Any other change (the user's act, live mail, a sync of what changed elsewhere)
 * comes at once, with whatever was gathered (code review, 1 and 3). Nothing is dropped, nothing else is held or reordered,
 * and nothing waits while no change comes (one timer per window). The engine keeps its own cadence: this is only how the
 * screens hear it.
 */
export const CHANGE_WINDOW_MS = 250;

type Changed = { threadIds: number[]; views: boolean; arrived?: number[]; background?: true };
type Timer = { set: (run: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
const TIMER: Timer = { set: (run, ms) => setTimeout(run, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

export function batchChanges(inner: Transport, ms = CHANGE_WINDOW_MS, timer: Timer = TIMER, now: () => number = () => performance.now()): Transport {
  const listeners = new Set<(m: RpcMessage) => void>();
  let off: (() => void) | null = null;
  /** gathered since the last delivery (the conversations named, and "every one" apart), and the window's end */
  let named: Changed | null = null;
  let every: Changed | null = null;
  let handle: unknown = null;
  let last = -Infinity;
  const emit = (m: RpcMessage) => {
    for (const l of listeners) l(m);
  };
  const flush = () => {
    if (handle !== null) timer.clear(handle);
    handle = null;
    const gathered = [named, every];
    named = every = null;
    last = now();
    for (const p of gathered) if (p) emit({ v: 1, t: "evt", e: "changed", p });
  };
  const drop = () => {
    if (handle !== null) timer.clear(handle);
    handle = null;
    named = every = null;
  };
  // what the screens hear: no `background` (it's this side's to read)
  const merge = (a: Changed | null, b: Changed): Changed => {
    if (!a) return { threadIds: [...b.threadIds], views: b.views, ...(b.arrived ? { arrived: [...b.arrived] } : {}) };
    const arrived = a.arrived || b.arrived ? [...new Set([...(a.arrived ?? []), ...(b.arrived ?? [])])] : undefined;
    return { threadIds: [...new Set([...a.threadIds, ...b.threadIds])], views: a.views || b.views, ...(arrived ? { arrived } : {}) };
  };
  const hear = (m: RpcMessage) => {
    if (m.t !== "evt" || m.e !== "changed") return emit(m);
    const change = m.p as Changed;
    if (change.threadIds.length) named = merge(named, change);
    else every = merge(every, change);
    // anything but a download's slice, or the first change after a quiet window: now
    if (!change.background || (handle === null && now() - last >= ms)) return flush();
    handle ??= timer.set(flush, Math.max(0, ms - (now() - last)));
  };
  return {
    send: (m) => inner.send(m),
    onMessage(listener) {
      listeners.add(listener);
      off ??= inner.onMessage(hear);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && off) {
          off();
          off = null;
          drop();
        }
      };
    },
    // the other side went away: what it had already said is still heard, before that
    onClose: (listener) =>
      inner.onClose(() => {
        flush();
        listener();
      }),
    close() {
      drop();
      inner.close();
    },
  };
}

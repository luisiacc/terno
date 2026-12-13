import type { RpcMessage, Transport } from "@terno/core/rpc";

/**
 * Plan 425 (Codex review, 1): the screens' side of the phone's transport, with a download's `changed` gathered. A first
 * download or a backfill says `changed` once per slice (every few milliseconds, marked `background` by the engine), and
 * each one has every screen ask again on the one thread the engine also runs on. Here the first comes at once and the ones
 * after it, within `ms`, come as one at the window's end: the union of their conversations (none named, every one), `views`
 * if any said it. Any other change (the user's act, live mail, a sync of what changed elsewhere) comes at once, with
 * whatever was gathered (code review, 1 and 3). Nothing else is held or reordered, and nothing waits while no change comes
 * (one timer per window). The engine and the desktop keep their own cadence: this is only how the phone's screens hear it.
 */
export const CHANGE_WINDOW_MS = 250;

type Changed = { threadIds: number[]; views: boolean; arrived?: number[]; background?: true };
type Timer = { set: (run: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
const TIMER: Timer = { set: (run, ms) => setTimeout(run, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

export function batchChanges(inner: Transport, ms = CHANGE_WINDOW_MS, timer: Timer = TIMER, now: () => number = Date.now): Transport {
  const listeners = new Set<(m: RpcMessage) => void>();
  let off: (() => void) | null = null;
  /** gathered since the last delivery, and the window's end */
  let held: Changed | null = null;
  let handle: unknown = null;
  let last = -Infinity;
  const emit = (m: RpcMessage) => {
    for (const l of listeners) l(m);
  };
  const flush = () => {
    if (handle !== null) timer.clear(handle);
    handle = null;
    if (!held) return;
    const p = held;
    held = null;
    last = now();
    emit({ v: 1, t: "evt", e: "changed", p });
  };
  // what the screens hear: no `background` (it's this side's to read), and no conversation named still means every one
  const merge = (a: Changed | null, b: Changed): Changed => {
    if (!a) return { threadIds: [...b.threadIds], views: b.views, ...(b.arrived ? { arrived: [...b.arrived] } : {}) };
    const every = a.threadIds.length === 0 || b.threadIds.length === 0;
    const arrived = a.arrived || b.arrived ? [...new Set([...(a.arrived ?? []), ...(b.arrived ?? [])])] : undefined;
    return { threadIds: every ? [] : [...new Set([...a.threadIds, ...b.threadIds])], views: a.views || b.views, ...(arrived ? { arrived } : {}) };
  };
  const hear = (m: RpcMessage) => {
    if (m.t !== "evt" || m.e !== "changed") return emit(m);
    const change = m.p as Changed;
    held = merge(held, change);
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
        }
      };
    },
    onClose: (listener) => inner.onClose(listener),
    close() {
      if (handle !== null) timer.clear(handle);
      handle = null;
      held = null;
      inner.close();
    },
  };
}

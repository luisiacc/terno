import type { RpcMessage, Transport } from "@terno/core/rpc";

/**
 * Plan 425 (Codex review, 1): the screens' side of the phone's transport, with the engine's `changed` gathered. A first
 * download or a backfill says `changed` once per slice (every few milliseconds), and each one has every screen ask again on
 * the one thread the engine also runs on. Here the first comes at once and the ones after it, within `ms`, come as one at
 * the window's end: the union of their conversations, `views` if any said it. Live mail (`arrived`) comes at once, with
 * whatever was gathered. Nothing else is held or reordered, and nothing waits while no change comes (one timer per window).
 * The engine and the desktop keep their own cadence: this is only how the phone's screens hear it.
 */
export const CHANGE_WINDOW_MS = 250;

type Changed = { threadIds: number[]; views: boolean; arrived?: number[] };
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
  const merge = (a: Changed | null, b: Changed): Changed => {
    if (!a) return { threadIds: [...b.threadIds], views: b.views, ...(b.arrived ? { arrived: [...b.arrived] } : {}) };
    const ids = new Set([...a.threadIds, ...b.threadIds]);
    const arrived = a.arrived || b.arrived ? [...new Set([...(a.arrived ?? []), ...(b.arrived ?? [])])] : undefined;
    return { threadIds: [...ids], views: a.views || b.views, ...(arrived ? { arrived } : {}) };
  };
  const hear = (m: RpcMessage) => {
    if (m.t !== "evt" || m.e !== "changed") return emit(m);
    held = merge(held, m.p as Changed);
    // live mail, or the first change after a quiet window: now
    if ((m.p as Changed).arrived?.length || (handle === null && now() - last >= ms)) return flush();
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

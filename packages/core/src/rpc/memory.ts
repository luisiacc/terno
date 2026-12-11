import type { RpcMessage, Transport } from "./envelope";

/**
 * In-memory transport pair. Messages are delivered asynchronously via a
 * microtask and deep-cloned with structuredClone, mirroring MessagePort semantics
 * so tests catch accidental reliance on shared object identity. As a MessagePort
 * that isn't started yet, a side holds what reaches it before anything first
 * listens and hands it over, in order, to its first listener (the phone's screens
 * ask while the engine is still opening, plan 376); once started, what comes
 * while nothing listens is dropped, as a started port's is.
 */
export function createMemoryTransportPair(): [Transport, Transport] {
  /** `started`: it has had a listener; from then on nothing is held for a later one (Astra's review of step 3, 7) */
  type Side = { listeners: Set<(m: RpcMessage) => void>; closeListeners: Set<() => void>; closed: boolean; started: boolean; held: RpcMessage[] };
  const side = (): Side => ({ listeners: new Set(), closeListeners: new Set(), closed: false, started: false, held: [] });
  const a = side();
  const b = side();
  /**
   * Each listener on its own, as a port's event listeners are: one that throws is reported (as an uncaught error, a task
   * later) and the others, and the messages after it, still come (Astra's review of step 3, 8)
   */
  const dispatch = (side: Side, message: RpcMessage) => {
    for (const l of side.listeners) {
      try {
        l(message);
      } catch (error) {
        setTimeout(() => { throw error; }, 0);
      }
    }
  };
  // while anything is held (no listener yet, or the first one's hand-over still to run) new messages queue behind it
  const deliver = (side: Side, message: RpcMessage) => {
    if (side.closed) return;
    if (side.held.length || (!side.started && side.listeners.size === 0)) side.held.push(message);
    else dispatch(side, message);
  };
  const handOver = (side: Side) => {
    while (side.held.length && side.listeners.size && !side.closed) dispatch(side, side.held.shift()!);
  };
  const make = (self: Side, peer: Side): Transport => ({
    send(message) {
      if (self.closed) throw new Error("transport closed");
      const copy = structuredClone(message);
      queueMicrotask(() => deliver(peer, copy));
    },
    onMessage(listener) {
      self.listeners.add(listener);
      if (!self.started && self.held.length) queueMicrotask(() => handOver(self));
      self.started = true;
      return () => self.listeners.delete(listener);
    },
    onClose(listener) {
      self.closeListeners.add(listener);
      return () => self.closeListeners.delete(listener);
    },
    close() {
      for (const side of [self, peer]) {
        if (side.closed) continue;
        side.closed = true;
        side.held.length = 0;
        for (const l of side.closeListeners) l();
      }
    },
  });
  return [make(a, b), make(b, a)];
}

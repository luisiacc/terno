import type { RpcMessage, Transport } from "./envelope";

/**
 * In-memory transport pair. Messages are delivered asynchronously via a
 * microtask and deep-cloned with structuredClone, mirroring MessagePort semantics
 * so tests catch accidental reliance on shared object identity. As a MessagePort
 * that isn't started yet, a side holds what reaches it before anything listens
 * and hands it over, in order, to its first listener (the phone's screens ask
 * while the engine is still opening, plan 376).
 */
export function createMemoryTransportPair(): [Transport, Transport] {
  type Side = { listeners: Set<(m: RpcMessage) => void>; closeListeners: Set<() => void>; closed: boolean; held: RpcMessage[] };
  const a: Side = { listeners: new Set(), closeListeners: new Set(), closed: false, held: [] };
  const b: Side = { listeners: new Set(), closeListeners: new Set(), closed: false, held: [] };
  // while anything is held (no listener yet, or the first one's hand-over still to run) new messages queue behind it
  const deliver = (side: Side, message: RpcMessage) => {
    if (side.closed) return;
    if (side.listeners.size === 0 || side.held.length) side.held.push(message);
    else for (const l of side.listeners) l(message);
  };
  const handOver = (side: Side) => {
    while (side.held.length && side.listeners.size && !side.closed) {
      const m = side.held.shift()!;
      for (const l of side.listeners) l(m);
    }
  };
  const make = (self: Side, peer: Side): Transport => ({
    send(message) {
      if (self.closed) throw new Error("transport closed");
      const copy = structuredClone(message);
      queueMicrotask(() => deliver(peer, copy));
    },
    onMessage(listener) {
      self.listeners.add(listener);
      if (self.held.length && self.listeners.size === 1) queueMicrotask(() => handOver(self));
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

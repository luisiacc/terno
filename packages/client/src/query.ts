import type { EventName, Events, MethodName, ParamsOf, ResultOf } from "@terno/core/rpc";
import type { RpcLike } from "./rpc";

/**
 * Plan 375 (Neon's review, 12; Astra's review, 4): a method's answer kept current without polling, for any screen on any
 * host. It asks once, then again whenever one of its events says something it shows may have changed (a `when` narrows an
 * event by its payload: a reader re-asks only for its own conversation). An answer that comes after a newer ask is
 * dropped, and nothing comes after `stop`. A failed ask keeps this watch's last answer beside the words of what failed: it
 * is the same question's, never another's (a new question is a new watch).
 */

export interface Answer<M extends MethodName> {
  data: ResultOf<M> | undefined;
  /** what failed, in words, when the last ask did */
  error: string | null;
}

/** an event a watch follows, narrowed to the payloads that concern it */
export type Watched = { [E in EventName]: E | { event: E; when: (payload: Events[E]) => boolean } }[EventName];

export function watchRpc<M extends MethodName>(rpc: RpcLike, method: M, params: ParamsOf<M>, on: readonly Watched[], push: (answer: Answer<M>) => void): () => void {
  let seq = 0;
  let live = true;
  let last: ResultOf<M> | undefined;
  const ask = () => {
    const mine = ++seq;
    rpc.call(method, params).then(
      (data) => {
        if (!live || mine !== seq) return;
        last = data;
        push({ data, error: null });
      },
      (error: unknown) => live && mine === seq && push({ data: last, error: error instanceof Error ? error.message : String(error) }),
    );
  };
  ask();
  const offs = on.map((w) => {
    if (typeof w === "string") return rpc.on(w, ask);
    // (one event's `when` with its own payload: the union can't say they're paired)
    const when = w.when as (payload: unknown) => boolean;
    return rpc.on(w.event as EventName, (payload: unknown) => {
      if (when(payload)) ask();
    });
  });
  return () => {
    live = false;
    for (const off of offs) off();
  };
}

/** `changed` for these conversations only, or for none named (the backend's word for "anything may have": `notifyChanged([])`) */
export const threadsChanged = (threadIds: readonly number[]): Watched => ({ event: "changed", when: (e) => e.threadIds.length === 0 || e.threadIds.some((id) => threadIds.includes(id)) });

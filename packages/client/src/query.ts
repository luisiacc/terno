import type { EventName, Events, MethodName, ParamsOf, ResultOf } from "@terno/core/rpc";
import type { RpcLike } from "./rpc";

/**
 * Plan 375 (Neon's review, 12; Astra's review, 4): a method's answer kept current without polling, for any screen on any
 * host. It asks once, then again whenever one of its events says something it shows may have changed (a `when` narrows an
 * event by its payload: a reader re-asks only for its own conversation). An answer that comes after a newer ask is
 * dropped, and nothing comes after `stop`. A failed ask keeps this watch's last answer beside the words of what failed: it
 * is the same question's, never another's (a new question is a new watch). `refresh` asks again and says when an answer
 * asked after it has come, or failed (plan 400, Astra's review 12: a pull's indicator stays until then).
 */

export interface Answer<M extends MethodName> {
  data: ResultOf<M> | undefined;
  /** what failed, in words, when the last ask did */
  error: string | null;
}

/** an event a watch follows, narrowed to the payloads that concern it */
export type Watched = { [E in EventName]: E | { event: E; when: (payload: Events[E]) => boolean } }[EventName];

export interface Watch {
  /** ask again; true once an answer asked at or after this came, false if it failed or the watch stopped */
  refresh(): Promise<boolean>;
  stop(): void;
}

export function watchRpc<M extends MethodName>(rpc: RpcLike, method: M, params: ParamsOf<M>, on: readonly Watched[], push: (answer: Answer<M>) => void): Watch {
  let seq = 0;
  let live = true;
  let last: ResultOf<M> | undefined;
  /** refreshes waiting for an answer to an ask numbered `from` or later */
  const waiting = new Set<{ from: number; end: (ok: boolean) => void }>();
  const ended = (mine: number, ok: boolean) => {
    for (const w of waiting)
      if (mine >= w.from) {
        waiting.delete(w);
        w.end(ok);
      }
  };
  const ask = () => {
    const mine = ++seq;
    rpc.call(method, params).then(
      (data) => {
        if (!live || mine !== seq) return;
        last = data;
        push({ data, error: null });
        ended(mine, true);
      },
      (error: unknown) => {
        if (!live || mine !== seq) return;
        push({ data: last, error: error instanceof Error ? error.message : String(error) });
        ended(mine, false);
      },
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
  return {
    refresh: () =>
      new Promise<boolean>((end) => {
        if (!live) return end(false);
        waiting.add({ from: seq + 1, end });
        ask();
      }),
    stop() {
      live = false;
      for (const off of offs) off();
      for (const w of waiting) w.end(false);
      waiting.clear();
    },
  };
}

/** `changed` for these conversations only, or for none named (the backend's word for "anything may have": `notifyChanged([])`) */
export const threadsChanged = (threadIds: readonly number[]): Watched => ({ event: "changed", when: (e) => e.threadIds.length === 0 || e.threadIds.some((id) => threadIds.includes(id)) });

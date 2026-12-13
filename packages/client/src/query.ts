import type { EventName, Events, MethodName, ParamsOf, ResultOf } from "@terno/core/rpc";
import { alike } from "./alike";
import type { RpcLike } from "./rpc";

/**
 * Plan 375 (Neon's review, 12; Astra's review, 4): a method's answer kept current without polling, for any screen on any
 * host. It asks once, then again whenever one of its events says something it shows may have changed (a `when` narrows an
 * event by its payload: a reader re-asks only for its own conversation). An answer that comes after a newer ask is
 * dropped, and nothing comes after `stop`. A failed ask keeps this watch's last answer beside the words of what failed: it
 * is the same question's, never another's (a new question is a new watch). `refresh` asks again and says when an answer
 * asked after it has come, or failed (plan 400, Astra's review 12: a pull's indicator stays until then).
 * Plan 425: an answer alike the last one isn't pushed (a screen doesn't re-render for the same words), and a watch out of
 * sight (`pause`) notes its events instead of asking, asking once when it's back (`resume`).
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
  /** plan 425: out of sight: events are noted, not asked */
  pause(): void;
  /** back in sight: one ask if an event came while paused */
  resume(): void;
  stop(): void;
}

export function watchRpc<M extends MethodName>(rpc: RpcLike, method: M, params: ParamsOf<M>, on: readonly Watched[], push: (answer: Answer<M>) => void): Watch {
  let seq = 0;
  let live = true;
  let last: ResultOf<M> | undefined;
  let answered = false;
  let failing = false;
  let paused = false;
  let missed = false;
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
    // an ask answers every event before it
    missed = false;
    const mine = ++seq;
    rpc.call(method, params).then(
      (data) => {
        if (!live || mine !== seq) return;
        // the same answer as shown (and no failure to clear): nothing for the screen to draw again
        if (!(answered && !failing && alike(last, data))) {
          last = data;
          push({ data, error: null });
        }
        answered = true;
        failing = false;
        ended(mine, true);
      },
      (error: unknown) => {
        if (!live || mine !== seq) return;
        failing = true;
        push({ data: last, error: error instanceof Error ? error.message : String(error) });
        ended(mine, false);
      },
    );
  };
  ask();
  const heard = () => {
    if (paused) missed = true;
    else ask();
  };
  const offs = on.map((w) => {
    if (typeof w === "string") return rpc.on(w, heard);
    // (one event's `when` with its own payload: the union can't say they're paired)
    const when = w.when as (payload: unknown) => boolean;
    return rpc.on(w.event as EventName, (payload: unknown) => {
      if (when(payload)) heard();
    });
  });
  return {
    refresh: () =>
      new Promise<boolean>((end) => {
        if (!live) return end(false);
        waiting.add({ from: seq + 1, end });
        ask();
      }),
    pause() {
      paused = true;
    },
    resume() {
      if (!paused) return;
      paused = false;
      if (missed && live) ask();
    },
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

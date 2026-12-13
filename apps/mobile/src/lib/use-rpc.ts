import { watchRpc, type Answer, type Watch, type Watched } from "@terno/client/query";
import type { MethodName, ParamsOf } from "@terno/core/rpc";
import { useCallback, useEffect, useRef, useState } from "react";
import { useClient } from "../client-context";
import { useShown } from "./use-shown";

export type { Answer };

/** An answer kept with the question it answers. */
export interface Kept<M extends MethodName> {
  /** the connection that answered: another client's answer is never shown (Astra's step 2 review, 12) */
  client: object;
  key: string;
  /** the `again` it was asked under */
  again: number;
  answer: Answer<M>;
}

const NONE = { data: undefined, error: null };

/** A question's key: its method and its params by value. */
export const questionKey = (method: MethodName, params: unknown): string | null => (params === null ? null : `${method} ${JSON.stringify(params)}`);

/**
 * What a screen asking `key` shows: the answer kept for that question, else nothing yet (never another question's, nor
 * another client's). `keep`: the same question's answer from an earlier `again` stays while the new one is asked.
 */
export const answerFor = <M extends MethodName>(kept: Kept<M> | null, client: object, key: string | null, again = 0, keep = false): Answer<M> =>
  kept && kept.client === client && kept.key === key && (keep || kept.again === again) ? kept.answer : NONE;

/**
 * A method's answer for a screen (`watchRpc`, from the phone's connection). `params` is compared by value, so an inline
 * object doesn't ask again on every render; `null` asks nothing. An answer is kept with its question, so a screen asking
 * something else (another conversation) never shows the last one's answer or failure meanwhile (Astra's review, 4). `on`
 * is read when the question changes: a `when` that depends on the question (`threadsChanged([id])`) is its own.
 * `again`: asked again when it changes, for what no event says (the phone's own draft saves); with `keep` the last answer
 * stays meanwhile, so a list keeps its rows and place (Drafts as the composer closes: plan 400, Astra's review 18).
 * `refresh` asks again and says when its answer came (true) or failed (a pull's indicator, a Retry: Astra's review 12).
 * Plan 425: while its screen isn't in front, or `active` is false (a closed menu's counts), its events are noted, not
 * asked: it asks once when it's back. Its first ask, `again` and `refresh` ask whatever the focus (Codex review, 5).
 */
export function useRpc<M extends MethodName>(method: M, params: ParamsOf<M> | null, on: readonly Watched[], again = 0, keep = false, active = true): Answer<M> & { refresh: () => Promise<boolean> } {
  const client = useClient();
  const key = questionKey(method, params);
  const [kept, setKept] = useState<Kept<M> | null>(null);
  const watch = useRef<Watch | null>(null);
  const events = on.map((w) => (typeof w === "string" ? w : w.event)).join();
  const shown = useShown() && active;
  const showing = useRef(shown);
  useEffect(() => {
    if (key === null || params === null) return;
    const w = watchRpc(client, method, params, on, (answer) => setKept({ client, key, again, answer }));
    watch.current = w;
    if (!showing.current) w.pause();
    // its answers go with it: the same question asked again, or of another client, waits for its own (Astra's review, 4),
    // unless `keep` lets this one's stand in for the same question's next `again` (answerFor tells them apart)
    return () => {
      w.stop();
      if (watch.current === w) watch.current = null;
      if (!keep) setKept(null);
    };
    // `params` and `on` are the question's (`key`, `events`)
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [client, method, key, again, events, keep]);
  useEffect(() => {
    showing.current = shown;
    if (shown) watch.current?.resume();
    else watch.current?.pause();
  }, [shown]);
  const refresh = useCallback(() => watch.current?.refresh() ?? Promise.resolve(true), []);
  return { ...answerFor(kept, client, key, again, keep), refresh };
}

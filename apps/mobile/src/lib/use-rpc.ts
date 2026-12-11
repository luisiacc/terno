import { watchRpc, type Answer, type Watched } from "@terno/client/query";
import type { MethodName, ParamsOf } from "@terno/core/rpc";
import { useEffect, useState } from "react";
import { useClient } from "../client-context";

export type { Answer };

/** An answer kept with the question it answers. */
export interface Kept<M extends MethodName> {
  /** the connection that answered: another client's answer is never shown (Astra's step 2 review, 12) */
  client: object;
  key: string;
  answer: Answer<M>;
}

const NONE = { data: undefined, error: null };

/** A question's key: its method and its params by value. */
export const questionKey = (method: MethodName, params: unknown): string | null => (params === null ? null : `${method} ${JSON.stringify(params)}`);

/** What a screen asking `key` shows: the answer kept for that question, else nothing yet (never another question's) */
export const answerFor = <M extends MethodName>(kept: Kept<M> | null, client: object, key: string | null): Answer<M> => (kept && kept.client === client && kept.key === key ? kept.answer : NONE);

/**
 * A method's answer for a screen (`watchRpc`, from the phone's connection). `params` is compared by value, so an inline
 * object doesn't ask again on every render; `null` asks nothing. An answer is kept with its question, so a screen asking
 * something else (another conversation) never shows the last one's answer or failure meanwhile (Astra's review, 4). `on`
 * is read when the question changes: a `when` that depends on the question (`threadsChanged([id])`) is its own.
 */
export function useRpc<M extends MethodName>(method: M, params: ParamsOf<M> | null, on: readonly Watched[], again = 0): Answer<M> {
  const client = useClient();
  // `again`: asked again when it changes, for what no event says (the phone's own draft saves)
  const key = params === null ? null : `${questionKey(method, params)} ${again}`;
  const [kept, setKept] = useState<Kept<M> | null>(null);
  const events = on.map((w) => (typeof w === "string" ? w : w.event)).join();
  useEffect(() => {
    if (key === null || params === null) return;
    const stop = watchRpc(client, method, params, on, (answer) => setKept({ client, key, answer }));
    // its answers go with it: the same question asked again, or of another client, waits for its own (Astra's review, 4)
    return () => {
      stop();
      setKept(null);
    };
    // `params` and `on` are the question's (`key`, `events`)
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [client, method, key, events]);
  return answerFor(kept, client, key);
}

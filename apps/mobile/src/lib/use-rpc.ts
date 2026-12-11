import type { EventName, MethodName, ParamsOf, ResultOf } from "@terno/core/rpc";
import { useEffect, useState } from "react";
import { client } from "../rpc";

export interface Answer<M extends MethodName> {
  data: ResultOf<M> | undefined;
  /** what failed, in words, when the last ask did */
  error: string | null;
}

/**
 * A method's answer for a screen, asked again when one of `on` says it changed (no polling). `params` is compared by
 * value, so an inline object doesn't ask again on every render. An answer that comes after a newer ask is dropped.
 */
export function useRpc<M extends MethodName>(method: M, params: ParamsOf<M> | null, on: readonly EventName[]): Answer<M> {
  const [answer, setAnswer] = useState<Answer<M>>({ data: undefined, error: null });
  const key = params === null ? null : JSON.stringify(params);
  const events = on.join();
  useEffect(() => {
    if (key === null) {
      setAnswer({ data: undefined, error: null });
      return;
    }
    let seq = 0;
    let live = true;
    const ask = () => {
      const mine = ++seq;
      client.call(method, JSON.parse(key) as ParamsOf<M>).then(
        (data) => live && mine === seq && setAnswer({ data, error: null }),
        (error: unknown) => live && mine === seq && setAnswer((a) => ({ data: a.data, error: error instanceof Error ? error.message : String(error) })),
      );
    };
    ask();
    const offs = events ? events.split(",").map((e) => client.on(e as EventName, ask)) : [];
    return () => {
      live = false;
      for (const off of offs) off();
    };
  }, [method, key, events]);
  return answer;
}

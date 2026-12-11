import type { RpcLike } from "@terno/client/rpc";
import { vi } from "vitest";

/**
 * For the phone's unit tests: a stand-in for the engine's connection that answers each method from `answers` (anything
 * else answers `{ ok: true }`), records every call, and lets a test send its events.
 */
export function fakeEngine(answers: Record<string, (params: Record<string, unknown>) => unknown> = {}) {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const handlers = new Map<string, Set<(payload: unknown) => void>>();
  const rpc = {
    call: vi.fn(async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      const answer = answers[method];
      return answer ? answer(params) : { ok: true };
    }),
    on: (event: string, handler: (payload: unknown) => void) => {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event)!.add(handler);
      return () => void handlers.get(event)!.delete(handler);
    },
  } as unknown as RpcLike;
  return {
    rpc,
    calls,
    /** the methods called, in order */
    methods: () => calls.map((c) => c.method),
    emit: (event: string, payload: unknown) => handlers.get(event)?.forEach((h) => h(payload)),
    listening: (event: string) => handlers.get(event)?.size ?? 0,
  };
}

/** every promise already settled has run its handlers */
export const settle = () => new Promise((r) => setTimeout(r, 0));

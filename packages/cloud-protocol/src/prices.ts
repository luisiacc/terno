/**
 * What Terno pays for each model, shared by the app's books (`@terno/ai`'s prices.ts) and the relay's guard (plan 298
 * revision 10), so both price a request alike. Only what we were told: an unknown model has no price here.
 */
export interface ModelPrice {
  /** US dollars per million tokens (so tokens × price is micro-dollars) */
  input: number;
  output: number;
  /** cache reads and writes, where they differ from input */
  cacheRead?: number;
  cacheWrite?: number;
}

/**
 * Haiku's price above 100k input tokens isn't in this table: the relay never admits a Haiku request that could reach it
 * (`LONG_CONTEXT_TOKENS`), so the guard always prices what it lets through (review 2026-11-28 #4).
 */
export const LONG_CONTEXT_TOKENS: Readonly<Record<string, number>> = { "claude-haiku-5-5": 100_000 };

export const MODEL_PRICES: Readonly<Record<string, ModelPrice>> = {
  "claude-fable-5-1": { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  // OpenAI's list price: a cache read at a tenth of input, a write (caching is on by default) at 1.25×
  "gpt-6-luna": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  // drafting on an OpenAI key alone (plan 168); plan 291: its page's prices, so its cache reads and writes count as they're billed
  "gpt-6-sol": { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  "jev-latest": { input: 0.042, output: 0 },
  "jev-preview": { input: 0.042, output: 0 },
};

export function priceOf(model: string): ModelPrice | null {
  return MODEL_PRICES[model] ?? null;
}

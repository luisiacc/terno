import type { SiteCopy } from "./en";

/**
 * Plan 367: what a language's copy says once Windows ships (`WINDOWS_STORE`). Only the words that name the systems
 * Terno runs on change, so a language lists them here beside its catalog (en.ts, es.ts), and `COPY` applies them when
 * the Store ID is set: the switch is one constant, and every word it changes is in one list per language. Both
 * languages list the same paths (windows-ships.test.ts), so neither can keep an old claim the other drops.
 */
export interface WindowsCopy {
  /** whole values, by their path in the catalog (`calm.phone.lead`) */
  set: Record<string, string>;
  /** a sentence inside one value (by its path), and what it says then; it must be in that value exactly once */
  swaps: readonly (readonly [path: string, from: string, to: string])[];
}

/**
 * The policies' own "Last updated" days, as en.ts and es.ts write them (render.test.ts holds them to these). Windows'
 * day replaces one only when it's later, so a policy edited after Windows shipped keeps its own date.
 */
export const POLICY_DATES = { terms: "2026-12-07", privacy: "2026-12-08" } as const;
export const isLater = (since: Date, day: string) => since.getTime() > Date.parse(`${day}T00:00:00Z`);

/** The catalog with Windows' words. Throws on a path or sentence the catalog no longer has, so a stale list fails the build. */
export function withWindows(copy: SiteCopy, windows: WindowsCopy): SiteCopy {
  const out = structuredClone(copy) as unknown as Record<string, unknown>;
  const field = (path: string) => {
    const keys = path.split(".");
    const last = keys.pop()!;
    let node = out;
    for (const k of keys) node = node?.[k] as Record<string, unknown>;
    if (typeof node?.[last] !== "string") throw new Error(`plan 367: the ${copy.lang} copy has no text at ${path}`);
    return { text: node[last] as string, put: (text: string) => void (node[last] = text) };
  };
  for (const [path, value] of Object.entries(windows.set)) field(path).put(value);
  for (const [path, from, to] of windows.swaps) {
    const { text, put } = field(path);
    const n = text.split(from).length - 1;
    if (n !== 1) throw new Error(`plan 367: the ${copy.lang} copy's ${path} has “${from}” ${n} times, not once`);
    put(text.replace(from, () => to));
  }
  return out as unknown as SiteCopy;
}

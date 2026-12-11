/**
 * Plan 391: the keys a new message (no provider thread id) looks up in `message_refs`, so it joins a conversation whose
 * messages reference it or share one of its references (two replies to an original we don't hold). Bounded, since a
 * References list can be hundreds long: its own id, its first two refs (In-Reply-To and the References' root) and its
 * last ones (the nearest ancestors).
 */
export const REF_PROBE_HEAD = 2;
export const REF_PROBE_TAIL = 18;

export function referenceProbe(rfcId: string | null, refs: readonly string[]): string[] {
  const picked = refs.length <= REF_PROBE_HEAD + REF_PROBE_TAIL ? refs : [...refs.slice(0, REF_PROBE_HEAD), ...refs.slice(-REF_PROBE_TAIL)];
  return rfcId ? [rfcId, ...picked] : [...picked];
}

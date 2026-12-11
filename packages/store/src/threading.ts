/**
 * Plan 391: a new message (no provider thread id) also joins a conversation whose messages share one of its references
 * (two replies to an original we don't hold), on an account whose conversations are threaded by references
 * (`sharesReferences`): Gmail groups its own by thread id, so a Gmail message that came without one never merges them.
 *
 * Bounded, since a References list can be hundreds long and a root everybody answered has thousands of rows: the keys are
 * its first two refs (In-Reply-To and the References' root) and its last ones (the nearest ancestors), and each key reads
 * its first REF_PROBE_ROWS rows (a root everybody answered is almost wholly one conversation already).
 */
export const REF_PROBE_HEAD = 2;
export const REF_PROBE_TAIL = 18;
export const REF_PROBE_ROWS = 16;

export function referenceProbe(refs: readonly string[]): string[] {
  return refs.length <= REF_PROBE_HEAD + REF_PROBE_TAIL ? [...refs] : [...refs.slice(0, REF_PROBE_HEAD), ...refs.slice(-REF_PROBE_TAIL)];
}

/** Whether an account's conversations are threaded by references (every kind but Gmail, which names its own). */
export const sharesReferences = (kind: string): boolean => kind !== "gmail";

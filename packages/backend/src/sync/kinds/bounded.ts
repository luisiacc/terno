import { parseHlc } from "@terno/cloud-protocol";

/**
 * Plan 348 §5 (the code review's A5): one rule for every capped collection, so two devices that add different members at
 * the limit (each its own 200th snippet) keep the same ones once each has the other's records, rather than each refusing
 * the other's for good. Given the same winning records, every device keeps the same members: the newest by the value's
 * own time (when it was set; a value with none, its clock), ties by key, as many as the app's limit holds (and, for a
 * list kept under a byte budget, while it fits: one too large is passed over and a smaller older one may still fit). The
 * rest stay in the mirror, are taken off here without a push, and come back when room is made.
 */

export interface Member {
  /** unique within the collection (the record's kind and key where several kinds share one list) */
  key: string;
  /** when it was set, ms (`timeOf`) */
  at: number;
  /** what it adds to the list's stored size, for a byte budget */
  bytes?: number;
}

/** a record's time: the value's own (`at`, a snippet's `updatedAt`), else its clock's wall time */
export function timeOf(value: unknown, hlc: string | null): number {
  const v = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  for (const k of ["at", "updatedAt"]) if (typeof v?.[k] === "number" && (v[k] as number) > 0) return v[k] as number;
  return hlc ? (parseHlc(hlc)?.wall ?? 0) : 0;
}

/** newest first, ties by key */
const order = (a: Member, b: Member) => b.at - a.at || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/** The members kept (newest first) and the rest; `budget`: the list's byte limit and what an empty list takes. */
export function retain<T extends Member>(members: readonly T[], max: number, budget?: { bytes: number; base: number }): { kept: T[]; left: T[] } {
  const kept: T[] = [];
  const left: T[] = [];
  let bytes = budget?.base ?? 0;
  for (const m of [...members].sort(order)) {
    const fits = kept.length < max && (!budget || bytes + (m.bytes ?? 0) <= budget.bytes);
    if (fits) {
      kept.push(m);
      bytes += m.bytes ?? 0;
    } else left.push(m);
  }
  return { kept, left };
}

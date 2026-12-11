import { REMOVABLE_BUCKETS, STORAGE_AGES, type CategoryColor, type RemovableBucket, type StorageAge, type StorageAmount, type StorageBucket, type StorageReport } from "@terno/core";
import { t } from "@terno/i18n";
import { formatBytes } from "./format";

/**
 * Settings → Storage's reading of the backend's report (plan 69), for every host (plan 383): each view's color, what the
 * chosen views and age would remove, and the words for an amount. The removal itself is the backend's (`storage.remove`).
 */

/** Each view's color, the same in the bar and its legend (category colors: never a raw one). */
export const STORAGE_COLOR: Record<StorageBucket, CategoryColor> = { inbox: "violet", archive: "cyan", sent: "emerald", spam: "amber", trash: "rose" };

const AGE_KEYS = { 30: "storage.age.30", 90: "storage.age.90", 180: "storage.age.180", 365: "storage.age.365", 730: "storage.age.730" } as const satisfies Record<StorageAge, string>;

/** "6 months" */
export const ageLabel = (days: StorageAge): string => t(AGE_KEYS[days]);

/** "12 conversations · about 4 MB" */
export const amountText = (a: StorageAmount): string => t("storage.removable", { conversations: t("common.conversations", { count: a.threads }), size: formatBytes(a.bytes) });

/** What "older than `age`" would remove from one view; null before the report is in */
export function removableIn(report: StorageReport | null, bucket: StorageBucket, age: StorageAge): StorageAmount | null {
  return report?.buckets.find((b) => b.bucket === bucket)?.removable[STORAGE_AGES.indexOf(age)] ?? null;
}

/** The chosen views, in the report's order */
export const chosenBuckets = (picked: ReadonlySet<RemovableBucket>): RemovableBucket[] => REMOVABLE_BUCKETS.filter((b) => picked.has(b));

/** What the chosen views older than `age` add up to */
export function selectedAmount(report: StorageReport | null, picked: ReadonlySet<RemovableBucket>, age: StorageAge): StorageAmount {
  return chosenBuckets(picked).reduce<StorageAmount>(
    (sum, b) => {
      const a = removableIn(report, b, age);
      return a ? { threads: sum.threads + a.threads, messages: sum.messages + a.messages, bytes: sum.bytes + a.bytes } : sum;
    },
    { threads: 0, messages: 0, bytes: 0 },
  );
}

/** The mail's size by view (what the bar draws: views with nothing left out), and their total */
export function mailShares(report: StorageReport | null): { total: number; shown: StorageReport["buckets"] } {
  const buckets = report?.buckets ?? [];
  return { total: buckets.reduce((n, b) => n + b.bytes, 0), shown: buckets.filter((b) => b.bytes > 0) };
}

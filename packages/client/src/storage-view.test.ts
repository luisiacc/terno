import { STORAGE_AGES, STORAGE_BUCKETS, type RemovableBucket, type StorageReport } from "@terno/core";
import { setLocale } from "@terno/i18n";
import en from "@terno/i18n/locales/en";
import { beforeAll, describe, expect, it } from "vitest";
import { ageLabel, amountText, chosenBuckets, mailShares, removableIn, selectedAmount, STORAGE_COLOR } from "./storage-view";

const amount = (threads: number, bytes: number) => ({ threads, messages: threads * 2, bytes });
/** each view holds `bytes`, and older than the i-th age removes fewer: 10, 8, 6, 4, 2 conversations */
const report = (bytes: Partial<Record<string, number>> = {}): StorageReport => ({
  disk: { bytes: 5_000_000, free: 0 },
  compactPending: false,
  at: 0,
  buckets: STORAGE_BUCKETS.map((bucket) => ({ bucket, ...amount(10, bytes[bucket] ?? 1000), removable: STORAGE_AGES.map((_, i) => amount(10 - 2 * i, 100 * (10 - 2 * i))) })),
});

describe("Storage's reading of the report (plan 383)", () => {
  beforeAll(() => setLocale("en", en));

  it("adds up the chosen views for the chosen age, and nothing before the report is in", () => {
    const picked = new Set<RemovableBucket>(["trash", "spam"]);
    expect(selectedAmount(report(), picked, 30)).toEqual({ threads: 20, messages: 40, bytes: 2000 });
    expect(selectedAmount(report(), picked, 730)).toEqual({ threads: 4, messages: 8, bytes: 400 });
    expect(selectedAmount(null, picked, 30)).toEqual({ threads: 0, messages: 0, bytes: 0 });
    expect(selectedAmount(report(), new Set(), 30).threads).toBe(0);
    expect(removableIn(null, "trash", 30)).toBeNull();
    expect(removableIn(report(), "archive", 365)).toEqual(amount(4, 400));
  });

  it("keeps the views in the report's order, whatever order they were picked in", () => {
    expect(chosenBuckets(new Set<RemovableBucket>(["trash", "inbox", "spam"]))).toEqual(["inbox", "spam", "trash"]);
  });

  it("draws only the views with mail, and their total", () => {
    const { total, shown } = mailShares(report({ inbox: 3000, spam: 0 }));
    expect(total).toBe(3000 + 1000 * 3);
    expect(shown.map((b) => b.bucket)).toEqual(["inbox", "archive", "sent", "trash"]);
    expect(mailShares(null)).toEqual({ total: 0, shown: [] });
  });

  it("says an amount and an age in words, and gives every view its own color", () => {
    expect(amountText(amount(12, 4 * 1024 * 1024))).toMatch(/^12 conversations · about 4(\.0)? MB$/);
    expect(ageLabel(180)).toBe("6 months");
    expect(new Set(Object.values(STORAGE_COLOR)).size).toBe(STORAGE_BUCKETS.length);
  });
});
